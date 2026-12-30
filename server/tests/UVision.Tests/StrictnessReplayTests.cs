using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Label;
using UVision.Api.Services.Metrics;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>쌓인 불량 점수를 여러 선으로 다시 세는 것 — 증거는 물건으로, 지금 판의 것만, 재는 라벨만.</summary>
public class StrictnessReplayTests
{
    private const double Miss10 = 0.90;
    private readonly List<MetricsRow> _rows = [];
    private readonly List<StoredLabel> _labels = [];

    private void Add(string id, string truth, double? score, string? group = null, string? model = "m2") => Add(new StoredLabel { ImageId = id, Label = truth, Timestamp = "t" }, score, group, model);

    private void Add(StoredLabel label, double? score, string? group = null, string? model = "m2")
    {
        _rows.Add(new MetricsRow
        {
            ImageId = label.ImageId, Timestamp = "t", Verdict = Verdict.OK, MlLabel = "OK", MlConfidence = 0.9,
            MlNgScore = score, MlModel = model, MlDegraded = false, GroupId = group,
        });
        _labels.Add(label);
    }

    private StrictnessReport Replay(double floor = Miss10) =>
        StrictnessReplay.Replay("demo", "2026-12-30", _rows, _labels, new AuthorityOptions { RecallFloor = floor });

    private static StrictnessLine At(StrictnessReport report, double threshold) => report.Lines.Single(l => l.Threshold == threshold);

    [Fact]
    public void EachLineCountsWhatItWouldHaveMissedAndPassed()
    {
        for (var i = 0; i < 40; i++) Add($"ng{i}", "NG", i < 8 ? 0.07 : 0.9);
        for (var i = 0; i < 20; i++) Add($"ok{i}", "OK", i < 15 ? 0.003 : 0.3);

        var report = Replay();

        Assert.Equal((40, 20), (report.Defects, report.Normals));
        Assert.Equal([0, 0, 8, 8, 8], report.Lines.Select(l => l.Missed));
        Assert.Equal([15, 15, 15, 15, 20], report.Lines.Select(l => l.Passed));
        Assert.Equal(StrictnessReplay.Held, At(report, 0.05).State);    // 40개 중 0 — 상한 7.2 %
        Assert.Equal(StrictnessReplay.Broken, At(report, 0.10).State);  // 20 % 를 놓침
        Assert.InRange(At(report, 0.05).MissUpper95!.Value, 0.07, 0.075);
    }

    [Theory]
    [InlineData(28, StrictnessReplay.Unknown)]
    [InlineData(29, StrictnessReplay.Held)]
    public void WithNoMiss_TheClaimStillNeedsEnoughDefects(int defects, string state)
    {
        for (var i = 0; i < defects; i++) Add($"ng{i}", "NG", 0.9);

        var report = Replay();

        Assert.Equal(29, report.DefectsNeeded);
        Assert.All(report.Lines, l => Assert.Equal(state, l.State));
    }

    [Fact]
    public void AScoreOnTheLine_IsNotCertainEnough()
    {
        Add("ng", "NG", 0.05);

        Assert.Equal(0, At(Replay(), 0.05).Missed);
        Assert.Equal(1, At(Replay(), 0.10).Missed);
    }

    [Fact]
    public void PhotosOfOnePart_AreOnePieceOfEvidence_AndOneMissedPhotoMissesThePart()
    {
        for (var i = 0; i < 60; i++) Add($"ng{i}", "NG", i == 0 ? 0.001 : 0.9, $"part{i / 3}");
        Add("okA", "OK", 0.001, "good");
        Add("okB", "OK", 0.2, "good");

        var report = Replay();

        Assert.Equal((20, 1), (report.Defects, report.Normals));
        Assert.Equal(1, At(report, 0.01).Missed);
        Assert.Equal(0, At(report, 0.10).Passed);  // 한 장이 남으면 그 물건은 어차피 묻는다
        Assert.Equal(1, At(report, 0.25).Passed);
    }

    [Fact]
    public void ThePartWithADefect_IsNotCountedAsNormalToo()
    {
        Add("front", "OK", 0.001, "part");
        Add("back", "NG", 0.9, "part");

        var report = Replay();

        Assert.Equal((1, 0), (report.Defects, report.Normals));
        Assert.Equal(0, At(report, 0.01).Missed); // 멀쩡한 면은 놓침이 아니다
    }

    [Fact]
    public void OnlyTheLatestModel_MeasuringLabels_AndScoredPhotosCount()
    {
        Add("old", "NG", 0.001, model: "m1");
        Add(new StoredLabel
        {
            ImageId = "learn", Label = "NG", Timestamp = "t",
            History = [new LabelEvent { Label = "NG", By = "dev", At = "t", Mode = LabelMode.Label, Stream = LabelStream.Learn }],
        }, 0.001);
        Add("unscored", "NG", null);
        Add("now", "NG", 0.9);

        var report = Replay();

        Assert.Equal("m2", report.Model);
        Assert.Equal(1, report.Defects);
        Assert.Equal(0, At(report, 0.50).Missed);
    }

    [Fact]
    public void WithoutLabels_NothingIsClaimed()
    {
        var report = Replay();

        Assert.All(report.Lines, l => Assert.Equal((StrictnessReplay.Unknown, null), (l.State, l.MissUpper95)));
    }

    [Fact]
    public async Task TheEndpointReadsSixteenWeeksOfFoldersAndUsesTheInstalledPromise()
    {
        await using var factory = UVisionApiFactory.Create(mlProvider: "mock");
        var client = factory.CreateClient();
        var metrics = factory.Services.GetRequiredService<IMetricsStore>();
        var labels = factory.Services.GetRequiredService<ILabelStore>();
        foreach (var (date, id) in new[] { ("2026-12-30", "img_a"), ("2026-09-10", "img_b"), ("2026-09-09", "img_c") }) // 마지막은 113일째
        {
            Add(id, "NG", 0.9);
            await metrics.AppendAsync("demo", _rows[^1] with { Timestamp = $"{date}T03:00:00.0000000+00:00" });
            await labels.AppendLabelAsync("demo", date, id, "NG", "test");
        }

        var report = await client.GetFromJsonAsync<JsonElement>("/api/u-vision/metrics/strictness?scenario_id=demo&date=2026-12-30");

        Assert.Equal(2, report.GetProperty("defects").GetInt32());
        Assert.Equal(0.05, report.GetProperty("miss_limit").GetDouble());
        Assert.Equal(59, report.GetProperty("defects_needed").GetInt32());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/u-vision/metrics/strictness?scenario_id=..%2Fx")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("/api/u-vision/metrics/strictness?scenario_id=demo&date=nope")).StatusCode);
    }
}
