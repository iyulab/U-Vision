using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>
/// 검사 판정 결과. provider 와 무관한 안정 계약이다.
/// 어떤 VLM 이 뒤에 있든 inspect 는 <see cref="InspectionResult"/> 를 반환한다.
/// (원본: server/app/models/inspection.py)
/// </summary>
[JsonConverter(typeof(JsonStringEnumConverter<Verdict>))]
public enum Verdict
{
    OK,
    NG,
}

/// <summary>
/// 판정에 필요한 시나리오 컨텍스트.
/// 현 단계에서는 criteria(자연어 기준)만 사용한다. 기준 이미지(ok/ng)·ROI 등은
/// 시나리오 관리(Phase 2)에서 확장한다. 여기서 선제 확장하지 않는다(YAGNI).
/// </summary>
public sealed record ScenarioContext
{
    public required string ScenarioId { get; init; }

    public string Name { get; init; } = "";

    public string Criteria { get; init; } = "";

    /// <summary>
    /// few-shot 기준 이미지(OK/NG). 판정 입력의 일부 — criteria 와 함께 provider 에 전달된다.
    /// 비어 있으면 zero-shot(기준 텍스트만). 로드 실패 시에도 비운 채 진행한다(판정은 degrade, 실패 아님).
    /// </summary>
    public IReadOnlyList<ReferenceImage> References { get; init; } = [];

    /// <summary>오투입 확인의 기대 품번 — 있으면 VLM 이 «이 부품이 기대 품번인가»를 OK/NG 로 답한다.</summary>
    public string? ExpectedPart { get; init; }

    /// <summary>
    /// NG 를 나눌 불량 유형 — 시나리오가 유형을 선언했을 때만. 있으면 VLM 이 NG 에 유형 id 하나를 댄다(표시 이름은
    /// 프롬프트가 유형을 설명하는 데만 쓴다).
    /// </summary>
    public IReadOnlyList<ScenarioClass>? DefectClasses { get; init; }

    /// <summary>
    /// 선별(<c>classification</c>)의 클래스 전체 — 있으면 VLM 은 OK/NG 가 아니라 이 중 하나를 고른다(<see cref="InspectionResult.Class"/>).
    /// 각 클래스의 <c>description</c> 이 프롬프트에 실린다. 검사 · 오투입 확인 · 계수는 비어 있다.
    /// </summary>
    public IReadOnlyList<ScenarioClass>? Classes { get; init; }

    /// <summary>
    /// 검사(<c>inspection</c>)에서 설명이 있는 클래스 — 있으면 프롬프트가 «클래스 설명» 절로 싣는다(OK · 불량 유형). 비어 있으면 null.
    /// </summary>
    public IReadOnlyList<ScenarioClass>? DescribedClasses { get; init; }

    /// <summary>기준에 없는 이상을 판정과 따로 묻는가(<see cref="InspectionResult.UnlistedAnomaly"/>) — 검사만.</summary>
    public bool ReportUnlisted { get; init; }
}

/// <summary>
/// VLM 판정 결과 — provider 가 반환하는 도메인 객체.
/// ironhive 구조화 출력(Output=typeof)의 역직렬화 타겟이므로 init 속성으로 둔다.
/// </summary>
public sealed record InspectionResult
{
    public required Verdict Verdict { get; init; }

    /// <summary>NG 시 불량 소견 텍스트.</summary>
    public string Findings { get; init; } = "";

    /// <summary>0.0~1.0. 경계 사례일수록 낮다.</summary>
    public required double Confidence { get; init; }

    /// <summary>
    /// NG 의 불량 유형 id — 시나리오가 유형을 선언했을 때만(<see cref="ScenarioContext.DefectClasses"/>). 이 타입은 이분
    /// 판정의 구조화 출력 스키마이기도 해서 스키마에서 뺀다 — 유형은 다른 출력 형태로 받는다.
    /// </summary>
    [JsonIgnore]
    public string? DefectClass { get; init; }

    /// <summary>
    /// 선별(<c>classification</c>) 시나리오에서 VLM 이 고른 클래스 id — OK/NG 가 아니라 클래스를 직접 댄다. 이분 판정의
    /// 구조화 출력 스키마에서 빼는 내부 필드다(선별은 다른 출력 형태로 받는다). 선별에서는 <see cref="Verdict"/> 를 파이프라인이
    /// 이 클래스에서 파생한다.
    /// </summary>
    [JsonIgnore]
    public string? Class { get; init; }

