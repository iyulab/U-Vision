using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>
/// 시나리오 v2 의 클래스 하나 — 시나리오가 내놓을 수 있는 판정 값과 그 값의 위험 등급.
/// <see cref="Settleable"/> 은 아래 단(system 1 · ML)이 확정해도 되는 값, <see cref="MustCatch"/> 는 놓치면 안 되어
/// 언제나 꼭대기(VLM)로 올라가는 값이다. 둘 다 아니면 확정은 꼭대기만 한다.
/// </summary>
public sealed record ScenarioClass
{
    [JsonPropertyName("id")] public required string Id { get; init; }

    /// <summary>
    /// 사람이 읽는 표시 이름(현장 말 — 한글 허용). id 는 학습 폴더 · 출력 enum · 라벨 키라 영숫자로 묶여 있으므로 화면 ·
    /// 프롬프트 · 내보내기는 이 이름을 쓰고 키는 id 그대로다. 비면 id 가 곧 이름이다.
    /// </summary>
    [JsonPropertyName("label")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Label { get; init; }

    /// <summary>
    /// 이 클래스가 무엇인지 설명하는 글(현장 말) — <c>classification</c> 시나리오에서 VLM 프롬프트가 <c>label</c> 과 함께 싣는다.
    /// 클래스에 선악이 없어 기준 이미지가 없어도 글만으로 시작할 수 있다. 다른 유형에서는 쓰지 않는다.
    /// </summary>
    [JsonPropertyName("description")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Description { get; init; }

    [JsonPropertyName("settleable")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Settleable { get; init; }

    [JsonPropertyName("must_catch")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool MustCatch { get; init; }

    /// <summary>
    /// 화면이 이 클래스를 알아보게 하는 식별 색 — <see cref="ScenarioVocabulary.ClassColors"/> 의 토큰 하나(자유 색값은 받지 않는다).
    /// 표시 전용이라 판정 · 기록 · 통계와 무관하고 판정 시점에 기록하지 않는다. 비면 화면이 클래스 순서대로 고른다.
    /// 빨강 · 노랑 · 초록은 상태(경보 · 주의 · 정상 · 검토 대기)가 쓰는 색이라 팔레트에 없다.
    /// </summary>
    [JsonPropertyName("color")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Color { get; init; }

    /// <summary>
    /// 이 클래스로 판정되면 운영 화면이 어떻게 반응하는가 — <see cref="ScenarioVocabulary.Alerts"/> 중 하나. 비면 <c>none</c>.
    /// <c>notice</c> 는 알리고 흐름을 잇고, <c>stop</c> 은 작업자가 확인할 때까지 다음 촬영을 막는다.
    /// 신뢰 축(<see cref="MustCatch"/> · <see cref="Settleable"/>)과 따로 둔다 — 경보는 운영 반응이고, 꼭 잡을 값은 라우터 ·
    /// 충돌 규칙 · 놓침 통계가 읽는 위험 등급이다. 판정 시점의 값이 결과 · 레코드 · 사건에 함께 남는다.
    /// </summary>
    [JsonPropertyName("alert")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Alert { get; init; }

    /// <summary>
    /// 판정된 클래스의 반응 — <c>none</c> 이거나 정하지 않았으면 null(결과 · 레코드에서 칸이 빠진다). id 비교는 대소문자를 무시한다.
    /// </summary>
    public static string? AlertOf(IEnumerable<ScenarioClass> classes, string? classId) =>
        classId is null
            ? null
            : classes.FirstOrDefault(c => string.Equals(c.Id, classId, StringComparison.OrdinalIgnoreCase))?.Alert switch
            {
                null or ScenarioVocabulary.AlertNone => null,
                var alert => alert,
            };

    /// <summary>
    /// 선별(<c>classification</c>)에서 클래스의 OK/NG 보기 — 클래스에 선악이 없으므로 <b>꼭 잡을 클래스면 NG</b>, 아니면 OK
    /// (잡아야 할 것이 없으면 늘 OK). id 비교는 대소문자를 무시한다. 판정원(VLM)과 파이프라인이 같은 규칙을 쓰는 한 곳이다.
    /// </summary>
    public static Verdict ViewOf(IEnumerable<ScenarioClass> classes, string classId) =>
        classes.Any(c => c.MustCatch && string.Equals(c.Id, classId, StringComparison.OrdinalIgnoreCase)) ? Verdict.NG : Verdict.OK;
}

/// <summary>
/// 판정 단 하나 — 라우터가 비용 순(배열 순서)으로 묻는다. 마지막 단이 꼭대기(답하면 확정)다.
/// </summary>
public sealed record ScenarioJudge
{
    /// <summary>단 이름 — <see cref="ScenarioVocabulary.Tiers"/> 중 하나.</summary>
    [JsonPropertyName("tier")] public required string Tier { get; init; }
}

/// <summary>관문 목표값 — 비면 기본값(<see cref="ScenarioTargets.Default"/>).</summary>
public sealed record ScenarioTargets
{
    /// <summary>p0 — 아래 단과 꼭대기의 일치 목표.</summary>
    [JsonPropertyName("agreement")] public double Agreement { get; init; }

    /// <summary>m — 꼭 잡을 값의 누락 상한.</summary>
    [JsonPropertyName("max_miss_rate")] public double MaxMissRate { get; init; }

    /// <summary>N — 관문을 한 번 판정할 사전 등록 표본 수.</summary>
    [JsonPropertyName("sample_size")] public int SampleSize { get; init; }

    /// <summary>시작값 — 일치 ≥ 0.95 · 누락 ≤ 2% · 표본 150. 시나리오가 덮어쓴다.</summary>
    public static readonly ScenarioTargets Default = new() { Agreement = 0.95, MaxMissRate = 0.02, SampleSize = 150 };
}

/// <summary>
/// 전용 ML 학습 데이터의 기준 — 비면 기본값(<see cref="Default"/>). 빌드 · 재빌드는 관리자가 하고, 이 값은 «빌드
/// 가능» · «재빌드 제안» 신호와 데이터셋 선정에만 쓴다.
/// </summary>
public sealed record ScenarioTraining
{
    /// <summary>클래스마다 있어야 할 사람 확정 라벨 수 — 두 클래스 이상(검사는 <c>OK</c> 포함)이 닿으면 첫 빌드가 가능하고, 못 닿은 클래스는 닿을 때까지 가르치지 않는다.</summary>
    [JsonPropertyName("min_per_class")] public int MinPerClass { get; init; }

    /// <summary>OK 표본 상한 — NG 쪽(불량 유형 전부) 건수의 몇 배까지 OK 를 넣는가. 희소한 NG 가 묻히지 않게.</summary>
    [JsonPropertyName("ok_ratio_cap")] public double OkRatioCap { get; init; }

    /// <summary>쓰는 모델의 데이터셋 이후 새로 확정된 라벨이 이만큼이면 재빌드를 제안한다.</summary>
    [JsonPropertyName("rebuild_min_new_labels")] public int RebuildMinNewLabels { get; init; }

    /// <summary>시작값 — 클래스당 30 · OK 는 NG 의 3배까지 · 새 라벨 30건이면 재빌드 제안. 시나리오가 덮어쓴다.</summary>
    public static readonly ScenarioTraining Default = new() { MinPerClass = 30, OkRatioCap = 3, RebuildMinNewLabels = 30 };
}

/// <summary>신뢰 생애의 단위와 목표 — HoneAI 어댑터 입력.</summary>
public sealed record ScenarioTrust
{
    /// <summary>조각 키 체계 — <see cref="ScenarioVocabulary.SliceKeys"/> 중 하나. 비면 시나리오 하나가 조각.</summary>
    [JsonPropertyName("slice_key")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? SliceKey { get; init; }

    [JsonPropertyName("targets")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ScenarioTargets? Targets { get; init; }

    [JsonPropertyName("training")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ScenarioTraining? Training { get; init; }

    /// <summary>
    /// 전용 모델의 판정 권한을 엔진이 시험 사진 성적만으로 한 단계씩 올리고 내린다(사람 승인 없이). 생략 · false 면 올리는 것은 사람이다.
    /// 놓치면 안 되는 클래스(<c>must_catch</c>)가 없는 선별(<c>classification</c>)에만 켤 수 있다.
    /// </summary>
    [JsonPropertyName("auto_release")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? AutoRelease { get; init; }
}

/// <summary>
/// 시나리오 v2 어휘 — 경계 입력은 이 목록으로 거부한다(변형하지 않는다). 어휘 전체가 아니라
/// <b>지금 지어진 것</b>만 받는다: 받는 값이 늘 때 이 목록이 함께 는다.
/// </summary>
public static class ScenarioVocabulary
{
    public const string Inspection = "inspection";
    public const string Verification = "verification";
    public const string Counting = "counting";

    /// <summary>
    /// 선별 · 식별 — 사진이 어느 <b>종류</b>인지 가린다(품번 · 품종 · 숫자 판독). 클래스는 값 중립이고 둘 이상이며 OK 가 없어도 된다.
    /// 결과는 v2 의 <c>class</c> 이고 v1 로는 부를 수 없다.
    /// </summary>
    public const string Classification = "classification";

    /// <summary>스트림 감시 — 판정(OK/NG)이 아니라 엣지 규칙이 내는 <b>사건</b>이 결과다. 항상 <c>trigger: stream</c>.</summary>
    public const string Monitoring = "monitoring";

    public const string Still = "still";
    public const string Stream = "stream";
    public const string MatchTier = "match";
    public const string MlTier = "ml";
    public const string MemoryTier = "memory";
    public const string VlmTier = "vlm";
    public const string DetectorTier = "detector";

    /// <summary>조각 = 시나리오 하나. 장부에 이미 쌓인 기록과 이어지도록 이름을 유지한다.</summary>
    public const string ScenarioSlice = "scenario-v1";

    public const string Ok = "OK";
    public const string Ng = "NG";
    public const string Match = "MATCH";
    public const string Mismatch = "MISMATCH";

    public static readonly IReadOnlySet<string> Types = new HashSet<string>(StringComparer.Ordinal) { Inspection, Verification, Counting, Monitoring, Classification };
    public static readonly IReadOnlySet<string> Triggers = new HashSet<string>(StringComparer.Ordinal) { Still, Stream };
    public static readonly IReadOnlySet<string> Tiers = new HashSet<string>(StringComparer.Ordinal) { MatchTier, MemoryTier, MlTier, VlmTier, DetectorTier };

    /// <summary>
    /// 시나리오 유형마다 쓸 수 있는 단 — 대조(<c>match</c>)는 기대값이 있는 확인에만, 전용 ML 분류기와 확정 사례 기억
    /// (<c>memory</c>)은 클래스가 이미지 자체로 정해지는 검사에만 뜻이 있다(확인의 일치/불일치는 기대 품번에 상대적이다).
    /// 계수는 검출기(<c>detector</c>) 한 단뿐이다 — VLM 은 세지 못한다.
    /// </summary>
    public static IReadOnlySet<string> TiersFor(string type) => type switch
    {
        Verification => VerificationTiers,
        Counting => CountingTiers,
        Monitoring => NoTiers, // 스트림 감시는 판정 라우터를 타지 않는다 — 사건은 엣지 규칙이 낸다
        Inspection or Classification => InspectionTiers, // 선별도 같은 세 단 — 기억(k-NN)은 클래스에 중립이다
        _ => InspectionTiers,
    };

    private static readonly IReadOnlySet<string> InspectionTiers = new HashSet<string>(StringComparer.Ordinal) { MemoryTier, MlTier, VlmTier };
    private static readonly IReadOnlySet<string> NoTiers = new HashSet<string>(StringComparer.Ordinal);
    private static readonly IReadOnlySet<string> CountingTiers = new HashSet<string>(StringComparer.Ordinal) { DetectorTier };
    private static readonly IReadOnlySet<string> VerificationTiers = new HashSet<string>(StringComparer.Ordinal) { MatchTier, VlmTier };
    public static readonly IReadOnlySet<string> SliceKeys = new HashSet<string>(StringComparer.Ordinal) { ScenarioSlice };

    public const string AlertNone = "none";
    public const string AlertNotice = "notice";
    public const string AlertStop = "stop";

    /// <summary>클래스별 반응(<c>classes[].alert</c>).</summary>
    public static readonly IReadOnlySet<string> Alerts = new HashSet<string>(StringComparer.Ordinal) { AlertNone, AlertNotice, AlertStop };

    /// <summary>
    /// 클래스 식별 색 토큰(<c>classes[].color</c>) — 범주색만. 빨강 · 노랑 · 초록 계열은 상태 색이라 넣지 않는다.
    /// 실제 색값은 화면이 밝은 · 어두운 테마별로 정한다(엔진은 이름만 안다).
    /// </summary>
    public static readonly IReadOnlySet<string> ClassColors = new HashSet<string>(StringComparer.Ordinal)
    {
        "blue", "teal", "violet", "pink", "indigo", "cyan", "brown", "slate",
    };

    // --- 스트림 감시 규칙 어휘 — 받는 값이 늘 때 이 목록이 처리 코드와 같은 커밋에서 함께 는다.

    public const string CountRule = "count";
    public const string AlarmRule = "alarm";

    /// <summary>규칙 종류.</summary>
    public static readonly IReadOnlySet<string> RuleKinds = new HashSet<string>(StringComparer.Ordinal) { CountRule, AlarmRule };

    public const string CountChanged = "count_changed";
    public const string AlarmRaised = "alarm_raised";
    public const string AlarmCleared = "alarm_cleared";
    public const string SourceState = "source_state";

    /// <summary>규칙 종류마다 낼 수 있는 사건. <see cref="SourceState"/> 는 규칙이 아니라 소스가 낸다(규칙 없이 <c>outputs</c> 에 쓴다).</summary>
    public static IReadOnlySet<string> EventsOf(string ruleKind) => ruleKind switch
    {
        CountRule => CountEvents,
        AlarmRule => AlarmEvents,
        _ => NoTiers,
    };

    private static readonly IReadOnlySet<string> CountEvents = new HashSet<string>(StringComparer.Ordinal) { CountChanged };
    private static readonly IReadOnlySet<string> AlarmEvents = new HashSet<string>(StringComparer.Ordinal) { AlarmRaised, AlarmCleared };

    /// <summary><c>outputs[].event</c> 로 쓸 수 있는 모든 사건.</summary>
    public static readonly IReadOnlySet<string> Events = new HashSet<string>(StringComparer.Ordinal) { CountChanged, AlarmRaised, AlarmCleared, SourceState };

    /// <summary>안정 구간을 안 줬을 때 개수가 이만큼의 프레임 동안 그대로여야 변화 사건이 된다.</summary>
    public const int DefaultStableFrames = 5;
}
