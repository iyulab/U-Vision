using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>
/// 전용 모델에게 «이만큼 확실할 때만» 정상이라 답하게 했다면 — 이미 쌓인 불량 점수와 사람 라벨을 선마다 다시 센 것(<c>GET /metrics/strictness</c>).
/// 관찰 전용이라 판정을 바꾸지 않는다.
/// </summary>
public sealed record StrictnessReport
{
    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    /// <summary>창의 마지막 날(yyyy-MM-dd).</summary>
    [JsonPropertyName("date")] public required string Date { get; init; }

    /// <summary>창의 날 수.</summary>
    [JsonPropertyName("window_days")] public required int WindowDays { get; init; }

    /// <summary>놓쳐도 되는 불량의 비율 — <c>1 − UVision:Authority:RecallFloor</c>.</summary>
    [JsonPropertyName("miss_limit")] public required double MissLimit { get; init; }

    /// <summary>잰 모델 판 — 가장 최근에 답한 판의 점수만 센다. 신원을 싣지 않는 설치에서는 생략되고 창 전체를 센다.</summary>
    [JsonPropertyName("model")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Model { get; init; }

    /// <summary>사람이 불량이라 답한 물건 수 — 같은 <c>group_id</c> 의 사진은 하나로 센다.</summary>
    [JsonPropertyName("defects")] public required int Defects { get; init; }

    /// <summary>사람이 정상이라 답한 물건 수.</summary>
    [JsonPropertyName("normals")] public required int Normals { get; init; }

    /// <summary>놓침이 하나도 없어도 약속을 보이는 데 필요한 불량 물건 수.</summary>
    [JsonPropertyName("defects_needed")] public required int DefectsNeeded { get; init; }

    /// <summary>엄한 선부터.</summary>
    [JsonPropertyName("lines")] public required IReadOnlyList<StrictnessLine> Lines { get; init; }
}

/// <summary>선 하나 — 불량 점수가 <see cref="Threshold"/> 보다 낮은 사진만 모델이 정상이라 답했다면.</summary>
public sealed record StrictnessLine
{
    [JsonPropertyName("threshold")] public required double Threshold { get; init; }

    /// <summary>정상이라 답했을 불량 물건 수 — 한 장이라도 그랬으면 그 물건은 놓친 것이다.</summary>
    [JsonPropertyName("missed")] public required int Missed { get; init; }

    /// <summary>사진이 모두 정상이라 답해져 더 묻지 않아도 됐을 정상 물건 수.</summary>
    [JsonPropertyName("passed")] public required int Passed { get; init; }

    /// <summary>놓친 비율의 단측 95 % 신뢰 상한 — 불량 물건이 없으면 생략.</summary>
    [JsonPropertyName("miss_upper_95")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? MissUpper95 { get; init; }

    /// <summary><c>held</c>(상한이 약속 안) · <c>broken</c>(놓친 비율이 이미 약속 밖) · <c>unknown</c>(아직 모름 — 표본이 가르지 못한다).</summary>
    [JsonPropertyName("state")] public required string State { get; init; }
}
