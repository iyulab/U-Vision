using UVision.Api.Models;

namespace UVision.Api.Services.Training;

/// <summary>
/// 겨루기의 판결(순수) — 같은 사진끼리 짝지은 비열등 검정. 규칙은 HoneAI <c>EvidencePromotionGate</c> 와 같고(최소 장수 · 오답률 차이의 95% 구간
/// 위 끝 · 놓치면 안 되는 클래스의 재현율 — 관문은 그 클래스들을 묶어 보고 여기서는 클래스마다 본다), 구간은 MLoop 의 짝 비교와 같은 부트스트랩이다(같은 답이면 같은 구간이 나온다).
/// <para>
/// TODO(upstream: MLoop <c>POST /evaluate</c> 는 이미지 분류를 짝지어 견주지 않고(<c>notPaired</c>), HoneAI <c>EvidencePromotionGate</c> 는 MLoop 의
/// production 모델하고만 견준다) — 둘이 되면 구간 계산을 걷고 관문을 쓴다. 낱장 답은 화면이 쓰므로 그때도 엔진이 묻는다.
/// </para>
/// </summary>
public static class DuelJudge
{
    private const int Resamples = 2_000;
    private const int Seed = 20261021; // MLoop 의 짝 비교와 같은 씨앗

    public static IReadOnlyList<DuelRule> Judge(
        IReadOnlyList<DuelItem> items, IReadOnlyList<string> mustCatch, int minPhotos, double margin)
    {
        var rules = new List<DuelRule>
        {
            new() { Rule = "photos", Passed = items.Count >= minPhotos, Value = items.Count, Limit = minPhotos },
        };
        if (items.Count > 0)
        {
            var (low, high) = Interval([.. items.Select(i => Loss(i.Candidate, i.Truth) - Loss(i.Champion, i.Truth))]);
            rules.Add(new() { Rule = "error_margin", Passed = high <= margin, Value = high, Limit = margin, Low = low });
        }
        foreach (var id in mustCatch)
        {
            var rows = items.Where(i => Same(i.Truth, id)).ToList();
            // 찍힘을 긁힘이라 답한 것은 오답이지만 놓친 것은 아니다 — 놓침은 지켜보지 않는 클래스(양품)로 답한 것이다.
            var candidate = rows.Count(i => mustCatch.Any(m => Same(i.Candidate, m)));
            var champion = rows.Count(i => mustCatch.Any(m => Same(i.Champion, m)));
            // 그 클래스의 사진이 없으면 «놓치지 않는다» 를 보인 적이 없다 — 통과가 아니다.
            rules.Add(new()
            { Rule = "must_catch", Passed = rows.Count > 0 && candidate >= champion, Value = candidate, Limit = champion, Class = id, Photos = rows.Count });
        }
        return rules;
    }

    public static bool Same(string a, string b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);

    private static int Loss(string answer, string truth) => Same(answer, truth) ? 0 : 1;

    /// <summary>행을 다시 뽑아 평균 차이의 95% 구간을 낸다.</summary>
    private static (double Low, double High) Interval(int[] differences)
    {
        var random = new Random(Seed);
        var means = new double[Resamples];
        for (var k = 0; k < Resamples; k++)
        {
            var sum = 0;
            for (var j = 0; j < differences.Length; j++) sum += differences[random.Next(differences.Length)];
            means[k] = (double)sum / differences.Length;
        }
        Array.Sort(means);
        return (means[(int)Math.Floor(0.025 * (Resamples - 1))], means[(int)Math.Ceiling(0.975 * (Resamples - 1))]);
    }
}
