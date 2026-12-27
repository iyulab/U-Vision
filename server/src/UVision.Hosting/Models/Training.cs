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

    /// <summary>엔진이 스스로 시작한 학습이면 그 근거(사람이 시작했으면 없다). <see cref="StartedBy"/> 는 호출자가 적는 글이라 이것으로 가른다.</summary>
    [JsonPropertyName("auto")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public TrainingAutoStart? Auto { get; init; }

    [JsonPropertyName("started_at")] public required string StartedAt { get; init; }
    [JsonPropertyName("updated_at")] public required string UpdatedAt { get; init; }

    [JsonPropertyName("completed_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? CompletedAt { get; init; }
}

/// <summary>엔진이 스스로 학습을 시작한 근거(wire).</summary>
public sealed record TrainingAutoStart
{
    /// <summary><c>first_build</c>(첫 모델 — 기준을 채운 클래스가 둘 이상) | <c>new_labels</c>(새 라벨이 재학습 기준에 닿음) |
    /// <c>new_class</c>(모델이 배운 적 없는 클래스가 <c>min_per_class</c> 를 채움).</summary>
    [JsonPropertyName("why")] public required string Why { get; init; }

    /// <summary>근거가 된 새 확정 라벨 수 — 첫 모델이면 학습에 쓸 확정 라벨 전부, 새 클래스면 그 클래스의 라벨.</summary>
    [JsonPropertyName("new_labels")] public required int NewLabels { get; init; }

    /// <summary>그때의 기준 — 재학습이면 <c>rebuild_min_new_labels</c>, 첫 모델 · 새 클래스면 <c>min_per_class</c>.</summary>
    [JsonPropertyName("threshold")] public required int Threshold { get; init; }

    /// <summary>기준을 채운 새 클래스 — <c>why</c> 가 <c>new_class</c> 일 때.</summary>
    [JsonPropertyName("classes")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? Classes { get; init; }
}

/// <summary>자동 재학습의 지금 판정(wire) — 콘솔은 이 값으로 문장을 짓는다.</summary>
public sealed record TrainingAutoStatus
{
    /// <summary>자동 재학습이 켜져 있는가(<c>UVision:Training:AutoRetrain</c>). 꺼져 있으면 아래 판정은 «켜져 있다면» 의 값이다.</summary>
    [JsonPropertyName("enabled")] public required bool Enabled { get; init; }

    /// <summary>
    /// 지금 시작할 것인가(다음 점검에서). <c>why</c> 가 이유: <c>in_flight</c>(진행 중인 학습이 있다) · <c>interval</c>(마지막 학습 뒤 최소 간격 전) ·
    /// <c>new_labels</c>(새 라벨이 기준에 닿음 — 시작) · <c>new_class</c>(배운 적 없는 클래스가 기준을 채움 — 시작) · <c>not_enough_labels</c> · <c>first_build</c>(첫 모델 — 시작) · <c>first_build_not_ready</c>
    /// (기준을 채운 클래스가 둘이 안 됨) · <c>basis_unknown</c>(지금 모델이 어떤 데이터로 학습했는지 몰라 새 라벨을 셀 수 없다 — 스스로 시작하지 않는다).
    /// </summary>
    [JsonPropertyName("start")] public required bool Start { get; init; }

    [JsonPropertyName("why")] public required string Why { get; init; }

    /// <summary>새 확정 라벨 수(재학습) 또는 첫 모델을 여는 둘째 클래스의 수(검사는 OK 와 가장 많은 불량 가운데 적은 쪽). 셀 수 없으면 없다.</summary>
    [JsonPropertyName("new_labels")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? NewLabels { get; init; }

    /// <summary>재학습이면 <c>rebuild_min_new_labels</c>, 첫 모델이면 <c>min_per_class</c>.</summary>
    [JsonPropertyName("threshold")] public required int Threshold { get; init; }

    [JsonPropertyName("min_interval_hours")] public required double MinIntervalHours { get; init; }

    /// <summary>최소 간격이 끝나는 시각(ISO 8601) — <c>why</c> 가 <c>interval</c> 일 때.</summary>
    [JsonPropertyName("next_eligible_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? NextEligibleAt { get; init; }

    [JsonPropertyName("check_minutes")] public required int CheckMinutes { get; init; }

    /// <summary>마지막 자동 시작 시도 — 실패했으면 그 사정(시작하지 못한 학습은 기록이 남지 않으므로 여기에만 있다).</summary>
    [JsonPropertyName("last_attempt")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public TrainingAutoAttempt? LastAttempt { get; init; }
}

/// <summary>자동 시작 시도 한 번(wire · 디스크 <c>{scenario}/training/auto/attempt.json</c>).</summary>
public sealed record TrainingAutoAttempt
{
    [JsonPropertyName("at")] public required string At { get; init; }

    /// <summary><c>started</c> | <c>failed</c>.</summary>
    [JsonPropertyName("outcome")] public required string Outcome { get; init; }

    /// <summary>시작한 학습(<c>started</c>).</summary>
    [JsonPropertyName("run_id")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? RunId { get; init; }

    /// <summary>시작하지 못한 사정(<c>failed</c>) — 경로는 지운 짧은 문장.</summary>
    [JsonPropertyName("detail")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Detail { get; init; }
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

    /// <summary>자동 재학습의 지금 판정 — 학습 호출이 꺼져 있거나 판정을 읽지 못하면 없다.</summary>
    [JsonPropertyName("auto")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public TrainingAutoStatus? Auto { get; init; }
}
