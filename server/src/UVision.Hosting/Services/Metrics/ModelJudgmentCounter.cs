using System.Collections.Concurrent;
using UVision.Api.Storage;

namespace UVision.Api.Services.Metrics;

/// <summary>
/// 모델 판마다 «서빙 중 판정 수» — ML 이 그 판으로 답한 판정의 수를 메트릭 행의 <c>ml_version</c> 으로 센다. 메트릭은 날짜 파일에 줄을
/// 덧붙이기만 하므로(보존 삭제는 파일째 지운다) 날짜별 셈을 파일 길이와 함께 기억해 두고, 길이가 바뀐 날만 다시 읽는다 — 목록을 열 때마다
/// 보존 기간 전체를 다시 걷지 않는다. 센 값은 관측이다: 보존 삭제로 지운 날 · <c>ml_version</c> 이 생기기 전의 행은 세지 않는다.
/// </summary>
public sealed class ModelJudgmentCounter(IMetricsStore metrics, StoragePaths paths)
{
    private sealed record DayCount(long Length, IReadOnlyDictionary<string, int> Counts);

    private readonly ConcurrentDictionary<(string Scenario, string Date), DayCount> _days = new();

    /// <summary>판 → 판정 수(한 건도 없는 판은 키가 없다). 시나리오에 메트릭이 없으면 빈 맵.</summary>
    public async Task<IReadOnlyDictionary<string, int>> CountAsync(string scenarioId, CancellationToken ct)
    {
        var total = new Dictionary<string, int>(StringComparer.Ordinal);
        var dates = await metrics.ListDatesAsync(scenarioId, ct);
        foreach (var date in dates)
        {
            var day = await DayAsync(scenarioId, date, ct);
            foreach (var (version, n) in day)
                total[version] = total.GetValueOrDefault(version) + n;
        }
        // 지운 날(보존 삭제)의 기억은 버린다 — 같은 날짜가 다시 생기면 처음부터 센다.
        foreach (var key in _days.Keys.Where(k => k.Scenario == scenarioId && !dates.Contains(k.Date)).ToList())
            _days.TryRemove(key, out _);
        return total;
    }

    private async Task<IReadOnlyDictionary<string, int>> DayAsync(string scenarioId, string date, CancellationToken ct)
    {
        var file = new FileInfo(paths.MetricsJsonl(scenarioId, date));
        var length = file.Exists ? file.Length : 0;
        if (_days.TryGetValue((scenarioId, date), out var cached) && cached.Length == length)
            return cached.Counts;

        // fail-closed 행(판정 없음 · 레코드 없음)은 판정이 아니다 — ML 이 답했어도 세지 않는다.
        var counts = (await metrics.ReadAsync(scenarioId, date, ct))
            .Where(r => r.MlVersion is not null && r.Posture != UVision.Api.Models.MetricsRow.PostureFailClosed)
            .GroupBy(r => r.MlVersion!, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Count(), StringComparer.Ordinal);
        // 읽는 사이에 줄이 붙었으면 그 길이로 기억하지 않는다 — 다음 읽기가 다시 센다(적게 세지 않는다).
        if (file.Exists) file.Refresh();
        if ((file.Exists ? file.Length : 0) == length)
            _days[(scenarioId, date)] = new DayCount(length, counts);
        return counts;
    }
}
