using System.Diagnostics;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Health;

namespace UVision.Api.Services.Vlm;

/// <summary>VLM 을 한 번 부른 결과 — 답이 있거나(<see cref="Answer"/>) 까닭이 있다(<see cref="Error"/>).</summary>
public sealed record VlmCallResult(InspectionResult? Answer, string? Error, TimeSpan Took, Exception? Exception = null);

/// <summary>
/// 시간 한도와 연결 상태 기록을 갖춘 VLM 호출 한 번 — 판정과 연결 시험이 같은 길을 지난다(시험은 되는데 판정은 안 되는 일이 없게).
/// 실패는 던지지 않고 까닭으로 돌려준다. 한도(<see cref="VlmOptions.TimeoutSeconds"/>)는 provider 설정이 아니라 여기서 건다 —
/// provider 와 무관한 한 건의 총 예산이고, SDK 재시도도 그 안에 든다.
/// </summary>
public static class VlmCall
{
    public static async Task<VlmCallResult> AskAsync(
        IVlmProvider provider, VlmOptions options, JudgeHealthTracker? health,
        ReadOnlyMemory<byte> image, ScenarioContext context, CancellationToken cancellationToken)
    {
        using var limit = options.TimeoutSeconds > 0 ? CancellationTokenSource.CreateLinkedTokenSource(cancellationToken) : null;
        limit?.CancelAfter(TimeSpan.FromSeconds(options.TimeoutSeconds));
        var started = Stopwatch.GetTimestamp();
        try
        {
            var answer = await provider.InspectAsync(image, context, limit?.Token ?? cancellationToken);
            var took = Stopwatch.GetElapsedTime(started);
            health?.Succeeded(JudgeRoles.Vlm, took);
            return new(answer, null, took);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // 호출자가 끊었다(태블릿이 닫힘 · 요청 취소) — VLM 이 못 답한 것이 아니라 요청이 없어진 것이다. 실패로 세지 않고
            // 접는다: 판정 불가 경고 · 연결 상태의 연속 실패 · fail-closed 지표에 오르지 않는다(검출기 경로와 같은 구분).
            throw;
        }
        catch (Exception ex)
        {
            var error = ex is OperationCanceledException && limit is { IsCancellationRequested: true }
                ? $"판정 시간 한도 {options.TimeoutSeconds}초 초과"
                : ex.Message;
            health?.Failed(JudgeRoles.Vlm, error);
            return new(null, error, Stopwatch.GetElapsedTime(started), ex);
        }
    }
}
