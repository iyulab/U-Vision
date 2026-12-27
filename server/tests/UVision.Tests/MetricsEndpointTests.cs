using System.Globalization;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Ml;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// B3 메트릭 배선 e2e — inspect 경로가 ML 활성 시 예측 신호를 메트릭 시계열에 흘리고,
/// degrade(분류 실패)를 구분 기록하며, ML 비활성(기본)일 땐 메트릭 부수효과가 전혀 없다(byte-freeze).
/// 집계(rate·NG recall)는 C2 — 여기선 write 배선만 검증한다.
/// </summary>
public class MetricsEndpointTests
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

    private static string TodayUtc() =>
        DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static Task<IReadOnlyList<MetricsRow>> ReadMetrics(UVisionApiFactory factory) =>
        factory.Services.GetRequiredService<IMetricsStore>().ReadAsync("demo", TodayUtc());

    [Fact]
    public async Task MlEnabled_Inspect_WritesMetricsRow()
    {
        await using var factory = UVisionApiFactory.Create(mlProvider: "mock");
        var client = factory.CreateClient();

        var resp = await client.PostAsync("/api/u-vision/inspect", Form("demo"));
        var body = await resp.Content.ReadFromJsonAsync<JsonElement>();
        var imageId = body.GetProperty("image_id").GetString();

        var rows = await ReadMetrics(factory);
        var row = Assert.Single(rows);
        Assert.Equal(imageId, row.ImageId);
        // 메트릭 신호가 응답/판정과 정합해야 한다.
        Assert.Equal(body.GetProperty("verdict").GetString(), row.Verdict.ToString());
        Assert.Equal(body.GetProperty("agreement").GetBoolean(), row.Agreement);
        Assert.Equal(body.GetProperty("requires_review").GetBoolean(), row.RequiresReview);
        Assert.Equal(body.GetProperty("ml").GetProperty("label").GetString(), row.MlLabel);
        Assert.False(row.MlDegraded);
    }

    [Fact]
    public async Task MlEnabled_ClassifierThrows_WritesDegradedRow()
    {
        await using var factory = UVisionApiFactory.Create(mlClassifier: new ThrowingMlClassifier());
        var client = factory.CreateClient();

        var resp = await client.PostAsync("/api/u-vision/inspect", Form("demo"));
        resp.EnsureSuccessStatusCode(); // degrade 는 판정을 막지 않는다.

        // degrade 도 메트릭에 남아야 한다(A3 가 만든 '실패↔비활성' 구분 → degrade율 토대).
        var row = Assert.Single(await ReadMetrics(factory));
        Assert.True(row.MlDegraded);
        Assert.Null(row.MlLabel);
        Assert.Null(row.MlConfidence);
        Assert.Null(row.Agreement);
        Assert.Null(row.RequiresReview);
    }

    [Fact]
    public async Task MlDisabled_Inspect_CountsInspections_WithoutMlRatios()
    {
        // 기본 팩토리 = ML none(① 단계) → 판정은 세되, ML 을 묻지 않았으니 ML 비율 · 격상 자격은 없다.
        await using var factory = new UVisionApiFactory();
        var client = factory.CreateClient();

        (await client.PostAsync("/api/u-vision/inspect", Form("demo"))).EnsureSuccessStatusCode();
        (await client.PostAsync("/api/u-vision/inspect", Form("demo"))).EnsureSuccessStatusCode();

        var row = Assert.Single((await ReadMetrics(factory)).Take(1));
        Assert.True(row.VlmOnly);
        var summary = await client.GetFromJsonAsync<JsonElement>(
            $"/api/u-vision/metrics?scenario_id=demo&date={DateTime.UtcNow:yyyy-MM-dd}");
        Assert.Equal(2, summary.GetProperty("inspections").GetInt32());
        Assert.Equal(0, summary.GetProperty("ml_checked").GetInt32());
        Assert.False(summary.TryGetProperty("agreement_rate", out var ar) && ar.ValueKind != JsonValueKind.Null);
        Assert.False(summary.TryGetProperty("degrade_rate", out var dr) && dr.ValueKind != JsonValueKind.Null);
    }

    [Fact]
    public async Task GetMetrics_AggregatesInspections()
    {
        await using var factory = UVisionApiFactory.Create(mlProvider: "mock");
        var client = factory.CreateClient();

        await client.PostAsync("/api/u-vision/inspect", Form("demo"));
        await client.PostAsync("/api/u-vision/inspect", Form("demo"));

        var summary = await client.GetFromJsonAsync<JsonElement>(
            $"/api/u-vision/metrics?scenario_id=demo&date={TodayUtc()}");

        Assert.Equal(2, summary.GetProperty("inspections").GetInt32());
        Assert.Equal(0, summary.GetProperty("ml_degraded").GetInt32());
        // 임계 0(기본) → agreement ⟺ !requires_review. 비율 필드 존재(비-degrade 2건이라 non-null).
        Assert.Equal(JsonValueKind.Number, summary.GetProperty("agreement_rate").ValueKind);
        Assert.Equal("demo", summary.GetProperty("scenario_id").GetString());
    }

    [Fact]
    public async Task GetMetrics_NgRecall_JoinsHumanLabels()
    {
        await using var factory = UVisionApiFactory.Create(mlProvider: "mock");
        var client = factory.CreateClient();

        var resp = await client.PostAsync("/api/u-vision/inspect", Form("demo"));
        var body = await resp.Content.ReadFromJsonAsync<JsonElement>();
        var imageId = body.GetProperty("image_id").GetString();

        // 사람이 NG 로 라벨(정답) → NG recall 분모 1.
        var label = new { scenario_id = "demo", date = TodayUtc(), image_id = imageId, label = "NG" };
        var put = await client.PutAsJsonAsync("/api/u-vision/results/label", label);
        put.EnsureSuccessStatusCode();

        var summary = await client.GetFromJsonAsync<JsonElement>(
            $"/api/u-vision/metrics?scenario_id=demo&date={TodayUtc()}");

        Assert.Equal(1, summary.GetProperty("labeled").GetInt32());
        Assert.Equal(1, summary.GetProperty("labeled_ng").GetInt32());
        // VLM recall = vlm_ng_hits/labeled_ng — verdict 가 NG 면 1.0, OK 면 0.0. null 아님(분모 1).
        Assert.Equal(JsonValueKind.Number, summary.GetProperty("vlm_ng_recall").ValueKind);
    }

    [Fact]
    public async Task GetMetrics_Days_AggregatesAWindowEndingAtDate_AndLeavesTheSingleDayShapeAlone()
    {
        await using var factory = UVisionApiFactory.Create(mlProvider: "mock");
        var client = factory.CreateClient();
        await client.PostAsync("/api/u-vision/inspect", Form("demo"));
        await client.PostAsync("/api/u-vision/inspect", Form("demo"));
        var tomorrow = DateTime.UtcNow.AddDays(1).ToString("yyyy-MM-dd");

        // 날짜 하나(기본) 응답에는 window_days 가 없다 — 이전 응답과 같은 모양.
        var single = await client.GetFromJsonAsync<JsonElement>($"/api/u-vision/metrics?scenario_id=demo&date={TodayUtc()}");
        Assert.False(single.TryGetProperty("window_days", out _));

        // 내일 하루만 보면 비어 있고, 내일이 마지막 날인 이틀 창은 오늘의 두 건을 센다.
        var emptyDay = await client.GetFromJsonAsync<JsonElement>($"/api/u-vision/metrics?scenario_id=demo&date={tomorrow}");
        Assert.Equal(0, emptyDay.GetProperty("inspections").GetInt32());
        var window = await client.GetFromJsonAsync<JsonElement>($"/api/u-vision/metrics?scenario_id=demo&date={tomorrow}&days=2");
        Assert.Equal(2, window.GetProperty("inspections").GetInt32());
        Assert.Equal(2, window.GetProperty("window_days").GetInt32());
        Assert.Equal(tomorrow, window.GetProperty("date").GetString());
    }

    [Fact]
    public async Task GetMetrics_UtcOffset_CountsTheLocalDay_AcrossTwoDateFolders()
    {
        await using var factory = new UVisionApiFactory();
        var client = factory.CreateClient();
        var rows = factory.Services.GetRequiredService<IMetricsStore>();
        var labels = factory.Services.GetRequiredService<ILabelStore>();
        // UTC+9 의 6월 22일 = 21일 15:00Z ~ 22일 15:00Z.
        foreach (var (id, at) in new[] { ("before", "2026-06-21T14:59:59Z"), ("dawn", "2026-06-21T15:00:00Z"), ("noon", "2026-06-22T03:00:00Z"), ("after", "2026-06-22T15:00:00Z") })
        {
            await rows.AppendAsync("demo", new MetricsRow { ImageId = id, Timestamp = at, Verdict = Verdict.OK, MlDegraded = false });
            await labels.AppendLabelAsync("demo", at[..10], id, "NG", "tester");
        }

        async Task<(int Judged, int Labeled)> Count(string query)
        {
            var s = await client.GetFromJsonAsync<JsonElement>($"/api/u-vision/metrics?scenario_id=demo&{query}");
            return (s.GetProperty("inspections").GetInt32(), s.GetProperty("labeled").GetInt32());
        }

        Assert.Equal((2, 2), await Count("date=2026-06-22&utc_offset=540"));
        Assert.Equal((3, 3), await Count("date=2026-06-22&days=2&utc_offset=540"));
        Assert.Equal((2, 2), await Count("date=2026-06-22")); // 시차가 없으면 날짜 폴더 그대로 — noon · after
        foreach (var route in new[] { "metrics", "memory", "flywheel" })
            Assert.Equal(System.Net.HttpStatusCode.BadRequest,
                (await client.GetAsync($"/api/u-vision/{route}?scenario_id=demo&date=2026-06-22&utc_offset=841")).StatusCode);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(91)]
    public async Task GetMetrics_DaysOutOfRange_400(int days)
    {
        await using var factory = new UVisionApiFactory();
        var resp = await factory.CreateClient().GetAsync($"/api/u-vision/metrics?scenario_id=demo&date={TodayUtc()}&days={days}");
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, resp.StatusCode);
    }

    [Fact]
    public async Task GetMetrics_NoData_Returns200EmptySummary()
    {
        // ML 비활성·미검사 → 404 가 아니라 0 집계(정직히 "데이터 없음").
        await using var factory = new UVisionApiFactory();
        var client = factory.CreateClient();

        var summary = await client.GetFromJsonAsync<JsonElement>(
            $"/api/u-vision/metrics?scenario_id=demo&date={TodayUtc()}");

        Assert.Equal(0, summary.GetProperty("inspections").GetInt32());
        Assert.Equal(JsonValueKind.Null, summary.GetProperty("agreement_rate").ValueKind);
    }

    [Fact]
    public async Task MetricsDates_ListsDaysWithMetrics_AndRejectsABadScenarioId()
    {
        await using var factory = new UVisionApiFactory();
        var client = factory.CreateClient();
        Assert.Empty(await client.GetFromJsonAsync<string[]>("/api/u-vision/metrics/dates?scenario_id=demo") ?? []);

        (await client.PostAsync("/api/u-vision/inspect", Form("demo"))).EnsureSuccessStatusCode();

        Assert.Equal([TodayUtc()], (await client.GetFromJsonAsync<string[]>("/api/u-vision/metrics/dates?scenario_id=demo"))!);
        Assert.Equal(System.Net.HttpStatusCode.BadRequest,
            (await client.GetAsync("/api/u-vision/metrics/dates?scenario_id=../etc")).StatusCode);
    }

    /// <summary>IsEnabled=true 이지만 분류 시 항상 throw — degrade 메트릭 경로 검증용.</summary>
    private sealed class ThrowingMlClassifier : IMlClassifier
    {
        public string Name => "throwing";
        public bool IsEnabled => true;
        // 실 비동기 실패(faulted task) 모사 — 동기 throw 가 아니라 Task.FromException(실제 degrade 경로 동형).
        public Task<MlClassification> ClassifyAsync(
            ReadOnlyMemory<byte> image, string scenarioId, CancellationToken ct = default) =>
            Task.FromException<MlClassification>(new InvalidOperationException("simulated mloop 401"));
    }
}
