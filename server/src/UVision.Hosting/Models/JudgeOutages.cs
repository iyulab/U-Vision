using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>판정원이 답하지 못한 한 구간 — 처음 실패한 호출부터 다시 성공한 호출까지.</summary>
public sealed record JudgeOutage
{
    /// <summary><c>vlm</c> · <c>ml</c>.</summary>
    [JsonPropertyName("role")] public required string Role { get; init; }

    /// <summary>처음 실패한 호출의 시각(UTC).</summary>
    [JsonPropertyName("started_at")] public required DateTimeOffset StartedAt { get; init; }

    /// <summary>마지막으로 실패한 호출의 시각 — 그 뒤로 <see cref="EndedAt"/> 까지는 부른 적이 없어 언제 돌아왔는지 모른다.</summary>
    [JsonPropertyName("last_failed_at")] public required DateTimeOffset LastFailedAt { get; init; }

    /// <summary>실패한 호출 수.</summary>
    [JsonPropertyName("failures")] public required int Failures { get; init; }

    /// <summary>끊겼던 서버에 다시 닿은 시각 — 닿는지 확인하는 판정원만. 판정이 되는지는 <see cref="EndedAt"/> 이 말한다.</summary>
    [JsonPropertyName("reachable_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTimeOffset? ReachableAt { get; init; }

    /// <summary>다시 성공한 첫 호출의 시각 — 없으면 아직 성공한 호출이 없다.</summary>
    [JsonPropertyName("ended_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTimeOffset? EndedAt { get; init; }
}
