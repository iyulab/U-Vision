using UVision.Api.Auth;
using UVision.Api.Models;
using UVision.Api.Services.Scenarios;
using UVision.Api.Storage;

namespace UVision.Api.Endpoints;

/// <summary>
/// 시나리오 CRUD — 관리자가 검사 유형을 코드 없이 구성한다(ROADMAP Phase 2 S-B).
/// 읽기(GET)는 운영 화면도 필요하므로 무인증, 변경(POST/PUT/DELETE)은 관리자 PIN 보호.
/// </summary>
public static class ScenarioEndpoints
{
    public static void MapScenarioEndpoints(this RouteGroupBuilder parent)
    {
        // 유형마다 엔진이 하는 일 — 운영 화면 · 콘솔이 유형 이름으로 분기하지 않게(유형 선언이 정본, 읽기라 무인증).
        parent.MapGet("/scenario-types", () => Results.Ok(ScenarioTypes.All
                .Select(c => new ScenarioTypeInfo
                {
                    Type = c.Type, TakesPhotos = c.TakesPhotos, Trainable = c.Trainable,
                    NotTrainableBecause = c.NotTrainableBecause, MlCanJudge = c.MlCanJudge,
                    Tiers = [.. c.Tiers.Order(StringComparer.Ordinal)],
                })
                .ToList()))
            .WithName("ListScenarioTypes")
            .Produces<IReadOnlyList<ScenarioTypeInfo>>();

        var group = parent.MapGroup("/scenarios");

        group.MapGet("", async (IScenarioStore store, CancellationToken ct) =>
            Results.Ok(await store.ListAsync(ct)))
            .WithName("ListScenarios")
            .Produces<IReadOnlyList<Scenario>>();

        group.MapGet("/{id}", async (string id, IScenarioStore store, CancellationToken ct) =>
            await WithValidId(id, async () =>
            {
                var scenario = await store.GetAsync(id, ct);
                return scenario is null
                    ? Results.Problem(statusCode: 404, detail: $"시나리오 없음: {id}")
                    : Results.Ok(scenario);
            }))
            .WithName("GetScenario")
            .Produces<Scenario>()
            .ProducesProblem(400)
            .ProducesProblem(404);

        // 삭제 전에 무엇이 함께 지워지는지 보이는 읽기 — 삭제는 되돌릴 수 없다.
        group.MapGet("/{id}/records", async (string id, IScenarioStore store, IInspectionStore inspections, CancellationToken ct) =>
            await WithValidId(id, async () =>
            {
                if (await store.GetAsync(id, ct) is null)
                    return Results.Problem(statusCode: 404, detail: $"시나리오 없음: {id}");
                int records = 0;
                string? first = null, last = null;
                foreach (var date in await inspections.ListDatesAsync(id, ct)) // 최신 먼저
                {
                    ct.ThrowIfCancellationRequested();
                    if (await inspections.CountAsync(id, date, ct) is not (> 0 and var count))
                        continue;
                    records += count;
                    last ??= date;
                    first = date;
                }
                return Results.Ok(new ScenarioRecords { Records = records, FirstDate = first, LastDate = last });
            }))
            .WithName("GetScenarioRecords")
            .Produces<ScenarioRecords>()
            .ProducesProblem(400)
            .ProducesProblem(404);

        group.MapPost("", async (ScenarioInput input, IScenarioStore store, HttpRequest request, UVisionOptions options, CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(input.Name))
                return Results.Problem(statusCode: 400, detail: "name 은 필수");
            if (EffectiveScenario.Validate(input) is { } invalid)
                return Results.Problem(statusCode: 400, detail: invalid);

            Scenario? created;
            try
            {
                created = await store.CreateAsync(input, ct);
            }
            catch (ArgumentException)
            {
                return Results.Problem(statusCode: 400,
                    detail: $"scenario_id 는 영문 · 숫자 · . _ - 만(128자 이하): {input.ScenarioId}");
            }
            return created is null
                ? Results.Problem(statusCode: 409, detail: $"이미 있는 시나리오 id: {input.ScenarioId}")
                : Results.Created(ApiLocation.For(request, options, $"scenarios/{created.ScenarioId}"), created);
        }).RequireAdminPin()
            .WithName("CreateScenario")
            .Produces<Scenario>(201)
            .ProducesProblem(400)
            .ProducesProblem(409);

        group.MapPut("/{id}",
            async (string id, ScenarioInput input, IScenarioStore store, IInspectionStore inspections, CancellationToken ct) =>
            await WithValidId(id, async () =>
            {
                if (string.IsNullOrWhiteSpace(input.Name))
                    return Results.Problem(statusCode: 400, detail: "name 은 필수");
                if (input.ScenarioId is { } other && other != id)
                    return Results.Problem(statusCode: 400, detail: "시나리오 id 는 바꿀 수 없다");
                var existing = await store.GetAsync(id, ct);
                // 생략한 유형 · 계수 필드는 저장된 값이 보존되므로 합쳐진 모양으로 검증한다.
                if (EffectiveScenario.Validate(input, existing) is { } invalid)
                    return Results.Problem(statusCode: 400, detail: invalid);
                // 판정 기록이 있는 시나리오는 유형을 바꾸지 않는다 — 기록 · 라벨 · 메트릭 줄은 쓸 때의 유형을 적지 않아서, 유형이 바뀌면
                // 메트릭 · 기억 · 학습 export · 재판정이 지난 기록을 새 유형의 뜻으로 다시 읽어 조용히 틀린다.
                if (existing is not null && input.Type is { } type && type != (existing.Type ?? ScenarioVocabulary.Inspection)
                    && (await inspections.ListDatesAsync(id, ct)).Count > 0)
                    return Results.Problem(statusCode: 409,
                        detail: "판정 기록이 있는 시나리오는 유형을 바꿀 수 없다 — 지난 기록이 새 유형의 뜻으로 읽힌다. 새 유형은 새 시나리오로 만든다");

                var updated = await store.UpdateAsync(id, input, ct);
                return updated is null
                    ? Results.Problem(statusCode: 404, detail: $"시나리오 없음: {id}")
                    : Results.Ok(updated);
            })).RequireAdminPin()
            .WithName("UpdateScenario")
            .Produces<Scenario>()
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);

        group.MapDelete("/{id}", async (string id, IScenarioStore store, CancellationToken ct) =>
            await WithValidId(id, async () =>
            {
                var deleted = await store.DeleteAsync(id, ct);
                return deleted
                    ? Results.NoContent()
                    : Results.Problem(statusCode: 404, detail: $"시나리오 없음: {id}");
            })).RequireAdminPin()
            .WithName("DeleteScenario")
            .Produces(204)
            .ProducesProblem(400)
            .ProducesProblem(404);
    }

    /// <summary>id 형식 위반(<see cref="ArgumentException"/>)을 400 으로 매핑 — 404 와 구분.</summary>
    private static async Task<IResult> WithValidId(string id, Func<Task<IResult>> action)
    {
        try
        {
            return await action();
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: $"유효하지 않은 시나리오 id: {id}");
        }
    }
}
