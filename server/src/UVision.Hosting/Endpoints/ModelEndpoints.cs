using Microsoft.AspNetCore.Mvc;
using UVision.Api.Auth;
using UVision.Api.Models;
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

    private static async Task<IResult> ListAsync(
        string id, IModelRegistry registry, CancellationToken ct)
    {
        try
        {
            var versions = await registry.ListVersionsAsync(id, ct);
            var pointer = await registry.ReadPointerAsync(id, ct);
            return Results.Ok(new ModelListResponse
            {
                ActiveVersion = pointer?.ActiveVersion,
                PreviousVersion = pointer?.PreviousVersion,
                Versions = versions,
            });
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: $"유효하지 않은 시나리오 id: {id}");
        }
    }

    private static async Task<IResult> RegisterAsync(
        string id, RegisterModelInput input, IModelRegistry registry, IScenarioStore scenarioStore,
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
        string id, string version, IModelRegistry registry, IScenarioStore scenarioStore, CancellationToken ct,
        [FromQuery(Name = "by")] string? by = null)
    {
        if (await PhotoSurface.RejectMissingOrMonitoringAsync(scenarioStore, id, "모델 버전", ct) is { } rejected)
            return rejected;
        try
        {
            await registry.PromoteAsync(id, version, by ?? "", ct);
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
        string id, IModelRegistry registry, IScenarioStore scenarioStore, CancellationToken ct,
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
        return Results.Ok(new ModelPointerResponse { ActiveVersion = pointer!.ActiveVersion, PreviousVersion = pointer.PreviousVersion });
    }
}
