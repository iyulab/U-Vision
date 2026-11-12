using UVision.Api.Storage;

namespace UVision.Api.Services.Edge;

/// <summary>
/// 기동할 때 한 번, 데이터 루트에 예약 이름(<c>edge</c> — 엣지 노드 신원 저장소)과 겹치는 옛 시나리오 폴더가 있는지 본다. 그런 폴더는 시나리오
/// 목록에서 조용히 빠지므로(저장소가 예약 폴더로 읽는다) «왜 내 시나리오가 안 보이는가» 가 되지 않게 이름을 대고 알린다 — 로그만(기동 · 동작 무변경).
/// 새 시나리오를 그 이름으로 만드는 것은 id 검증이 400 으로 막는다.
/// </summary>
public sealed class ReservedNameCheckService(StoragePaths paths, ILogger<ReservedNameCheckService> logger) : IHostedService
{
    public Task StartAsync(CancellationToken cancellationToken)
    {
        if (paths.HasScenarioFileInReservedFolder())
            logger.LogWarning(
                "데이터 루트의 '{Reserved}' 폴더에 시나리오 정의(scenario.json)가 있다 — 이 이름은 엣지 노드 신원 저장소가 쓰므로 그 시나리오는 목록에 나오지 않고 판정할 수 없다. 폴더 이름을 바꾸고 scenario.json 의 scenario_id 도 고쳐 다른 id 로 옮기세요.",
                StoragePaths.EdgeSegment);
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
