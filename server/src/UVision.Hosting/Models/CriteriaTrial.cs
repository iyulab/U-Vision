using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>
/// 판정 기준 글의 시험 한 번(wire · 디스크 <c>{scenario}/criteria/trials/{number}.json</c>) — 답이 있는 사진에 지금 글과 새 글로 새로 물은 답과,
/// 그것으로 내린 판결. 시험은 글을 바꾸지 않는다: 쓰는 것은 사람이 시나리오를 저장하는 일이다.
/// </summary>
public sealed record CriteriaTrial
{
    /// <summary>이 시나리오에서 몇 번째 시험인가(1 부터).</summary>
    [JsonPropertyName("number")] public required int Number { get; init; }

    /// <summary>시험을 시작할 때 쓰던 글.</summary>
    [JsonPropertyName("current")] public required string Current { get; init; }

    /// <summary>견준 새 글.</summary>
    [JsonPropertyName("proposed")] public required string Proposed { get; init; }

    /// <summary><c>running</c> · <c>stopped</c>(사람이 멈췄거나 엔진이 다시 켜졌다) · <c>failed</c>(모델 서버가 답하지 않았다) · <c>done</c>. 멈춘 것과 실패한 것은 같은 글로 다시 시작하면 이어서 한다.</summary>
    [JsonPropertyName("state")] public required string State { get; init; }

    [JsonPropertyName("started_at")] public required string StartedAt { get; init; }

