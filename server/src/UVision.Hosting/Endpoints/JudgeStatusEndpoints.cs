using SkiaSharp;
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

        // 시험의 실패는 요청의 실패가 아니라 결과다 — 200 으로 까닭을 돌려준다. 503 은 PIN 이 아직 없다는 뜻으로 남는다.
        parent.MapPost("/admin/judges/vlm/test", async (
                IVlmProvider vlm, VlmOptions options, JudgeHealthTracker health, CancellationToken cancellationToken) =>
            {
                var call = await VlmCall.AskAsync(vlm, options, health, TestPicture.Value, TestContext, cancellationToken);
                return Results.Ok(new JudgeTestResult
                {
                    Ok = call.Error is null,
                    DurationMs = (long)call.Took.TotalMilliseconds,
                    Error = call.Error is null ? null : JudgeHealthTracker.Truncate(call.Error),
                });
            })
            .RequireAdminPin()
            .WithName("TestVlmConnection")
            .Produces<JudgeTestResult>()
            .ProducesProblem(401)
            .ProducesProblem(503);
    }

    private static readonly ScenarioContext TestContext = new()
    {
        ScenarioId = "connection-test", Name = "연결 시험", Criteria = "회색 판에 검은 줄이 있으면 NG, 없으면 OK.",
    };

    /// <summary>시험에 보내는 그림 — 현장 사진을 쓰지 않는다(시험이 사진을 밖으로 내보내지 않게).</summary>
    private static readonly Lazy<byte[]> TestPicture = new(() =>
    {
        using var bitmap = new SKBitmap(256, 256);
        using var canvas = new SKCanvas(bitmap);
        canvas.Clear(SKColors.LightGray);
        using var stripe = new SKPaint { Color = SKColors.Black };
        canvas.DrawRect(40, 120, 176, 16, stripe);
        canvas.Flush();
        using var encoded = bitmap.Encode(SKEncodedImageFormat.Jpeg, 85);
        return encoded.ToArray();
    });

    /// <summary>끝점에서 <c>scheme://host[:port]</c> 만 — 자격 · 경로 · 쿼리는 응답에 싣지 않는다. 읽을 수 없으면 null.</summary>
    public static string? Origin(string? endpoint) =>
        !string.IsNullOrWhiteSpace(endpoint)
        && Uri.TryCreate(endpoint.Trim(), UriKind.Absolute, out var uri)
        && uri.Scheme is "http" or "https"
            ? $"{uri.Scheme}://{uri.Authority}" // Authority 는 호스트 · 포트뿐 — 사용자 정보는 들어 있지 않다
            : null;
}
