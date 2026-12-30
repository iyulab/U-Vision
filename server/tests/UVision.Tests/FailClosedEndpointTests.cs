using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Health;
using UVision.Api.Services.Ml;
using UVision.Api.Services.Vlm;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// ③.5 E2 fail-closed — VLM 검출원 실패 시 503 + detection_unavailable 본문(+ML 활성 시 ml_hint),
/// «판정 못함» 레코드(뒤의 판정은 HeldCapturesTests), ML 활성 시 fail-closed 메트릭 행 기록.
/// </summary>
public class FailClosedEndpointTests
{
    private static readonly byte[] Jpeg =
        [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01];

    private static MultipartFormDataContent Form(string scenarioId)
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Jpeg);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent(scenarioId), "scenario_id");
        return form;
    }

    private sealed class ThrowingVlmProvider : IVlmProvider
    {
        public string Name => "throwing-vlm";
        public Task<InspectionResult> InspectAsync(
            ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken ct = default) =>
            throw new InvalidOperationException("simulated VLM endpoint down");
    }

    private static HttpClient ClientWithDownVlm(UVisionApiFactory factory) =>
        factory.WithWebHostBuilder(b =>
            b.ConfigureTestServices(s => s.AddSingleton<IVlmProvider>(new ThrowingVlmProvider())))
            .CreateClient();

    [Fact]
    public async Task VlmDown_Returns503_DetectionUnavailable()
    {
        using var factory = new UVisionApiFactory();
        var resp = await ClientWithDownVlm(factory).PostAsync("/api/u-vision/inspect", Form("demo"));

        Assert.Equal(HttpStatusCode.ServiceUnavailable, resp.StatusCode);
        var json = await resp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(json.GetProperty("detection_unavailable").GetBoolean());
        Assert.Equal("vlm_unavailable", json.GetProperty("reason").GetString());
    }

    [Fact]
    public async Task VlmDown_MlEnabled_IncludesMlHint()
    {
        using var factory = new MlEnabledFactory();
        var resp = await ClientWithDownVlm(factory).PostAsync("/api/u-vision/inspect", Form("demo"));

        Assert.Equal(HttpStatusCode.ServiceUnavailable, resp.StatusCode);
        var json = await resp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(json.TryGetProperty("ml_hint", out var hint));
        Assert.True(hint.GetProperty("label").GetString() is "ok" or "ng");
    }

    [Fact]
    public async Task VlmDown_MlEnabled_V2CarriesTheSameMlHint()
    {
        // 결과 v2 로 부르는 운영 화면도 판정 불가 때 ML 참고 의견을 본다(v1 과 같은 값 — 판정이 아니다).
        using var factory = new MlEnabledFactory();
        var resp = await ClientWithDownVlm(factory).PostAsync("/api/u-vision/v2/inspect", Form("demo"));

        Assert.Equal(HttpStatusCode.ServiceUnavailable, resp.StatusCode);
        var json = await resp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(json.GetProperty("detection_unavailable").GetBoolean());
        Assert.True(json.TryGetProperty("ml_hint", out var hint));
        Assert.True(hint.GetProperty("label").GetString() is "ok" or "ng");
        Assert.False(json.TryGetProperty("class", out _));
    }

    [Fact]
    public async Task VlmDown_MlDisabled_OmitsMlHint()
    {
        using var factory = new UVisionApiFactory();  // ML none
        var resp = await ClientWithDownVlm(factory).PostAsync("/api/u-vision/inspect", Form("demo"));

        var json = await resp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(json.TryGetProperty("ml_hint", out _));
    }

    [Fact]
    public async Task VlmDown_KeepsThePhoto_AsARecordThatIsNotAVerdict()
    {
        using var factory = new UVisionApiFactory();
        var client = ClientWithDownVlm(factory);
        await client.PostAsync("/api/u-vision/inspect", Form("demo"));

        var list = await factory.CreateClient().GetFromJsonAsync<JsonElement>(
            "/api/u-vision/results?scenario_id=demo");
        var record = Assert.Single(list.EnumerateArray());
        Assert.Equal("vlm_unavailable", record.GetProperty("unjudged").GetString());
        Assert.Equal("NG", record.GetProperty("verdict").GetString()); // 이 칸을 모르는 받는 쪽도 OK 로 읽지 않는다
        Assert.True(record.GetProperty("requires_review").GetBoolean());
    }

    /// <summary>답하지 않는 VLM(멈춘 게이트웨이 · 오래 추론하는 모델) — 취소될 때까지 기다린다.</summary>
    private sealed class HangingVlmProvider : IVlmProvider
    {
        public string Name => "hanging-vlm";
        public async Task<InspectionResult> InspectAsync(
            ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken ct = default)
        {
            await Task.Delay(Timeout.Infinite, ct);
            throw new InvalidOperationException("unreachable");
        }
    }

    [Fact]
    public async Task VlmPastTimeLimit_Returns503_InsteadOfWaitingForTheGateway()
    {
        using var factory = new UVisionApiFactory();
        var client = factory.WithWebHostBuilder(b => b.ConfigureTestServices(s =>
        {
            s.AddSingleton<IVlmProvider>(new HangingVlmProvider());
            s.AddSingleton(new UVision.Api.Configuration.VlmOptions { TimeoutSeconds = 1 });
        })).CreateClient();

        var sw = System.Diagnostics.Stopwatch.StartNew();
        var resp = await client.PostAsync("/api/u-vision/inspect", Form("demo"));

        Assert.Equal(HttpStatusCode.ServiceUnavailable, resp.StatusCode);
        var json = await resp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("vlm_unavailable", json.GetProperty("reason").GetString());
        Assert.InRange(sw.Elapsed, TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(30));
    }

    /// <summary>호출이 시작됐음을 알리고 취소될 때까지 기다린다 — 끝났음도 알린다(취소가 닿은 뒤 파이프라인이 반응할 시간을 재려고).</summary>
    private sealed class SignallingHangingVlmProvider(TaskCompletionSource started, TaskCompletionSource finished) : IVlmProvider
    {
        public string Name => "signalling-vlm";
        public async Task<InspectionResult> InspectAsync(
            ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken ct = default)
        {
            started.TrySetResult();
            try { await Task.Delay(Timeout.Infinite, ct); }
            finally { finished.TrySetResult(); }
            throw new InvalidOperationException("unreachable");
        }
    }

    [Fact]
    public async Task ClientAbortMidVlmCall_IsNotCountedAsVlmFailure()
    {
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var finished = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var root = new UVisionApiFactory();
        using var factory = root.WithWebHostBuilder(b => b.ConfigureTestServices(s =>
            s.AddSingleton<IVlmProvider>(new SignallingHangingVlmProvider(started, finished))));
        var client = factory.CreateClient();
        using var abort = new CancellationTokenSource();

        var post = client.PostAsync("/api/u-vision/inspect", Form("demo"), abort.Token);
        await started.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await abort.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => post);
        await finished.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await Task.Delay(500); // 취소가 닿은 뒤 파이프라인이 반응하는 시간 — 반응이 «실패로 센다» 면 아래가 깨진다

        // 요청이 없어진 것이지 VLM 이 못 답한 것이 아니다 — 연결 상태의 연속 실패에 세지 않는다.
        var vlm = factory.Services.GetRequiredService<JudgeHealthTracker>().Read(JudgeRoles.Vlm);
        Assert.Equal(0, vlm.ConsecutiveFailures);
        Assert.Null(vlm.LastError);
    }

    private sealed class HangingMlClassifier(TaskCompletionSource started, TaskCompletionSource finished) : IMlClassifier
    {
        public string Name => "hanging-ml";
        public bool IsEnabled => true;
        public async Task<MlClassification> ClassifyAsync(
            ReadOnlyMemory<byte> image, string scenarioId, CancellationToken cancellationToken = default)
        {
            started.TrySetResult();
            try { await Task.Delay(Timeout.Infinite, cancellationToken); }
            finally { finished.TrySetResult(); }
            throw new InvalidOperationException("unreachable");
        }
    }

    [Fact]
    public async Task ClientAbortMidMlCall_IsNotCountedAsMlFailure()
    {
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var finished = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var root = new MlEnabledFactory();
        using var factory = root.WithWebHostBuilder(b => b.ConfigureTestServices(s =>
            s.AddSingleton<IMlClassifier>(new HangingMlClassifier(started, finished))));
        var client = factory.CreateClient();
        using var abort = new CancellationTokenSource();

        var post = client.PostAsync("/api/u-vision/inspect", Form("demo"), abort.Token);
        await started.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await abort.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => post);
        await finished.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await Task.Delay(500);

        var ml = factory.Services.GetRequiredService<JudgeHealthTracker>().Read(JudgeRoles.Ml);
        Assert.Equal(0, ml.ConsecutiveFailures);
        Assert.Null(ml.LastError);
    }
}
