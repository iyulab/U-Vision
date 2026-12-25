using System.Net.Http.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Auth;
using System.Text.Json;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Metrics;
using UVision.Api.Services.Ml;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>모델 판마다 «서빙 중 판정 수» — 메트릭 행의 <c>ml_version</c> 을 센다. 날짜별 셈은 파일 길이가 같으면 다시 읽지 않는다.</summary>
public sealed class ModelJudgmentCounterTests : IDisposable
{
    private const string Scenario = "count";
    private readonly string _root = Path.Combine(Path.GetTempPath(), "uvision-judged-" + Guid.NewGuid().ToString("N"));
    private readonly StoragePaths _paths;
    private readonly FileMetricsStore _store;

    public ModelJudgmentCounterTests()
    {
        _paths = new StoragePaths(new StorageOptions { DataPath = _root }, AppContext.BaseDirectory);
        _store = new FileMetricsStore(_paths);
    }

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }

    private Task AppendAsync(string date, string? version, string? posture = null) => _store.AppendAsync(Scenario, new MetricsRow
    {
        Posture = posture,
        ImageId = "img_" + Guid.NewGuid().ToString("N"),
        Timestamp = $"{date}T12:00:00.0000000+00:00",
        Verdict = Verdict.OK,
        VlmConfidence = 0.9,
        MlDegraded = false,
        MlVersion = version,
    });

    [Fact]
    public async Task Counts_EachVersionsAnswers_AcrossDays_SkippingRowsWithoutAVersion()
    {
        await AppendAsync("2026-12-01", "v1");
        await AppendAsync("2026-12-01", "v1");
        await AppendAsync("2026-12-01", null); // ML 이 답하지 않은 판정
        await AppendAsync("2026-12-01", "v1", MetricsRow.PostureFailClosed); // 판정 없음(검출기 불능) — 판정이 아니다
        await AppendAsync("2026-12-02", "v2");
        var counter = new ModelJudgmentCounter(_store, _paths);

        var counts = await counter.CountAsync(Scenario, default);

        Assert.Equal(2, counts["v1"]);
        Assert.Equal(1, counts["v2"]);
        Assert.Equal(2, counts.Count);
    }

    [Fact]
    public async Task ADayThatGrew_IsCountedAgain_AndADeletedDayDropsOut()
    {
        await AppendAsync("2026-12-01", "v1");
        await AppendAsync("2026-12-02", "v2");
        var counter = new ModelJudgmentCounter(_store, _paths);
        Assert.Equal(1, (await counter.CountAsync(Scenario, default))["v1"]);

        await AppendAsync("2026-12-01", "v1"); // 같은 날 줄이 붙었다 — 기억한 셈은 낡았다
        File.Delete(_paths.MetricsJsonl(Scenario, "2026-12-02")); // 보존 삭제가 그날을 지웠다
        var counts = await counter.CountAsync(Scenario, default);

        Assert.Equal(2, counts["v1"]);
        Assert.False(counts.ContainsKey("v2"));
    }

    /// <summary>판을 보고하는 분류기 — 엔진 레지스트리가 가리킨 판으로 답한 것처럼.</summary>
    private sealed class VersionedClassifier : IMlClassifier
    {
        public string Name => "versioned";
        public bool IsEnabled => true;
        public Task<MlClassification> ClassifyAsync(ReadOnlyMemory<byte> image, string scenarioId, CancellationToken ct = default) =>
            Task.FromResult(new MlClassification { Label = "OK", Confidence = 0.9, ModelVersion = "v1" });
    }

    [Fact]
    public async Task ModelList_SaysHowManyJudgmentsEachVersionAnswered()
    {
        using var baseFactory = UVisionApiFactory.Create(mlClassifier: new VersionedClassifier());
        using var factory = baseFactory.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton(new AdminPinOptions { Pin = PinFactory.Pin })));
        var pin = factory.CreateClient();
        pin.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        Assert.True((await pin.PostAsJsonAsync("/api/u-vision/scenarios/demo/models", new { model_name = "m1" })).IsSuccessStatusCode);
        Assert.True((await pin.PostAsJsonAsync("/api/u-vision/scenarios/demo/models", new { model_name = "m2" })).IsSuccessStatusCode);
        var client = factory.CreateClient();
        for (var i = 0; i < 3; i++)
        {
            using var form = new MultipartFormDataContent();
            var img = new ByteArrayContent([0xFF, 0xD8, 0xFF, (byte)i]);
            img.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/jpeg");
            form.Add(img, "image", "p.jpg");
            form.Add(new StringContent("demo"), "scenario_id");
            (await client.PostAsync("/api/u-vision/inspect", form)).EnsureSuccessStatusCode();
        }

        var list = JsonDocument.Parse(await client.GetStringAsync("/api/u-vision/scenarios/demo/models")).RootElement;
        var judgments = list.GetProperty("judgments");

        Assert.Equal(3, judgments.GetProperty("v1").GetInt32());
        Assert.Equal(0, judgments.GetProperty("v2").GetInt32()); // 모든 판이 키로 있다
    }

    /// <summary>메트릭을 읽지 못하는 저장소 — 판정 수는 관측이라 목록을 막지 않아야 한다.</summary>
    private sealed class BrokenMetrics : IMetricsStore
    {
        public Task AppendAsync(string scenarioId, MetricsRow row, CancellationToken ct = default) => Task.CompletedTask;
        public Task<IReadOnlyList<MetricsRow>> ReadAsync(string scenarioId, string date, CancellationToken ct = default) => throw new IOException("디스크 오류");
        public Task<IReadOnlyList<string>> ListDatesAsync(string scenarioId, CancellationToken ct = default) => throw new IOException("디스크 오류");
    }

    [Fact]
    public async Task ModelList_StillAnswers_WhenMetricsCannotBeRead_WithoutJudgments()
    {
        using var baseFactory = new UVisionApiFactory();
        using var factory = baseFactory.WithWebHostBuilder(b => b.ConfigureTestServices(s =>
        {
            s.AddSingleton(new AdminPinOptions { Pin = PinFactory.Pin });
            s.AddSingleton<IMetricsStore, BrokenMetrics>();
        }));
        var pin = factory.CreateClient();
        pin.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        Assert.True((await pin.PostAsJsonAsync("/api/u-vision/scenarios/demo/models", new { model_name = "m1" })).IsSuccessStatusCode);

        var resp = await factory.CreateClient().GetAsync("/api/u-vision/scenarios/demo/models");

        resp.EnsureSuccessStatusCode();
        var list = JsonDocument.Parse(await resp.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("v1", list.GetProperty("versions")[0].GetProperty("version").GetString());
        Assert.False(list.TryGetProperty("judgments", out _));
    }
}
