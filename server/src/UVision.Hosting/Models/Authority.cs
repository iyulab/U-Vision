using System.Text.Json;
using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>
/// 권한 이양 사다리 단계(신뢰성 플라이휠 A1) — 서수 정렬(Shadow &lt; Advisory &lt; CoPrimary &lt; MlPrimary).
/// VLM→트리아지 / ML→판정 인수의 점진 이양. 기본(authority.json 없음) = Advisory(오늘 동작).
/// </summary>
[JsonConverter(typeof(AuthorityStageJsonConverter))]
public enum AuthorityStage
{
    /// <summary>ML 실행·메트릭 기록하되 응답에서 ml 생략(침묵 수집). VerdictSource=VLM.</summary>
    Shadow = 0,
    /// <summary>현재 기본 — ML 의견 표시, 불일치=비차단 밴드. VerdictSource=VLM.</summary>
    Advisory = 1,
    /// <summary>불일치=차단형 확인 게이트(ReviewBlock). VerdictSource=VLM.</summary>
    CoPrimary = 2,
    /// <summary>역할 스왑 — VerdictSource=ML, VLM=교차검증.</summary>
    MlPrimary = 3,
}

/// <summary>
/// AuthorityStage ↔ snake_case wire 변환(전용 converter — ambient JSON 정책 없는 아키텍처에 맞춰
/// DTO 자기서술). 알 수 없는/null 값은 Advisory(안전 기본)로 해석.
/// </summary>
public sealed class AuthorityStageJsonConverter : JsonConverter<AuthorityStage>
{
    public override AuthorityStage Read(ref Utf8JsonReader reader, Type t, JsonSerializerOptions o) =>
        Parse(reader.GetString());

    public override void Write(Utf8JsonWriter writer, AuthorityStage value, JsonSerializerOptions o) =>
        writer.WriteStringValue(ToWire(value));

    public static string ToWire(AuthorityStage s) => s switch
    {
        AuthorityStage.Shadow => "shadow",
        AuthorityStage.Advisory => "advisory",
        AuthorityStage.CoPrimary => "co_primary",
        AuthorityStage.MlPrimary => "ml_primary",
        _ => "advisory",
    };

    public static AuthorityStage Parse(string? wire) => wire switch
    {
        "shadow" => AuthorityStage.Shadow,
        "co_primary" => AuthorityStage.CoPrimary,
        "ml_primary" => AuthorityStage.MlPrimary,
        _ => AuthorityStage.Advisory, // "advisory" + 알 수 없는/null
    };
}

/// <summary>단계 전이 1건(append-only 감사 이력, C1 history 패턴과 동형).</summary>
public sealed record AuthorityTransition
{
    [JsonPropertyName("from")] public required string From { get; init; }
    [JsonPropertyName("to")] public required string To { get; init; }
    [JsonPropertyName("at")] public required string At { get; init; }
    [JsonPropertyName("by")] public string By { get; init; } = "";
    /// <summary>
    /// <c>promote</c>(사람이 올림) · <c>promote-auto</c>(시험 사진 성적으로 엔진이 올림) · <c>demote-manual</c> · <c>demote-auto</c> ·
    /// <c>reopen</c>(멈춘 자동 올림을 사람이 다시 엶 — 단계는 그대로라 <c>from</c> 과 <c>to</c> 가 같다).
    /// </summary>
    [JsonPropertyName("mode")] public required string Mode { get; init; }
    [JsonPropertyName("reason")] public string? Reason { get; init; }