    /// <summary>
    /// 판정원이 «모름» 으로 답했다(기준으로 판단할 수 없음 — 대상이 아님 · 가려짐 · 기준이 다루지 않음). 답이 아니라 기권이다:
    /// 이때 <see cref="Verdict"/> 는 채울 값이 없어 넣은 자리표시(NG)일 뿐이라 읽지 않는다 — 판정원의 답을 받는 곳은
    /// 이 표지를 먼저 본다. 구조화 출력 스키마에서 빼는 내부 필드다(모델은 판정 칸을 null 로 답한다).
    /// </summary>
    [JsonIgnore]
    public bool Abstained { get; init; }

    /// <summary>
    /// 기준이 다루지 않지만 정상이 아닌 것으로 본 것 — 물었을 때만(<see cref="ScenarioContext.ReportUnlisted"/>). 판정을 바꾸지 않는다.
    /// </summary>
    [JsonIgnore]
    public string? UnlistedAnomaly { get; init; }
}

/// <summary>
/// 전용 ML 분류 결과 — 2중체크(③) wire 의 ML 측. <c>InspectResponse.Ml</c>/<c>StoredResult.Ml</c> 에 중첩.
/// class-agnostic 라벨(다중분류 대비) + 신뢰도. ML 비활성(기본 none)이면 부모에서 생략된다.
/// </summary>
public sealed record MlResult
{
    [JsonPropertyName("label")] public required string Label { get; init; }

    [JsonPropertyName("confidence")] public required double Confidence { get; init; }

