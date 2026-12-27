using UVision.Api.Auth;
using UVision.Api.Models;
using UVision.Api.Services.Scenarios;

namespace UVision.Api.Endpoints;

/// <summary>판정 기준 글의 시험과 바꾼 기록 — 글을 바꾸는 것은 시나리오 저장(<c>PUT /scenarios/{id}</c>)이다.</summary>
public static class CriteriaEndpoints
{
    public static void MapCriteriaEndpoints(this RouteGroupBuilder parent)
    {
        var group = parent.MapGroup("/scenarios/{id}/criteria");

        group.MapGet("", (string id, CriteriaTrials trials, CancellationToken ct) => WithValidId(id, async () =>
                await trials.StatusAsync(id, ct) is { } status ? Results.Ok(status) : NoScenario(id)))
            .WithName("GetCriteria")
            .Produces<CriteriaStatus>()
            .ProducesProblem(400)
            .ProducesProblem(404);

        group.MapPost("/trial", (string id, CriteriaTrialInput input, CriteriaTrials trials, CancellationToken ct) => WithValidId(id, async () =>
                await trials.StartAsync(id, input.Criteria, ct) switch
                {
                    CriteriaTrialStart.Started started => Results.Json(started.Trial, statusCode: 202),
                    CriteriaTrialStart.Rejected rejected => Results.Problem(statusCode: 400, detail: rejected.Reason),
                    CriteriaTrialStart.Busy => Results.Problem(statusCode: 409, detail: "이미 시험하는 중이다"),
                    _ => NoScenario(id),
                })).RequireAdminPin()
            .WithName("StartCriteriaTrial")
            .Produces<CriteriaTrial>(202)
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);

        group.MapPost("/trial/stop", (string id, CriteriaTrials trials, CancellationToken ct) => WithValidId(id, async () =>
                await trials.StopAsync(id, ct) ? Results.NoContent() : Results.Problem(statusCode: 409, detail: "시험하고 있지 않다"))).RequireAdminPin()
            .WithName("StopCriteriaTrial")
            .Produces(204)
            .ProducesProblem(400)
            .ProducesProblem(409);
    }

    private static IResult NoScenario(string id) => Results.Problem(statusCode: 404, detail: $"시나리오 없음: {id}");

    private static async Task<IResult> WithValidId(string id, Func<Task<IResult>> action)
    {
        try { return await action(); }
        catch (ArgumentException) { return Results.Problem(statusCode: 400, detail: $"유효하지 않은 시나리오 id: {id}"); }
    }
}
