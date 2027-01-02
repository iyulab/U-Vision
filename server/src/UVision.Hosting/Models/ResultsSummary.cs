using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary><c>GET {api}/results/summary</c> — 한 구간의 판정을 시나리오마다 센 것. 구간은 서버가 기록한 시각으로 자른다.</summary>
public sealed record ResultsSummary
{
    /// <summary>구간의 시작(포함). ISO-8601 UTC.</summary>
    [JsonPropertyName("from")] public required string From { get; init; }

    /// <summary>구간의 끝(제외). ISO-8601 UTC.</summary>
    [JsonPropertyName("to")] public required string To { get; init; }

    /// <summary>시나리오마다 하나 — 그 구간에 판정이 없는 시나리오도 0 으로 든다.</summary>
    [JsonPropertyName("scenarios")] public required IReadOnlyList<ScenarioResultsSummary> Scenarios { get; init; }
}

/// <summary>시나리오 하나의 구간 집계.</summary>
public sealed record ScenarioResultsSummary
{
    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    /// <summary>기록 전부(기권 · 판정 못함 포함).</summary>
    [JsonPropertyName("total")] public required int Total { get; init; }

    [JsonPropertyName("ok")] public required int Ok { get; init; }

    [JsonPropertyName("ng")] public required int Ng { get; init; }

    /// <summary>판정원이 기권해 사람을 기다리는(기다린) 기록 — <c>ok</c> · <c>ng</c> 에 들지 않는다.</summary>
    [JsonPropertyName("abstained")] public required int Abstained { get; init; }

    /// <summary>판정하지 못하고 사진만 남은 기록(사람이 정한 것도 든다) — <c>ok</c> · <c>ng</c> · <c>abstained</c> 에 들지 않는다.</summary>
    [JsonPropertyName("unjudged")] public required int Unjudged { get; init; }

    /// <summary>판정이 난 기록 가운데 사람이 답한 것(맞다고 한 것도 든다) — 고친 비율의 분모. 기권 · 판정 못함은 세지 않는다.</summary>
    [JsonPropertyName("labeled")] public required int Labeled { get; init; }

    /// <summary>사람 라벨이 판정과 다른 기록 — 기권은 고칠 판정이 없어 세지 않는다.</summary>
    [JsonPropertyName("corrected")] public required int Corrected { get; init; }

    /// <summary>그 가운데 판정은 불량이 아니었는데 사람이 불량으로 고친 것 — 놓친 불량.</summary>
    [JsonPropertyName("corrected_to_ng")] public required int CorrectedToNg { get; init; }

    /// <summary>판정은 불량이었는데 사람이 불량이 아니라고 고친 것 — 오경보.</summary>
    [JsonPropertyName("corrected_to_ok")] public required int CorrectedToOk { get; init; }

    /// <summary>검토가 필요하다고 표시됐고 아직 사람이 답하지 않은 기록(기권 · 판정 못함 포함).</summary>
    [JsonPropertyName("pending")] public required int Pending { get; init; }

    /// <summary>판정이 있는 시간만, 이른 것부터. 구간의 시작부터 한 시간씩 자른다.</summary>
    [JsonPropertyName("hours")] public required IReadOnlyList<ResultsHour> Hours { get; init; }

    /// <summary>기록이 클래스를 싣는 시나리오의 클래스별 건수(많은 순) — 클래스가 없는 기록은 세지 않는다.</summary>
    [JsonPropertyName("classes")] public required IReadOnlyList<ResultsClassCount> Classes { get; init; }
}

/// <summary>한 시간 칸 — 찍은 시각이 구간 안이면 그것으로, 아니면 기록한 시각으로 넣는다.</summary>
public sealed record ResultsHour
{
    /// <summary>칸의 시작. ISO-8601 UTC.</summary>
    [JsonPropertyName("start")] public required string Start { get; init; }

    [JsonPropertyName("total")] public required int Total { get; init; }

    [JsonPropertyName("ng")] public required int Ng { get; init; }

    /// <summary>판정이 없는 건수(보류 · 판정 못함) — 비율의 분모에서 뺀다. 0 이면 생략.</summary>
    [JsonPropertyName("held")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public int Held { get; init; }

    /// <summary>OK 쪽으로 판정했는데 사람이 불량으로 고친 건수. 0 이면 생략.</summary>
    [JsonPropertyName("missed")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public int Missed { get; init; }
}

/// <summary>클래스 하나의 건수.</summary>
public sealed record ResultsClassCount
{
    [JsonPropertyName("class")] public required string Class { get; init; }

    [JsonPropertyName("total")] public required int Total { get; init; }

    /// <summary>그 가운데 NG 인 것 — 불량 유형만 보려는 쪽이 쓴다.</summary>
    [JsonPropertyName("ng")] public required int Ng { get; init; }
}
