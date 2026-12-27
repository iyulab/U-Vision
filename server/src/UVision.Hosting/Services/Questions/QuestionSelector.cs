using System.Globalization;
using HoneAI;
using HoneAI.Learning;
using UVision.Api.Configuration;

namespace UVision.Api.Services.Questions;

/// <summary>
/// 아직 사람이 확정하지 않은 사진 하나 — 문제로 내보낼 수 있는 후보. <see cref="Uncertainty"/> 는 기억 단이 그 사진을 판정할 때
/// 얼마나 헷갈렸나(클수록 불확실)이고, 기억 단이 아무것도 남기지 않았으면 null. <see cref="PatchScore"/> 는 판정 때 장부에 남은
/// 패치 이상 점수(켜져 있었을 때만) — 패치 판정자가 있으면 불확실도는 이 점수와 문턱의 거리로 다시 잡는다(<see cref="QuestionSignals"/>).
/// <see cref="PredictedClass"/> 는 판정 때 실제로 쓴 결정의 클래스(장부 <c>operative:class</c>), <see cref="Abstained"/> 는 판정원이 기권해 결정이 없다 —
/// 선별 시나리오가 «○○가 맞나요?» 를 물을 수 있는지(결정된 클래스가 있는가)를 가른다.
/// </summary>
/// <see cref="MemoryDistance"/> · <see cref="MemorySplit"/> 는 기억 단이 남긴 날것 — 최근접 확정 사례까지의 코사인 거리와, k 이웃의 클래스가 갈렸는가.
/// 선별은 이 거리를 클래스마다 다른 문턱에 견준다(<see cref="ClassMemoryUncertainty"/>).
public sealed record QuestionCandidate(
    string ImageId, string Date, double? Uncertainty, double? PatchScore = null, string? PredictedClass = null, bool Abstained = false,
    double? MemoryDistance = null, bool MemorySplit = false, string? GroupId = null)
{
    /// <summary>시험 몫을 가르는 열쇠 — 묶음이 있으면 묶음, 없으면 사진.</summary>
    public string ExamKey => GroupId ?? ImageId;
}

/// <summary>
/// 고른 후보와 그 이유. <see cref="Score"/> 는 불확실도(확률이 아니다) — 무작위로 골랐으면 null.
/// <see cref="PoolSize"/> · <see cref="RandomFloor"/> 는 고르던 순간의 사실이다 — 후보 수와 무작위로 낼 몫(무작위 규칙이면 null). 무작위로 고른
/// 사진이 그 걸음에서 뽑힐 확률(<c>RandomFloor / PoolSize</c>, 콜드스타트 · 무작위 규칙은 <c>1 / PoolSize</c>)을 나중에 다시 만들 수 있게 남긴다.
/// 후보 수에는 아직 라벨 확인을 하지 않은 사진이 섞여 있을 수 있어(고른 뒤 라벨이 있으면 빼고 다시 고른다) 확률의 근사다.
/// </summary>
public sealed record QuestionPick(
    QuestionCandidate Candidate, string Reason, double? Score, int PoolSize = 0, double? RandomFloor = null);

/// <summary>학습용 출제 정책. <see cref="RandomFloor"/> 는 걸음 중 무작위로 낼 몫(0 ~ 1).</summary>
public sealed record QuestionPolicy(double RandomFloor);

/// <summary>출제 이유 — 문제 레코드에 남는다.</summary>
public static class QuestionReason
{
    /// <summary>기억 단이 가장 헷갈린 사진.</summary>
    public const string Uncertain = "uncertain";

    /// <summary>무작위 바닥 — 불확실한 것만 내면 풀이가 어려운 사진에 몰리므로 대표 표본을 섞는다.</summary>
    public const string RandomFloor = "random_floor";

    /// <summary>기억 단의 신호가 아직 없어(라벨이 모자람 · 기억 꺼짐) 무작위로 시작한다.</summary>
    public const string ColdStart = "cold_start";