    /// <summary>
    /// 근거 없이 올린 격상이면 true — 서버가 명시 확인(<c>acknowledge_unverified</c>)을 요구했고 사람이 확인했다. 근거가 있었던 격상 ·
    /// 격하 · 이 필드가 생기기 전의 행은 생략된다.
    /// </summary>
    [JsonPropertyName("acknowledged_unverified")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? AcknowledgedUnverified { get; init; }

    /// <summary>확인을 요구한 이유 — <c>AuthorityPromotionGuard</c> 의 표지(<c>skipped_stage</c> · <c>signal_unmet</c> · <c>signal_insufficient</c>).</summary>
    [JsonPropertyName("unverified_basis")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? UnverifiedBasis { get; init; }
}

/// <summary>
/// per-scenario 권한 단계 상태(가변) — <c>{scenario}/authority.json</c>(atomic 교체).
/// B1 <see cref="ModelPointer"/> 포인터 패턴과 동형이되 버전 아티팩트 없음(단계 = enum, YAGNI).
/// 파일 부재 = Advisory(기본) — null 처리는 <see cref="Services.Authority.AuthorityResolver"/>.
/// </summary>
public sealed record AuthorityState
{
    [JsonPropertyName("stage")] public required AuthorityStage Stage { get; init; }
    /// <summary>직전 단계(1-클릭 undo·감사). 최초 설정 시 null.</summary>
    [JsonPropertyName("previous_stage")] public AuthorityStage? PreviousStage { get; init; }
    [JsonPropertyName("updated_at")] public required string UpdatedAt { get; init; }
    [JsonPropertyName("updated_by")] public string UpdatedBy { get; init; } = "";
    [JsonPropertyName("reason")] public string? Reason { get; init; }
    [JsonPropertyName("history")] public IReadOnlyList<AuthorityTransition> History { get; init; } = [];

    /// <summary>
    /// 격상 신호와 자동 격하가 읽는 근거 창과 기준(설치의 설정값) — <c>GET /authority</c> 응답에만 실린다(저장 파일에는 없다).
    /// </summary>
    [JsonPropertyName("evidence")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public AuthorityEvidenceCriteria? Evidence { get; init; }

    /// <summary>
    /// ML 이 판정 권한을 받는 단계(<c>co_primary</c> 이상)로 올릴 수 없는 이유 — 엔진에 ML 판정원이 꺼져 있거나 시나리오의 판정 단에 ML 이
    /// 없을 때. 올릴 수 있으면 칸이 없다. 격상 요청이 409 로 거절하는 것과 같은 판정이라 콘솔은 이 값으로 격상 단추를 감춘다.
    /// <c>GET /authority</c> 응답에만 실린다(저장 파일에는 없다).
    /// </summary>
    [JsonPropertyName("ml_authority_blocked")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? MlAuthorityBlocked { get; init; }

    /// <summary>시험 사진 성적으로 스스로 올리고 내리는 일의 지금 — 선별(<c>classification</c>)에만. <c>GET /authority</c> 응답에만 실린다.</summary>
    [JsonPropertyName("auto_release")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public AutoReleaseStatus? AutoRelease { get; init; }
}

/// <summary>
/// 스스로 올리고 내리기의 상태 — 지금 단계에서 지금 판이 답한 시험 사진을 사람의 정답과 견준다. 같은 물건의 사진은 하나로 센다.
/// </summary>
public sealed record AutoReleaseStatus
{
    /// <summary>
    /// <c>must_catch</c>(놓치면 안 되는 클래스가 있어 켤 수 없다) · <c>off</c> · <c>no_ml</c>(답할 전용 모델이 없다) · <c>hidden</c>(<c>shadow</c> — 꺼내는 것은
    /// 사람) · <c>held</c>(잇따라 내려가 멈춤) · <c>person</c>(사람이 내린 단계) · <c>collecting</c>(시험 사진을 모으는 중) · <c>top</c>(맨 위 단계 — 내릴
    /// 근거만 본다). <c>held</c> · <c>person</c> 은 사람이 다시 열어야 올린다. 내리는 일은 켜져 있으면 멈추지 않는다.
    /// </summary>
    [JsonPropertyName("state")] public required string State { get; init; }

    /// <summary>이번 시험지에 모인 물건 수 — 켜져 있을 때만.</summary>
    [JsonPropertyName("objects")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Objects { get; init; }

    /// <summary>다음에 견주는 물건 수(시험지 하나를 몇 번에 나눠 본다).</summary>
    [JsonPropertyName("next_look")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? NextLook { get; init; }

    /// <summary>시험지 하나의 물건 수 — 다 채워도 분명하지 않으면 새 시험지로 다시 시작한다.</summary>
    [JsonPropertyName("sheet_size")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? SheetSize { get; init; }

    /// <summary>모인 물건 가운데 전용 모델이 더 맞힌 수.</summary>
    [JsonPropertyName("ml_better")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? MlBetter { get; init; }

    /// <summary>모인 물건 가운데 VLM 이 더 맞힌 수.</summary>
    [JsonPropertyName("vlm_better")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? VlmBetter { get; init; }

    /// <summary>예측을 보고 답한 물건 수 — 정답이 보인 예측 쪽으로 끌렸을 수 있다. 없으면 생략.</summary>
    [JsonPropertyName("saw_prediction")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? SawPrediction { get; init; }
}

/// <summary><c>POST /scenarios/{id}/authority/reopen</c> 요청 본문(wire).</summary>
public sealed record ReopenAuthorityInput
{
    /// <summary>무엇을 확인하고 다시 여는가 — 이력에 남는다(필수).</summary>
    [JsonPropertyName("note")] public required string Note { get; init; }
    [JsonPropertyName("by")] public string? By { get; init; }
}

/// <summary>
/// 권한 근거의 창과 기준 — 격상 신호(<c>promotion_eligible</c>)와 자동 격하가 <b>같은 창 · 같은 기준</b>을 읽는다. 값은 설정
/// <c>UVision:Authority</c> 에서 온다.
/// </summary>
public sealed record AuthorityEvidenceCriteria
{
    /// <summary>근거 창의 날 수(오늘이 마지막 날).</summary>
    [JsonPropertyName("window_days")] public required int WindowDays { get; init; }
    /// <summary>창 안 판정 최소 건수 — 격상 신호의 표본 하한, 자동 격하는 ML 을 물은 판정이 이만큼 있어야 본다.</summary>
    [JsonPropertyName("min_window")] public required int MinWindow { get; init; }
    [JsonPropertyName("min_ng_samples")] public required int MinNgSamples { get; init; }
    [JsonPropertyName("min_ok_samples")] public required int MinOkSamples { get; init; }
    /// <summary>ML 불량 재현율 바닥 — 격상 신호는 오경보를 묶은 재현율로, 자동 격하는 ML 재현율로 읽는다(VLM 보다 낮아도 격하).</summary>
    [JsonPropertyName("recall_floor")] public required double RecallFloor { get; init; }
    [JsonPropertyName("false_alarm_ceiling")] public required double FalseAlarmCeiling { get; init; }
    [JsonPropertyName("agreement_floor")] public required double AgreementFloor { get; init; }

    public static AuthorityEvidenceCriteria From(Configuration.AuthorityOptions options, int windowDays) => new()
    {
        WindowDays = windowDays,
        MinWindow = options.MinWindow,
        MinNgSamples = options.MinNgSamples,
        MinOkSamples = options.MinOkSamples,
        RecallFloor = options.RecallFloor,
        FalseAlarmCeiling = options.FalseAlarmCeiling,
        AgreementFloor = options.AgreementFloor,
    };
}

/// <summary><c>POST /scenarios/{id}/authority/promote</c> 요청 본문(wire).</summary>
public sealed record PromoteAuthorityInput
{
    [JsonPropertyName("stage")] public required AuthorityStage Stage { get; init; }
    [JsonPropertyName("by")] public string? By { get; init; }
    [JsonPropertyName("reason")] public string? Reason { get; init; }

    /// <summary>
    /// 근거 없는 격상을 알고 하겠다는 명시 확인. 격상 신호(<c>promotion_eligible</c>)가 «적격» 이 아닌데 ML 이 판정 권한을 받는 격상
    /// (<c>co_primary</c> · <c>ml_primary</c>) 이거나 한 단계를 건너뛰는 격상이면 이것이 true 여야 한다 — 아니면 409.
    /// </summary>
    [JsonPropertyName("acknowledge_unverified")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? AcknowledgeUnverified { get; init; }
}

/// <summary><c>POST /scenarios/{id}/authority/demote</c> 요청 본문(wire).</summary>
public sealed record DemoteAuthorityInput
{
    [JsonPropertyName("by")] public string? By { get; init; }
    [JsonPropertyName("reason")] public string? Reason { get; init; }
}