    [JsonPropertyName("finished_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? FinishedAt { get; init; }

    /// <summary>물을 사진 수 — 뺀 것(<c>skipped</c>) 포함.</summary>
    [JsonPropertyName("planned")] public required int Planned { get; init; }

    /// <summary>두 글의 답을 모두 받은 사진들.</summary>
    [JsonPropertyName("items")] public required IReadOnlyList<CriteriaTrialItem> Items { get; init; }

    /// <summary>사진 파일이 없거나 모델이 그 사진에만 답하지 않아 뺀 수 — 없으면 생략.</summary>
    [JsonPropertyName("skipped")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Skipped { get; init; }

    /// <summary>
    /// <c>done</c> 의 판결: <c>passed</c>(지금 글보다 나쁘지 않고 꼭 잡을 것을 더 놓치지 않는다) · <c>not_passed</c> · <c>too_few</c>(무작위로 떼어 둔
    /// 시험지가 모자라다 — 사진별 답만 본다) · <c>repeated</c>(네 번째부터는 새로 답한 시험지가 더 있어야 말한다).
    /// </summary>
    [JsonPropertyName("verdict")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Verdict { get; init; }

    /// <summary>판결의 이유(<c>passed</c> · <c>not_passed</c>) — 겨루기와 같은 규칙이고 <c>candidate</c> 가 새 글이다.</summary>
    [JsonPropertyName("rules")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<DuelRule>? Rules { get; init; }

    /// <summary>다시 말하려면 더 필요한 새 시험지 장수(<c>repeated</c>).</summary>
    [JsonPropertyName("photos_short")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? PhotosShort { get; init; }

    /// <summary>놓치면 안 되는데 시험지에 한 장도 없는 클래스(<c>too_few</c>) — 없으면 생략.</summary>
    [JsonPropertyName("missing_classes")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? MissingClasses { get; init; }
}

/// <summary>시험 사진 한 장 — 정답과 두 글의 답.</summary>
public sealed record CriteriaTrialItem
{
    [JsonPropertyName("date")] public required string Date { get; init; }
    [JsonPropertyName("image_id")] public required string ImageId { get; init; }

    /// <summary>사람이 확정한 클래스.</summary>
    [JsonPropertyName("truth")] public required string Truth { get; init; }

    /// <summary>지금 글의 답 — 모델이 판단을 보류했으면 생략.</summary>
    [JsonPropertyName("current")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Current { get; init; }

    /// <summary>새 글의 답 — 모델이 판단을 보류했으면 생략.</summary>
    [JsonPropertyName("proposed")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Proposed { get; init; }

    /// <summary>무작위로 떼어 둔 시험지인가 — 아니면 사람이 고치거나 학습용으로 답한 사진이라 판결에 쓰지 않는다.</summary>
    [JsonPropertyName("exam")] public required bool Exam { get; init; }

    /// <summary>답한 사람이 예측을 보고 답했는가 — 그때의 글 쪽으로 끌린 정답이다. 모르면 생략.</summary>
    [JsonPropertyName("saw_prediction")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? SawPrediction { get; init; }

    [JsonPropertyName("group_id")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? GroupId { get; init; }
}

/// <summary>시험의 요약 — 바꾼 기록에 붙는다.</summary>
public sealed record CriteriaTrialSummary
{
    [JsonPropertyName("number")] public required int Number { get; init; }
    [JsonPropertyName("photos")] public required int Photos { get; init; }
    [JsonPropertyName("current_wrong")] public required int CurrentWrong { get; init; }
    [JsonPropertyName("proposed_wrong")] public required int ProposedWrong { get; init; }

    /// <summary>꼭 잡을 클래스의 사진을 그렇지 않은 클래스로 답한 수. 판단 보류는 사람이 보므로 놓침이 아니다.</summary>
    [JsonPropertyName("current_missed")] public required int CurrentMissed { get; init; }
    [JsonPropertyName("proposed_missed")] public required int ProposedMissed { get; init; }

    [JsonPropertyName("verdict")] public required string Verdict { get; init; }
}

/// <summary>판정 기준 글을 바꾼 일 하나(디스크 <c>{scenario}/criteria/log.jsonl</c>).</summary>
public sealed record CriteriaChange
{
    [JsonPropertyName("at")] public required string At { get; init; }
    [JsonPropertyName("from")] public required string From { get; init; }
    [JsonPropertyName("to")] public required string To { get; init; }

    /// <summary>바꾸기 전에 두 글을 견준 시험 — 시험하지 않고 바꿨으면 생략.</summary>
    [JsonPropertyName("trial")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public CriteriaTrialSummary? Trial { get; init; }
}

/// <summary><c>POST /scenarios/{id}/criteria/trial</c> 요청.</summary>
public sealed record CriteriaTrialInput
{
    /// <summary>시험할 새 글.</summary>
    [JsonPropertyName("criteria")] public required string Criteria { get; init; }
}

/// <summary><c>GET /scenarios/{id}/criteria</c> 응답 — 지금 시험할 수 있는 사진, 마지막 시험, 바꾼 기록.</summary>
public sealed record CriteriaStatus
{
    /// <summary>시험할 수 없는 유형이면 그 까닭 — 시험할 수 있으면 생략.</summary>
    [JsonPropertyName("unavailable")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Unavailable { get; init; }

    /// <summary>지금 시작하면 물을 사진 수 — 한 장에 두 번 묻는다.</summary>
    [JsonPropertyName("photos")] public required int Photos { get; init; }

    /// <summary>그 가운데 무작위로 떼어 둔 시험지.</summary>
    [JsonPropertyName("exam_photos")] public required int ExamPhotos { get; init; }

    /// <summary>좋고 나쁨을 말하는 데 필요한 시험지 장수.</summary>
    [JsonPropertyName("photos_needed")] public required int PhotosNeeded { get; init; }

    /// <summary>마지막 시험 — 한 번도 하지 않았으면 생략.</summary>
    [JsonPropertyName("trial")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public CriteriaTrial? Trial { get; init; }

    /// <summary><c>trial</c> 의 요약(<c>done</c>).</summary>
    [JsonPropertyName("trial_summary")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public CriteriaTrialSummary? TrialSummary { get; init; }

    /// <summary>판정 기준을 바꾼 일 — 최신 먼저. 기록을 시작하기 전의 것은 없다.</summary>
    [JsonPropertyName("changes")] public required IReadOnlyList<CriteriaChange> Changes { get; init; }
}
