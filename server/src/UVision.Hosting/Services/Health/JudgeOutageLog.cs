using System.Text.Json;
using UVision.Api.Models;
using UVision.Api.Storage;

namespace UVision.Api.Services.Health;

/// <summary>
/// 판정원이 답하지 못한 구간의 이력(<c>{DataPath}/edge/judge-outages.json</c>) — <see cref="JudgeHealthTracker"/> 의 기억은 엔진이 다시 서면
/// 사라져 «어제 언제부터 언제까지 멈췄나» 를 답할 수 없었다. 최근 <see cref="MaxKept"/> 건만 두고, 열린 구간은 재시작을 넘어 이어진다.
/// 기록 실패는 판정을 막지 않는다(로그만). 쓰는 것은 실패한 호출과 그 뒤의 첫 성공뿐이라 평소의 판정에는 파일 접근이 없다.
/// </summary>
public sealed class JudgeOutageLog(StoragePaths paths, ILogger<JudgeOutageLog> logger)
{
    public const int MaxKept = 500;

    private readonly Lock _gate = new();
    private List<JudgeOutage>? _items;

    public void Failed(string role, DateTimeOffset at) => Change(role, open => open is null
        ? new JudgeOutage { Role = role, StartedAt = at, LastFailedAt = at, Failures = 1 }
        : open with { LastFailedAt = at, Failures = open.Failures + 1, ReachableAt = null });

    public void Reached(string role, DateTimeOffset at) => Change(role, open => open is null ? null : open with { ReachableAt = at });

    public void Succeeded(string role, DateTimeOffset at) => Change(role, open => open is null ? null : open with { EndedAt = at });

    /// <summary>구간 <c>[from, to)</c> 와 겹치는 고장, 이른 것부터. 끝나지 않은 것은 지금까지 이어진 것으로 본다.</summary>
    public IReadOnlyList<JudgeOutage> Between(DateTimeOffset from, DateTimeOffset to)
    {
        lock (_gate)
            return [.. Items().Where(o => o.StartedAt < to && (o.EndedAt is null || o.EndedAt >= from)).OrderBy(o => o.StartedAt)];
    }

    /// <param name="next">열린 구간(없으면 null)을 받아 바뀐 구간을 낸다 — null 이면 적을 것이 없다.</param>
    private void Change(string role, Func<JudgeOutage?, JudgeOutage?> next)
    {
        if (role is not (JudgeRoles.Vlm or JudgeRoles.Ml)) return;
        lock (_gate)
        {
            try
            {
                var items = Items();
                var index = items.FindLastIndex(o => o.Role == role && o.EndedAt is null);
                if (next(index < 0 ? null : items[index]) is not { } changed) return;
                if (index < 0) items.Add(changed);
                else items[index] = changed;
                if (items.Count > MaxKept) items.RemoveRange(0, items.Count - MaxKept);
                StoragePaths.AtomicWriteJsonAsync(paths.JudgeOutagesFile(), items).GetAwaiter().GetResult();
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                logger.LogWarning(e, "판정원 고장 이력을 적지 못했다 — 판정에는 영향이 없다");
            }
        }
    }

    private List<JudgeOutage> Items()
    {
        if (_items is not null) return _items;
        try
        {
            using var stream = StoragePaths.OpenReadResilient(paths.JudgeOutagesFile());
            return _items = JsonSerializer.Deserialize<List<JudgeOutage>>(stream, StoragePaths.Json) ?? [];
        }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { return _items = []; }
        catch (JsonException e)
        {
            logger.LogWarning(e, "판정원 고장 이력을 읽지 못해 새로 시작한다");
            return _items = [];
        }
    }
}
