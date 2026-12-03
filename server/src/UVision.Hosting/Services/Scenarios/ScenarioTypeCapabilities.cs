using UVision.Api.Models;

namespace UVision.Api.Services.Scenarios;

/// <summary>
/// 시나리오 유형이 한 곳에서 선언하는 능력 묶음. 유형을 아는 분기가 호출처마다 <c>Type == …</c> 로 흩어지면 새 유형을 들일 때
/// 빠뜨린 곳이 조용히 이전 유형처럼 동작한다 — 여기 한 줄을 더하는 것이 새 유형의 «무엇을 하고 무엇을 하지 않는가» 의 전부여야 한다.
/// 이 표는 지금 동작을 그대로 옮긴 것이다(<c>ScenarioTypeCapabilitiesTests</c> 가 유형마다 고정한다).
/// </summary>
public sealed record ScenarioTypeCapabilities
{
    public required string Type { get; init; }

    /// <summary>
    /// 사진 한 장을 판정하는가 — 기준 이미지 · 데이터셋 · 학습 · 권한 사다리 · 모델 버전이 쌓이는 표면. 스트림 감시는 아니다
    /// (사건은 엣지 규칙이 내고, 판정 라우터를 타지 않는다).
    /// </summary>
    public required bool TakesPhotos { get; init; }

    /// <summary>
    /// 사람 라벨로 분류 모델을 학습하지 않는 이유 — null 이면 학습한다. 학습한 모델을 물을 판정 단(ML)이 이 유형에 없으면
    /// 학습하지 않는다(시험이 «학습한다 ⇒ ML 단이 있다» 를 고정한다) — 데이터셋 · 학습 거절과 콘솔이 같은 문장을 쓴다.
    /// </summary>
    public required string? NotTrainableBecause { get; init; }

    /// <summary>사람 라벨로 분류 모델을 학습하는가.</summary>
    public bool Trainable => NotTrainableBecause is null;

    /// <summary>전용 ML 이 판정 단에 들 수 있는가 — 권한 사다리에서 ML 이 판정 권한을 받을 수 있는 유형(격상의 전제).</summary>
    public bool MlCanJudge => Tiers.Contains(ScenarioVocabulary.MlTier);

    /// <summary>판정 단의 꼭대기 — 아래 단이 모두 기권해도 답할 단. 라우터를 타지 않는 유형은 없다.</summary>
    public required string? TopTier { get; init; }

    /// <summary>확정 사례 기억(k-NN) 단 · 전용 ML 단이 뜻을 갖는가 — 클래스가 이미지 자체로 정해지는 유형만.</summary>
    public required bool ImageDecidedClasses { get; init; }

    /// <summary>클래스 설명(<c>classes[].description</c>)을 프롬프트에 싣는가 — VLM 이 클래스를 고르는 유형만.</summary>
    public required bool DescribesClasses { get; init; }

    /// <summary>호출이 기대 품번을 함께 보내야 하는가(오투입 확인).</summary>
    public required bool NeedsExpectedPart { get; init; }

    /// <summary>결과가 OK/NG 로 접히지 않아 v1 <c>/inspect</c> 로 부를 수 없는가(선별).</summary>
    public required bool V2Only { get; init; }

    /// <summary>
    /// 검출기가 판정하는가(계수) — VLM 은 세지 못하므로 재판정 · 오라클 소견을 지원하지 않는다. 판정 라우터를 타지 않는 유형은
    /// 해당 없음이다(재판정 · 오라클이 읽을 기록이 없다).
    /// </summary>
    public bool JudgedByDetector => TopTier == ScenarioVocabulary.DetectorTier;

    /// <summary>이 유형이 쓸 수 있는 판정 단 — 어휘의 정본(<see cref="ScenarioVocabulary.TiersFor"/>).</summary>
    public IReadOnlySet<string> Tiers => ScenarioVocabulary.TiersFor(Type);
}

/// <summary>유형 → 능력. 알 수 없는 · 비어 있는 유형은 검사로 읽는다(<c>scenario.Type ?? inspection</c> 과 같다).</summary>
public static class ScenarioTypes
{
    public static ScenarioTypeCapabilities Of(string? type) => type switch
    {
        ScenarioVocabulary.Verification => Verification,
        ScenarioVocabulary.Counting => Counting,
        ScenarioVocabulary.Monitoring => Monitoring,
        ScenarioVocabulary.Classification => Classification,
        _ => Inspection,
    };

    private static readonly ScenarioTypeCapabilities Inspection = new()
    {
        Type = ScenarioVocabulary.Inspection,
        TakesPhotos = true, NotTrainableBecause = null,
        TopTier = ScenarioVocabulary.VlmTier, ImageDecidedClasses = true, DescribesClasses = true,
        NeedsExpectedPart = false, V2Only = false,
    };

    private static readonly ScenarioTypeCapabilities Classification = new()
    {
        Type = ScenarioVocabulary.Classification,
        TakesPhotos = true, NotTrainableBecause = null,
        TopTier = ScenarioVocabulary.VlmTier, ImageDecidedClasses = true, DescribesClasses = true,
        NeedsExpectedPart = false, V2Only = true,
    };

    private static readonly ScenarioTypeCapabilities Verification = new()
    {
        Type = ScenarioVocabulary.Verification,
        TakesPhotos = true,
        NotTrainableBecause = "오투입 확인 시나리오는 분류 학습을 하지 않는다(일치 · 불일치는 기대 품번에 상대적이라 사진만으로 배울 수 없고, 판정 단에 ML 이 없다)",
        TopTier = ScenarioVocabulary.VlmTier, ImageDecidedClasses = false, DescribesClasses = false,
        NeedsExpectedPart = true, V2Only = false,
    };

    private static readonly ScenarioTypeCapabilities Counting = new()
    {
        Type = ScenarioVocabulary.Counting,
        TakesPhotos = true,
        NotTrainableBecause = "계수 시나리오는 분류 학습을 하지 않는다(OK/NG 는 개수가 허용 범위 안이냐이지 사진의 불량이 아니고, 검출 학습은 사람이 확정한 상자 주석을 모으는 길이 없다)",
        TopTier = ScenarioVocabulary.DetectorTier, ImageDecidedClasses = false, DescribesClasses = false,
        NeedsExpectedPart = false, V2Only = false,
    };

    private static readonly ScenarioTypeCapabilities Monitoring = new()
    {
        Type = ScenarioVocabulary.Monitoring,
        TakesPhotos = false,
        NotTrainableBecause = "스트림 감시 시나리오는 사진을 판정하지 않아 학습하지 않는다",
        TopTier = null, ImageDecidedClasses = false, DescribesClasses = false,
        NeedsExpectedPart = false, V2Only = false,
    };

    /// <summary>선언된 모든 유형 — 어휘(<see cref="ScenarioVocabulary.Types"/>)와 같은 집합이어야 한다(시험이 고정한다).</summary>
    public static IEnumerable<ScenarioTypeCapabilities> All { get; } =
        [Inspection, Verification, Counting, Monitoring, Classification];
}
