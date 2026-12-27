using System.Globalization;
using System.IO.Compression;
using Microsoft.AspNetCore.Mvc;
using UVision.Api.Auth;
using UVision.Api.Models;
using UVision.Api.Services.Dataset;
using UVision.Api.Services.Scenarios;
using UVision.Api.Services.Training;
using UVision.Api.Storage;

namespace UVision.Api.Endpoints;

/// <summary>
/// 데이터셋 export 엔드포인트(신뢰성 플라이휠 ② — 전용 ML 빌드 데이터 준비).
/// 사람 라벨된 이미지를 MLoop 이미지분류 학습 입력 스냅샷으로 내보낸다.
/// <para>
/// 읽기(목록·manifest)는 무인증(운영 데이터 조회), <b>export 생성은 관리자 PIN</b>
/// (파생 산출물을 디스크에 쓰는 관리 작업).
/// </para>
/// </summary>
public static class DatasetEndpoints
{
    public static void MapDatasetEndpoints(this RouteGroupBuilder parent)
    {
        var group = parent.MapGroup("/datasets");

        group.MapGet("", ListAsync)
            .WithName("ListDatasetExports")
            .Produces<IReadOnlyList<string>>()
            .ProducesProblem(400);
        group.MapGet("/summary", SummaryAsync)
            .WithName("GetDatasetSummary")
            .Produces<DatasetSummaryResponse>()
            .ProducesProblem(400);
        group.MapDelete("/{exportId}", DeleteAsync).RequireAdminPin()
            .WithName("DeleteDatasetExport")
            .Produces(204)
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);
        group.MapGet("/{exportId}/archive", ArchiveAsync).RequireAdminPin()
            .WithName("GetDatasetArchive")
            .Produces(200, contentType: "application/zip")
            .ProducesProblem(400)
            .ProducesProblem(404);
        group.MapGet("/{exportId}/manifest", ManifestAsync)
            .WithName("GetDatasetManifest")
            .Produces<DatasetExportManifest>()
            .ProducesProblem(400)
            .ProducesProblem(404);
        group.MapGet("/readiness", ReadinessAsync)
            .WithName("GetTrainingReadiness")
            .Produces<TrainingReadinessResponse>()
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);
        group.MapPost("/export", ExportAsync).RequireAdminPin()
            .WithName("ExportDataset")
            .Produces<DatasetExportManifest>(201)
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);
    }

    private static async Task<IResult> ListAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        IDatasetExporter exporter,
        CancellationToken ct)
    {
        try
        {
            return Results.Ok(await exporter.ListExportsAsync(scenarioId, ct));
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id");
        }
    }

    private static async Task<IResult> SummaryAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        DatasetCatalog catalog,
        CancellationToken ct)
    {
        try
        {
            var entries = await catalog.ListAsync(scenarioId, ct);
            return Results.Ok(new DatasetSummaryResponse
            {
                Datasets = entries.Select(e => new DatasetSummary
                {
                    ExportId = e.Manifest.ExportId,
                    CreatedAt = e.Manifest.CreatedAt,
                    Total = e.Manifest.Total,
                    Classes = e.Manifest.Classes,
                    Warnings = e.Manifest.Warnings,
                    UsedBy = e.UsedBy.Select(u => new DatasetUseResponse { Version = u.Version, Role = u.Role }).ToList(),
                    Training = e.Training ? true : null,
                    Deletable = e.Deletable,
                    SizeBytes = e.SizeBytes,
                }).ToList(),
            });
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id");
        }
    }

    /// <summary>서빙 · 되돌리기 대상 · 후보 판이 배운 데이터셋과 학습이 배우는 중인 데이터셋은 지우지 않는다(409) — 그 판이 무엇으로 배웠는지 되돌아가 재현할 수 있어야 한다.</summary>
    private static async Task<IResult> DeleteAsync(
        string exportId,
        [FromQuery(Name = "scenario_id")] string scenarioId,
        DatasetCatalog catalog,
        CancellationToken ct)
    {
        try
        {
            var result = await catalog.DeleteAsync(scenarioId, exportId, ct);
            return result.Outcome switch
            {
                DatasetDeleteOutcome.Deleted => Results.NoContent(),
                DatasetDeleteOutcome.NotFound => Results.Problem(statusCode: 404, detail: "export 없음"),
                _ when result.Training => Results.Problem(statusCode: 409, detail:
                    "이 데이터셋으로 배우는 중이라 지울 수 없다 — 학습이 끝나거나 취소된 뒤에 지운다"),
                _ => Results.Problem(statusCode: 409, detail:
                    "이 데이터셋으로 배운 모델 판이 쓰이고 있어 지울 수 없다: "
                    + string.Join(", ", result.UsedBy.Where(u => u.Role != DatasetUsage.Past).Select(u => $"{u.Version}({u.Role})"))),
            };
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id 또는 export_id");
        }
    }

    /// <summary>
    /// 데이터셋 받기 — 폴더 그대로(<c>manifest.json</c> + <c>images/{class}/</c>)를 zip 으로. 학습기 밖에서 학습하는 설치(학습 호출이 꺼진 설치)는
    /// 이것을 받아 따로 학습하고 모델 판을 후보로 등록한다. 관리자 PIN — 확정 라벨이 붙은 사진 묶음이라 하나씩 보는 결과 조회와 무게가 다르다.
    /// 사진은 이미 압축된 형식이라 다시 압축하지 않는다. zip 은 임시 파일에 먼저 만든다 — zip 쓰기는 응답 스트림에 바로 쓰면 동기 쓰기를 섞고(Kestrel 이 거절),
    /// 도중에 실패하면 잘린 zip 이 200 으로 나간다. 임시 파일은 보내고 닫을 때 지워진다.
    /// </summary>
    private static async Task<IResult> ArchiveAsync(
        string exportId,
        [FromQuery(Name = "scenario_id")] string scenarioId,
        DatasetCatalog catalog,
        CancellationToken ct)
    {
        string? dir;
        try
        {
            dir = catalog.DirectoryOf(scenarioId, exportId);
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id 또는 export_id");
        }
        if (dir is null)
            return Results.Problem(statusCode: 404, detail: "export 없음");
        var temp = Path.Combine(Path.GetTempPath(), $"uvision-dataset-{Guid.NewGuid():N}.zip");
        try
        {
            await ZipFile.CreateFromDirectoryAsync(dir, temp, CompressionLevel.NoCompression, includeBaseDirectory: false, ct);
        }
        catch
        {
            File.Delete(temp);
            throw;
        }
        var zip = new FileStream(temp, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete, 81920,
            FileOptions.Asynchronous | FileOptions.DeleteOnClose);
        return Results.File(zip, "application/zip", $"{scenarioId}-{exportId}.zip");
    }

    private static async Task<IResult> ManifestAsync(
        string exportId,
        [FromQuery(Name = "scenario_id")] string scenarioId,
        IDatasetExporter exporter,
        CancellationToken ct)
    {
        try
        {
            var manifest = await exporter.ReadManifestAsync(scenarioId, exportId, ct);
            return manifest is null
                ? Results.Problem(statusCode: 404, detail: "export 없음")
                : Results.Ok(manifest);
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id 또는 export_id");
        }
    }

    private static async Task<IResult> ExportAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        IScenarioStore scenarioStore,
        IDatasetExporter exporter,
        DatasetExportTrimmer trimmer,
        HttpRequest request,
        UVisionOptions options,
        CancellationToken ct)
    {
        try
        {
            var scenario = await scenarioStore.GetAsync(scenarioId, ct);
            if (scenario is null)
                return Results.Problem(statusCode: 404, detail: $"시나리오 없음: {scenarioId}");

            if (PhotoSurface.RejectMonitoring(scenario, "분류 학습 데이터셋") is { } monitoring)
                return monitoring;
            if (ScenarioTypes.Of(scenario.Type).NotTrainableBecause is { } notTrainable)
                return Results.Problem(statusCode: 409, detail: notTrainable);

            var exportId = NewExportId();
            var scope = TrainingScope.Of(EffectiveScenario.Resolve(scenario, mlEnabled: false));
            var manifest = await exporter.ExportAsync(scenarioId, exportId, scope, ct);
            await trimmer.TrimAsync(scenarioId, exportId, ct); // 옵션(기본 꺼짐)이 켜졌을 때만 오래된 export 를 정리
            return Results.Created(
                ApiLocation.For(request, options, $"datasets/{exportId}/manifest?scenario_id={scenarioId}"), manifest);
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id");
        }
    }

    /// <summary>
    /// 학습 준비 신호 — 데이터셋과 같은 선정 규칙으로 센다. 쓰는 모델이 배운 데이터셋은 모델 레지스트리의
    /// <c>export_id</c> 로 찾는다. ⚠️ UNVERIFIED: 실 운영 라벨에서 기준값(클래스당 · 재빌드 문턱)이 맞는지는 미측정.
    /// </summary>
    private static async Task<IResult> ReadinessAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        IScenarioStore scenarioStore,
        IInspectionStore inspections,
        ILabelStore labels,
        IModelRegistry registry,
        IDatasetExporter exporter,
        CancellationToken ct)
    {
        try
        {
            var scenario = await scenarioStore.GetAsync(scenarioId, ct);
            if (scenario is null)
                return Results.Problem(statusCode: 404, detail: $"시나리오 없음: {scenarioId}");

            if (PhotoSurface.RejectMonitoring(scenario, "분류 학습 데이터셋") is { } monitoring)
                return monitoring;
            if (ScenarioTypes.Of(scenario.Type).NotTrainableBecause is { } notTrainable)
                return Results.Problem(statusCode: 409, detail: notTrainable);

            var effective = EffectiveScenario.Resolve(scenario, mlEnabled: false);
            var candidates = await new TrainingCandidateSource(inspections, labels).LoadAsync(scenarioId, ct);
            var scope = TrainingScope.Of(effective);
            var selection = TrainingSetSelector.Select(candidates.Items, scope);

            var active = (await registry.ReadPointerAsync(scenarioId, ct))?.ActiveVersion;
            string? trainedAt = null;
            if (active is not null
                && await registry.ReadManifestAsync(scenarioId, active, ct) is { ExportId: { } exportId })
                trainedAt = (await exporter.ReadManifestAsync(scenarioId, exportId, ct))?.CreatedAt;

            var r = TrainingReadiness.Evaluate(scope, selection, active, trainedAt);
            return Results.Ok(new TrainingReadinessResponse
            {
                ScenarioId = scenarioId,
                Classes = r.Classes.Select(c => new TrainingClassCountDto { Id = c.Id, Count = c.Count }).ToList(),
                MinPerClass = r.MinPerClass,
                BuildReady = r.BuildReady,
                Opening = r.Opening is { } o ? new TrainingClassCountDto { Id = o.Id, Count = o.Count } : null,
                ActiveVersion = r.ActiveVersion,
                NewLabelsSinceModel = r.NewLabelsSinceModel,
                RebuildMinNewLabels = effective.Training.RebuildMinNewLabels,
                RebuildSuggested = r.RebuildSuggested,
                DroppedUndeclared = selection.DroppedUndeclared > 0 ? selection.DroppedUndeclared : null,
                Selection = selection.ToRecord(effective.Training),
            });
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id");
        }
    }

    /// <summary>타임스탬프 기반 export id(정렬 가능 + 충돌 방지 짧은 suffix). Id() 허용 문자만.</summary>
    private static string NewExportId() =>
        DateTime.UtcNow.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture)
        + "-" + Guid.NewGuid().ToString("N")[..6];
}
