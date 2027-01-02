using UVision.Api.Auth;
using UVision.Api.Models;
using UVision.Api.Services.Edge;
using UVision.Api.Storage;

namespace UVision.Api.Endpoints;

/// <summary>
/// 엣지 노드 신원 엔드포인트. 관리자(PIN)는 일회용 등록 토큰을 발급하고 노드를 보고 회수한다. 에이전트는 토큰으로
/// 등록해 노드별 비밀을 받고, 이후 <c>/edge/v1/*</c> 를 <c>Authorization: Bearer</c> 로 부른다. 에이전트는 엔진으로 <b>나가는 방향</b>으로만
/// 연결한다 — 엔진이 노드로 거는 연결은 없다.
/// </summary>
public static class EdgeEndpoints
{
    public static void MapEdgeEndpoints(this RouteGroupBuilder parent)
    {
        parent.MapPost("/edge/tokens", IssueTokenAsync).RequireAdminPin()
            .WithName("IssueEdgeToken")
            .Produces<EdgeTokenResponse>()
            .ProducesProblem(400);
        parent.MapGet("/edge/nodes", ListNodesAsync).RequireAdminPin()
            .WithName("ListEdgeNodes")
            .Produces<IReadOnlyList<EdgeNode>>();
        parent.MapGet("/edge/nodes/{node_id}/events", ListNodeEventsAsync).RequireAdminPin()
            .WithName("ListEdgeNodeEvents")
            .Produces<EdgeNodeEventsView>()
            .ProducesProblem(400)
            .ProducesProblem(404);
        parent.MapPut("/edge/nodes/{node_id}/scenarios", SetScenariosAsync).RequireAdminPin()
            .WithName("SetEdgeNodeScenarios")
            .Produces<EdgeNode>()
            .ProducesProblem(400)
            .ProducesProblem(404);
        parent.MapDelete("/edge/nodes/{node_id}", RevokeNodeAsync).RequireAdminPin()
            .WithName("RevokeEdgeNode")
            .Produces<EdgeNode>()
            .ProducesProblem(400)
            .ProducesProblem(404);

        // 에이전트 쪽 — 등록은 토큰이 자격이라 인증 필터가 없고, 나머지는 노드 Bearer.
        parent.MapPost("/edge/v1/register", RegisterAsync)
            .WithName("RegisterEdgeNode")
            .Produces<EdgeRegisterResponse>()
            .ProducesProblem(400)
            .ProducesProblem(401);
        parent.MapPost("/edge/v1/events", PostEventsAsync).RequireEdgeNode()
            .WithName("PostEdgeEvents")
            .Produces<EdgeEventsResponse>()
            .ProducesProblem(400);
        parent.MapGet("/edge/v1/config", GetConfigAsync).RequireEdgeNode()
            .WithName("GetEdgeConfig")
            .Produces<EdgeConfig>()
            .Produces(StatusCodes.Status304NotModified);
        parent.MapPost("/edge/v1/status", PostStatusAsync).RequireEdgeNode()
            .WithName("PostEdgeStatus")
            .Produces(StatusCodes.Status204NoContent)
            .ProducesProblem(400);
        parent.MapGet("/edge/v1/whoami", (HttpContext http) => Results.Ok(http.CurrentNode())).RequireEdgeNode()
            .WithName("EdgeWhoAmI")
            .Produces<EdgeNode>();
    }

    private static async Task<IResult> IssueTokenAsync(EdgeTokenRequest? request, EdgeNodeStore nodes, CancellationToken ct)
    {
        try { return Results.Ok(await nodes.IssueTokenAsync(request?.Name, request?.TtlMinutes, ct)); }
        catch (ArgumentException ex) { return Results.Problem(statusCode: 400, detail: ex.Message); }
    }

    private static async Task<IResult> ListNodesAsync(EdgeNodeStore nodes, CancellationToken ct) =>
        Results.Ok(await nodes.ListAsync(ct));

    /// <summary>
    /// 노드가 보낸 최근 사건과 거기서 파생한 «지금 상태»(규칙별 센 값 · 경보 · 소스 상태) — 관리자의 읽기 전용 면. 회수된 노드의 장부도 읽는다.
    /// 읽는 범위는 최근 사건 5,000 건(<c>truncated</c> 가 알린다)이고, <c>limit</c> 는 돌려주는 목록의 길이(1~500, 기본 100)다.
    /// </summary>
    private static async Task<IResult> ListNodeEventsAsync(
        string node_id, int? limit, EdgeNodeStore nodes, EdgeEventReader reader, CancellationToken ct)
    {
        try
        {
            StoragePaths.Id(node_id);
            if (!(await nodes.ListAsync(ct)).Any(n => n.NodeId == node_id))
                return Results.Problem(statusCode: 404, detail: $"노드 없음: {node_id}");
            return Results.Ok(await reader.ReadAsync(node_id, limit ?? EdgeEventReader.DefaultLimit, ct));
        }
        catch (ArgumentException ex) { return Results.Problem(statusCode: 400, detail: ex.Message); }
    }

