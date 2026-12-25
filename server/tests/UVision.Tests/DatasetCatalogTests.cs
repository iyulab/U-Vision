using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Dataset;
using UVision.Api.Services.Training;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 데이터셋 목록 + «어느 모델 판이 이 데이터로 배웠나» 되짚기 + 지우기 — 콘솔 «데이터셋» 의 근거.
/// 서빙 · 되돌리기 대상 · 후보 판의 학습 근거는 지울 수 없다(되돌아가 재현할 수 있어야 한다). 지난 판의 근거는 지울 수 있다.
/// </summary>
public class DatasetCatalogTests
{
    private const string Scenario = "demo";
    private static readonly TrainingScope Scope = new(ScenarioTraining.Default, ["OK", "NG"]);

    private static ModelVersionManifest V(string version, string? exportId) => new()
    {
        Version = version, ScenarioId = Scenario, ModelName = "m-" + version, ExportId = exportId, CreatedAt = "2026-12-01T00:00:00Z",
    };

    private static ModelPointer Pointer(string active, string? previous = null) => new()
    {
        ActiveVersion = active, PreviousVersion = previous, UpdatedAt = "2026-12-01T00:00:00Z",
    };

    // --- 순수: 누가 이 데이터셋을 쓰나 ---

    [Fact]
    public void UsedBy_NamesTheRoleOfEveryVersionBuiltOnThisExport()
    {
        // v1 = 지난 판 · v2 = 되돌리기 대상 · v3 = 서빙 · v4 · v5 = 아직 승격 전(후보)
        var versions = new[] { V("v1", "e-old"), V("v2", "e-prev"), V("v3", "e-now"), V("v4", "e-now"), V("v5", "e-new") };
        var pointer = Pointer("v3", previous: "v2");

        Assert.Equal([new DatasetUse("v1", "past")], DatasetUsage.UsedBy("e-old", versions, pointer));
        Assert.Equal([new DatasetUse("v2", "previous")], DatasetUsage.UsedBy("e-prev", versions, pointer));
        Assert.Equal([new DatasetUse("v3", "serving"), new DatasetUse("v4", "candidate")], DatasetUsage.UsedBy("e-now", versions, pointer));
        Assert.Equal([new DatasetUse("v5", "candidate")], DatasetUsage.UsedBy("e-new", versions, pointer));
        Assert.Empty(DatasetUsage.UsedBy("e-unused", versions, pointer));
    }

    [Fact]
    public void WithoutAServingVersion_EveryRegisteredVersionIsACandidate()
    {
        var versions = new[] { V("v1", "e1"), V("v2", "e2") };

        Assert.Equal([new DatasetUse("v1", "candidate")], DatasetUsage.UsedBy("e1", versions, pointer: null));
        Assert.True(DatasetUsage.KeepsBasis(DatasetUsage.UsedBy("e2", versions, pointer: null)));
    }

    [Fact]
    public void VersionsAreComparedByNumber_NotAsText()
    {
        // 문자열로 비교하면 "v10" < "v9" — 서빙이 v9 일 때 v10 은 후보다.
        var versions = new[] { V("v9", "e9"), V("v10", "e10") };

        Assert.Equal([new DatasetUse("v10", "candidate")], DatasetUsage.UsedBy("e10", versions, Pointer("v9")));
    }

    [Theory]
    [InlineData("past", false)]
    [InlineData("previous", true)]
    [InlineData("serving", true)]
    [InlineData("candidate", true)]
    public void OnlyPastVersionsReleaseTheirDataset(string role, bool keeps) =>
        Assert.Equal(keeps, DatasetUsage.KeepsBasis([new DatasetUse("v1", role)]));

    // --- 목록 · 지우기 (실제 파일 저장소 위) ---

    private static (DatasetCatalog catalog, FileDatasetExporter exporter, FileModelRegistry registry, StoragePaths paths) New()
    {
        var root = Path.Combine(Path.GetTempPath(), "uvision-dc-" + Guid.NewGuid().ToString("N"));
        var paths = new StoragePaths(new StorageOptions { DataPath = root }, AppContext.BaseDirectory);
        var exporter = new FileDatasetExporter(paths, new FileInspectionStore(paths), new FileLabelStore(paths));
        var registry = new FileModelRegistry(paths);
        return (new DatasetCatalog(paths, exporter, registry, new FileTrainingRunStore(paths)), exporter, registry, paths);
    }

    private static Task<string> Register(FileModelRegistry r, string name, string? exportId) =>
        r.RegisterAsync(Scenario, new ModelRegistration { ModelName = name, ExportId = exportId });

    [Fact]
    public async Task List_IsNewestFirst_WithUseAndDeletableFlag()
    {
        var (catalog, exporter, registry, _) = New();
        foreach (var id in new[] { "20260101-000001-aaaaaa", "20260101-000002-aaaaaa", "20260101-000003-aaaaaa" })
            await exporter.ExportAsync(Scenario, id, Scope);
        var v1 = await Register(registry, "m1", "20260101-000001-aaaaaa"); // 지난 판이 될 것
        var v2 = await Register(registry, "m2", "20260101-000002-aaaaaa");
        await registry.PromoteAsync(Scenario, v1, "t");
        await registry.PromoteAsync(Scenario, v2, "t"); // v2 서빙, v1 되돌리기 대상

        var list = await catalog.ListAsync(Scenario);

        Assert.Equal(new[] { "20260101-000003-aaaaaa", "20260101-000002-aaaaaa", "20260101-000001-aaaaaa" },
            list.Select(e => e.Manifest.ExportId).ToArray());
        Assert.True(list[0].Deletable);   // 어느 판도 안 씀
        Assert.False(list[1].Deletable);  // v2 서빙
        Assert.False(list[2].Deletable);  // v1 되돌리기 대상
        Assert.Equal([new DatasetUse("v2", "serving")], list[1].UsedBy);
    }

