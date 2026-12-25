using System.Text.Json;
using UVision.Api.Models;

namespace UVision.Api.Storage;

/// <summary>시나리오별 학습 기록 저장소 — 학습 한 번이 파일 하나(<c>{scenario}/training/{run_id}.json</c>, atomic 교체).</summary>
public interface ITrainingRunStore
{
    Task WriteAsync(TrainingRun run, CancellationToken ct = default);

    /// <summary>한 번의 기록. 없으면 null.</summary>
    Task<TrainingRun?> ReadAsync(string scenarioId, string runId, CancellationToken ct = default);

    /// <summary>시나리오의 학습 기록(최근 시작 먼저). 없으면 빈 목록.</summary>
    Task<IReadOnlyList<TrainingRun>> ListAsync(string scenarioId, CancellationToken ct = default);
}

public static class TrainingRunStoreExtensions
{
    /// <summary>끝나지 않은 학습이 배우는 중인 데이터셋 export — 끝나면 등록될 판의 학습 근거라 그때까지 지우지 않는다.</summary>
    public static async Task<IReadOnlySet<string>> LearningFromAsync(
        this ITrainingRunStore runs, string scenarioId, CancellationToken ct = default) =>
        (await runs.ListAsync(scenarioId, ct))
            .Where(r => !TrainingStates.IsTerminal(r.State))
            .Select(r => r.ExportId)
            .ToHashSet(StringComparer.Ordinal);
}

public sealed class FileTrainingRunStore(StoragePaths paths) : ITrainingRunStore
{
    public Task WriteAsync(TrainingRun run, CancellationToken ct = default) =>
        StoragePaths.AtomicWriteJsonAsync(paths.TrainingRunFile(run.ScenarioId, run.RunId), run, ct);

    public async Task<TrainingRun?> ReadAsync(string scenarioId, string runId, CancellationToken ct = default)
    {
        var path = paths.TrainingRunFile(scenarioId, runId); // id 검증
        if (!File.Exists(path)) return null;
        await using var stream = await StoragePaths.OpenReadResilientAsync(path, ct);
        return await JsonSerializer.DeserializeAsync<TrainingRun>(stream, StoragePaths.Json, ct);
    }

    public async Task<IReadOnlyList<TrainingRun>> ListAsync(string scenarioId, CancellationToken ct = default)
    {
        var dir = paths.TrainingDir(scenarioId); // scenarioId 검증
        var runs = new List<TrainingRun>();
        if (!Directory.Exists(dir)) return runs;
        foreach (var file in Directory.EnumerateFiles(dir, "*.json"))
        {
            var runId = Path.GetFileNameWithoutExtension(file);
            TrainingRun? run;
            try { run = await ReadAsync(scenarioId, runId, ct); }
            catch (ArgumentException) { continue; } // 화이트리스트 밖 이름의 파일은 우리 기록이 아니다
            catch (JsonException) { continue; }      // 잘린 파일 — 건너뛴다
            if (run is not null) runs.Add(run);
        }
        // run_id 가 시각으로 시작하므로 이름 역순 = 최근 먼저.
        return [.. runs.OrderByDescending(r => r.StartedAt, StringComparer.Ordinal).ThenByDescending(r => r.RunId, StringComparer.Ordinal)];
    }
}
