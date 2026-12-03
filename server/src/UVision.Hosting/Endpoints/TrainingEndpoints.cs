using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.Mvc;
using UVision.Api.Auth;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Scenarios;
using UVision.Api.Services.Training;
using UVision.Api.Storage;

namespace UVision.Api.Endpoints;

/// <summary>
/// 전용 ML 학습의 호출 경계 엔드포인트 — 관리자가 «학습 시작» 을 누르면 엔진이 학습기(<c>mloop serve</c>)에
/// 이미지 분류 학습을 시키고, 완료하면 후보 버전을 레지스트리에 올린다(승격은 사람). 시작은 관리자 PIN, 조회는 무인증(모델 버전 조회와 같다).
/// 기본 꺼짐(<c>UVision:Training:Provider=none</c>) — 꺼져 있으면 시작은 409 이고 조회는 <c>enabled:false</c> 를 알린다.
/// <para>
/// 조회는 읽기만이 아니다 — 진행 중인 학습의 상태를 학습기에서 당겨 오고, 끝났으면 후보 버전을 등록하고 올린 학습 데이터를 지운다(잠금 안에서
/// 멱등 — 같은 조회를 여럿이 불러도 한 번만 일어난다). 학습기를 불러 주는 별도 일꾼이 없어 사람이 보는 화면이 곧 박동이다; 학습이 여러 개 오래
/// 도는 설치가 생기면 상태 갱신을 일꾼으로 옮긴다(조회는 읽기 전용으로).
/// </para>
/// </summary>
public static class TrainingEndpoints
{
    public static void MapTrainingEndpoints(this RouteGroupBuilder parent)
    {
        var group = parent.MapGroup("/scenarios/{id}/training");

        group.MapGet("", ListAsync)
            .WithName("ListTrainingRuns")
            .Produces<TrainingListResponse>()
            .ProducesProblem(400);
        group.MapGet("/{runId}", GetAsync)
            .WithName("GetTrainingRun")
            .Produces<TrainingRun>()
            .ProducesProblem(400)
            .ProducesProblem(404);
        group.MapPost("", StartAsync).RequireAdminPin()
            .WithName("StartTraining")
            .Produces<TrainingRun>(202)
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409)
            .ProducesProblem(502);
        group.MapPost("/{runId}/cancel", CancelAsync).RequireAdminPin()
            .WithName("CancelTrainingRun")
            .Produces<TrainingRun>()
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409)
            .ProducesProblem(502);
        group.MapPost("/{runId}/abandon", AbandonAsync).RequireAdminPin()
            .WithName("AbandonTrainingRun")
            .Produces<TrainingRun>()
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);
    }

    private static async Task<IResult> CancelAsync(
        string id, string runId, TrainingService training, CancellationToken ct,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CancelTrainingInput? input = null)
    {
        try
        {
            var run = await training.CancelAsync(id, runId, input?.By, ct);
            return run is null ? Results.Problem(statusCode: 404, detail: $"학습 기록 없음: {runId}") : Results.Ok(run);
        }
        catch (TrainingRefusedException ex)
        {
            return Results.Problem(statusCode: ex.StatusCode, detail: ex.Message);
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 시나리오 id 또는 run id");
        }
    }

    private static async Task<IResult> AbandonAsync(
        string id, string runId, TrainingService training, CancellationToken ct,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] AbandonTrainingInput? input = null)
    {
        try
        {
            var run = await training.AbandonAsync(id, runId, input?.By, ct);
            return run is null ? Results.Problem(statusCode: 404, detail: $"학습 기록 없음: {runId}") : Results.Ok(run);
        }
        catch (TrainingRefusedException ex)
        {
            return Results.Problem(statusCode: ex.StatusCode, detail: ex.Message);
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 시나리오 id 또는 run id");
        }
    }

    private static async Task<IResult> ListAsync(
        string id, TrainingService training, AutoRetrainer auto, TrainingOptions options, ILoggerFactory loggers, CancellationToken ct)
    {
        try
        {
            var runs = training.Enabled ? await training.ListAsync(id, ct) : [];
            return Results.Ok(new TrainingListResponse
            {
                Enabled = training.Enabled,
                Provider = training.Provider,
                Runs = runs,
                CheckedAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                Auto = training.Enabled ? await AutoStatusAsync(id, runs, auto, options, loggers, ct) : null,
            });
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: $"유효하지 않은 시나리오 id: {id}");
        }
    }

    /// <summary>자동 재학습의 지금 판정 — 읽지 못하면 없다(목록은 그대로 답한다).</summary>
    private static async Task<TrainingAutoStatus?> AutoStatusAsync(
        string id, IReadOnlyList<TrainingRun> runs, AutoRetrainer auto, TrainingOptions options, ILoggerFactory loggers, CancellationToken ct)
    {
        try
        {
            if (await auto.PlanAsync(id, runs, ct) is not ({ } plan, var lastAttempt)) return null;
            return new TrainingAutoStatus
            {
                Enabled = options.AutoRetrain,
                Start = plan.Start,
                Why = plan.Why,
                NewLabels = plan.NewLabels,
                Threshold = plan.Threshold,
                MinIntervalHours = options.AutoRetrainMinIntervalHours,
                NextEligibleAt = plan.NextEligibleAt?.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                CheckMinutes = options.AutoRetrainCheckMinutes,
                LastAttempt = lastAttempt,
            };
        }
        catch (Exception ex) when (ex is not OperationCanceledException and not ArgumentException)
        {
            loggers.CreateLogger("UVision.Training").LogWarning(ex, "자동 재학습 판정을 읽지 못함 (scenario={ScenarioId})", id);
            return null;
        }
    }

    private static async Task<IResult> GetAsync(string id, string runId, TrainingService training, CancellationToken ct)
    {
        try
        {
            var run = await training.GetAsync(id, runId, ct);
            return run is null ? Results.Problem(statusCode: 404, detail: $"학습 기록 없음: {runId}") : Results.Ok(run);
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 시나리오 id 또는 run id");
        }
    }

    private static async Task<IResult> StartAsync(
        string id, TrainingService training, HttpRequest request, UVisionOptions options, CancellationToken ct,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] StartTrainingInput? input = null)
    {
        try
        {
            var run = await training.StartAsync(id, input?.ExportId, input?.By, ct);
            return Results.Accepted(ApiLocation.For(request, options, $"scenarios/{id}/training/{run.RunId}"), run);
        }
        catch (TrainingRefusedException ex)
        {
            return Results.Problem(statusCode: ex.StatusCode, detail: ex.Message);
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 시나리오 id 또는 export_id");
        }
    }
}