    /// <summary>무작위 규칙(기본) — 모든 후보에서 균등하게 고른다.</summary>
    public const string Random = "random";

    /// <summary>판정원이 기권해 결정된 클래스가 없는 사진 — 어려운 사진이라 먼저 묻는다(선별). 어려운 쪽에 치우친 표본이다.</summary>
    public const string Abstained = "abstained";

    /// <summary>시험 몫의 사진에서 무작위로 골랐다 — 답은 학습에 쓰지 않고 모델을 겨루는 시험지가 된다. 보이는 응답은 이 값을 가린다.</summary>
    public const string Exam = "exam";

    /// <summary>정답을 아는 기준 이미지를 심었다 — 풀이자의 정답률을 재는 문제. 풀이자에게 보이는 응답은 이 값을 <see cref="Random"/> 으로 가린다.</summary>
    public const string Plant = "plant";
}

/// <summary>
/// 학습용 흐름의 출제 — 순수 함수. 후보 중 다음에 물을 사진 하나를 고른다. 규칙은 «기억 단이 가장 헷갈리는 사진»이고,
/// 걸음마다 <see cref="QuestionPolicy.RandomFloor"/> 의 확률로 대신 무작위 사진을 낸다. 기억 단의 신호가 있는 후보가 하나도
/// 없으면(콜드스타트) 무작위다. 어느 후보를 제외할지(이미 라벨이 있거나 최근에 물은 것)는 부르는 쪽이 정해 후보를 넘긴다.
/// </summary>
public static class QuestionSelector
{
    public static QuestionPick? Pick(IReadOnlyList<QuestionCandidate> candidates, QuestionPolicy policy, Random rng)
    {
        if (candidates.Count == 0)
            return null;

        var scored = candidates.Where(c => c.Uncertainty is not null).ToList();
        if (scored.Count == 0)
            return new(candidates[rng.Next(candidates.Count)], QuestionReason.ColdStart, null, candidates.Count, policy.RandomFloor);

        if (policy.RandomFloor > 0 && rng.NextDouble() < policy.RandomFloor)
            return new(candidates[rng.Next(candidates.Count)], QuestionReason.RandomFloor, null, candidates.Count, policy.RandomFloor);

        // 동률이면 먼저 온 것(입력 순서) — 같은 입력은 같은 답을 낸다.
        var top = scored.MaxBy(c => c.Uncertainty!.Value)!;
        return new(top, QuestionReason.Uncertain, top.Uncertainty, candidates.Count, policy.RandomFloor);
    }

    /// <summary>
    /// 선별의 출제 — 기권한 사진을 먼저(어려운 사진), 그 밖은 불확실 규칙(<paramref name="uncertain"/>)이면 예측 클래스의 문턱에
    /// 견준 불확실도로, 아니면 무작위. 불확실 규칙에서 <b>신호 없는 후보</b>(문턱이 아직 없는 클래스 · 기억 거리 없음)는 풀에서 차지하는 몫만큼
    /// 콜드스타트(대표 표본)로 균등하게 낸다 — 신호 있는 후보만 순위로 내면 문턱이 없는 클래스(대개 드문 클래스)는 무작위 바닥으로만 나가
    /// 대표 답이 모이지 않고 끝내 문턱을 갖지 못한다. 그 사진 하나가 뽑힐 확률은 <c>1 / PoolSize</c> 다(콜드스타트의 기록과 같다).
    /// </summary>
    public static QuestionPick PickClassification(IReadOnlyList<QuestionCandidate> pool, QuestionPolicy? uncertain, Random rng)
    {
        var abstained = pool.Where(c => c.Abstained).ToList();
        if (abstained.Count > 0)
            return new(abstained[rng.Next(abstained.Count)], QuestionReason.Abstained, null, abstained.Count);
        if (uncertain is null)
            return new(pool[rng.Next(pool.Count)], QuestionReason.Random, null, pool.Count);
        var unscored = pool.Where(c => c.Uncertainty is null).ToList();
        if (unscored.Count > 0 && unscored.Count < pool.Count && rng.NextDouble() < (double)unscored.Count / pool.Count)
            return new(unscored[rng.Next(unscored.Count)], QuestionReason.ColdStart, null, pool.Count, uncertain.RandomFloor);
        return Pick(pool, uncertain, rng)!;
    }
}

