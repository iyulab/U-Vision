using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>
/// 관측성 메트릭의 단위 — inspect 1건의 예측 신호를 담는 jsonl row(신뢰성 플라이휠 B3).
/// <c>{scenario}/metrics/{yyyy-MM-dd}.jsonl</c> 에 append-only 로 쌓여 agreement rate·degrade율·
/// calibration·NG recall 시계열의 입력이 된다(Q2 평가·Q3 재빌드 트리거·A1 권한이양 격상의 데이터 근거).
/// <para>
/// <b>내부 관측 스키마 — wire 가 아니다.</b> <see cref="InspectResponse"/>/<see cref="StoredResult"/> 와
/// 별개의 파일에 산다(메트릭을 wire 로 노출하지 않음 — 수요 미입증·YAGNI). raw confidence 를 그대로
/// 저장한다(표준화 점수는 calibrator 로 재구성 가능한 derived 값이라 캘리브레이션 입력=raw 가 근본).
/// </para>
/// <para>
/// nullable ML 필드 = <b>degrade 표현</b>. 분류 성공이면 ml_* 를 채우고 <see cref="MlDegraded"/>=false,
/// ML enabled 인데 분류 실패면 ml_* 는 null·<see cref="MlDegraded"/>=true(A3 <c>MlOutcome</c> 가 만든
/// "실패↔비활성" 구분이 여기서 degrade율로 셀 수 있게 된다). ML 비활성(none)이면 애초에 row 를 안 쓴다.
/// </para>
/// </summary>
public sealed record MetricsRow
{
    /// <summary>posture 값 단일 출처 — fail-closed 행 식별자.</summary>
    public const string PostureFailClosed = "fail_closed";

    [JsonPropertyName("image_id")] public required string ImageId { get; init; }

    /// <summary>inspect 시각(ISO-8601 UTC) — 짝 <see cref="StoredResult"/> 와 동일 값(조인 키).</summary>
    [JsonPropertyName("timestamp")] public required string Timestamp { get; init; }

    /// <summary>
    /// 확정한 판정 — 모델이 주 판정원인 행(<see cref="MlJudged"/>)만 ML 의 답이고 나머지는 VLM 의 답이다. fail-closed(VLM-down) 행은 null.
    /// </summary>
    [JsonPropertyName("verdict")] public Verdict? Verdict { get; init; }