    [Fact]
    public async Task Delete_RemovesAnUnusedExportFromDisk()
    {
        var (catalog, exporter, _, paths) = New();
        await exporter.ExportAsync(Scenario, "20260101-000001-aaaaaa", Scope);

        var outcome = await catalog.DeleteAsync(Scenario, "20260101-000001-aaaaaa");

        Assert.Equal(DatasetDeleteOutcome.Deleted, outcome.Outcome);
        Assert.False(Directory.Exists(paths.DatasetDir(Scenario, "20260101-000001-aaaaaa")));
    }

    [Theory]
    [InlineData(TrainingStates.Queued, false)]
    [InlineData(TrainingStates.Running, false)]
    [InlineData(TrainingStates.Failed, true)]
    [InlineData(TrainingStates.Cancelled, true)]
    public async Task ADatasetBeingLearnedFrom_IsKeptUntilTheTrainingEnds(string state, bool deletable)
    {
        var (catalog, exporter, _, paths) = New();
        const string id = "20260101-000001-aaaaaa";
        await exporter.ExportAsync(Scenario, id, Scope);
        await new FileTrainingRunStore(paths).WriteAsync(DatasetExportTrimmerTests.Run(Scenario, id, state));

        var entry = Assert.Single(await catalog.ListAsync(Scenario));
        var outcome = await catalog.DeleteAsync(Scenario, id);

        Assert.Equal(!deletable, entry.Training);
        Assert.Equal(deletable, entry.Deletable);
        Assert.Equal(deletable ? DatasetDeleteOutcome.Deleted : DatasetDeleteOutcome.InUse, outcome.Outcome);
        Assert.Equal(!deletable, Directory.Exists(paths.DatasetDir(Scenario, id)));
    }

    [Fact]
    public async Task Delete_RefusesTheBasisOfAServingOrCandidateVersion_AndLeavesItOnDisk()
    {
        var (catalog, exporter, registry, paths) = New();
        await exporter.ExportAsync(Scenario, "20260101-000001-aaaaaa", Scope);
        await exporter.ExportAsync(Scenario, "20260101-000002-aaaaaa", Scope);
        var served = await Register(registry, "m1", "20260101-000001-aaaaaa");
        await registry.PromoteAsync(Scenario, served, "t");
        await Register(registry, "m2", "20260101-000002-aaaaaa"); // 후보

        var serving = await catalog.DeleteAsync(Scenario, "20260101-000001-aaaaaa");
        var candidate = await catalog.DeleteAsync(Scenario, "20260101-000002-aaaaaa");

        Assert.Equal(DatasetDeleteOutcome.InUse, serving.Outcome);
        Assert.Equal([new DatasetUse("v1", "serving")], serving.UsedBy);
        Assert.Equal(DatasetDeleteOutcome.InUse, candidate.Outcome);
        Assert.True(Directory.Exists(paths.DatasetDir(Scenario, "20260101-000001-aaaaaa")));
        Assert.True(Directory.Exists(paths.DatasetDir(Scenario, "20260101-000002-aaaaaa")));
    }

    [Fact]
    public async Task Delete_ReleasesTheBasisOnceThePastVersionIsSuperseded()
    {
        var (catalog, exporter, registry, _) = New();
        await exporter.ExportAsync(Scenario, "20260101-000001-aaaaaa", Scope);
        var v1 = await Register(registry, "m1", "20260101-000001-aaaaaa");
        var v2 = await Register(registry, "m2", null);
        var v3 = await Register(registry, "m3", null);
        await registry.PromoteAsync(Scenario, v1, "t");
        await registry.PromoteAsync(Scenario, v2, "t");
        await registry.PromoteAsync(Scenario, v3, "t"); // v3 서빙, v2 되돌리기 대상, v1 은 지난 판

        var outcome = await catalog.DeleteAsync(Scenario, "20260101-000001-aaaaaa");

        Assert.Equal(DatasetDeleteOutcome.Deleted, outcome.Outcome);
    }

    [Fact]
    public async Task Delete_UnknownExport_IsNotFound()
    {
        var (catalog, _, _, _) = New();

        Assert.Equal(DatasetDeleteOutcome.NotFound, (await catalog.DeleteAsync(Scenario, "20260101-999999-zzzzzz")).Outcome);
    }

    [Theory]
    [InlineData("..")]
    [InlineData("../other")]
    [InlineData("a/b")]
    public async Task Delete_RejectsIdsOutsideTheWhitelist(string exportId)
    {
        var (catalog, _, _, _) = New();

        await Assert.ThrowsAsync<ArgumentException>(() => catalog.DeleteAsync(Scenario, exportId));
    }
}
