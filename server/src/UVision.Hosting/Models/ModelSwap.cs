using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary><c>GET /scenarios/{id}/models/swap</c> 응답 — 엔진이 쓰는 판을 스스로 바꾸는가, 지금 무엇을 지켜보는가, 지금까지 무엇을 했는가.</summary>
public sealed record ModelSwapStatus
{
    /// <summary>
    /// <c>off</c>(꺼짐 · 겨루지 않는 설치나 유형) · <c>person</c>(ML 이 판정 권한을 가진 단계 — 바꾸는 것은 사람) · <c>held</c>(교체를 멈춤) ·
    /// <c>auto</c>(겨루기를 통과한 판으로 스스로 바꾼다).
    /// </summary>
    [JsonPropertyName("mode")] public required string Mode { get; init; }

    /// <summary>겨루기를 통과했고 아직 쓰이지 않는 판 — 없으면 생략.</summary>
    [JsonPropertyName("winner")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ModelSwapWinner? Winner { get; init; }

    [JsonPropertyName("hold")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ModelSwapHold? Hold { get; init; }

    /// <summary>엔진이 마지막으로 바꾼 판의 지켜보기 — 끝났으면 <c>outcome</c> 이 있다. 바꾼 적이 없으면 생략.</summary>
    [JsonPropertyName("watch")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ModelWatch? Watch { get; init; }

    /// <summary>
    /// 지켜보며 두 판에 물은 답 — <c>candidate</c> 가 바꾼 판, <c>champion</c> 이 앞 판이고 <c>passed</c> 가 거짓이면 나빠진 것이 분명하다. 규칙은
    /// <c>worse</c> 와 놓치면 안 되는 클래스마다 <c>worse_miss</c>: 바꾼 판만 틀린(놓친) 수가 <c>value</c>, 앞 판만 틀린(놓친) 수가 <c>limit</c>.
    /// </summary>
    [JsonPropertyName("live")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ModelDuel? Live { get; init; }

    /// <summary>한 일 — 새것부터.</summary>
    [JsonPropertyName("events")] public required IReadOnlyList<ModelSwapEvent> Events { get; init; }
}

/// <summary>겨루기를 이긴 판과, 엔진이 그 판으로 바꾸지 않는 까닭.</summary>
public sealed record ModelSwapWinner
{
    [JsonPropertyName("version")] public required string Version { get; init; }

    /// <summary>
    /// 없으면 다음 점검에서 바꾼다. <c>off</c> · <c>authority</c>(판정 권한을 가진 단계) · <c>held</c>(멈춤) · <c>won_while_held</c>(멈춘 동안 이긴 판) ·
    /// <c>served_before</c>(쓰다가 물러난 판) · <c>unknown_training_data</c>(시험지를 이미 배웠을 수 있다) · <c>newer_choice</c>(겨룬 뒤 사람이 판을 골랐다).
    /// </summary>
    [JsonPropertyName("why_not")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? WhyNot { get; init; }
}

/// <summary>교체 멈춤 — 배우고 겨루고 되돌리는 일은 계속하고, 이긴 판으로 바꾸는 것만 멈춘다. 푸는 것은 사람이다.</summary>
public sealed record ModelSwapHold
{
    [JsonPropertyName("at")] public required string At { get; init; }

    /// <summary>멈춘 사람 — 엔진이 멈췄으면 <c>auto</c> 가 참이다.</summary>
    [JsonPropertyName("by")] public required string By { get; init; }

    [JsonPropertyName("auto")] public required bool Auto { get; init; }

    /// <summary>사람이 적은 이유 — 엔진이 멈췄으면 빈 글자(까닭은 잇단 되돌림 하나뿐이다).</summary>
    [JsonPropertyName("note")] public required string Note { get; init; }
}

/// <summary>바꾼 판을 앞 판과 견주며 지켜보기.</summary>
public sealed record ModelWatch
{
    [JsonPropertyName("version")] public required string Version { get; init; }
    [JsonPropertyName("previous")] public required string Previous { get; init; }
    [JsonPropertyName("since")] public required string Since { get; init; }

    /// <summary>바꾼 뒤 답한 시험지 장수(응답에서는 지금 값, 끝났으면 끝난 때의 값).</summary>
    [JsonPropertyName("photos")] public int Photos { get; init; }

    /// <summary>이만큼 보고도 나빠진 것이 분명하지 않으면 지켜보기를 끝낸다.</summary>
    [JsonPropertyName("photos_target")] public required int PhotosTarget { get; init; }

    /// <summary>마지막으로 견준 때의 장수 — 정해진 장수마다만 견준다(볼 때마다 견주면 운으로 되돌린다).</summary>
    [JsonPropertyName("judged")] public int Judged { get; init; }

    /// <summary><c>kept</c>(그대로 씀) · <c>rolled_back</c>(되돌림) · <c>replaced</c>(그 사이 다른 판으로 바뀜) — 지켜보는 중이면 생략.</summary>
    [JsonPropertyName("outcome")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Outcome { get; init; }

    /// <summary>마지막으로 견주지 못한 까닭 — 다음 점검이 다시 한다. 없으면 생략.</summary>
    [JsonPropertyName("last_error")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? LastError { get; init; }
}

/// <summary>한 일 하나.</summary>
public sealed record ModelSwapEvent
{
    [JsonPropertyName("at")] public required string At { get; init; }

    /// <summary><c>swapped</c> · <c>kept</c> · <c>rolled_back</c> · <c>held</c> · <c>reopened</c>.</summary>
    [JsonPropertyName("kind")] public required string Kind { get; init; }

    /// <summary>엔진이 스스로 한 일인가.</summary>
    [JsonPropertyName("auto")] public required bool Auto { get; init; }

    [JsonPropertyName("by")] public required string By { get; init; }

    /// <summary>이 일 뒤에 쓰는 판(<c>swapped</c> · <c>kept</c> · <c>rolled_back</c>).</summary>
    [JsonPropertyName("version")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Version { get; init; }

    /// <summary>견준 다른 판 — 바꾸기 전 판, 또는 되돌려 물러난 판.</summary>
    [JsonPropertyName("other")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Other { get; init; }

    [JsonPropertyName("photos")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Photos { get; init; }

    [JsonPropertyName("version_wrong")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? VersionWrong { get; init; }

    [JsonPropertyName("other_wrong")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? OtherWrong { get; init; }

    /// <summary>사람이 남긴 메모(<c>held</c> · <c>reopened</c>).</summary>
    [JsonPropertyName("note")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Note { get; init; }
}

/// <summary><c>POST …/models/swap/hold</c> · <c>…/reopen</c> 요청.</summary>
public sealed record ModelSwapNote
{
    /// <summary>왜 멈추는지 / 무엇을 확인했는지 — 비우면 400. 다음에 보는 사람이 가장 먼저 읽는다.</summary>
    [JsonPropertyName("note")] public string? Note { get; init; }

    [JsonPropertyName("by")] public string? By { get; init; }
}

/// <summary>디스크 <c>{scenario}/training/swap/state.json</c>.</summary>
public sealed record ModelSwapState
{
    [JsonPropertyName("hold")] public ModelSwapHold? Hold { get; init; }
    [JsonPropertyName("watch")] public ModelWatch? Watch { get; init; }

    /// <summary>적어 두었지만 아직 옮기지 못한 포인터 — 그 사이 엔진이 꺼졌으면 다음 점검이 마저 옮긴다.</summary>
    [JsonPropertyName("move")] public ModelSwapMove? Move { get; init; }

    /// <summary>한 일 — 오래된 것부터.</summary>
    [JsonPropertyName("events")] public IReadOnlyList<ModelSwapEvent> Events { get; init; } = [];
}

public sealed record ModelSwapMove
{
    [JsonPropertyName("from")] public required string From { get; init; }
    [JsonPropertyName("to")] public required string To { get; init; }
    [JsonPropertyName("at")] public required string At { get; init; }
}