    private static async Task<IResult> RevokeNodeAsync(string node_id, EdgeNodeStore nodes, CancellationToken ct)
    {
        try
        {
            return await nodes.RevokeAsync(node_id, ct) is { } node
                ? Results.Ok(node)
                : Results.Problem(statusCode: 404, detail: $"노드 없음: {node_id}");
        }
        catch (ArgumentException) { return Results.Problem(statusCode: 400, detail: "node_id 형식 위반"); }
    }

    private static async Task<IResult> SetScenariosAsync(
        string node_id, EdgeScenariosInput input, EdgeNodeStore nodes, IScenarioStore scenarios, CancellationToken ct)
    {
        try
        {
            // 이미 배정돼 있던 지워진 시나리오는 막지 않는다 — 배정을 통째로 바꾸는 요청이라, 막으면 다른 시나리오를 배정할 길이 없어진다.
            StoragePaths.Id(node_id);
            var held = (await nodes.ListAsync(ct)).FirstOrDefault(n => n.NodeId == node_id)?.Scenarios ?? [];
            foreach (var id in input.Scenarios.Distinct(StringComparer.Ordinal).Except(held, StringComparer.Ordinal))
                if (await scenarios.GetAsync(id, ct) is null)
                    return Results.Problem(statusCode: 400, detail: $"시나리오 없음: {id}");
            return await nodes.SetScenariosAsync(node_id, input.Scenarios, ct) is { } node
                ? Results.Ok(node)
                : Results.Problem(statusCode: 404, detail: $"노드 없음: {node_id}");
        }
        catch (ArgumentException ex) { return Results.Problem(statusCode: 400, detail: ex.Message); }
    }

    private static async Task<IResult> PostEventsAsync(
        EdgeEventsRequest request, HttpContext http, EdgeEventStore events, CancellationToken ct)
    {
        try { return Results.Ok(await events.IngestAsync(http.CurrentNode(), request, ct)); }
        catch (ArgumentException ex) { return Results.Problem(statusCode: 400, detail: ex.Message); }
    }

    /// <summary>
    /// 에이전트의 자기 상태 보고 — outbox 깊이 · 버린 크롭 · 따로 둔 항목. 관리자가 보는 노드 목록에 그대로 나온다(마지막 하나만).
    /// 판정 · 사건 경로에는 영향이 없고, 보고가 실패해도 에이전트는 사건 전달을 멈추지 않는다.
    /// </summary>
    private static async Task<IResult> PostStatusAsync(
        EdgeStatusReport report, HttpContext http, EdgeNodeStore nodes, CancellationToken ct)
    {
        try
        {
            await nodes.RecordStatusAsync(http.CurrentNode().NodeId, report, ct);
            return Results.NoContent();
        }
        catch (ArgumentException ex) { return Results.Problem(statusCode: 400, detail: ex.Message); }
    }

    /// <summary>
    /// 구성 폴링 — 배정된 시나리오의 투영을 <c>ETag</c>(내용 지문) 조건부로 준다. 구성이 그대로면 <c>304</c>. 어느 쪽이든 <c>Date</c>(서버 시계)를
    /// 싣는다 — 에이전트가 이 응답으로 «서버 시각 − 노드 시각» 을 재서 사건 배치의 <c>clock_offset_ms</c> 로 보낸다.
    /// </summary>
    private static async Task<IResult> GetConfigAsync(
        HttpContext http, EdgeConfigBuilder builder, TimeProvider clock, CancellationToken ct)
    {
        var config = await builder.BuildAsync(http.CurrentNode(), ct);
        var etag = $"\"{config.Version}\"";
        http.Response.Headers.Date = clock.GetUtcNow().ToString("R", System.Globalization.CultureInfo.InvariantCulture);
        http.Response.Headers.ETag = etag;
        var ifNoneMatch = http.Request.Headers.IfNoneMatch.ToString();
        if (ifNoneMatch.Split(',').Select(t => t.Trim()).Any(t => t == "*" || t == etag || t == "W/" + etag))
            return Results.StatusCode(StatusCodes.Status304NotModified);
        return Results.Ok(config);
    }

    private static async Task<IResult> RegisterAsync(EdgeRegisterRequest request, EdgeNodeStore nodes, CancellationToken ct)
    {
        try
        {
            return await nodes.RegisterAsync(request.Token, request.Name, ct) is { } registered
                ? Results.Ok(registered)
                // 틀림 · 이미 씀 · 만료를 가르지 않는다 — 토큰의 존재를 탐색하게 두지 않는다.
                : Results.Problem(statusCode: 401, detail: "등록 토큰이 맞지 않거나 이미 썼거나 만료됨");
        }
        catch (ArgumentException ex) { return Results.Problem(statusCode: 400, detail: ex.Message); }
    }
}
