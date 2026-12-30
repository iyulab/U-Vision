using UVision.Api.Models;
using UVision.Api.Services.Inspection;

namespace UVision.Api.Endpoints;

/// <summary>
/// 촬영 기기에 남은 캡처 — 기기가 알리고(무인증, 작업자의 화면) 관리 화면이 읽는다. 끊긴 동안은 알림도 오지 않으므로 «마지막으로 알린 때» 를 함께 낸다.
/// </summary>
public static class TabletEndpoints
{
    public static void MapTabletEndpoints(this RouteGroupBuilder parent)
    {
        parent.MapPost("/tablets/report", async (TabletReport report, TabletReports tablets, CancellationToken ct) =>
            {
                try
                {
                    await tablets.RecordAsync(report, ct);
                    return Results.NoContent();
                }
                catch (ArgumentException ex) { return Results.Problem(statusCode: 400, detail: ex.Message); }
            })
            .WithName("ReportTablet")
            .Produces(StatusCodes.Status204NoContent)
            .ProducesProblem(400);
        parent.MapGet("/tablets", async (TabletReports tablets, CancellationToken ct) => Results.Ok(await tablets.ListAsync(ct)))
            .WithName("ListTablets")
            .Produces<IReadOnlyList<TabletState>>();
    }
}
