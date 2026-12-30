using System.Text.Json.Serialization;
using HoneAI;

namespace UVision.Api.Models;

/// <summary>
/// 결과 v2 — <c>POST {ApiBasePath}/v2/inspect</c> 의 응답. 판정 값을 시나리오의 클래스 id 로, 누가 확정했는지와
/// 판정 라우터가 단마다 무엇을 했는지를 함께 돌려준다. v1 <c>/inspect</c> 응답은 이 결과의 OK/NG 보기다.
/// 판정할 수 없으면(<see cref="DetectionUnavailable"/>) 클래스 · 확정자 없이 사유와 경로만 온다(HTTP 503) — 사진은 남아 다시 판정된다.
/// 판정원이 기권하면(<see cref="Abstained"/>) 클래스 · 확정자 없이 기록과 사유가 온다(HTTP 200 — 사람 확인 대기).
/// </summary>
public sealed record InspectResultV2
{
    /// <summary>판정 식별자 — 그 레코드의 <c>image_id</c>. 판정 불가여도 사진과 레코드는 남는다.</summary>
    [JsonPropertyName("decision_id")] public required string DecisionId { get; init; }

    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    [JsonPropertyName("timestamp")] public required string Timestamp { get; init; }

    /// <summary>확정한 클래스 id(<c>OK</c> · <c>NG</c> · …).</summary>
    [JsonPropertyName("class")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Class { get; init; }

    /// <summary>
    /// 판정된 클래스의 반응(<c>notice</c> · <c>stop</c>) — 시나리오가 그 클래스에 반응을 정했을 때만, <b>판정 시점의 값</b>이다(나중에
    /// 시나리오 설정을 바꿔도 지난 기록의 반응은 그대로). <c>verdict</c> 의 뜻과 무관하다 — 받는 쪽은 클래스와 이 값으로 거른다.
    /// </summary>
    [JsonPropertyName("alert")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Alert { get; init; }

    /// <summary>
    /// 확정한 클래스의 OK/NG 보기 — <b>선별(<c>classification</c>) 결과에서만</b> 있다: 꼭 잡을 클래스(<c>must_catch</c>)면 <c>NG</c>,
    /// 아니면 <c>OK</c>(꼭 잡을 클래스가 없으면 늘 <c>OK</c>). 선별은 클래스 이름으로 선악을 가릴 수 없어(<c>OK</c> 가 없어도 된다) 받는 쪽이
    /// 이름 규칙으로 되풀이할 수 없다 — 이 값이 저장 레코드의 <c>verdict</c> 와 같은 정의의 정본이다. 다른 유형은 생략한다(그쪽은 이름 규칙이 맞다).
    /// 판정원이 기권한 결과(<see cref="Abstained"/>)에도 실린다 — 클래스가 없어 이름 규칙을 쓸 수 없으니 fail-closed 보기 <c>NG</c> 를 서버가 싣는다.
    /// </summary>
    [JsonPropertyName("verdict")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public Verdict? Verdict { get; init; }

    /// <summary>실제로 판정을 낸 단.</summary>
    [JsonPropertyName("settled_by")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public SettledBy? SettledBy { get; init; }

    [JsonPropertyName("confidence")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? Confidence { get; init; }

    /// <summary>VLM 소견 — VLM 이 판정을 냈을 때만.</summary>
    [JsonPropertyName("findings")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Findings { get; init; }

    /// <summary>사람 검토가 필요한 건(판정원 불일치 · 낮은 신뢰도) — 판정원이 둘일 때만.</summary>
    [JsonPropertyName("requires_review")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? RequiresReview { get; init; }

    /// <summary>전용 ML 의 답(라벨 · 신뢰도) — ML 단을 물었을 때만. 확정한 단이 아니어도 싣는다(검토 띠가 «ML 은 무엇이라 했나» 를 보인다).</summary>
    [JsonPropertyName("ml")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public MlResult? Ml { get; init; }

    /// <summary>VLM 과 ML 의 답이 같은가 — 두 판정원이 다 답했을 때만.</summary>
    [JsonPropertyName("agreement")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? Agreement { get; init; }

    /// <summary>판정 불가(<see cref="DetectionUnavailable"/>)인데 ML 은 답했을 때의 참고 의견 — 판정이 아니다(사람 확인 보조).</summary>
    [JsonPropertyName("ml_hint")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public MlResult? MlHint { get; init; }

    /// <summary>운영 자세 — 확인 전까지 다음 캡처를 막아야 할 때만 <c>review_block</c>.</summary>
    [JsonPropertyName("posture")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Posture { get; init; }

    /// <summary>
    /// 확정된 클래스와 다른 must-catch 답을 낸 아래 단(예: 장치가 읽은 코드가 기대 품번과 다름) — 있으면 판정은 검토 대기다.
    /// </summary>
    [JsonPropertyName("contested_by")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<ContestedBy>? ContestedBy { get; init; }

    /// <summary>
    /// 판정 라우터의 단별 경로(비용 순). 신뢰 정책이 생기기 전에는 라우터가 관찰만 하므로, 아래 단은 답해도
    /// <c>shadowed</c>(또는 꼭 잡을 값이면 <c>escalated</c>)이고 꼭대기가 <c>settled</c> 다.
    /// </summary>
    [JsonPropertyName("path")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PathStepV2>? Path { get; init; }

    /// <summary>계수 시나리오의 판정 근거(센 개수 · 상자) — 계수가 아니면 생략한다.</summary>
    [JsonPropertyName("count")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public CountInfo? Count { get; init; }

    [JsonPropertyName("detection_unavailable")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool DetectionUnavailable { get; init; }

    /// <summary>판정 불가 사유(<see cref="DetectionUnavailable"/> 일 때), 또는 기권 사유(<see cref="Abstained"/> 일 때).</summary>
    [JsonPropertyName("reason")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Reason { get; init; }

    /// <summary>
    /// 판정원이 기권했다(«모름» · 선언 밖 답) — 판정은 없고(<c>class</c> · <c>settled_by</c> 없음) 레코드가 남아 사람 확인을 기다린다
    /// (HTTP 200, <c>decision_id</c> = 레코드 id, <c>verdict</c> = fail-closed 보기 <c>NG</c>, <c>requires_review</c> · <c>review_block</c>).
    /// 판정원 호출 실패(<see cref="DetectionUnavailable"/>, 503 · 다시 판정할 레코드)와 다르다. 기권이 아니면 생략.
    /// </summary>
    [JsonPropertyName("abstained")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? Abstained { get; init; }

    // 캡처 출처 — 요청이 보냈을 때만. 이 결과를 그대로 싣는 판정 사건(웹훅)의 받는 쪽이 «어느 장치가 언제 찍었나»를 안다.

    [JsonPropertyName("device_id")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? DeviceId { get; init; }

    [JsonPropertyName("device_label")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? DeviceLabel { get; init; }

    /// <summary>장치 캡처 시각(UTC) — <c>timestamp</c> 는 서버가 받은 시각.</summary>
    [JsonPropertyName("captured_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? CapturedAt { get; init; }

    /// <summary>캡처 출처 — 시험 데이터셋에서 넣은 판정이면 <c>dataset</c>(<see cref="CaptureOrigin"/>). 현장 촬영이면 생략.</summary>
    [JsonPropertyName("origin")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Origin { get; init; }

    /// <summary>출처 안의 표본 식별 — 요청이 보냈을 때만.</summary>
    [JsonPropertyName("origin_ref")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? OriginRef { get; init; }

    /// <summary>같은 물건을 찍은 사진들의 묶음 열쇠 — 요청이 보냈을 때만.</summary>
    [JsonPropertyName("group_id")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? GroupId { get; init; }

    /// <summary>
    /// 판정 기준에 없지만 정상이 아닌 것으로 본 것(판정은 OK 그대로, <c>requires_review</c> 로 사람 확인을 기다린다). 묻도록 설정한
    /// 검사(<c>UVision:Vlm:ReportUnlisted</c>)에서 보였을 때만 — 없으면 칸이 없다.
    /// </summary>
    [JsonPropertyName("unlisted_anomaly")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? UnlistedAnomaly { get; init; }

    /// <summary>나중에 판정한 시각 — 판정하지 못하고 남아 있던 캡처를 판정한 결과에만(<c>timestamp</c> 는 받은 시각).</summary>
    [JsonPropertyName("judged_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? JudgedAt { get; init; }

    /// <summary>
    /// 전용 모델이 판정한 결과에서 VLM 은 무엇이라 했나 — 클래스 · 자기평가 · 이유. 판정은 전용 모델의 것이고 전용 모델은 이유를 말하지 못하므로,
    /// 사람이 확인할 때 볼 말은 이것뿐이다. VLM 이 판정했거나(위 칸들이 곧 그 답) 답하지 못했으면 생략.
    /// </summary>
    [JsonPropertyName("vlm")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public VlmOpinion? Vlm { get; init; }

    /// <summary>
    /// 교차 확인이 빠졌다 — 함께 물었지만 답하지 못한 판정원(<c>vlm</c> · <c>ml</c>, 연결 실패 · 시간 초과). 판정은 남은 하나의 것이다.
    /// 둘 다 답했거나 처음부터 하나만 묻는 검사면 생략.
    /// </summary>
    [JsonPropertyName("unanswered")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Unanswered { get; init; }
}

/// <summary>
/// 요청 맥락 — 시나리오가 아니라 요청마다 달라지는 판정 입력. 오투입 확인(<c>verification</c>)은 기대 품번과,
/// 있으면 촬영 장치(태블릿 · 엣지)가 바코드 · 각인에서 읽은 코드를 함께 보낸다. 서버는 픽셀에서 코드를 다시 읽지 않는다.
/// </summary>
public sealed record InspectionContext
{
    /// <summary>요청 필드 하나의 최대 길이.</summary>
    public const int MaxLength = 128;

    /// <summary>작업지시가 기대하는 품번.</summary>
    public string? ExpectedPart { get; init; }

    /// <summary>장치가 읽은 코드(없으면 대조 단이 기권한다).</summary>
    public string? ObservedCode { get; init; }

    /// <summary>
    /// 경계 검증 — 품번 · 코드에 쓰는 문자(글자 · 숫자 · 공백 · <c>- _ . / # ( ) : +</c>)만 받고 나머지는 거부한다
    /// (변형하지 않는다). 기대 품번은 VLM 프롬프트에 들어가므로 문장 부호 · 줄바꿈으로 지시를 끼워 넣지 못하게 좁힌다.
    /// 위반이면 사유, 아니면 null.
    /// </summary>
    public static string? Validate(string? value, string field) =>
        value is null ? null
        : value.Length > MaxLength ? $"{field} 는 {MaxLength}자 이하"
        : !Allowed.IsMatch(value) ? $"{field} 에 허용하지 않는 문자(글자 · 숫자 · 공백 · - _ . / # ( ) : + 만)"
        : null;

    private static readonly System.Text.RegularExpressions.Regex Allowed =
        new(@"^[\p{L}\p{N} ._/#():+-]*\z", System.Text.RegularExpressions.RegexOptions.Compiled); // \z — $ 는 끝 줄바꿈 앞에서도 맞는다
}

/// <summary>판정을 낸 단 — <c>tier</c> 는 시나리오 judges 의 이름, <c>kind</c> 는 판정자 종류.</summary>
public sealed record SettledBy
{
    [JsonPropertyName("tier")] public required string Tier { get; init; }

    [JsonPropertyName("kind")] public required string Kind { get; init; }
}

/// <summary>확정에 맞선 아래 단의 답 — <c>tier</c> 는 시나리오 judges 의 이름, <c>class</c> 는 그 단이 낸 must-catch 클래스.</summary>
public sealed record ContestedBy
{
    [JsonPropertyName("tier")] public required string Tier { get; init; }

    [JsonPropertyName("class")] public required string Class { get; init; }
}

/// <summary>라우터 경로 한 단 — <c>settled</c> · <c>shadowed</c> · <c>escalated</c> · <c>abstained</c>.</summary>
public sealed record PathStepV2
{
    [JsonPropertyName("tier")] public required string Tier { get; init; }

    [JsonPropertyName("outcome")] public required string Outcome { get; init; }

    /// <summary>HoneAI 경로 → wire 어휘(소문자). enum 이름을 그대로 내보내지 않아 라이브러리 이름 변경이 wire 를 흔들지 않는다.</summary>
    public static IReadOnlyList<PathStepV2>? From(PredictionProvenance? provenance) =>
        provenance?.Path?.Select(s => new PathStepV2
        {
            Tier = s.TierId,
            Outcome = OutcomeName(s.Outcome),
        }).ToList();

    /// <summary>경로 단의 결과 어휘(소문자) — 결과 v2 와 판정 근거 보기가 같은 이름을 쓴다.</summary>
    internal static string OutcomeName(StepOutcome outcome) => outcome switch
    {
        StepOutcome.Settled => "settled",
        StepOutcome.Shadowed => "shadowed",
        StepOutcome.Escalated => "escalated",
        StepOutcome.Abstained => "abstained",
        var other => other.ToString().ToLowerInvariant(),
    };
}