    /// <summary>판정 모델 버전(B1, mloop active 바인딩 시). 미바인딩/none/mock 이면 null → 생략.</summary>
    [JsonPropertyName("model_version")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ModelVersion { get; init; }
}

/// <summary>전용 모델이 판정할 때 VLM 이 낸 답 — 판정이 아니라 견줄 의견이다.</summary>
public sealed record VlmOpinion
{
    /// <summary>VLM 이 고른 클래스 — «모름»(<see cref="Abstained"/>)이면 생략.</summary>
    [JsonPropertyName("class")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Class { get; init; }

    /// <summary>자기평가(보정되지 않은 값) — «모름» 이면 생략.</summary>
    [JsonPropertyName("confidence")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? Confidence { get; init; }

    [JsonPropertyName("findings")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Findings { get; init; }

    /// <summary>VLM 이 «모름» 이라 했다. 아니면 생략.</summary>
    [JsonPropertyName("abstained")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? Abstained { get; init; }
}

/// <summary>
/// <c>POST /api/inspect</c> 응답 — 도메인 결과 + API 메타데이터.
/// 도메인(<see cref="InspectionResult"/>)과 분리: API 는 timestamp/image_id 를 덧붙인다.
/// wire 계약(snake_case)은 [JsonPropertyName] 으로 자기서술 — ambient JSON 정책 독립.
/// <para>
/// ③ 2중체크 필드(<c>ml</c>/<c>agreement</c>/<c>requires_review</c>)는 <b>additive·nullable</b> —
/// ML 비활성(기본 none) 시 직렬화에서 생략되어 응답이 ② 이전과 <b>byte-identical</b>(wire 계약 보존).
/// </para>
/// </summary>
public sealed record InspectResponse
{
    [JsonPropertyName("verdict")] public required Verdict Verdict { get; init; }

    [JsonPropertyName("findings")] public required string Findings { get; init; }

    [JsonPropertyName("confidence")] public required double Confidence { get; init; }

    [JsonPropertyName("timestamp")] public required string Timestamp { get; init; }

    [JsonPropertyName("image_id")] public required string ImageId { get; init; }

    /// <summary>전용 ML 교차검증 결과(③). ML 비활성/실패 시 null → 생략.</summary>
    [JsonPropertyName("ml")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public MlResult? Ml { get; init; }

    /// <summary>VLM·ML 판정 일치 여부(③). ML 없으면 null → 생략.</summary>
    [JsonPropertyName("agreement")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? Agreement { get; init; }

    /// <summary>불일치/저신뢰 → 사람·오라클 검토 필요(③→④). ML 없으면 null → 생략.</summary>
    [JsonPropertyName("requires_review")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? RequiresReview { get; init; }

    /// <summary>운영 자세(A1) — 차단형 확인 게이트일 때만 "review_block". 그 외 생략(advisory byte-identical).</summary>
    [JsonPropertyName("posture")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Posture { get; init; }
}

/// <summary>
/// 디스크에 영속화되는 판정 레코드 — <c>{image_id}.json</c> 의 스키마.
/// system-of-record 의 단위. <c>image_file</c> 로 짝 이미지를 가리킨다.
/// <c>{image_id}.json</c> 의 존재 = 완결 레코드(이미지 먼저 쓰고 json 으로 커밋).
/// </summary>
public sealed record StoredResult
{
    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    [JsonPropertyName("image_id")] public required string ImageId { get; init; }

    [JsonPropertyName("verdict")] public required Verdict Verdict { get; init; }

    [JsonPropertyName("findings")] public required string Findings { get; init; }

    [JsonPropertyName("confidence")] public required double Confidence { get; init; }

    [JsonPropertyName("timestamp")] public required string Timestamp { get; init; }

    /// <summary>짝 이미지 파일명(예: <c>img_{guid}.jpg</c>).</summary>
    [JsonPropertyName("image_file")] public required string ImageFile { get; init; }

    /// <summary>촬영 태블릿 안정 식별자(localStorage UUID). 구 레코드/누락 시 "".</summary>
    [JsonPropertyName("device_id")] public string DeviceId { get; init; } = "";

    /// <summary>운영자 지정 태블릿 라벨(예: "라인 A 입구"). 표시용. 구 레코드/누락 시 "".</summary>
    [JsonPropertyName("device_label")] public string DeviceLabel { get; init; } = "";

    // --- ③ 2중체크 — additive·nullable. ML 비활성/실패 시 생략(구 레코드와 동일 형태). ---

    /// <summary>전용 ML 교차검증 결과(③). ML 비활성/실패 시 null → 생략.</summary>
    [JsonPropertyName("ml")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public MlResult? Ml { get; init; }

    /// <summary>VLM·ML 판정 일치 여부(③). ML 없으면 null → 생략.</summary>
    [JsonPropertyName("agreement")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? Agreement { get; init; }

    /// <summary>불일치/저신뢰 → 검토 필요(③→④). ML 없으면 null → 생략.</summary>
    [JsonPropertyName("requires_review")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? RequiresReview { get; init; }

    /// <summary>운영 자세(A1) — 차단형 확인 게이트일 때만 "review_block". 그 외 생략(advisory byte-identical).</summary>
    [JsonPropertyName("posture")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Posture { get; init; }

    /// <summary>오투입 확인의 기대 품번 — 요청이 보냈을 때만(감사: 무엇과 대조했나).</summary>
    [JsonPropertyName("expected_part")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ExpectedPart { get; init; }

    /// <summary>장치가 읽은 코드 — 요청이 보냈을 때만.</summary>
    [JsonPropertyName("observed_code")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ObservedCode { get; init; }

    /// <summary>
    /// 장치가 캡처한 시각(UTC ISO 8601) — 요청이 보냈을 때만. 오프라인 큐로 늦게 올라온 캡처의 실제 시각이다.
    /// <c>timestamp</c> · 날짜 디렉터리는 그대로 서버가 받은 시각(메트릭 · 장부가 그 시각에 묶인다).
    /// </summary>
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
    /// 판정한 클래스(불량 유형) — 시나리오가 NG 를 유형으로 나눌 때만. 그 밖에는 <c>verdict</c> 가 곧 클래스라 생략한다.
    /// </summary>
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

    /// <summary>계수 시나리오의 판정 근거(센 개수 · 상자) — 계수가 아니면 생략한다.</summary>
    [JsonPropertyName("count")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public CountInfo? Count { get; init; }

    /// <summary>
    /// 판정원이 기권했다(«모름» · 선언 밖 답) — 이 레코드의 <c>verdict</c> 는 판정이 아니라 fail-closed 보기(<c>NG</c>)이고
    /// 사람 확인을 기다린다(<c>requires_review</c> · <c>review_block</c>). NG recall · 오경보 · 재생 · 곡선은 이 행을 판정으로 세지 않는다.
    /// 기권이 아니면 생략.
    /// </summary>
    [JsonPropertyName("abstained")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? Abstained { get; init; }

    /// <summary>
    /// 아직 판정하지 못했다 — 값은 그 사유다(판정원을 부르지 못함). 사진과 요청만 남은 레코드라 <c>verdict</c> 는 판정이 아니라 fail-closed
    /// 보기(<c>NG</c>)다. <c>POST {api}/results/judge</c> 가 판정하면 같은 레코드가 채워지고 이 칸은 없어진다. 판정된 레코드면 생략.
    /// </summary>
    [JsonPropertyName("unjudged")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Unjudged { get; init; }

    /// <summary>
    /// 받은 때가 아니라 나중에 판정한 시각(UTC ISO 8601) — 판정하지 못하고 남아 있다가 채워진 레코드에만. <c>timestamp</c> 는 받은 시각 그대로다.
    /// </summary>
    [JsonPropertyName("judged_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? JudgedAt { get; init; }

    /// <summary>
    /// 판정 기준에 없지만 정상이 아닌 것으로 본 것(판정은 OK 그대로, <c>requires_review</c> 로 사람 확인을 기다린다). 묻도록 설정한
    /// 검사(<c>UVision:Vlm:ReportUnlisted</c>)에서 보였을 때만 — 없으면 칸이 없다.
    /// </summary>
    [JsonPropertyName("unlisted_anomaly")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? UnlistedAnomaly { get; init; }

    /// <summary>
    /// 전용 모델이 판정한 레코드에서 VLM 은 무엇이라 했나 — 클래스 · 자기평가 · 이유. 판정은 전용 모델의 것이고 전용 모델은 이유를 말하지 못하므로,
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

    /// <summary>판정이 없는 레코드인가(기권 · 판정 못함) — <c>verdict</c> 를 판정으로 읽으면 안 된다.</summary>
    [JsonIgnore]
    public bool Undecided => Abstained == true || Unjudged is not null;
}

/// <summary><c>GET {api}/results/unjudged</c> — 사진은 남았지만 아직 판정하지 못했고 사람도 정하지 않은 캡처.</summary>
public sealed record UnjudgedCaptures
{
    /// <summary>기다리는 전체 수 — <c>items</c> 는 먼저 받은 것부터 상한까지만 싣는다.</summary>
    [JsonPropertyName("total")] public required int Total { get; init; }

    /// <summary>먼저 받은 것부터.</summary>
    [JsonPropertyName("items")] public required IReadOnlyList<UnjudgedCapture> Items { get; init; }
}

/// <summary>판정을 기다리는 캡처 하나 — 앞의 세 칸이 <c>POST {api}/results/judge</c> 의 요청이다.</summary>
public sealed record UnjudgedCapture
{
    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    /// <summary>레코드가 든 날짜 폴더(<c>yyyy-MM-dd</c>, UTC).</summary>
    [JsonPropertyName("date")] public required string Date { get; init; }

    [JsonPropertyName("image_id")] public required string ImageId { get; init; }

    /// <summary>판정하지 못한 사유.</summary>
    [JsonPropertyName("reason")] public required string Reason { get; init; }

    /// <summary>찍은 시각 — 장치가 보내지 않았으면 서버가 받은 시각.</summary>
    [JsonPropertyName("taken_at")] public required string TakenAt { get; init; }
}

/// <summary><c>POST {api}/results/judge</c> 요청 — 판정하지 못하고 남은 레코드 하나를 지금 판정한다.</summary>
public sealed record JudgeHeldRequest
{
    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    [JsonPropertyName("date")] public required string Date { get; init; }

    [JsonPropertyName("image_id")] public required string ImageId { get; init; }
}

/// <summary>
/// <c>POST /api/inspect</c> fail-closed(503) 본문 — 주 검출원(VLM) 사용 불가 시 반환(③.5 E2).
/// 성공(200) 응답과 별개 타입 — 성공 wire 는 byte-identical 보존, 503 은 현재 미정의 500 자리를 정의한다.
/// <para>
/// <c>ml_hint</c> 는 VLM-down·ML-up 일 때 ML 의견을 advisory 로 싣는다(verdict 아님 — 사람 확인 보조).
/// 에러 본문이므로 안정 계약이 아니다(additive·nullable).
/// </para>
/// </summary>
public sealed record DetectionUnavailableResponse
{
    [JsonPropertyName("detection_unavailable")] public bool DetectionUnavailable { get; init; } = true;

    /// <summary>fail-closed 사유(예: "vlm_unavailable") — 진단·클라 표시용.</summary>
    [JsonPropertyName("reason")] public required string Reason { get; init; }

    /// <summary>ML 참고 의견(VLM-down·ML-up 시에만). verdict 아님.</summary>
    [JsonPropertyName("ml_hint")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public MlResult? MlHint { get; init; }

    /// <summary>
    /// 판정 없이 남은 레코드의 id — 기권(<c>reason = vlm_abstained</c>)이면 사람 확인을, 그 밖(판정원 호출 실패)이면 다시 판정을 기다린다.
    /// </summary>
    [JsonPropertyName("image_id")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ImageId { get; init; }
}
