using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>문제의 상태 — 단일 출처.</summary>
public static class QuestionState
{
    /// <summary>풀이자에게 나갔고 아직 답이 없다.</summary>
    public const string Open = "open";

    /// <summary>예 / 아니오로 답해 라벨이 됐다.</summary>
    public const string Answered = "answered";

    /// <summary>«모르겠음» — 라벨이 아니라 기권으로 기록됐다.</summary>
    public const string Abstained = "abstained";

    /// <summary>답하기 전에 그 사진에 다른 경로로 라벨이 붙어 거둬들였다 — 라벨을 덮어쓰지 않는다.</summary>
    public const string Withdrawn = "withdrawn";
}

/// <summary>문제 사진의 출처 — 단일 출처. 판정 결과 사진은 값이 없다.</summary>
public static class QuestionSource
{
    /// <summary>정답을 아는 기준 이미지를 심었다(측정용 흐름의 정답 심기).</summary>
    public const string Reference = "reference";
}

/// <summary>문제 형식 — 단일 출처.</summary>
public static class QuestionForm
{
    /// <summary>«이 사진은 클래스 중 무엇인가» — 클래스 전부 중에서 고른다.</summary>
    public const string Single = "single";

    /// <summary>
    /// «이 사진은 ○○가 맞나요?» — 결정된 클래스(<see cref="StoredQuestion.PredictedClass"/>)를 보이고 맞다 / 아니다(→ 나머지 클래스 중 고르기) /
    /// 모르겠음으로 답한다. 선별 시나리오에서 판정원이 클래스를 낸 사진에만 쓴다 — 기권한 사진은 클래스가 없어 <see cref="Single"/> 이다.
    /// </summary>
    public const string Confirm = "confirm";
}

/// <summary>
/// 디스크에 영속화되는 문제 한 건 — <c>{scenario}/questions/{question_id}.json</c>. 라벨 사이드카와 분리된 추가 기록이라
/// 지워도 라벨 · 판정은 바뀌지 않는다. 출제 이유와 선택 점수가 남아 라벨이 어떤 경로로 모였는지 나중에 가를 수 있다.
/// </summary>
public sealed record StoredQuestion
{
    [JsonPropertyName("question_id")] public required string QuestionId { get; init; }

    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    /// <summary>묻는 사진의 날짜 버킷 · 이미지 id — 결과 이미지 엔드포인트의 키와 같다.</summary>
    [JsonPropertyName("date")] public required string Date { get; init; }

    [JsonPropertyName("image_id")] public required string ImageId { get; init; }

    /// <summary><see cref="QuestionForm"/>.</summary>
    [JsonPropertyName("form")] public required string Form { get; init; }

    /// <summary>이 문제로 모은 라벨의 출제 흐름(<c>learn</c> · 시험 문제는 <c>measure</c>) — 라벨 이벤트의 표식과 같은 값.</summary>
    [JsonPropertyName("stream")] public required string Stream { get; init; }

    /// <summary>출제 이유(<c>random</c> · <c>uncertain</c> · <c>random_floor</c> · <c>cold_start</c> · <c>exam</c> · <c>referred</c>).</summary>
    [JsonPropertyName("reason")] public required string Reason { get; init; }

