using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Metrics;
using UVision.Api.Services.Vlm;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 판정원 호출 소요 시간 — 판정마다 메트릭 행에 밀리초로 남고(재시작해도 남는다), 집계가 판정원별 건수 · 중앙값 · p95 · 최댓값을 낸다.
/// 실패와 시간 초과도 «실패하기까지 걸린 시간» 으로 남는다(현장에서 가장 쓸모 있는 값).
/// </summary>
public class JudgeLatencyTests
{
    private static readonly byte[] Jpeg =
        [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01];

    private static MetricsRow Row(string id, long? vlmMs = null, long? mlMs = null, long? memoryMs = null) => new()
    {
        ImageId = id,
        Timestamp = "2026-06-22T12:00:00.0000000+00:00",
        Verdict = Verdict.OK,
        VlmConfidence = 0.9,
        MlDegraded = false,
        VlmOnly = true,
        VlmMs = vlmMs,
        MlMs = mlMs,
        MemoryMs = memoryMs,
    };

    private static MetricsSummary Summarize(params MetricsRow[] rows) =>
        MetricsAggregator.Summarize("demo", "2026-06-22", rows, [], new AuthorityOptions());

    [Fact]
    public void Summary_GivesCountMedianP95AndMaxPerJudge_ByNearestRank()
    {
        var summary = Summarize(
            Row("a", vlmMs: 100, mlMs: 10), Row("b", vlmMs: 200, mlMs: 30), Row("c", vlmMs: 300),
            Row("d", vlmMs: 400), Row("e", vlmMs: 1000));

        var vlm = Assert.IsType<JudgeLatencySummary>(summary.Latency?.Vlm);
        Assert.Equal(5, vlm.N);
        Assert.Equal(300, vlm.P50Ms);   // 올림 순위: ceil(0.5 × 5) = 3 번째
        Assert.Equal(1000, vlm.P95Ms);  // ceil(0.95 × 5) = 5 번째
        Assert.Equal(1000, vlm.MaxMs);

        var ml = Assert.IsType<JudgeLatencySummary>(summary.Latency?.Ml);
        Assert.Equal(2, ml.N);
        Assert.Equal(10, ml.P50Ms);     // ceil(0.5 × 2) = 1 번째
        Assert.Equal(30, ml.P95Ms);
        Assert.Null(summary.Latency?.Memory);   // 그 판정원을 묻지 않았으면 «0 건» 이 아니라 없다
    }

    [Fact]
    public void RowsWithoutTimings_LeaveLatencyOutOfTheSummary_SoOlderDaysStayByteIdentical()
    {
        var summary = Summarize(Row("old-1"), Row("old-2"));

        Assert.Null(summary.Latency);
        Assert.DoesNotContain("\"latency\"", JsonSerializer.Serialize(summary));
    }

    [Fact]
    public void FailClosedAndAbstainedRows_CountTheirTimeToFailure()
    {
        var failed = Row("f", vlmMs: 5000) with { Posture = MetricsRow.PostureFailClosed, Verdict = null };
        var abstained = Row("g", vlmMs: 400) with { Abstained = true };

        var vlm = Summarize(Row("ok", vlmMs: 300), failed, abstained).Latency?.Vlm;

        Assert.Equal(3, vlm?.N);
        Assert.Equal(5000, vlm?.MaxMs);
    }

    private sealed class SlowVlmProvider(int delayMs, bool fail) : IVlmProvider
    {
        public string Name => "slow-vlm";

        public async Task<InspectionResult> InspectAsync(
            ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken ct = default)
        {
            await Task.Delay(delayMs, ct);
            if (fail) throw new InvalidOperationException("simulated VLM endpoint down");
            return new InspectionResult { Verdict = Verdict.OK, Confidence = 0.9, Findings = "ok" };
        }
    }

    private static async Task<JsonElement> InspectAndReadLastMetricsRowAsync(UVisionApiFactory factory, IVlmProvider vlm)
    {
        var client = factory.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton(vlm))).CreateClient();
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Jpeg);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent("demo"), "scenario_id");
        var resp = await client.PostAsync("/api/u-vision/inspect", form);
        Assert.True(resp.StatusCode is HttpStatusCode.OK or HttpStatusCode.ServiceUnavailable, resp.StatusCode.ToString());

        var today = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var file2 = Path.Combine(factory.DataPath, "demo", "metrics", today + ".jsonl");
        var line = File.ReadAllLines(file2).Last(l => l.Length > 0);
        return JsonDocument.Parse(line).RootElement;
    }

    [Fact]
    public async Task Inspect_RecordsTheVlmCallDurationOnTheMetricsRow()
    {
        using var factory = new UVisionApiFactory();
        var row = await InspectAndReadLastMetricsRowAsync(factory, new SlowVlmProvider(150, fail: false));

        Assert.InRange(row.GetProperty("vlm_ms").GetInt64(), 100, 10_000);
        Assert.False(row.TryGetProperty("ml_ms", out _));        // ML 을 묻지 않았다
        Assert.False(row.TryGetProperty("memory_ms", out _));    // 기억도 묻지 않았다
    }

    [Fact]
    public async Task VlmFailure_RecordsHowLongItTookToFail()
    {
        using var factory = new UVisionApiFactory();
        var row = await InspectAndReadLastMetricsRowAsync(factory, new SlowVlmProvider(150, fail: true));

        Assert.Equal("fail_closed", row.GetProperty("posture").GetString());
        Assert.InRange(row.GetProperty("vlm_ms").GetInt64(), 100, 10_000);
    }

    [Fact]
    public async Task MlEnabled_RecordsTheMlCallDurationToo()
    {
        using var factory = new MlEnabledFactory();
        var row = await InspectAndReadLastMetricsRowAsync(factory, new SlowVlmProvider(50, fail: false));

        Assert.True(row.GetProperty("vlm_ms").GetInt64() >= 0);
        Assert.True(row.GetProperty("ml_ms").GetInt64() >= 0);
    }
}
