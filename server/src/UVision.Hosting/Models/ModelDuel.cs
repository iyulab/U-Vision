using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>
/// 두 모델 판의 겨루기 한 번(wire · 디스크 <c>{scenario}/training/duels/{candidate}-vs-{champion}.json</c>) — 둘 다 배운 적 없는 같은 사진에
/// 두 판이 낸 답과, 그것으로 내린 판결. 한 짝은 한 번만 겨룬다: 시험지가 늘 때마다 다시 겨루면 언젠가 운으로 이긴다.
/// </summary>
public sealed record ModelDuel
{
    /// <summary>새 판.</summary>
    [JsonPropertyName("candidate")] public required string Candidate { get; init; }

    /// <summary>겨룰 때 쓰던 판.</summary>
    [JsonPropertyName("champion")] public required string Champion { get; init; }

    /// <summary>모든 규칙을 지켰는가 — 쓰는 판으로 바꾸는 것은 따로 정한다(<c>GET …/models/swap</c>).</summary>
    [JsonPropertyName("passed")] public required bool Passed { get; init; }

    [JsonPropertyName("at")] public required string At { get; init; }

    /// <summary>두 판이 모두 답한 시험지 장수 = <c>items</c> 의 수.</summary>
    [JsonPropertyName("photos")] public required int Photos { get; init; }

    [JsonPropertyName("candidate_wrong")] public required int CandidateWrong { get; init; }
    [JsonPropertyName("champion_wrong")] public required int ChampionWrong { get; init; }

    /// <summary>판결의 이유 — 졌을 때도 같은 모양으로 모두 있다.</summary>
    [JsonPropertyName("rules")] public required IReadOnlyList<DuelRule> Rules { get; init; }

    [JsonPropertyName("items")] public required IReadOnlyList<DuelItem> Items { get; init; }

