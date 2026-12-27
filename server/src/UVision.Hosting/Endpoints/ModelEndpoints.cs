using Microsoft.AspNetCore.Mvc;
using UVision.Api.Auth;
using UVision.Api.Models;
using UVision.Api.Services.Authority;
using UVision.Api.Services.Dataset;
using UVision.Api.Services.Metrics;
using UVision.Api.Services.Scenarios;
using UVision.Api.Storage;

namespace UVision.Api.Endpoints;

/// <summary>
/// 모델 버전 레지스트리 엔드포인트(신뢰성 플라이휠 B1). 조회는 무인증(운영 대시보드), 변경(등록·격상·
/// 롤백)은 관리자 PIN(scenario CUD 대칭). 모델 바이너리는 MLoop 소유 — 여기서는 참조·이력만.
/// </summary>
public static class ModelEndpoints
{
    public static void MapModelEndpoints(this RouteGroupBuilder parent)
    {
        var group = parent.MapGroup("/scenarios/{id}/models");

        group.MapGet("", ListAsync)
            .WithName("ListModels")
            .Produces<ModelListResponse>()
            .ProducesProblem(400);
        group.MapGet("/duel", DuelAsync)
            .WithName("GetModelDuel")
            .Produces<ModelDuelStatus>()
            .ProducesProblem(400)
            .ProducesProblem(404);
        group.MapGet("/swap", SwapAsync)
            .WithName("GetModelSwap")
            .Produces<ModelSwapStatus>()
            .ProducesProblem(400)
            .ProducesProblem(404);
        group.MapGet("/history", HistoryAsync)
            .WithName("GetModelHistory")
            .Produces<ModelHistoryResponse>()
            .ProducesProblem(400)
            .ProducesProblem(404);
        group.MapGet("/duels/{candidate}/{champion}", ProofAsync)
            .WithName("GetModelDuelResult")
            .Produces<ModelDuel>()
            .ProducesProblem(400)
            .ProducesProblem(404);
        group.MapPost("/swap/hold", (string id, ModelSwapNote body, Services.Training.ModelSwaps swaps, CancellationToken ct) =>
                SetHoldAsync(id, body, swaps, hold: true, ct)).RequireAdminPin()
            .WithName("HoldModelSwap")
            .Produces<ModelSwapStatus>()
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);
        group.MapPost("/swap/reopen", (string id, ModelSwapNote body, Services.Training.ModelSwaps swaps, CancellationToken ct) =>
                SetHoldAsync(id, body, swaps, hold: false, ct)).RequireAdminPin()
            .WithName("ReopenModelSwap")
            .Produces<ModelSwapStatus>()
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);
        group.MapPost("", RegisterAsync).RequireAdminPin()
            .WithName("RegisterModel")
            .Produces<ModelRegisteredResponse>(201)
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);
        group.MapPost("/{version}/promote", PromoteAsync).RequireAdminPin()
            .WithName("PromoteModel")
            .Produces<ModelPointerResponse>()
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);
        group.MapPost("/rollback", RollbackAsync).RequireAdminPin()
            .WithName("RollbackModel")
            .Produces<ModelPointerResponse>()
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);
    }

    private static async Task<IResult> DuelAsync(string id, Services.Training.ModelDuels duels, CancellationToken ct)
    {
        try
        {
            return await duels.StatusAsync(id, ct) is { } status
                ? Results.Ok(status)
                : Results.Problem(statusCode: 404, detail: $"시나리오 없음: {id}");
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: $"유효하지 않은 시나리오 id: {id}");
        }
    }

    private static async Task<IResult> SwapAsync(string id, Services.Training.ModelSwaps swaps, CancellationToken ct)
    {
        try
        {
            return await swaps.StatusAsync(id, ct) is { } status
                ? Results.Ok(status)
                : Results.Problem(statusCode: 404, detail: $"시나리오 없음: {id}");
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: $"유효하지 않은 시나리오 id: {id}");
        }
    }

    private static async Task<IResult> HistoryAsync(string id, Services.Training.ModelHistory history, CancellationToken ct)
    {
        try
        {
            return await history.ReadAsync(id, ct) is { } read
                ? Results.Ok(read)
                : Results.Problem(statusCode: 404, detail: $"시나리오 없음: {id}");
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: $"유효하지 않은 시나리오 id: {id}");
        }
    }

    private static async Task<IResult> ProofAsync(
        string id, string candidate, string champion, Services.Training.ModelHistory history, CancellationToken ct, [FromQuery(Name = "watch")] bool? watch = null)
    {
        try
        {
            return await history.ProofAsync(id, candidate, champion, watch == true, ct) is { } duel
                ? Results.Ok(duel)
                : Results.Problem(statusCode: 404, detail: $"두 판을 견준 기록 없음: {candidate} · {champion}");
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 시나리오 id 또는 버전");
        }
    }

    private static async Task<IResult> SetHoldAsync(string id, ModelSwapNote body, Services.Training.ModelSwaps swaps, bool hold, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(body.Note))
            return Results.Problem(statusCode: 400, detail: hold ? "note 필수 — 왜 멈추는지" : "note 필수 — 무엇을 확인했는지");
        try
        {
            if (await swaps.StatusAsync(id, ct) is null)
                return Results.Problem(statusCode: 404, detail: $"시나리오 없음: {id}");
            var (note, by) = (body.Note.Trim(), body.By?.Trim() ?? "");
            if (!(hold ? await swaps.HoldAsync(id, note, by, ct) : await swaps.ReopenAsync(id, note, by, ct)))
                return Results.Problem(statusCode: 409, detail: hold ? "이미 교체를 멈췄습니다." : "교체가 멈춰 있지 않습니다.");
            return Results.Ok(await swaps.StatusAsync(id, ct));
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: $"유효하지 않은 시나리오 id: {id}");
        }
    }

    private static async Task<IResult> ListAsync(
        string id, IModelRegistry registry, ModelJudgmentCounter judgments, ILogger<ModelJudgmentCounter> logger, CancellationToken ct)
    {
        try
        {
            var versions = await registry.ListVersionsAsync(id, ct);
            var pointer = await registry.ReadPointerAsync(id, ct);
            // 판정 수는 관측(메트릭)이다 — 읽지 못해도 목록은 준다(칸이 없으면 화면은 «—»).
            IReadOnlyDictionary<string, int>? counted = null;
            try { counted = await judgments.CountAsync(id, ct); }
            catch (Exception ex) when (ex is not OperationCanceledException and not ArgumentException)
            {
                logger.LogWarning(ex, "모델 판별 판정 수를 세지 못했다 — 목록은 그 칸 없이 (scenario={ScenarioId})", id);
            }
            return Results.Ok(new ModelListResponse
            {
                ActiveVersion = pointer?.ActiveVersion,
                PreviousVersion = pointer?.PreviousVersion,
                AcknowledgedUnverified = pointer?.AcknowledgedUnverified,
                Versions = versions,
                Roles = versions.ToDictionary(v => v.Version, v => DatasetUsage.RoleOf(v.Version, pointer)),
                Judgments = counted is null ? null : versions.ToDictionary(v => v.Version, v => counted.GetValueOrDefault(v.Version)),
            });
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: $"유효하지 않은 시나리오 id: {id}");
        }
    }

    private static async Task<IResult> RegisterAsync(
        string id, RegisterModelInput input, IModelRegistry registry, IScenarioStore scenarioStore, IDatasetExporter exporter,
        HttpRequest request, UVisionOptions options, CancellationToken ct)
    {
        if (await PhotoSurface.RejectMissingOrMonitoringAsync(scenarioStore, id, "모델 버전", ct) is { } rejected)
            return rejected;
        if (string.IsNullOrWhiteSpace(input.ModelName))
            return Results.Problem(statusCode: 400, detail: "model_name 필수");
        try
        {
            var version = await registry.RegisterAsync(id, new ModelRegistration
            {
                ModelName = input.ModelName,
                ExportId = input.ExportId,
                Endpoint = input.Endpoint,
                Metrics = input.Metrics,
                Note = input.Note,
                Experiment = input.Experiment,
                Classes = input.ExportId is { } export && await exporter.ReadManifestAsync(id, export, ct) is { } dataset
                    ? Services.Training.ModelClasses.Of(dataset) : null,
                By = input.By ?? "",
            }, ct);
            return Results.Created(ApiLocation.For(request, options, $"scenarios/{id}/models/{Uri.EscapeDataString(version)}"), new ModelRegisteredResponse { Version = version });
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 id/model_name/export_id/experiment");
        }
    }

    private static async Task<IResult> PromoteAsync(
        string id, string version, IModelRegistry registry, IScenarioStore scenarioStore, IAuthorityStore authorityStore,
        Services.Training.ModelHistory history, CancellationToken ct,
        [FromQuery(Name = "by")] string? by = null,
        [FromQuery(Name = "acknowledge_unverified")] bool? acknowledgeUnverified = null)
    {
        if (await PhotoSurface.RejectMissingOrMonitoringAsync(scenarioStore, id, "모델 버전", ct) is { } rejected)
            return rejected;
        try
        {
            // ML 이 판정 권한을 가진 단계에서 판을 바꾸면 이 단계의 근거로 확인하지 않은 판(근거는 지금 서빙 판의 기록)이 다음 판정부터 판정한다 — 단계 격상과 같은 명시 확인을
            // 받고 그 사실을 포인터에 남긴다. 권한이 없는 단계에서는 판을 바꿔도 판정이 바뀌지 않으므로 묻지 않는다.
            // TODO: 후보가 그림자 판으로 신뢰를 번 뒤 승격하는 관문이 서면 이 확인을 그 관문으로 바꾼다.
            var stage = AuthorityResolver.Resolve(await authorityStore.ReadAsync(id, ct));
            var before = (await registry.ReadPointerAsync(id, ct))?.ActiveVersion;
            var changes = before != version;
            var unverified = changes && AuthorityPromotionGuard.GivesMlAuthority(stage);
            if (unverified && acknowledgeUnverified != true)
                return Results.Problem(statusCode: 409, detail:
                    $"이 시나리오는 ML 이 판정 권한을 가진 단계({AuthorityStageJsonConverter.ToWire(stage)})입니다 — 판을 바꾸면 이 단계의 근거로 확인하지 않은 판이 다음 판정부터 판정합니다. "
                    + "알고 승격하려면 요청에 acknowledge_unverified=true 를 더하세요 — 확인한 사실이 포인터에 남습니다.");
            await registry.PromoteAsync(id, version, by ?? "", ct, acknowledgedUnverified: unverified);
            if (changes) await history.PromotedAsync(id, version, before, by ?? "");
        }
        catch (KeyNotFoundException)
        {
            return Results.Problem(statusCode: 404, detail: $"모델 버전 없음: {version}");
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 id/version");
        }
        var pointer = await registry.ReadPointerAsync(id, ct);
        return Results.Ok(new ModelPointerResponse { ActiveVersion = pointer!.ActiveVersion, PreviousVersion = pointer.PreviousVersion });
    }

    private static async Task<IResult> RollbackAsync(
        string id, IModelRegistry registry, IScenarioStore scenarioStore, Services.Training.ModelHistory history, CancellationToken ct,
        [FromQuery(Name = "by")] string? by = null)
    {
        if (await PhotoSurface.RejectMissingOrMonitoringAsync(scenarioStore, id, "모델 버전", ct) is { } rejected)
            return rejected;
        bool ok;
        try
        {
            ok = await registry.RollbackAsync(id, by ?? "", ct);
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: $"유효하지 않은 시나리오 id: {id}");
        }
        if (!ok)
            return Results.Problem(statusCode: 409, detail: "되돌릴 이전 버전이 없습니다.");
        var pointer = await registry.ReadPointerAsync(id, ct);
        await history.PromotedAsync(id, pointer!.ActiveVersion, pointer.PreviousVersion, by ?? "");
        return Results.Ok(new ModelPointerResponse { ActiveVersion = pointer.ActiveVersion, PreviousVersion = pointer.PreviousVersion });
    }
}
