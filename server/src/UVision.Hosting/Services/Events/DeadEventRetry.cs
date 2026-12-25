using System.Text.Json.Serialization;
using UVision.Api.Storage;

namespace UVision.Api.Services.Events;

/// <summary><c>POST {ApiBasePath}/events/retry</c> 요청 — 받는 곳 하나.</summary>
public sealed record EventsRetryRequest
{
    /// <summary>받는 곳 이름(<c>GET /events/status</c> 의 <c>name</c>).</summary>
    [JsonPropertyName("name")] public required string Name { get; init; }
}

/// <summary>다시 보내기로 되돌린 결과.</summary>
public sealed record EventsRetryResponse
{
    [JsonPropertyName("name")] public required string Name { get; init; }
    /// <summary>보내기를 기다리는 줄로 되돌린 사건 수.</summary>
    [JsonPropertyName("requeued")] public required int Requeued { get; init; }
}

/// <summary>
/// 포기한 사건(<c>dead/</c>)을 다시 보낼 줄로 되돌린다. 시도 횟수는 지우지 않는다 — 받는 곳이 아직도 받지 않으면 한 번 만에 다시
/// 포기로 돌아가, 고쳐지지 않은 사건이 몇 시간의 재시도로 새 사건을 막지 않는다. 옮기기(rename)라 도중에 멈춰도 사건은 한쪽에만 있다.
/// </summary>
public sealed class DeadEventRetry(StoragePaths paths, EventTransports transports, EventDeliverySignal signal)
{
    /// <summary>되돌린 수. 그런 받는 곳이 없으면 null.</summary>
    public int? Requeue(string name)
    {
        if (transports.Destinations.All(d => d.Name != name))
            return null;
        var moved = 0;
        foreach (var scenarioId in paths.ScenarioIds())
        {
            string dead, outbox;
            try { (dead, outbox) = (paths.EventDeadDir(scenarioId, name), paths.EventOutboxDir(scenarioId, name)); }
            catch (ArgumentException) { continue; } // 시나리오가 아닌 디렉터리
            if (!Directory.Exists(dead))
                continue;
            foreach (var file in Directory.EnumerateFiles(dead, "*.json").ToList())
            {
                try { File.Move(file, Path.Combine(outbox, Path.GetFileName(file))); }
                catch (FileNotFoundException) { continue; } // 같은 요청이 겹쳤다 — 이미 옮겨졌다
                moved++;
            }
        }
        if (moved > 0)
            signal.Notify();
        return moved;
    }
}