    /// <summary>둘 중 한 판이 읽지 못해 뺀 사진 수 — 없으면 생략.</summary>
    [JsonPropertyName("skipped")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Skipped { get; init; }

    /// <summary>둘 중 한 판이 학습에 쓴 사진이라 뺀 수 — 없으면 생략.</summary>
    [JsonPropertyName("learned")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Learned { get; init; }

    /// <summary>무엇으로 학습했는지 기록이 없는 판 — 시험지를 이미 배웠을 수 있어 점수가 부풀었을 수 있다. 없으면 생략.</summary>
    [JsonPropertyName("unknown_training_data")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? UnknownTrainingData { get; init; }

    /// <summary>쓰는 판이 배우지 않은 클래스의 시험지라 견주지 않은 장수 — 없으면 생략.</summary>
    [JsonPropertyName("untaught")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Untaught { get; init; }

    /// <summary>답한 사람이 예측을 보고 답한 시험지 장수 — 없으면 생략. 보고 답한 정답은 그때 보인 판정 쪽으로 끌린다.</summary>
    [JsonPropertyName("saw_prediction")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? SawPrediction { get; init; }
}

/// <summary>시험지 한 장 — 정답과 두 판의 답.</summary>
public sealed record DuelItem
{
    [JsonPropertyName("date")] public required string Date { get; init; }
    [JsonPropertyName("image_id")] public required string ImageId { get; init; }

    /// <summary>사람이 확정한 클래스.</summary>
    [JsonPropertyName("truth")] public required string Truth { get; init; }

    [JsonPropertyName("candidate")] public required string Candidate { get; init; }
    [JsonPropertyName("champion")] public required string Champion { get; init; }

    /// <summary>같은 물건을 찍은 사진들의 묶음 — 오차 구간이 묶음을 증거 하나로 센다. 없으면 생략.</summary>
    [JsonPropertyName("group_id")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? GroupId { get; init; }
}

/// <summary>규칙 하나의 값 · 허용 · 통과 여부.</summary>
public sealed record DuelRule
{
    /// <summary>
    /// <c>photos</c>(<c>value</c> 장 ≥ <c>limit</c>) · <c>error_margin</c>(새 판의 오답률이 쓰던 판보다 높더라도 많아야 <c>value</c> ≤ <c>limit</c>,
    /// 95% 구간의 위 끝) · <c>must_catch</c>(놓치면 안 되는 <c>class</c> 를 새 판이 <c>value</c> 장, 쓰던 판이 <c>limit</c> 장 잡음). 바꾼 뒤 지켜보기의
    /// <c>worse</c> · <c>worse_miss</c> 는 새 판만 틀린(놓친) 수가 <c>value</c>, 앞 판만 틀린(놓친) 수가 <c>limit</c>.
    /// </summary>
    [JsonPropertyName("rule")] public required string Rule { get; init; }

    [JsonPropertyName("passed")] public required bool Passed { get; init; }
    [JsonPropertyName("value")] public required double Value { get; init; }
    [JsonPropertyName("limit")] public required double Limit { get; init; }

    /// <summary>오답률 차이의 95% 구간 아래 끝(<c>error_margin</c>).</summary>
    [JsonPropertyName("low")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? Low { get; init; }

    /// <summary>클래스(<c>must_catch</c>).</summary>
    [JsonPropertyName("class")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Class { get; init; }

    /// <summary>그 클래스의 시험지 장수(<c>must_catch</c>).</summary>
    [JsonPropertyName("photos")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Photos { get; init; }
}

/// <summary>마지막으로 겨루지 못한 시도(디스크 <c>{scenario}/training/duels/attempt.json</c>) — 다음 점검이 다시 한다.</summary>
public sealed record DuelAttempt
{
    [JsonPropertyName("candidate")] public required string Candidate { get; init; }
    [JsonPropertyName("champion")] public required string Champion { get; init; }
    [JsonPropertyName("at")] public required string At { get; init; }
    [JsonPropertyName("detail")] public required string Detail { get; init; }
}

/// <summary><c>GET /scenarios/{id}/models/duel</c> 응답 — 지금 겨루기가 어디에 있는가와 그 결과.</summary>
public sealed record ModelDuelStatus
{
    /// <summary>
    /// <c>off</c>(학습기나 전용 ML 이 mloop 가 아니거나 학습하지 않는 유형) · <c>simulated</c>(모의 판은 겨루지 않는다) · <c>no_champion</c>(쓰는 판이 없다) ·
    /// <c>no_candidate</c>(쓰는 판보다 새 판이 없다) · <c>waiting</c>(시험지가 모자란다 — 후보는 기다린다) · <c>ready</c>(다음 점검에서 겨룬다) ·
    /// <c>failed</c>(마지막 시도가 실패 — 다음 점검에서 다시) · <c>decided</c>(<c>duel</c> 이 지금 짝의 결과).
    /// </summary>
    [JsonPropertyName("state")] public required string State { get; init; }

    [JsonPropertyName("candidate")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Candidate { get; init; }

    [JsonPropertyName("champion")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Champion { get; init; }

    /// <summary>지금 이 짝에 쓸 수 있는 시험지 장수(<c>waiting</c> · <c>ready</c> · <c>failed</c>).</summary>
    [JsonPropertyName("photos")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Photos { get; init; }

    [JsonPropertyName("photos_needed")] public required int PhotosNeeded { get; init; }

    /// <summary>놓치면 안 되는데 시험지에 한 장도 없는 클래스 — 없으면 생략.</summary>
    [JsonPropertyName("missing_classes")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? MissingClasses { get; init; }

    [JsonPropertyName("last_attempt")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DuelAttempt? LastAttempt { get; init; }

    /// <summary>지금 짝의 결과(<c>decided</c>), 아니면 가장 최근에 끝난 겨루기 — 없으면 생략.</summary>
    [JsonPropertyName("duel")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ModelDuel? Duel { get; init; }
}
