using UVision.Api.Auth;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Health;
using UVision.Api.Services.Memory;
using UVision.Api.Services.Ml;
using UVision.Api.Services.Training;
using UVision.Api.Services.Vlm;

namespace UVision.Api.Endpoints;

/// <summary>
/// 판정원 연결 상태 — 콘솔 «연결 상태» 의 근거. 설정에서 읽은 방식 · 끝점 + 마지막 호출 결과(<see cref="JudgeHealthTracker"/>).
/// 끝점은 내부 주소라 관리자 PIN 뒤에 둔다(무인증 <c>GET /health</c> 는 모의 여부만 낸다).
/// </summary>
public static class JudgeStatusEndpoints
{
    public static void MapJudgeStatusEndpoints(this RouteGroupBuilder parent)
    {
        parent.MapGet("/admin/judges", (
                IVlmProvider vlm, IMlClassifier ml, IImageEmbedder embedder, IModelTrainer trainer,
                VlmOptions vlmOptions, MlOptions mlOptions, MemoryOptions memoryOptions, TrainingOptions trainingOptions,
                JudgeHealthTracker health) =>
            {
                JudgeStatus Of(string role, string provider, bool enabled, string? endpoint)
                {
                    var h = health.Read(role);
                    return new JudgeStatus
                    {
                        Role = role, Provider = provider, Enabled = enabled, Simulated = provider == "mock",
                        Endpoint = Origin(endpoint),
                        LastSuccessAt = h.LastSuccessAt, LastErrorAt = h.LastErrorAt, LastError = h.LastError,
                        ConsecutiveFailures = h.ConsecutiveFailures, LastDurationMs = h.LastDurationMs,
                    };
                }

                // VLM 은 모의여도 «켜져 있다»(꺼질 수 없는 판정원) — 나머지는 방식이 none 이면 꺼짐.
                return Results.Ok(new JudgesStatusResponse
                {
                    Judges =
                    [
                        Of(JudgeRoles.Vlm, vlm.Name, enabled: true, vlmOptions.Endpoint),
                        Of(JudgeRoles.Ml, ml.Name, ml.IsEnabled, mlOptions.Endpoint),
                        Of(JudgeRoles.Memory, embedder.Name, embedder.IsEnabled, memoryOptions.Endpoint),
                        // 학습기 끝점이 비면 ML 끝점을 쓴다(같은 mloop serve 를 부르는 보통의 구성) — 설정이 그렇게 읽는다.
                        Of(JudgeRoles.Training, trainer.Name, trainer.IsEnabled,
                            string.IsNullOrWhiteSpace(trainingOptions.Endpoint) ? mlOptions.Endpoint : trainingOptions.Endpoint),
                    ],
                });
            })
            .RequireAdminPin()
            .WithName("GetJudgesStatus")
            .Produces<JudgesStatusResponse>()
            .ProducesProblem(401)
            .ProducesProblem(503);
    }

    /// <summary>끝점에서 <c>scheme://host[:port]</c> 만 — 자격 · 경로 · 쿼리는 응답에 싣지 않는다. 읽을 수 없으면 null.</summary>
    public static string? Origin(string? endpoint) =>
        !string.IsNullOrWhiteSpace(endpoint)
        && Uri.TryCreate(endpoint.Trim(), UriKind.Absolute, out var uri)
        && uri.Scheme is "http" or "https"
            ? $"{uri.Scheme}://{uri.Authority}" // Authority 는 호스트 · 포트뿐 — 사용자 정보는 들어 있지 않다
            : null;
}
