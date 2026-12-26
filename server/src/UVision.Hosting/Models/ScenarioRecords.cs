using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary><c>GET {api}/scenarios/{id}/records</c> — 시나리오에 쌓인 판정 기록의 양(시나리오를 지우면 함께 지워진다).</summary>
public sealed record ScenarioRecords
{
    [JsonPropertyName("records")] public required int Records { get; init; }

    /// <summary>기록이 있는 첫 날(yyyy-MM-dd, UTC) — 기록이 없으면 없다.</summary>
    [JsonPropertyName("first_date")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? FirstDate { get; init; }

    [JsonPropertyName("last_date")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? LastDate { get; init; }
}
