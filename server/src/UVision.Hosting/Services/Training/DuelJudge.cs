using UVision.Api.Models;

namespace UVision.Api.Services.Training;

/// <summary>
/// 겨루기의 판결(순수) — 같은 사진끼리 짝지은 비열등 검정. 규칙은 HoneAI <c>EvidencePromotionGate</c> 와 같고(최소 장수 · 오답률 차이의 95% 구간
/// 위 끝 · 놓치면 안 되는 클래스의 재현율 — 관문은 그 클래스들을 묶어 보고 여기서는 클래스마다 본다), 구간은 MLoop 의 짝 비교와 같은 부트스트랩이다(같은 답이면 같은 구간이 나온다).
/// <para>
/// TODO(upstream: MLoop <c>POST /evaluate</c> 는 이미지 분류를 짝지어 견주지 않는다(<c>notPaired</c>)) — 되면 구간 계산을 걷고 HoneAI
/// 관문을 쓴다(쓰는 판은 <c>BaselineExperimentId</c> 로 적는다). 낱장 답은 화면이 쓰므로 그때도 엔진이 묻는다.
/// </para>
/// </summary>
public static class DuelJudge
{
    private const int Resamples = 2_000;
    private const int Seed = 20261021; // MLoop 의 짝 비교와 같은 씨앗

    public static IReadOnlyList<DuelRule> Judge(
        IReadOnlyList<DuelItem> items, IReadOnlyList<string> mustCatch, int minPhotos, double margin, IReadOnlyList<string>? championTaught = null)
    {
        var rules = new List<DuelRule>
        {
            new() { Rule = "photos", Passed = items.Count >= minPhotos, Value = items.Count, Limit = minPhotos },
        };
        if (items.Count > 0)
        {
            var (low, high) = Interval([.. items.GroupBy(i => i.GroupId ?? i.ImageId, StringComparer.Ordinal)
                .Select(g => (g.Sum(i => Loss(i.Candidate, i.Truth) - Loss(i.Champion, i.Truth)), g.Count()))]);
            rules.Add(new() { Rule = "error_margin", Passed = high <= margin, Value = high, Limit = margin, Low = low });
        }
        // 쓰는 판이 배우지 않은 클래스는 견줄 상대가 없다 — 그 클래스는 지금도 VLM 이 맡고 있다.
        foreach (var id in mustCatch.Where(id => ModelClasses.Knows(championTaught, id)))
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

    /// <summary>묶음을 다시 뽑아 평균 차이의 95% 구간을 낸다 — 같은 물건의 사진 둘은 독립한 증거 둘이 아니다. 묶음이 없으면 사진 하나가 한 묶음이다.</summary>
    private static (double Low, double High) Interval((int Difference, int Photos)[] groups)
    {
        var random = new Random(Seed);
        var means = new double[Resamples];
        for (var k = 0; k < Resamples; k++)
        {
            int sum = 0, photos = 0;
            for (var j = 0; j < groups.Length; j++)
            {
                var (difference, count) = groups[random.Next(groups.Length)];
                sum += difference;
                photos += count;
            }
            means[k] = (double)sum / photos;
        }
        Array.Sort(means);
        return (means[(int)Math.Floor(0.025 * (Resamples - 1))], means[(int)Math.Ceiling(0.975 * (Resamples - 1))]);
    }
}
