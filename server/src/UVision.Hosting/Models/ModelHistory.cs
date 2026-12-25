using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary><c>GET /scenarios/{id}/models/history</c> 응답 — 전용 모델에 지금까지 일어난 일과, 엔진이 스스로 움직이는 규칙의 지금 값.</summary>
public sealed record ModelHistoryResponse
{
    /// <summary>새것부터.</summary>
    [JsonPropertyName("events")] public required IReadOnlyList<ModelHistoryEvent> Events { get; init; }

    [JsonPropertyName("rules")] public required ModelAutomationRules Rules { get; init; }
}

/// <summary>일어난 일 하나 — 학습 · 겨루기 · 교체의 기록에서 모은다.</summary>
public sealed record ModelHistoryEvent
{
    [JsonPropertyName("at")] public required string At { get; init; }

    /// <summary>
    /// <c>train_started</c> · <c>train_finished</c> · <c>train_failed</c> · <c>train_cancelled</c> · <c>train_not_started</c>(스스로 시작하려다 못 함) ·
    /// <c>duel_passed</c> · <c>duel_lost</c> · <c>swapped</c> · <c>kept</c> · <c>rolled_back</c> · <c>held</c> · <c>reopened</c> ·
    /// <c>promoted</c>(사람이 쓰는 판을 고름). 통과해 바로 바꾼 겨루기는 <c>swapped</c> 하나로만 나온다.
    /// </summary>
    [JsonPropertyName("kind")] public required string Kind { get; init; }

    /// <summary>엔진이 스스로 한 일인가.</summary>
    [JsonPropertyName("auto")] public required bool Auto { get; init; }

    /// <summary>한 사람 — 엔진이 했으면 <c>engine</c>, 적지 않았으면 빈 글자.</summary>
    [JsonPropertyName("by")] public required string By { get; init; }

    /// <summary>학습이 낸 판(<c>train_finished</c>), 겨룬 새 판(<c>duel_*</c>), 그 밖에는 이 일 뒤에 쓰는 판.</summary>
    [JsonPropertyName("version")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Version { get; init; }

    /// <summary>견준 다른 판 또는 바꾸기 전 판.</summary>
    [JsonPropertyName("other")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Other { get; init; }

    /// <summary>두 판이 함께 푼 시험지 장수.</summary>
    [JsonPropertyName("photos")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Photos { get; init; }

    [JsonPropertyName("version_wrong")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? VersionWrong { get; init; }

    [JsonPropertyName("other_wrong")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? OtherWrong { get; init; }

    /// <summary>사람이 남긴 메모, 또는 실패한 까닭.</summary>
    [JsonPropertyName("note")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Note { get; init; }

    /// <summary>학습 기록(<c>train_*</c>).</summary>
    [JsonPropertyName("run_id")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? RunId { get; init; }

    /// <summary>학습에 쓴 데이터셋(<c>train_*</c>).</summary>
    [JsonPropertyName("export_id")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ExportId { get; init; }

    /// <summary>엔진이 스스로 시작한 근거(<c>train_started</c>).</summary>
    [JsonPropertyName("start")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public TrainingAutoStart? Start { get; init; }

    /// <summary>걸린 시간(분, <c>train_finished</c>).</summary>
    [JsonPropertyName("minutes")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Minutes { get; init; }

    /// <summary>이 일의 근거가 된 두 판의 답 — <c>GET …/models/duels/{candidate}/{champion}</c> 으로 연다.</summary>
    [JsonPropertyName("proof")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ModelDuelRef? Proof { get; init; }
}

/// <summary>두 판이 같은 사진에 낸 답의 자리.</summary>
public sealed record ModelDuelRef
{
    [JsonPropertyName("candidate")] public required string Candidate { get; init; }
    [JsonPropertyName("champion")] public required string Champion { get; init; }

    /// <summary>바꾼 뒤 지켜보며 물은 답이면 참 — 겨루기의 답이면 거짓.</summary>
    [JsonPropertyName("watch")] public required bool Watch { get; init; }
}

/// <summary>엔진이 스스로 배우고 겨루고 바꾸는 규칙의 지금 값 — 앞의 둘은 시나리오가, 나머지는 설치 설정(<c>UVision:Training</c>)이 정한다.</summary>
public sealed record ModelAutomationRules
{
    /// <summary>첫 모델은 클래스마다 확정 라벨이 이만큼 모이면 배운다.</summary>
    [JsonPropertyName("min_per_class")] public required int MinPerClass { get; init; }

    /// <summary>새 확정 라벨이 이만큼 모이면 다시 배운다.</summary>
    [JsonPropertyName("rebuild_min_new_labels")] public required int RebuildMinNewLabels { get; init; }

    [JsonPropertyName("auto_retrain")] public required bool AutoRetrain { get; init; }
    [JsonPropertyName("auto_swap")] public required bool AutoSwap { get; init; }
    [JsonPropertyName("check_minutes")] public required int CheckMinutes { get; init; }
    [JsonPropertyName("min_interval_hours")] public required double MinIntervalHours { get; init; }
    [JsonPropertyName("duel_min_photos")] public required int DuelMinPhotos { get; init; }
    [JsonPropertyName("duel_margin")] public required double DuelMargin { get; init; }

    /// <summary>바꾼 뒤 시험지를 이만큼 볼 때까지 앞 판과 견준다.</summary>
    [JsonPropertyName("watch_photos")] public required int WatchPhotos { get; init; }

    /// <summary>되돌림이 이만큼 잇따르면 교체를 멈춘다 — 0 이면 멈추지 않는다.</summary>
    [JsonPropertyName("hold_after_rollbacks")] public required int HoldAfterRollbacks { get; init; }

    [JsonPropertyName("hold_window_days")] public required int HoldWindowDays { get; init; }
}