/// <summary>
/// 시험 몫 — 어느 사진을 학습용으로 묻지 않고 시험지로 남기는가. 묻기 <b>전에</b> 묶음 열쇠(없으면 사진 id)의 해시로 정한다(HoneAI <see cref="LabelSplit"/>):
/// 낼 때마다 추첨하면 학습용 출제가 헷갈리는 사진을 먼저 가져가 시험지에 쉬운 사진만 남는다.
/// </summary>
public static class ExamPhotos
{
    // 바꾸면 모든 사진의 몫이 다시 갈린다 — 이미 배운 사진이 시험 몫이 될 수 있어 바꾸지 않는다.
    private const string Salt = "u-vision-exam";

    /// <summary>학습기가 켜져 있을 때만 뗀다 — 겨룰 모델이 없으면 라벨을 떼어 둘 까닭이 없다.</summary>
    public static double ShareOf(QuestionsOptions options, Training.IModelTrainer? trainer) => trainer?.IsEnabled == true ? options.ExamShare : 0;

    public static bool Holds(string scenarioId, string key, double share) =>
        share > 0 && new LabelSplit { EvaluationShare = share, Salt = Salt }.Assign(key, scenarioId).Share == LabelShare.Evaluation;
}

/// <summary>
/// 패치 판정자의 문턱 τ — 순수 함수. 문턱은 <b>대표 표본</b>(출제 이유가 무작위인 문제)에서 정상으로 답한 사진의 패치 점수로만 잡는다.
/// 불확실한 항목으로 모은 라벨은 어려운 정상이 몰려 문턱을 끌어올리므로 쓰지 않는다.
/// </summary>
public static class QuestionThreshold
{
    /// <summary>문턱을 잡는 데 필요한 대표 정상 라벨의 최소 수 — 이보다 적으면 문턱이 없고 출제는 무작위로 시작한다.</summary>
    public const int MinSamples = 10;

    /// <summary>문턱 = 대표 정상 점수의 이 백분위(0 ~ 1) — 정상의 95 % 를 정상쪽에 두는 합격선.</summary>
    public const double Percentile = 0.95;

    /// <summary>대표 표본으로 보는 출제 이유 — 후보 전체에서 균등하게(무작위 규칙 · 바닥 · 콜드스타트) 고른 것과 시험 몫에서 고른 것.</summary>
    public static bool IsRepresentative(string reason) =>
        reason is QuestionReason.Random or QuestionReason.RandomFloor or QuestionReason.ColdStart or QuestionReason.Exam;

    /// <summary>선형 보간 백분위. 점수가 <see cref="MinSamples"/> 미만이면 null.</summary>
    public static double? Calibrate(IReadOnlyCollection<double> representativeOkScores)
    {
        if (representativeOkScores.Count < MinSamples)
            return null;
        var sorted = representativeOkScores.Order().ToArray();
        var rank = Percentile * (sorted.Length - 1);
        var lo = (int)Math.Floor(rank);
        var hi = (int)Math.Ceiling(rank);
        return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
    }
}

