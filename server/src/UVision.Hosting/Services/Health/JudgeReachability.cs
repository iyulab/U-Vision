using System.Net.Http.Headers;
using UVision.Api.Configuration;
using UVision.Api.Services.Vlm;

namespace UVision.Api.Services.Health;

/// <summary>
/// 판정 호출이 실패하고 있는 동안 VLM 서버에 닿는지만 묻는다 — 판정이 아니라 모델 목록(<c>GET /v1/models</c>)이라 토큰이 들지 않고 사진도 나가지
/// 않는다. 닿지 않다가 다시 닿으면 <see cref="JudgeHealthTracker.Reached"/>. 줄곧 닿는데 판정만 실패하는 서버는 돌아온 것이 아니라
/// 아무 말도 하지 않는다. 주소가 설정에 있는 셀프호스트 서버(<see cref="ProviderNames.OpenAICompatible"/>)만 묻는다.
/// </summary>
public sealed class JudgeReachability(
    VlmOptions vlm, JudgeHealthTracker health, IHttpClientFactory httpFactory, TimeProvider clock) : BackgroundService
{
    public const string HttpClientName = "uvision-vlm-reachability";
    public static readonly TimeSpan Interval = TimeSpan.FromSeconds(10);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!vlm.Provider.Equals(ProviderNames.OpenAICompatible, StringComparison.OrdinalIgnoreCase)) return;
        using var timer = new PeriodicTimer(Interval, clock);
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
                await CheckAsync(stoppingToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }

    internal async Task CheckAsync(CancellationToken cancellationToken)
    {
        var before = health.Read(JudgeRoles.Vlm);
        if (before.ConsecutiveFailures == 0 || before.ReachableAt is not null) return;
        health.Reached(JudgeRoles.Vlm, await AnswersAsync(cancellationToken));
    }

    private async Task<bool> AnswersAsync(CancellationToken cancellationToken)
    {
        try
        {
            using var http = httpFactory.CreateClient(HttpClientName);
            using var request = new HttpRequestMessage(HttpMethod.Get, ModelsUrl(vlm.Endpoint));
            if (!string.IsNullOrEmpty(vlm.ApiKey))
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", vlm.ApiKey);
            using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            return response.IsSuccessStatusCode;
        }
        catch (Exception) when (!cancellationToken.IsCancellationRequested)
        {
            return false;
        }
    }

    /// <summary>주소에 <c>/v1</c> 이 이미 붙어 있어도 한 번만.</summary>
    internal static string ModelsUrl(string endpoint)
    {
        var root = endpoint.TrimEnd('/');
        return root.EndsWith("/v1", StringComparison.OrdinalIgnoreCase) ? $"{root}/models" : $"{root}/v1/models";
    }
}
