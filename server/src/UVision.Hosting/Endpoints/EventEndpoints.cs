using UVision.Api.Auth;
using UVision.Api.Services.Events;

namespace UVision.Api.Endpoints;

/// <summary>판정 사건 내보내기(웹훅 · MQTT) 상태 — 무인증 읽기(메트릭과 같은 급) · 포기한 사건 다시 보내기는 관리자 PIN. 받는 곳 주소 · 비밀은 싣지 않는다.</summary>
public static class EventEndpoints
{
    public static void MapEventEndpoints(this RouteGroupBuilder parent)
    {
        parent.MapGet("/events/status", (EventStatusReader reader) => Results.Ok(reader.Read()))
            .WithName("GetEventsStatus")
            .Produces<EventsStatusResponse>();

        parent.MapPost("/events/retry", (EventsRetryRequest request, DeadEventRetry retry) =>
                retry.Requeue(request.Name) is { } moved
                    ? Results.Ok(new EventsRetryResponse { Name = request.Name, Requeued = moved })
                    : Results.Problem($"그런 받는 곳이 없습니다: {request.Name}", statusCode: StatusCodes.Status404NotFound))
            .RequireAdminPin()
            .WithName("RetryDeadEvents")
            .Produces<EventsRetryResponse>()
            .ProducesProblem(StatusCodes.Status404NotFound);
    }
}
