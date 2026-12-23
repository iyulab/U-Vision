using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>학습 한 번의 상태 어휘 — 학습기(MLoop)의 상태를 엔진의 다섯 값으로 접는다.</summary>
public static class TrainingStates
{
    public const string Queued = "queued";
    public const string Running = "running";
    public const string Completed = "completed";
    public const string Failed = "failed";

    /// <summary>사람이 취소해 학습기가 멈춘 학습 — 실패가 아니다(후보는 등록하지 않는다).</summary>
    public const string Cancelled = "cancelled";

    public static bool IsTerminal(string state) => state is Completed or Failed or Cancelled;
}

/// <summary>
/// 관리자가 시작한 전용 ML 학습 한 번의 기록(wire, snake_case) — 디스크 <c>{scenario}/training/{run_id}.json</c>.
/// 학습기가 호스트의 경로를 돌려줘도 여기에는 싣지 않는다(상태 · 짧은 메시지 · 지표 · 시각 · 실험 id 만).
/// </summary>
public sealed record TrainingRun
{
    [JsonPropertyName("run_id")] public required string RunId { get; init; }
    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    /// <summary><c>queued</c> | <c>running</c> | <c>completed</c> | <c>failed</c> | <c>cancelled</c>.</summary>
    [JsonPropertyName("state")] public required string State { get; init; }

    /// <summary>학습에 쓴 데이터셋 export(→ <c>datasets/{export_id}</c>, 재현성).</summary>
    [JsonPropertyName("export_id")] public required string ExportId { get; init; }

    /// <summary>학습기의 모델 칸(<c>uv-{scenario_id}</c>) — 시나리오마다 하나.</summary>
    [JsonPropertyName("model_name")] public required string ModelName { get; init; }

    /// <summary>학습기가 준 잡 id(상태 조회용).</summary>
    [JsonPropertyName("job_id")] public string? JobId { get; init; }

    /// <summary>완료한 학습이 낸 실험 id — 레지스트리 후보 버전이 이것을 가리킨다.</summary>
    [JsonPropertyName("experiment")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Experiment { get; init; }

    /// <summary>완료한 학습의 평가 지표(예: <c>macro_accuracy</c> · <c>log_loss</c>).</summary>
    [JsonPropertyName("metrics")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyDictionary<string, double>? Metrics { get; init; }

    /// <summary>학습기가 알려 준 사정(실패 이유 등) — 경로는 지운 짧은 문장.</summary>
    [JsonPropertyName("message")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Message { get; init; }

    /// <summary>완료한 학습을 레지스트리에 올린 후보 버전(<c>v{n}</c>). 승격은 사람이 한다.</summary>
    [JsonPropertyName("registered_version")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? RegisteredVersion { get; init; }

    /// <summary>
    /// 학습기에 올린 학습 데이터의 id(학습기 쪽 업로드). 학습이 끝나면(완료 · 실패) 엔진이 지우고 이 칸도 비운다 — 남아 있으면 아직
    /// 지우지 못한 것이다(다음 조회에서 다시 지운다). 데이터를 올리지 않는 학습기면 없다.
    /// </summary>
    [JsonPropertyName("data_upload")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? DataUpload { get; init; }

    /// <summary>
    /// 학습기가 이 학습에 대해 마지막으로 답한 시각 — 진행 중인 학습을 읽을 때마다 갱신된다. 오래 비면(콘솔 기준 10분) 학습기가 답하지 않는 것이라
    /// 사람이 «다시 묻기» 나 «멈춘 것으로 처리» 를 고른다. 학습기에 한 번도 묻지 않았거나 끝난 뒤의 기록에는 없을 수 있다.
    /// </summary>
    [JsonPropertyName("learner_seen_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? LearnerSeenAt { get; init; }

    /// <summary>
    /// 사람이 «멈춘 것으로 처리» 한 기록이면 그 사람(요청의 <c>by</c> — 누락 시 빈 문자열). 이때 <c>state</c> 는 <c>failed</c> 이고 엔진은 학습기에
    /// 더 묻지 않는다 — 학습기 쪽 잡은 멈추지 않았을 수 있다(멈추게 하는 것은 취소다).
    /// </summary>
    [JsonPropertyName("abandoned_by")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? AbandonedBy { get; init; }

    /// <summary>
    /// 사람이 취소를 요청해 학습기가 받아들인 시각. <c>state</c> 가 아직 <c>queued</c> · <c>running</c> 이면 학습기가 멈추는 중이고, 멈추면
    /// <c>cancelled</c> 가 된다(멈추기 전에 학습이 끝났으면 <c>completed</c>).
    /// </summary>
    [JsonPropertyName("cancel_requested_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? CancelRequestedAt { get; init; }

    /// <summary>취소를 요청한 사람(요청의 <c>by</c> — 누락 시 빈 문자열).</summary>
    [JsonPropertyName("cancelled_by")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? CancelledBy { get; init; }

    /// <summary>시작한 사람(요청의 <c>by</c> — 누락 시 빈 문자열).</summary>
    [JsonPropertyName("started_by")] public string StartedBy { get; init; } = "";

    [JsonPropertyName("started_at")] public required string StartedAt { get; init; }
    [JsonPropertyName("updated_at")] public required string UpdatedAt { get; init; }

    [JsonPropertyName("completed_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? CompletedAt { get; init; }
}

/// <summary><c>POST /scenarios/{id}/training</c> 요청 본문(wire) — 모두 선택.</summary>
public sealed record StartTrainingInput
{
    /// <summary>학습에 쓸 기존 데이터셋 export. 없으면 지금의 사람 라벨로 새 export 를 만든다.</summary>
    [JsonPropertyName("export_id")] public string? ExportId { get; init; }

    [JsonPropertyName("by")] public string? By { get; init; }
}

/// <summary><c>POST /scenarios/{id}/training/{run_id}/abandon</c> 요청 본문(wire) — 선택.</summary>
public sealed record AbandonTrainingInput
{
    [JsonPropertyName("by")] public string? By { get; init; }
}

/// <summary><c>POST /scenarios/{id}/training/{run_id}/cancel</c> 요청 본문(wire) — 선택.</summary>
public sealed record CancelTrainingInput
{
    [JsonPropertyName("by")] public string? By { get; init; }
}

/// <summary><c>GET /scenarios/{id}/training</c> 응답 — 학습 호출이 켜져 있는지와 최근 학습 기록.</summary>
public sealed record TrainingListResponse
{
    /// <summary>학습 호출 경계가 켜져 있는가(<c>UVision:Training:Provider</c> 가 none 이 아님). 꺼져 있으면 콘솔이 «학습 시작» 을 보이지 않는다.</summary>
    [JsonPropertyName("enabled")] public required bool Enabled { get; init; }

    /// <summary>학습기 이름(<c>none</c> | <c>mock</c> | <c>mloop</c>).</summary>
    [JsonPropertyName("provider")] public required string Provider { get; init; }

    /// <summary>최근 학습 먼저.</summary>
    [JsonPropertyName("runs")] public required IReadOnlyList<TrainingRun> Runs { get; init; }

    /// <summary>
    /// 서버가 이 목록을 읽은 시각 — 경과 · «학습기 마지막 응답» 을 이 시각에 견주면 기기 시계가 틀려도 같은 값이 나온다.
    /// </summary>
    [JsonPropertyName("checked_at")] public string? CheckedAt { get; init; }
}