    /// <summary>선택 점수(불확실도 — 확률이 아니다). 무작위로 골랐으면 없다.</summary>
    [JsonPropertyName("score")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? Score { get; init; }

    /// <summary>
    /// 고르던 순간의 후보 수 — 무작위로 고른 문제(<c>random_floor</c> · <c>cold_start</c> · <c>random</c>)가 그 걸음에서 뽑힐 확률을
    /// 나중에 다시 만들려고 남긴다. 아직 라벨 확인 전의 수라 확률의 근사다. 심은 문제에는 없다.
    /// </summary>
    [JsonPropertyName("pool_size")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? PoolSize { get; init; }

    /// <summary>고르던 순간 걸음마다 무작위로 낼 몫(0 ~ 1) — 무작위 규칙이거나 심은 문제이면 없다.</summary>
    [JsonPropertyName("random_floor")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? RandomFloor { get; init; }

    /// <summary>시험 문제(<c>exam</c>)를 내던 때의 시험 몫 — <c>pool_size</c> 와 함께 그 사진이 뽑힐 확률을 다시 만든다. 다른 문제에는 없다.</summary>
    [JsonPropertyName("exam_share")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? ExamShare { get; init; }

    [JsonPropertyName("created_at")] public required string CreatedAt { get; init; }

    /// <summary>
    /// 사진의 출처(<see cref="QuestionSource"/>). 판정 결과 사진이면 없다 — 심은 문제(정답을 아는 기준 이미지)만 적힌다. 서버 안의
    /// 기록이며 풀이자에게 보이는 응답에는 실리지 않는다.
    /// </summary>
    [JsonPropertyName("source")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Source { get; init; }

    /// <summary>심은 문제의 기준 이미지 id(<c>references</c> 의 ref id).</summary>
    [JsonPropertyName("source_ref")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? SourceRef { get; init; }

    /// <summary>심은 문제의 정답 클래스 — 답을 채점할 때만 읽는다(풀이자에게 보이지 않는다).</summary>
    [JsonPropertyName("source_truth")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? SourceTruth { get; init; }

    /// <summary>
    /// 확인형(<see cref="QuestionForm.Confirm"/>) 문제가 보이는 결정된 클래스. 다른 형식이면 없다. 눈가림 흐름(측정용)에는 쓰지 않는다 — 예측을 보이면
    /// «맞다» 쪽으로 쏠린다.
    /// </summary>
    [JsonPropertyName("predicted_class")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? PredictedClass { get; init; }

    /// <summary>
    /// 확인형에서 풀이자가 «아니다» 를 눌렀는가 — 고른 클래스가 예측과 다르거나, «아니다» 뒤 «모르겠음» 이면 true. 라벨이 아니라 문제 기록에만 남는
    /// «예측이 틀렸다» 신호다(<see cref="Answer"/> 는 고른 클래스 하나). 답하기 전이거나 «맞다» 면 없다.
    /// </summary>
    [JsonPropertyName("rejected_predicted")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? RejectedPredicted { get; init; }

    /// <summary>이 사진을 «모르겠음» 으로 넘긴 장치 id(<c>referred</c> 문제에만) — 다른 풀이자에게 먼저 묻고, 넘긴 장치에는 물을 것이 더 없을 때만 묻는다.</summary>
    [JsonPropertyName("referred_by")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ReferredBy { get; init; }

    /// <summary>문제를 받은 풀이자(장치 id). 아직 아무도 받지 않은 넘긴 사진이면 "".</summary>
    [JsonPropertyName("asked_to")] public required string AskedTo { get; init; }

    /// <summary><see cref="QuestionState"/>.</summary>
    [JsonPropertyName("state")] public required string State { get; init; }

    [JsonPropertyName("closed_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ClosedAt { get; init; }

    /// <summary>답한 클래스(<see cref="QuestionState.Answered"/> 일 때).</summary>
    [JsonPropertyName("answer")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Answer { get; init; }

    /// <summary>답한 풀이자(장치 id).</summary>
    [JsonPropertyName("answered_by")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? AnsweredBy { get; init; }
}

/// <summary><c>GET {api}/questions/next</c> 응답 — 풀이자에게 보이는 문제. 사진은 결과 이미지 엔드포인트로 받는다.</summary>
public sealed record QuestionResponse
{
    [JsonPropertyName("question_id")] public required string QuestionId { get; init; }

    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    [JsonPropertyName("date")] public required string Date { get; init; }

    [JsonPropertyName("image_id")] public required string ImageId { get; init; }

    [JsonPropertyName("form")] public required string Form { get; init; }

    /// <summary>고를 수 있는 클래스 id — «모르겠음» 은 별도(<see cref="QuestionAnswerInput.Abstain"/>).</summary>
    [JsonPropertyName("choices")] public required IReadOnlyList<string> Choices { get; init; }

    [JsonPropertyName("reason")] public required string Reason { get; init; }

    /// <summary>확인형(<c>confirm</c>)이면 «○○가 맞나요?» 의 ○○ 클래스 id. 그 밖의 형식에는 없다.</summary>
    [JsonPropertyName("predicted_class")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? PredictedClass { get; init; }

    [JsonPropertyName("created_at")] public required string CreatedAt { get; init; }
}

/// <summary><c>POST {api}/questions/refer</c> 요청 본문(snake_case wire) — 결과 한 건을 다른 사람의 사진 확인 줄로 넘긴다.</summary>
public sealed record QuestionReferInput
{
    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    [JsonPropertyName("date")] public required string Date { get; init; }

    [JsonPropertyName("image_id")] public required string ImageId { get; init; }

    /// <summary>넘기는 장치 id. 선택 — 누락 시 "".</summary>
    [JsonPropertyName("by")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? By { get; init; }
}

/// <summary>사진 확인 줄에 오른 문제 — 이미 줄에 있던 사진이면 그 문제의 id 다.</summary>
public sealed record QuestionReferResponse
{
    [JsonPropertyName("question_id")] public required string QuestionId { get; init; }
}

/// <summary><c>POST {api}/questions/answer</c> 요청 본문(snake_case wire) — <c>choice</c> 와 <c>abstain</c> 중 정확히 하나.</summary>
public sealed record QuestionAnswerInput
{
    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    [JsonPropertyName("question_id")] public required string QuestionId { get; init; }

    /// <summary>고른 클래스 id.</summary>
    [JsonPropertyName("choice")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Choice { get; init; }

    /// <summary>«모르겠음» — 라벨이 아니라 기권으로 기록된다.</summary>
    [JsonPropertyName("abstain")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Abstain { get; init; }

    /// <summary>
    /// 확인형 문제에서 «아니다» 를 누른 뒤 «모르겠음» 으로 답한 경우 true — 클래스를 고르면 서버가 예측과 달라서 알 수 있어 보낼 필요가 없다. 다른 형식에서는 무시된다.
    /// </summary>
    [JsonPropertyName("rejected_predicted")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool RejectedPredicted { get; init; }

    /// <summary>풀이자(장치 id). 선택 — 누락 시 "".</summary>
    [JsonPropertyName("by")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? By { get; init; }
}

/// <summary>답이 기록된 결과 — <c>recorded</c> 는 <c>label</c> 또는 <c>abstain</c>.</summary>
public sealed record QuestionAnswerResponse
{
    [JsonPropertyName("question_id")] public required string QuestionId { get; init; }

    [JsonPropertyName("recorded")] public required string Recorded { get; init; }
}
