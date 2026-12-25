using UVision.Api.Models;
using UVision.Api.Storage;

namespace UVision.Api.Services.Dataset;

/// <summary>한 모델 판이 어떤 자격으로 이 데이터셋을 학습 근거로 쓰는가.</summary>
public sealed record DatasetUse(string Version, string Role);

/// <summary>
/// 데이터셋 ← 모델 판 되짚기(순수). 판의 자격: <c>serving</c>(active) · <c>previous</c>(한 번에 되돌아갈 대상) ·
/// <c>candidate</c>(active 보다 새 판 — 아직 승격 전; active 가 없으면 등록된 판 전부) · <c>past</c>(그 밖의 지난 판).
/// </summary>
public static class DatasetUsage
{
    public const string Serving = "serving";
    public const string Previous = "previous";
    public const string Candidate = "candidate";
    public const string Past = "past";

    public static IReadOnlyList<DatasetUse> UsedBy(
        string exportId, IReadOnlyList<ModelVersionManifest> versions, ModelPointer? pointer)
    {
        var activeNumber = pointer is null ? (int?)null : NumberOf(pointer.ActiveVersion);
        return versions
            .Where(v => string.Equals(v.ExportId, exportId, StringComparison.Ordinal))
            .Select(v => new DatasetUse(v.Version, RoleOf(v.Version, pointer, activeNumber)))
            .ToList();
    }

    /// <summary>지난 판만 쓰는 데이터셋이거나 아무도 안 쓰면 지울 수 있다.</summary>
    public static bool KeepsBasis(IReadOnlyList<DatasetUse> use) => use.Any(u => u.Role != Past);

    /// <summary>판 하나의 자격 — 모델 판 목록이 판마다 싣는다.</summary>
    public static string RoleOf(string version, ModelPointer? pointer) =>
        RoleOf(version, pointer, pointer is null ? null : NumberOf(pointer.ActiveVersion));

    private static string RoleOf(string version, ModelPointer? pointer, int? activeNumber)
    {
        if (pointer is null) return Candidate; // active 가 없으면 등록된 판은 전부 승격 전이다
        if (string.Equals(version, pointer.ActiveVersion, StringComparison.Ordinal)) return Serving;
        if (string.Equals(version, pointer.PreviousVersion, StringComparison.Ordinal)) return Previous;
        // 숫자로 견준다 — 글자로는 "v10" < "v9".
        return NumberOf(version) is { } n && activeNumber is { } a && n > a ? Candidate : Past;
    }

    private static int? NumberOf(string version) =>
        version.Length > 1 && version[0] == 'v' && int.TryParse(version.AsSpan(1), out var n) ? n : null;
}

/// <param name="SizeBytes">디스크에서 차지하는 바이트(사진 · manifest 전부) — 지울 때 무엇이 비는지 보이려고.</param>
/// <param name="Training">끝나지 않은 학습이 이 데이터셋으로 배우는 중 — 아직 가리키는 판이 없을 뿐 곧 후보의 학습 근거가 된다.</param>
public sealed record DatasetEntry(DatasetExportManifest Manifest, IReadOnlyList<DatasetUse> UsedBy, long SizeBytes, bool Training = false)
{
    public bool Deletable => !Training && !DatasetUsage.KeepsBasis(UsedBy);
}

public enum DatasetDeleteOutcome { Deleted, NotFound, InUse }

public sealed record DatasetDeleteResult(DatasetDeleteOutcome Outcome, IReadOnlyList<DatasetUse> UsedBy, bool Training = false);

/// <summary>
/// 콘솔 «데이터셋» 의 읽기와 지우기. 데이터셋은 라벨 정본에서 다시 만들 수 있는 <b>파생물</b>이지만, 서빙 · 되돌리기 대상 · 후보 판이 배운 것과
/// 끝나지 않은 학습이 배우는 중인 것은
/// 지우지 않는다 — 그 판이 무엇으로 배웠는지 되돌아가 재현할 수 있어야 하고 «학습 준비» 신호의 근거이기도 하다(자동 정리 <see cref="DatasetExportTrimmer"/> 와 같은 이유).
/// </summary>
public sealed class DatasetCatalog(StoragePaths paths, IDatasetExporter exporter, IModelRegistry registry, ITrainingRunStore runs)
{
    /// <summary>최신 먼저. manifest 를 못 읽는 디렉터리(만들다 만 것)는 목록에 올리지 않는다.</summary>
    public async Task<IReadOnlyList<DatasetEntry>> ListAsync(string scenarioId, CancellationToken ct = default)
    {
        var versions = await registry.ListVersionsAsync(scenarioId, ct);
        var pointer = await registry.ReadPointerAsync(scenarioId, ct);
        var learning = await runs.LearningFromAsync(scenarioId, ct);
        var entries = new List<DatasetEntry>();
        foreach (var id in await exporter.ListExportsAsync(scenarioId, ct))
            if (await exporter.ReadManifestAsync(scenarioId, id, ct) is { } manifest)
                entries.Add(new DatasetEntry(manifest, DatasetUsage.UsedBy(id, versions, pointer), SizeOf(paths.DatasetDir(scenarioId, id)), learning.Contains(id)));
        return entries;
    }

    /// <summary>
    /// 데이터셋 폴더(받기 — zip 으로 내보낼 원본). 없거나 manifest 가 없으면(만들다 만 것) null.
    /// </summary>
    /// <exception cref="ArgumentException">id 가 화이트리스트 밖(→ 400).</exception>
    public string? DirectoryOf(string scenarioId, string exportId)
    {
        StoragePaths.Id(exportId);
        var dir = paths.DatasetDir(scenarioId, exportId);
        return File.Exists(paths.DatasetManifest(scenarioId, exportId)) ? dir : null;
    }

    private static long SizeOf(string dir) =>
        Directory.Exists(dir) ? new DirectoryInfo(dir).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length) : 0;

    /// <exception cref="ArgumentException">id 가 화이트리스트 밖(→ 400).</exception>
    public async Task<DatasetDeleteResult> DeleteAsync(string scenarioId, string exportId, CancellationToken ct = default)
    {
        StoragePaths.Id(exportId);
        var dir = paths.DatasetDir(scenarioId, exportId);
        if (!Directory.Exists(dir))
            return new DatasetDeleteResult(DatasetDeleteOutcome.NotFound, []);

        var use = DatasetUsage.UsedBy(exportId, await registry.ListVersionsAsync(scenarioId, ct), await registry.ReadPointerAsync(scenarioId, ct));
        var training = (await runs.LearningFromAsync(scenarioId, ct)).Contains(exportId);
        if (training || DatasetUsage.KeepsBasis(use))
            return new DatasetDeleteResult(DatasetDeleteOutcome.InUse, use, training);

        Directory.Delete(dir, recursive: true);
        return new DatasetDeleteResult(DatasetDeleteOutcome.Deleted, use);
    }
}
