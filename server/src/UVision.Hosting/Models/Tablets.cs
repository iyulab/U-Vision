using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>촬영 기기가 스스로 알리는 것 — 아직 판정받지 못해 그 기기에 남은 캡처. 서버는 기기 안의 대기열을 볼 수 없다.</summary>
public sealed record TabletReport
{
    [JsonPropertyName("device_id")] public required string DeviceId { get; init; }
    [JsonPropertyName("device_label")] public string? DeviceLabel { get; init; }

    /// <summary>기기에 남은 캡처 수.</summary>
    [JsonPropertyName("waiting")] public required int Waiting { get; init; }

    /// <summary>그 가운데 가장 먼저 찍은 것의 시각(시간대가 있는 ISO 8601).</summary>
    [JsonPropertyName("oldest_captured_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? OldestCapturedAt { get; init; }
}

/// <summary>기기가 마지막으로 알린 것과 그 뒤로 흐른 시간 — 오래 조용한 기기에는 서버가 모르는 캡처가 있을 수 있다.</summary>
public sealed record TabletState
{
    [JsonPropertyName("device_id")] public required string DeviceId { get; init; }

    [JsonPropertyName("device_label")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? DeviceLabel { get; init; }

    [JsonPropertyName("waiting")] public required int Waiting { get; init; }

    [JsonPropertyName("oldest_captured_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? OldestCapturedAt { get; init; }

    /// <summary>서버가 마지막 알림을 받은 시각(UTC).</summary>
    [JsonPropertyName("reported_at")] public required string ReportedAt { get; init; }

    /// <summary>그 뒤로 흐른 시간(초) — 읽는 기기의 시계가 틀려도 맞게 서버가 센다.</summary>
    [JsonPropertyName("seconds_since")] public required long SecondsSince { get; init; }
}