/// <summary>
/// 선별의 불확실도 — 순수 함수. 기억 단의 최근접 거리를 <b>예측 클래스의 문턱</b>에 견준다: 클래스마다 사례가 모이는 넓이가 달라
/// 거리 하나를 모든 클래스에 같은 잣대로 쓰면 넓게 퍼진 클래스만 «헷갈린다» 로 뽑힌다. 클래스 c 의 문턱 τ_c 는 대표 표본(무작위로 낸 문제)에서
/// 사람이 c 로 답한 사진들의 최근접 거리 95 백분위(<see cref="QuestionThreshold.Calibrate"/>, 10장 이상) — 검사의 «대표 OK 로 τ» 를 선언 클래스마다
/// 한 것이다. 불확실도 = d / τ_c(1 이면 그 클래스의 대표 사진 95 % 보다 멀다), 이웃이 갈렸으면 1 을 더한다.
/// 문턱이 없는 클래스의 후보는 신호 없음(null) — 무작위 바닥으로만 나간다.
/// </summary>
public static class ClassMemoryUncertainty
{
    /// <summary>대표 표본으로 답한 (클래스, 그 사진의 기억 거리)에서 클래스별 문턱 — 표본이 모자란 클래스는 키가 없다. 클래스 id 는 대소문자 무시.</summary>
    public static IReadOnlyDictionary<string, double> Thresholds(IEnumerable<(string Class, double Distance)> representative)
    {
        var thresholds = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        foreach (var g in representative.GroupBy(r => r.Class, StringComparer.OrdinalIgnoreCase))
            if (QuestionThreshold.Calibrate(g.Select(r => r.Distance).ToList()) is { } tau)
                thresholds[g.Key] = tau;
        return thresholds;
    }

    /// <summary>후보 하나의 불확실도 — 예측 클래스 · 기억 거리 · 그 클래스의 문턱이 다 있어야 한다(아니면 null). 문턱이 0 이면 거리 그대로.</summary>
    public static double? Of(QuestionCandidate c, IReadOnlyDictionary<string, double> thresholds)
    {
        if (c.PredictedClass is not { } cls || c.MemoryDistance is not { } d || !thresholds.TryGetValue(cls, out var tau))
            return null;
        var normalized = tau > 0 ? d / tau : d;
        return c.MemorySplit ? 1.0 + normalized : normalized;
    }
}

/// <summary>결정 장부의 기억 annotation 에서 불확실도를 뽑는다 — 순수 함수.</summary>
public static class QuestionSignals
{
    /// <summary>판정 때 장부에 남은 기억 단의 최근접 거리(날것). 남기지 않았으면 null.</summary>
    public static double? MemoryDistanceFromAnnotations(IReadOnlyDictionary<string, string>? annotations) =>
        annotations is not null
        && annotations.TryGetValue("memory:nearest_distance", out var raw)
        && double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var distance)
        && double.IsFinite(distance)
            ? distance
            : null;

    /// <summary>판정 때 장부에 남은 패치 이상 점수. 패치 모드가 꺼져 있었거나 점수가 없으면 null.</summary>
    public static double? PatchScoreFromAnnotations(IReadOnlyDictionary<string, string>? annotations) =>
        annotations is not null
        && annotations.TryGetValue("memory:patch_score", out var raw)
        && double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var score)
        && double.IsFinite(score)
            ? score
            : null;

    /// <summary>
    /// 패치 점수가 문턱에 가까울수록 크다(문턱에서 1, 멀어질수록 0 으로) — 순위용 값이지 확률이 아니다. 정상 / 불량 어느 쪽인지
    /// 판정자가 가장 헷갈리는 사진이 높게 나온다.
    /// </summary>
    public static double UncertaintyFromPatchScore(double score, double threshold) =>
        1.0 / (1.0 + Math.Abs(score - threshold));

    /// <summary>
    /// 이웃이 갈렸으면(최근접 거리는 남았는데 모인 클래스가 없다) 1 + 최근접 거리, 아니면 최근접 거리(멀수록 낯설다).
    /// 기억 단이 거리를 남기지 않았으면(기억 꺼짐 · 이웃 부족 · 임베딩 실패) null.
    /// </summary>
    public static double? UncertaintyFromAnnotations(IReadOnlyDictionary<string, string>? annotations)
    {
        if (annotations is null
            || !annotations.TryGetValue("memory:nearest_distance", out var raw)
            || !double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var distance))
            return null;
        return annotations.ContainsKey("memory:agreed_class") ? distance : 1.0 + distance;
    }
}