    /// <summary>
    /// 이 판정을 전용 모델이 정했다(<c>ml_primary</c>) — 그때 <see cref="Verdict"/> · <see cref="Class"/> 는 모델의 답이라 VLM 의 답은
    /// <see cref="VlmLabel"/> 에 따로 남긴다. 다른 행과 이 필드가 생기기 전의 옛 행에는 없다.
    /// </summary>
    [JsonPropertyName("ml_judged")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool MlJudged { get; init; }

    /// <summary>모델이 정한 판정에서 교차 확인한 VLM 이 답한 클래스 — VLM 이 답하지 못했으면 없다.</summary>
    [JsonPropertyName("vlm_label")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? VlmLabel { get; init; }

    /// <summary>같은 물건의 사진을 하나로 세는 열쇠 — 묶음이 없으면 사진 하나가 한 물건이다.</summary>
    [JsonIgnore]
    public string ObjectKey => GroupId is { } g ? $"g:{g}" : $"i:{ImageId}";

    /// <summary>
    /// 선별에서 정답과 견준 두 판정원의 차이 — 전용 모델만 맞혔으면 1, VLM 만 맞혔으면 −1, 같으면 0. 둘 다 답한 사진에서만 견준다(아니면 null) —
    /// 배우지 않은 클래스 앞에서 물러난 모델은 틀린 것이 아니다.
    /// </summary>
    public int? ClassVote(string truth)
    {
        var vlm = MlJudged ? VlmLabel : Class;
        if (Class is null || vlm is null || MlLabel is null) return null;
        int Right(string answer) => string.Equals(answer, truth, StringComparison.OrdinalIgnoreCase) ? 1 : 0;
        return Right(MlLabel) - Right(vlm);
    }

    /// <summary>VLM self-report 신뢰도(raw). fail-closed 행과 VLM 이 답하지 못한 행은 null.</summary>
    [JsonPropertyName("vlm_confidence")] public double? VlmConfidence { get; init; }

    /// <summary>ML 분류 라벨. degrade(분류 실패) 시 null.</summary>
    [JsonPropertyName("ml_label")] public string? MlLabel { get; init; }

    /// <summary>ML softmax 신뢰도(raw). degrade 시 null.</summary>
    [JsonPropertyName("ml_confidence")] public double? MlConfidence { get; init; }

    /// <summary>
    /// ML 의 «불량 점수»(0~1, 클래스별 확률에서 읽은 NG 쪽 — <c>MlClassification.NgScore</c>) — 문턱 · 작동점에 기대지 않는 순위 지표
    /// (<c>ml_auroc</c> · <c>ml_recall_at_far</c>)의 입력. 점수를 읽을 수 없거나 degrade 면, 그리고 이 필드가 생기기 전의 옛 행이면 null.
    /// </summary>
    [JsonPropertyName("ml_ng_score")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? MlNgScore { get; init; }

    /// <summary>
    /// 이 사진에 <b>실제로 답한</b> ML 모델의 신원(서빙 쪽이 보고한 파일 SHA-256, 없으면 엔진 레지스트리의 판) — 격상 신호가 «지금
    /// 서빙되는 모델» 의 증거만으로 재도록 행을 모델 판으로 가른다. 모델이 신원을 보고하지 않거나(mock · 보고하지 않는 서버) 이 필드가
    /// 생기기 전의 옛 행이면 null(생략 — 옛 행은 byte 그대로).
    /// </summary>
    [JsonPropertyName("ml_model")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? MlModel { get; init; }

    /// <summary>
    /// 이 사진에 ML 이 답할 때 엔진 레지스트리가 서빙으로 가리킨 판(<c>v3</c>) — 모델 판 목록의 «서빙 중 판정 수» 가 판별로 센다.
    /// <see cref="MlModel"/> 은 서빙 쪽 파일 해시가 먼저라 레지스트리 판과 바로 맞지 않는다. ML 이 답하지 않았거나(꺼짐 · 실패 ·
    /// mock) 이 필드가 생기기 전의 옛 행이면 null(생략 — 옛 행은 byte 그대로).
    /// </summary>
    [JsonPropertyName("ml_version")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? MlVersion { get; init; }

    /// <summary>VLM·ML 일치 여부. degrade 시 null.</summary>
    [JsonPropertyName("agreement")] public bool? Agreement { get; init; }

    /// <summary>불일치/저신뢰 → 검토 필요. degrade 시 null.</summary>
    [JsonPropertyName("requires_review")] public bool? RequiresReview { get; init; }

    /// <summary>ML enabled 인데 분류가 실패(degrade — VLM 단독 진행)했는가. degrade율 집계의 신호.</summary>
    [JsonPropertyName("ml_degraded")] public required bool MlDegraded { get; init; }

    /// <summary>
    /// 운영 자세(③.5 E2) — fail-closed(VLM-down) 행만 "fail_closed". null=비-fail-closed(Proceed/ReviewHold,
    /// 구 행 포함). verdict 기반 집계는 이 행을 제외하고 <c>fail_closed</c>로 별도 카운트한다.
    /// </summary>
    [JsonPropertyName("posture")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Posture { get; init; }

    /// <summary>
    /// 전용 ML 을 묻지 않은 판정(ML 비활성 · 시나리오 단에 ML 없음) — 플라이휠 ① 단계의 행. ML 비율의 분모에 들지 않는다.
    /// 이 필드가 없는 행은 ML 을 물은 행이다(ML 활성일 때만 행을 남기던 시절의 행 포함).
    /// </summary>
    [JsonPropertyName("vlm_only")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool VlmOnly { get; init; }

    /// <summary>
    /// ML 이 답했지만 배운 적 없는 클래스가 걸린 사진이라 쓰지 않았다 — <see cref="VlmOnly"/> 와 함께 서고 ML 비율의 분모에 들지 않는다.
    /// </summary>
    [JsonPropertyName("ml_untaught")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool MlUntaught { get; init; }

    /// <summary>같은 물건을 찍은 사진들의 묶음 열쇠(요청의 <c>group_id</c>) — 격상 신호가 묶음을 증거 하나로 센다. 없으면 생략.</summary>
    [JsonPropertyName("group_id")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? GroupId { get; init; }

    /// <summary>대조 단(오투입 확인)의 답 — <c>MATCH</c> · <c>MISMATCH</c> · <c>abstained</c>(읽은 코드 없음). 대조 단이 없으면 생략.</summary>
    [JsonPropertyName("match")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Match { get; init; }

    /// <summary>위 단이 아래 단의 must-catch 답과 다른 클래스로 확정해 검토 대기로 남은 판정.</summary>
    [JsonPropertyName("contested")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Contested { get; init; }

    /// <summary>캡처 출처 — 시험 데이터셋에서 넣은 판정이면 <c>dataset</c>. 현장 촬영이면 생략.</summary>
    [JsonPropertyName("origin")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Origin { get; init; }

    /// <summary>
    /// 선별(<c>classification</c>) 판정이 정한 클래스 id — 선별 행에만 있다(그 밖의 행은 생략되어 byte 가 그대로다). 집계가 사람 라벨과
    /// 견줘 클래스별 혼동 행렬을 낸다(<see cref="MetricsSummary.Classification"/>). <see cref="Verdict"/> 는 이 클래스의 OK/NG 보기다.
    /// </summary>
    [JsonPropertyName("class")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Class { get; init; }

    /// <summary>
    /// 계수 판정의 표지 — 있으면 이 행은 검출기가 낸 계수 판정이다. 집계는 이 행을 맨 앞에서 갈라 VLM · ML 집계(검사 수 ·
    /// 재현율 · 오경보 · 격상 신호)에 섞지 않고 따로 센다(<see cref="MetricsSummary.Counting"/>). 계수가 아닌 행에는 없다.
    /// </summary>
    [JsonPropertyName("count")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public MetricsCount? Count { get; init; }

    /// <summary>
    /// 판정원이 기권한 행(«모름» · 선언 밖 답) — <see cref="Verdict"/> 는 판정이 아니라 레코드의 fail-closed 보기(NG)다. 집계는 이 행을
    /// 판정으로 세지 않고(검사 수 · 재현율 · 오경보 · 격상 신호에 들지 않는다) <c>abstained</c> 로 따로 센다. 기권이 아니면 생략.
    /// </summary>
    [JsonPropertyName("abstained")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Abstained { get; init; }

    /// <summary>
    /// VLM 호출이 걸린 시간(밀리초) — 판정원에 요청을 보내고 답(또는 실패 · 시간 한도 초과)이 돌아오기까지. 이미지 다운스케일 ·
    /// 기준 이미지 읽기는 들지 않는다. <b>실패한 호출도 «실패하기까지 걸린 시간» 으로 남는다</b>(fail-closed 행 · 기권 행 포함) —
    /// 현장에서 가장 쓸모 있는 값이다. 이 필드가 생기기 전의 옛 행은 생략되어 byte 가 그대로다.
    /// </summary>
    [JsonPropertyName("vlm_ms")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? VlmMs { get; init; }

    /// <summary>전용 ML 분류 호출이 걸린 시간(밀리초, 실패 포함). ML 을 묻지 않은 판정은 생략.</summary>
    [JsonPropertyName("ml_ms")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? MlMs { get; init; }

    /// <summary>확정 사례 기억(임베딩 + 이웃 검색) 조회가 걸린 시간(밀리초, 실패 포함). 기억을 묻지 않은 판정은 생략.</summary>
    [JsonPropertyName("memory_ms")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? MemoryMs { get; init; }
}

/// <summary>
/// 계수 행의 관측 신호 — 정답 없이 읽을 수 있는 것만 담는다(개수 오차는 정수 정답이 있어야 해서 여기 없다).
/// 개수 자체나 상자 점수는 싣지 않는다 — 그건 레코드의 <c>count</c> 와 장부의 몫이다.
/// </summary>
public sealed record MetricsCount
{
    /// <summary>검출기가 꺼졌거나 답하지 못해 판정하지 못했다(fail-closed) — 이 행은 판정이 아니라 불능 한 건이다. 이때 verdict 는 없다.</summary>
    [JsonPropertyName("unavailable")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Unavailable { get; init; }

    /// <summary>문턱 근처 상자가 결론을 바꾸는 흔들리는 사진이라 NG 로 두고 사람 확인(<c>review_block</c>)을 요구했다.</summary>
    [JsonPropertyName("uncertain")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Uncertain { get; init; }

    /// <summary>구성 확인에서 모자란 종류. 구성 확인 행이면 비어 있어도 배열이 있다(그 행이 구성 확인이라는 표지이기도 하다).</summary>
    [JsonPropertyName("missing")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? Missing { get; init; }

    /// <summary>구성 확인에서 기대보다 많거나 기대에 없는 종류(정책이 <c>ignore</c> 면 과잉으로 세지 않는다).</summary>
    [JsonPropertyName("extra")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? Extra { get; init; }
}

/// <summary>
/// 시나리오·날짜의 메트릭 집계(B3 read) — <c>GET /api/metrics</c> 응답.
/// <para>
/// <b>원시 카운트 + 파생 비율</b>을 함께 제공한다. 카운트는 근본(날짜 간 합산 가능·0 나눗셈 모호성 없음)이고,
/// 비율은 편의(대시보드 직독)다. 비율은 분모 0 이면 <c>null</c>(undefined 를 0.0 으로 위장하지 않음 — 정직성).
/// </para>
/// <para>
/// NG recall 은 사람 라벨(사이드카)을 정답으로 image_id 조인해 산출한다 — VLM·ML 따로
/// (전용 ML 이 VLM 보다 NG 를 잘 잡는지 운영에서 확인하는 근거 — ML 권한 단계를 올릴 입력).
/// </para>
/// </summary>
public sealed record MetricsSummary
{
    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    [JsonPropertyName("date")] public required string Date { get; init; }

    /// <summary>판정 건(비-fail-closed — fail-closed 행 제외). ML 여부와 무관하다.</summary>
    [JsonPropertyName("inspections")] public required int Inspections { get; init; }

    /// <summary>그 가운데 전용 ML 을 물은 건 — ML 비율(일치 · 검토 · degrade)과 격상 자격의 분모.</summary>
    [JsonPropertyName("ml_checked")] public required int MlChecked { get; init; }

    /// <summary>대조 단이 불일치(<c>MISMATCH</c>)로 답한 건 — 오투입 확인.</summary>
    [JsonPropertyName("match_mismatches")] public required int MatchMismatches { get; init; }

    /// <summary>대조 단이 기권한 건(읽은 코드 없음) — 오투입 확인에서 코드 읽기가 얼마나 빠지는지.</summary>
    [JsonPropertyName("match_abstained")] public required int MatchAbstained { get; init; }

    /// <summary>위 단이 아래 단의 must-catch 답을 뒤집어 검토 대기로 남은 건.</summary>
    [JsonPropertyName("contested")] public required int Contested { get; init; }

    /// <summary>
    /// 판정 건 가운데 시험 데이터셋에서 넣은 것(<c>origin: dataset</c>) — 0 이 아니면 이 집계에 현장 촬영이 아닌 판정이 섞여 있다.
    /// </summary>
    [JsonPropertyName("dataset_inspections")] public int DatasetInspections { get; init; }

    /// <summary>ML 분류 실패(degrade)로 2중체크 못 한 건.</summary>
    [JsonPropertyName("ml_degraded")] public required int MlDegraded { get; init; }

    /// <summary>주 검출원(VLM) 사용 불가로 자동 판정 못 한 건(fail-closed).</summary>
    [JsonPropertyName("fail_closed")] public required int FailClosed { get; init; }

    /// <summary><c>fail_closed</c> 가운데 나중에 판정된 건 — 판정된 쪽(<c>inspections</c> · <c>abstained</c>)에도 들어 있다. 0 이면 생략.</summary>
    [JsonPropertyName("fail_closed_recovered")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? FailClosedRecovered { get; init; }

    /// <summary>
    /// 판정원이 기권해(«모름» · 선언 밖 답) 판정 없이 사람 확인으로 넘긴 건 — 레코드는 있지만 판정이 아니라 검사 수 · 재현율 · 오경보에 들지 않는다.
    /// </summary>
    [JsonPropertyName("abstained")] public int Abstained { get; init; }

    /// <summary>VLM·ML 일치 건(비-degrade 중).</summary>
    [JsonPropertyName("agreements")] public required int Agreements { get; init; }

    /// <summary>검토 필요(불일치/저신뢰) 건(비-degrade 중).</summary>
    [JsonPropertyName("reviews_required")] public required int ReviewsRequired { get; init; }

    /// <summary>블라인드 감사된 라벨 수(consistent+conflicted+resolved) — 일관성 분모.</summary>
    [JsonPropertyName("audited")] public required int Audited { get; init; }

    /// <summary>감사에서 일관(consistent)된 라벨 수.</summary>
    [JsonPropertyName("label_consistent")] public required int LabelConsistent { get; init; }

    /// <summary>미해소 충돌(conflicted) 라벨 수 — 검토 액션 큐.</summary>
    [JsonPropertyName("label_conflicts_open")] public required int LabelConflictsOpen { get; init; }

    /// <summary>
    /// 감사 쌍(처음 라벨 × 첫 블라인드 재라벨, 불량 쪽인지로 이분)의 칸 — 둘 다 불량. 학습용 라벨은 들지 않는다.
    /// 감사 쌍이 없으면 네 칸 모두 0. <c>audited</c> 와 달리 충돌이 해소된 뒤의 재감사는 세지 않는다.
    /// </summary>
    [JsonPropertyName("audit_ng_ng")] public int AuditNgNg { get; init; }

    /// <summary>감사 쌍 가운데 처음 불량으로 매겼는데 재라벨이 정상인 건.</summary>
    [JsonPropertyName("audit_ng_ok")] public int AuditNgOk { get; init; }

    /// <summary>감사 쌍 가운데 처음 정상으로 매겼는데 재라벨이 불량인 건.</summary>
    [JsonPropertyName("audit_ok_ng")] public int AuditOkNg { get; init; }

    /// <summary>감사 쌍 가운데 둘 다 정상인 건.</summary>
    [JsonPropertyName("audit_ok_ok")] public int AuditOkOk { get; init; }

    /// <summary>오라클 2차 소견과 operative 라벨을 모두 가진 건(④-B 계통편향 비교 분모). 둘 중 하나라도 없으면 제외.</summary>
    [JsonPropertyName("oracle_evaluated")] public required int OracleEvaluated { get; init; }

    /// <summary>오라클 소견이 사람 operative 라벨과 불일치한 건 — 라벨러 계통편향 신호(flag-only·기록만).</summary>
    [JsonPropertyName("oracle_conflicts")] public required int OracleConflicts { get; init; }

    /// <summary>검토 필요(requires_review)인데 아직 오라클 2차 소견이 없는 건 — 스윕 백로그 깊이(④-B 호출율 축).</summary>
    [JsonPropertyName("oracle_pending")] public required int OraclePending { get; init; }

    /// <summary>사람 라벨이 붙은 건(정답 조인 성공).</summary>
    [JsonPropertyName("labeled")] public required int Labeled { get; init; }

    /// <summary>사람 라벨 = NG 인 건(NG recall 분모 = ground-truth 양성).</summary>
    [JsonPropertyName("labeled_ng")] public required int LabeledNg { get; init; }

    /// <summary>labeled_ng 중 VLM verdict=NG(VLM 이 NG 를 잡은 건).</summary>
    [JsonPropertyName("vlm_ng_hits")] public required int VlmNgHits { get; init; }

    /// <summary>사람 라벨 = OK 인 건(오경보율 분모 = ground-truth 음성). 학습용 라벨은 들지 않는다.</summary>
    [JsonPropertyName("labeled_ok")] public int LabeledOk { get; init; }

    /// <summary>
    /// 사람 라벨이 시나리오가 지금 선언하지 않은 클래스(지운 클래스)라 정답으로 쓰지 않은 건 — <see cref="Labeled"/> 와 같은 기준(판정 행과
    /// 조인된 라벨)으로 세고, <see cref="Labeled"/> 에는 들지 않는다.
    /// 사이드카는 그대로라 클래스를 다시 선언하면 돌아온다. 없으면 생략.
    /// </summary>
    [JsonPropertyName("labeled_undeclared")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? LabeledUndeclared { get; init; }

    /// <summary>
    /// 사람 라벨이 학습용 흐름(작업 화면의 정정 · 학습용 문제)이라 측정에 쓰지 않은 건 — 라벨이 없는 것과 다르다. <see cref="Labeled"/> 와 같은
    /// 기준(판정 행과 조인된 라벨)으로 세고, <see cref="Labeled"/> 에는 들지 않는다. 없으면 생략.
    /// </summary>
    [JsonPropertyName("labeled_learning")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? LabeledLearning { get; init; }

    /// <summary>labeled_ok 중 VLM verdict 가 NG 인 건(오경보).</summary>
    [JsonPropertyName("vlm_false_alarms")] public int VlmFalseAlarms { get; init; }

    /// <summary>labeled_ok 중 ML 라벨이 존재하는 건(ML 오경보율 분모 — degrade 제외).</summary>
    [JsonPropertyName("ml_ok_scored")] public int MlOkScored { get; init; }

    /// <summary>ml_ok_scored 중 ML 라벨이 NG 인 건(오경보).</summary>
    [JsonPropertyName("ml_false_alarms")] public int MlFalseAlarms { get; init; }

    /// <summary>labeled_ng 중 ML 라벨이 존재하는 건(ML recall 분모 — degrade 제외).</summary>
    [JsonPropertyName("ml_ng_scored")] public required int MlNgScored { get; init; }

    /// <summary>labeled_ng 중 ML 라벨=NG(ML 이 NG 를 잡은 건).</summary>
    [JsonPropertyName("ml_ng_hits")] public required int MlNgHits { get; init; }

    // --- 파생 비율(분모 0 → null) -----------------------------------------

    /// <summary>일치율 = agreements / (inspections − ml_degraded). 비-degrade 0 건이면 null.</summary>
    [JsonPropertyName("agreement_rate")] public double? AgreementRate { get; init; }

    /// <summary>검토율 = reviews_required / (inspections − ml_degraded). 비-degrade 0 건이면 null.</summary>
    [JsonPropertyName("review_rate")] public double? ReviewRate { get; init; }

    /// <summary>degrade율 = ml_degraded / inspections. 0 건이면 null.</summary>
    [JsonPropertyName("degrade_rate")] public double? DegradeRate { get; init; }

    /// <summary>VLM NG recall = vlm_ng_hits / labeled_ng. 라벨된 NG 0 건이면 null.</summary>
    [JsonPropertyName("vlm_ng_recall")] public double? VlmNgRecall { get; init; }

    /// <summary>ML NG recall = ml_ng_hits / ml_ng_scored. ML 라벨된 NG 0 건이면 null.</summary>
    [JsonPropertyName("ml_ng_recall")] public double? MlNgRecall { get; init; }

    /// <summary>VLM 오경보율 = vlm_false_alarms / labeled_ok. 라벨된 OK 0 건이면 null. NG recall(놓침의 반대)과 짝인 «참값 대비» 지표다.</summary>
    [JsonPropertyName("vlm_false_alarm_rate")] public double? VlmFalseAlarmRate { get; init; }

    /// <summary>ML 오경보율 = ml_false_alarms / ml_ok_scored. ML 이 라벨된 OK 0 건이면 null.</summary>
    [JsonPropertyName("ml_false_alarm_rate")] public double? MlFalseAlarmRate { get; init; }

    /// <summary>
    /// 순위 지표의 표본 — ML 불량 점수(<c>ml_ng_score</c>)가 있고 사람 라벨이 붙은 불량 · 정상 건수. 점수가 있는 행이 없으면 지표 넷이 모두 생략된다
    /// (이 필드가 생기기 전의 행만 있는 창 · ML 이 점수를 못 읽는 시나리오).
    /// </summary>
    [JsonPropertyName("ml_ranked_ng")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? MlRankedNg { get; init; }

    /// <inheritdoc cref="MlRankedNg"/>
    [JsonPropertyName("ml_ranked_ok")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? MlRankedOk { get; init; }

    /// <summary>
    /// ML 순위 품질 — 불량 점수가 정상 점수보다 높을 확률(AUROC, 동점은 절반). 한 작동점의 재현율(<c>ml_ng_recall</c>)과 달리 문턱에 기대지 않는다.
    /// 불량 · 정상 중 한쪽이라도 점수가 없으면 생략.
    /// </summary>
    [JsonPropertyName("ml_auroc")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? MlAuroc { get; init; }

    /// <summary>
    /// 정상 오경보를 <c>UVision:Authority:FalseAlarmCeiling</c> 이하로 묶었을 때 잡은 불량의 비율(동점은 통과로 센다) — 격상 신호의 재현율 항이
    /// 읽는 값이다. 문턱을 정상 점수 분포에서 정하므로 모델의 argmax 문턱이 어디 있든 같은 정의다. 점수가 없으면 생략.
    /// </summary>
    [JsonPropertyName("ml_recall_at_far")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? MlRecallAtFar { get; init; }

    /// <summary>fail-closed율 = fail_closed / 캡처 수(inspections + fail_closed, 나중에 판정된 캡처는 한 번만). 총 시도 0 이면 null.</summary>
    [JsonPropertyName("fail_closed_rate")] public double? FailClosedRate { get; init; }

    /// <summary>기권율 = abstained / 캡처 수(inspections + fail_closed + abstained, 나중에 판정된 캡처는 한 번만). 총 시도 0 이면 null.</summary>
    [JsonPropertyName("abstain_rate")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? AbstainRate { get; init; }

    /// <summary>
    /// 라벨 일관성률 = label_consistent / audited. 감사 0 건이면 null(소표본 정직). (C1) 같은 사람 라벨을 블라인드로 다시 매겼을 때
    /// 일치하는 비율 — <b>반복성</b>(관측 일치)이지 참값 대비 정확도가 아니다. 한 사람이 같은 실수를 반복하면 높게 나온다.
    /// 참값 대비 지표는 NG recall · 오경보율(위)이고 그 참값은 2인 독립 판정으로 만든 정답을 뜻한다.
    /// </summary>
    [JsonPropertyName("label_consistency_rate")] public double? LabelConsistencyRate { get; init; }

    /// <summary>
    /// 불량(양성) 일치 = 2·audit_ng_ng / (2·audit_ng_ng + audit_ng_ok + audit_ok_ng). 감사 쌍 가운데 불량이 한 건도 없으면 null.
    /// 불량이 드물면 <c>label_consistency_rate</c> 가 높아도 이 값은 낮을 수 있다 — 드문 클래스의 일치를 따로 본다.
    /// </summary>
    [JsonPropertyName("audit_positive_agreement")] public double? AuditPositiveAgreement { get; init; }

    /// <summary>정상(음성) 일치 = 2·audit_ok_ok / (2·audit_ok_ok + audit_ng_ok + audit_ok_ng). 정상 쌍이 없으면 null.</summary>
    [JsonPropertyName("audit_negative_agreement")] public double? AuditNegativeAgreement { get; init; }

    /// <summary>
    /// 오라클↔사람 일관성률 = (oracle_evaluated − oracle_conflicts) / oracle_evaluated. 비교 0 건이면 null.
    /// 낮을수록 사람 라벨러의 계통편향 의심(④-B — C1 단일라벨러 자기감사가 못 잡는 축). 확정 아님·관측 신호.
    /// </summary>
    [JsonPropertyName("oracle_consistency_rate")] public double? OracleConsistencyRate { get; init; }

    /// <summary>
    /// 오라클 커버리지율 = (reviews_required − oracle_pending) / reviews_required. 검토 0 건이면 null.
    /// 스윕이 검토 큐를 따라잡는 정도(낮으면 백로그 누적). ⑤ 오라클 학습데이터 축적 속도 관측.
    /// </summary>
    [JsonPropertyName("oracle_coverage_rate")] public double? OracleCoverageRate { get; init; }

    /// <summary>
    /// 격상 자격 신호(A1, <b>이행기 신호</b>) — inspections≥MinWindow AND labeled_ng·ml_ng_scored≥MinNgSamples
    /// AND ml_ok_scored≥MinOkSamples AND ml_ng_recall≥vlm_ng_recall AND ≥RecallFloor AND agreement_rate≥AgreementFloor AND ml_false_alarm_rate≤FalseAlarmCeiling. 데이터 불충분(필수값 null·표본 미달)
    /// 이면 null. 점추정이라 신뢰 하한이 아니다 — 사전 등록 관문의 클래스별 통계량이 지어지면 폐기한다. 확정은 사람 PIN.
    /// </summary>
    [JsonPropertyName("promotion_eligible")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? PromotionEligible { get; init; }

    /// <summary>
    /// 격상 신호가 읽은 ML 모델 판과 그 판의 표본 — 창의 행이 모델 신원(<c>ml_model</c>)을 싣고 있을 때만 나온다(없으면 생략, 응답은 byte
    /// 그대로). 신호의 ML 쪽 항(표본 하한 · 재현율 · 오경보율 · 일치율)은 창 전체가 아니라 <b>가장 최근에 답한 모델 판의 행</b>으로만
    /// 잰다 — 옛 좋은 판의 점수가 나빠진 새 판을 가리거나 좋아진 새 판이 옛 판에 눌리지 않게. 다른 지표(<c>ml_ng_recall</c> ·
    /// <c>ml_auroc</c> 등)는 창 전체의 값 그대로다(모델 판이 섞인다).
    /// </summary>
    [JsonPropertyName("promotion_basis")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public PromotionBasis? PromotionBasis { get; init; }

    /// <summary>
    /// 격상 신호의 기준마다 지금 값 · 설정값 · 충족 여부 — <c>promotion_eligible</c> 은 이 목록에서만 나온다(전부 충족이면 true, 표본이
    /// 모자라거나 잴 수 없는 기준이 있으면 부재). <c>promotion_basis</c> 가 있으면 그 판의 행만 잰 값이다. ML 을 물은 판정이 없으면 생략.
    /// 놓치면 안 되는 클래스가 없는 선별에는 불량으로 재는 기준이 없다 — <c>judged</c> · <c>agreement</c> 만 나오고 신호는 늘 부재다.
    /// </summary>
    [JsonPropertyName("promotion_checks")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PromotionCheck>? PromotionChecks { get; init; }

    /// <summary>
    /// 집계 창의 날 수 — <c>days</c> 를 2 이상으로 부른 응답에만 나온다(날짜 하나 응답은 바이트 그대로). <c>date</c> 가 창의 마지막 날이고,
    /// 모든 비율 · 격상 신호가 그 창 전체의 행과 라벨로 계산된다. 사람 라벨된 불량이 날마다 몇 건씩만 쌓이는 현장에서 신호가 날짜 하나로는
    /// 영영 표본 하한에 닿지 못하는 것을 막는 길이다.
    /// </summary>
    [JsonPropertyName("window_days")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? WindowDays { get; init; }

    /// <summary>
    /// 계수 판정의 관측 — 그 날짜에 계수 행이 있을 때만 나온다(계수가 아닌 시나리오 응답은 byte 동일). 위 VLM · ML 집계와
    /// 섞이지 않는다: 계수 행은 <c>inspections</c> · 재현율 · 오경보 · 격상 신호에 들지 않는다.
    /// </summary>
    [JsonPropertyName("counting")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public CountingMetrics? Counting { get; init; }

    /// <summary>
    /// 판정원 호출 소요 시간의 분포 — 그 날짜의 행이 <c>vlm_ms</c> · <c>ml_ms</c> · <c>memory_ms</c> 를 싣고 있을 때만 나온다(옛 날짜 응답은
    /// byte 동일). 실패한 호출의 «실패까지 걸린 시간» 도 센다. 판정원마다 따로이고, 그 판정원을 묻지 않았으면 그 칸은 없다.
    /// </summary>
    [JsonPropertyName("latency")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public MetricsLatency? Latency { get; init; }

    /// <summary>
    /// 선별 판정의 클래스별 관측 — 그 날짜에 선별 행(<see cref="MetricsRow.Class"/>)이 있을 때만 나온다(다른 시나리오 응답은 byte 동일).
    /// 위 재현율 · 오경보 · 격상 신호는 클래스의 OK/NG 보기(꼭 잡을 클래스 = NG)로 그대로 계산되고, 이 블록은 클래스 단위의 그림이다.
    /// </summary>
    [JsonPropertyName("classification")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ClassificationMetrics? Classification { get; init; }
}

/// <summary>
/// 선별 판정의 클래스별 관측. 원시 카운트가 근본이고 비율은 분모 0 이면 null 이다. 사람 라벨은 «정답»이고 판정이 정한 클래스는 «예측»이다
/// — 사람 라벨이 붙은 건만 혼동 행렬에 든다.
/// </summary>
public sealed record ClassificationMetrics
{
    /// <summary>클래스를 정한 선별 판정 건(판정 불가 · fail-closed 는 제외).</summary>
    [JsonPropertyName("checked")] public required int Checked { get; init; }

    /// <summary>클래스 → 판정이 그 클래스로 정한 건수. 클래스 이름 순.</summary>
    [JsonPropertyName("predicted")] public required IReadOnlyDictionary<string, int> Predicted { get; init; }

    /// <summary>판정한 건 가운데 사람 라벨이 붙은 건 — 아래 일치율 · 혼동 행렬의 분모.</summary>
    [JsonPropertyName("labeled")] public required int Labeled { get; init; }

    /// <summary>라벨이 붙은 건 가운데 판정한 클래스가 사람 라벨과 같은 건(대소문자 무시).</summary>
    [JsonPropertyName("agreed")] public required int Agreed { get; init; }

    /// <summary>정답(사람 라벨) 클래스 → 예측 클래스 → 건수. 두 층 모두 클래스 이름 순.</summary>
    [JsonPropertyName("confusion")] public required IReadOnlyDictionary<string, IReadOnlyDictionary<string, int>> Confusion { get; init; }

    /// <summary>일치율 = agreed / labeled. 라벨 0 건이면 null(위장하지 않는다).</summary>
    [JsonPropertyName("agreement_rate")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? AgreementRate { get; init; }

    /// <summary>같은 사진에 답한 전용 모델과 VLM 을 사람 라벨로 견준 것 — 둘 다 답하고 라벨이 붙은 건이 없으면 생략.</summary>
    [JsonPropertyName("ml_vs_vlm")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public JudgeComparison? MlVsVlm { get; init; }
}

/// <summary>
/// 두 판정원 가운데 누가 맞았나 — 같은 물건의 사진(<c>group_id</c>)은 하나로 센다. 가장 최근에 답한 모델 판의 판정만 센다.
/// </summary>
public sealed record JudgeComparison
{
    /// <summary>견준 물건 수.</summary>
    [JsonPropertyName("compared")] public required int Compared { get; init; }

    /// <summary>전용 모델이 더 맞힌 물건 수.</summary>
    [JsonPropertyName("ml_better")] public required int MlBetter { get; init; }

    /// <summary>VLM 이 더 맞힌 물건 수 — 우연으로 보기 어려울 만큼 많으면 자동 격하의 근거다.</summary>
    [JsonPropertyName("vlm_better")] public required int VlmBetter { get; init; }
}

/// <summary>
/// 계수 판정의 정답 없는 관측 — 검출기 불능 · NG · 흔들림 비율과 구성 확인의 종류별 누락/과잉 빈도.
/// 참값 대비 지표(개수 오차)가 아니다 — 그것은 정수 정답이 있어야 하고 벤치마크 <c>count-error</c> · <c>composition-error</c> 가 잰다.
/// 원시 카운트가 근본이고 비율은 분모 0 이면 null 이다.
/// </summary>
public sealed record CountingMetrics
{
    /// <summary>판정한 계수 건(검출기 불능은 제외).</summary>
    [JsonPropertyName("checked")] public required int Checked { get; init; }

    /// <summary>검출기가 꺼졌거나 답하지 못해 판정하지 못한 건(fail-closed).</summary>
    [JsonPropertyName("unavailable")] public required int Unavailable { get; init; }

    /// <summary>판정한 건 가운데 NG. 흔들려서 NG 로 둔 건도 든다.</summary>
    [JsonPropertyName("ng")] public required int Ng { get; init; }

    /// <summary>판정한 건 가운데 흔들려서 사람 확인을 요구한 건.</summary>
    [JsonPropertyName("uncertain")] public required int Uncertain { get; init; }

    /// <summary>판정한 건 가운데 시험 데이터셋에서 넣은 것 — 0 이 아니면 이 집계에 현장 촬영이 아닌 판정이 섞여 있다.</summary>
    [JsonPropertyName("dataset_checked")] public required int DatasetChecked { get; init; }

    /// <summary>판정한 건 가운데 구성 확인(종류별 기대)인 것 — 아래 종류별 빈도의 분모.</summary>
    [JsonPropertyName("composition_checked")] public required int CompositionChecked { get; init; }

    /// <summary>구성 확인 가운데 모자란 종류가 하나라도 있던 건.</summary>
    [JsonPropertyName("with_missing")] public required int WithMissing { get; init; }

    /// <summary>구성 확인 가운데 과잉인 종류가 하나라도 있던 건.</summary>
    [JsonPropertyName("with_extra")] public required int WithExtra { get; init; }

    /// <summary>종류 → 그 종류가 모자랐던 건수(구성 확인). 종류 이름 순.</summary>
    [JsonPropertyName("missing_by_kind")] public required IReadOnlyDictionary<string, int> MissingByKind { get; init; }

    /// <summary>종류 → 그 종류가 과잉이었던 건수(구성 확인). 종류 이름 순.</summary>
    [JsonPropertyName("extra_by_kind")] public required IReadOnlyDictionary<string, int> ExtraByKind { get; init; }

    /// <summary>NG 비율 = ng / checked. 판정 0 건이면 null.</summary>
    [JsonPropertyName("ng_rate")] public double? NgRate { get; init; }

    /// <summary>흔들림 비율 = uncertain / checked. 판정 0 건이면 null.</summary>
    [JsonPropertyName("uncertain_rate")] public double? UncertainRate { get; init; }

    /// <summary>검출기 불능 비율 = unavailable / (checked + unavailable). 시도 0 건이면 null.</summary>
    [JsonPropertyName("unavailable_rate")] public double? UnavailableRate { get; init; }

    /// <summary>구성 확인에서 모자란 종류가 있던 비율 = with_missing / composition_checked.</summary>
    [JsonPropertyName("missing_rate")] public double? MissingRate { get; init; }

    /// <summary>구성 확인에서 과잉인 종류가 있던 비율 = with_extra / composition_checked.</summary>
    [JsonPropertyName("extra_rate")] public double? ExtraRate { get; init; }
}

/// <summary>격상 신호가 읽은 ML 모델 판과 그 판의 사람 라벨 표본 수(<see cref="MetricsSummary.PromotionBasis"/>).</summary>
public sealed record PromotionBasis
{
    /// <summary>기준이 된 모델 판의 신원 — 가장 최근에 답한 행의 <c>ml_model</c>.</summary>
    [JsonPropertyName("model")] public required string Model { get; init; }

    /// <summary>그 판이 점수를 매긴 사람 라벨 불량 건수 — <c>MinNgSamples</c> 와 견줘 «지금 모델 N/59» 를 읽는다.</summary>
    [JsonPropertyName("ng_scored")] public required int NgScored { get; init; }

    /// <summary>그 판이 점수를 매긴 사람 라벨 정상 건수 — <c>MinOkSamples</c> 와 견준다.</summary>
    [JsonPropertyName("ok_scored")] public required int OkScored { get; init; }
}

/// <summary>판정원별 호출 소요 시간 분포(<see cref="MetricsSummary.Latency"/>) — 묻지 않은 판정원은 생략.</summary>
public sealed record MetricsLatency
{
    [JsonPropertyName("vlm")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public JudgeLatencySummary? Vlm { get; init; }

    [JsonPropertyName("ml")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public JudgeLatencySummary? Ml { get; init; }

    [JsonPropertyName("memory")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public JudgeLatencySummary? Memory { get; init; }
}

/// <summary>
/// 한 판정원의 호출 소요 분포(밀리초) — 건수 · 중앙값 · 95 백분위 · 최댓값. 백분위는 올림 순위(nearest-rank)라 실제로 관측된 값이다
/// (표본이 적을 때 보간한 값으로 꾸미지 않는다 — 정직성). 표본이 적으면 p95 는 최댓값과 같다.
/// </summary>
public sealed record JudgeLatencySummary
{
    [JsonPropertyName("n")] public required int N { get; init; }
    [JsonPropertyName("p50_ms")] public required long P50Ms { get; init; }
    [JsonPropertyName("p95_ms")] public required long P95Ms { get; init; }
    [JsonPropertyName("max_ms")] public required long MaxMs { get; init; }

    /// <summary>밀리초 값들의 분포. 값이 없으면 null(«0 건» 을 만들지 않는다).</summary>
    public static JudgeLatencySummary? Of(IReadOnlyCollection<long> values)
    {
        if (values.Count == 0) return null;
        var sorted = values.Order().ToArray();
        long At(double q) => sorted[Math.Max(1, (int)Math.Ceiling(q * sorted.Length)) - 1];
        return new JudgeLatencySummary { N = sorted.Length, P50Ms = At(0.5), P95Ms = At(0.95), MaxMs = sorted[^1] };
    }
}

/// <summary>격상 신호의 기준 하나.</summary>
public sealed record PromotionCheck
{
    /// <summary>
    /// <c>judged</c>(ML 이 답한 판정 수) · <c>defect_samples</c> · <c>ok_samples</c>(ML 점수와 사람 라벨이 함께 있는 불량 · 정상 수) ·
    /// <c>recall</c>(정상 오경보를 상한으로 묶었을 때 잡은 불량의 비율) · <c>recall_vs_vlm</c>(같은 값을 VLM 의 불량 재현율과 견줌) ·
    /// <c>recall_answered</c>(모델이 실제로 낸 답이 잡은 불량의 비율 — 판정을 맡기면 쓰이는 답이다) · <c>recall_answered_vs_vlm</c>(그 값을 VLM 과 견줌) ·
    /// <c>recall_confident</c>(<c>recall</c> 의 단측 95 % 신뢰 하한 — 이것만 모자라면 신호는 미달이 아니라 부재다) ·
    /// <c>false_alarm</c>(정상을 불량으로 부른 비율) · <c>agreement</c>(VLM 과의 일치율). <c>false_alarm</c> 만 <c>value</c> ≤ <c>limit</c>,
    /// 나머지는 <c>value</c> ≥ <c>limit</c> 이어야 충족이다.
    /// </summary>
    [JsonPropertyName("rule")] public required string Rule { get; init; }

    /// <summary>지금 값 — 잴 표본이 없으면 생략.</summary>
    [JsonPropertyName("value")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? Value { get; init; }

    /// <summary>넘어야(넘지 말아야) 하는 값 — 설치 설정값이고, <c>recall_vs_vlm</c> · <c>recall_answered_vs_vlm</c> 은 VLM 의 재현율이다(잴 수 없으면 생략).</summary>
    [JsonPropertyName("limit")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? Limit { get; init; }

    /// <summary>충족했는가 — 잴 수 없으면 생략(미달과 가른다).</summary>
    [JsonPropertyName("met")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? Met { get; init; }
}
