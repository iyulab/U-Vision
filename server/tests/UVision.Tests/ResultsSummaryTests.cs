using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 구간 집계(<c>GET /results/summary</c>) — 구간은 시각이라 한국의 하루가 UTC 폴더 둘에 걸쳐도 그 하루만 세고, 기권은 판정에 들지
/// 않으며, 사람이 고친 것은 라벨이 판정과 다를 때만 센다.
/// </summary>
public class ResultsSummaryTests
{
    private const string Url = "/api/u-vision/results/summary";

    private static Task SeedAsync(UVisionApiFactory factory, string id, string at, Verdict verdict, string? cls = null, bool? abstained = null, string? taken = null, bool? review = null) =>
        factory.Services.GetRequiredService<IInspectionStore>().SaveAsync(new byte[] { 1, 2, 3 }, ".jpg", new StoredResult
        {
            ScenarioId = "demo", ImageId = id, Verdict = verdict, Findings = "", Confidence = 0.9, Timestamp = at,
            ImageFile = id + ".jpg", Class = cls, Abstained = abstained, CapturedAt = taken, RequiresReview = review,
        }, default);

    [Fact]
    public async Task CountsOneLocalDay_AcrossTwoServerFolders()
    {
        using var factory = new UVisionApiFactory();
        var client = factory.CreateClient();
        // 한국의 12월 25일 = UTC 12-24T15:00 ~ 12-25T15:00.
        await SeedAsync(factory, "before", "2026-12-24T14:59:59Z", Verdict.NG);
        await SeedAsync(factory, "dawn", "2026-12-24T15:10:00Z", Verdict.NG, cls: "scratch");
        await SeedAsync(factory, "noon", "2026-12-25T03:05:00Z", Verdict.OK, taken: "2026-12-25T02:59:00Z");
        await SeedAsync(factory, "held", "2026-12-25T03:20:00Z", Verdict.NG, abstained: true);
        await SeedAsync(factory, "after", "2026-12-25T15:00:00Z", Verdict.OK);
        var labels = factory.Services.GetRequiredService<ILabelStore>();
        await labels.AppendLabelAsync("demo", "2026-12-25", "noon", "NG", "t", default);
        await labels.AppendLabelAsync("demo", "2026-12-24", "dawn", "scratch", "t", default);
        await labels.AppendLabelAsync("demo", "2026-12-25", "held", "OK", "t", default);

        var summary = await client.GetFromJsonAsync<ResultsSummary>($"{Url}?from=2026-12-25T00:00:00%2B09:00&to=2026-12-26T00:00:00%2B09:00");

        Assert.Equal("2026-12-24T15:00:00Z", summary!.From);
        var demo = Assert.Single(summary.Scenarios, s => s.ScenarioId == "demo");
        Assert.Equal((3, 1, 1, 1, 1), (demo.Total, demo.Ok, demo.Ng, demo.Abstained, demo.Corrected));
        Assert.Equal((1, 0, 0), (demo.CorrectedToNg, demo.CorrectedToOk, demo.Pending));
        Assert.Equal(2, demo.Labeled); // 맞다고 한 것도 든다, 기권에 답한 것은 들지 않는다
        // 찍은 시각(11:59)의 칸에 든다 — 기록한 시각(12:05)이 아니라.
        Assert.Equal(
            [("2026-12-24T15:00:00Z", 1, 1), ("2026-12-25T02:00:00Z", 1, 0), ("2026-12-25T03:00:00Z", 1, 0)],
            demo.Hours.Select(h => (h.Start, h.Total, h.Ng)));
        Assert.Equal([(0, 0), (0, 1), (1, 0)], demo.Hours.Select(h => (h.Held, h.Missed))); // 정오의 OK 는 사람이 불량으로 고쳤다
        Assert.Equal([("scratch", 1, 1)], demo.Classes.Select(c => (c.Class, c.Total, c.Ng)));
    }

    [Fact]
    public async Task TellsWhichWayPeopleCorrected_AndHowManyStillWait()
    {
        using var factory = new UVisionApiFactory();
        var client = factory.CreateClient();
        await SeedAsync(factory, "missed", "2026-12-25T03:00:00Z", Verdict.OK, review: true);
        await SeedAsync(factory, "false-alarm", "2026-12-25T03:01:00Z", Verdict.NG, cls: "scratch");
        await SeedAsync(factory, "other-defect", "2026-12-25T03:02:00Z", Verdict.NG, cls: "scratch");
        await SeedAsync(factory, "waiting", "2026-12-25T03:03:00Z", Verdict.OK, review: true);
        await SeedAsync(factory, "held", "2026-12-25T03:04:00Z", Verdict.NG, abstained: true, review: true);
        var labels = factory.Services.GetRequiredService<ILabelStore>();
        await labels.AppendLabelAsync("demo", "2026-12-25", "missed", "NG", "t", default);
        await labels.AppendLabelAsync("demo", "2026-12-25", "false-alarm", "OK", "t", default);
        await labels.AppendLabelAsync("demo", "2026-12-25", "other-defect", "dent", "t", default); // 불량 유형만 고침 — 방향이 없다

        var summary = await client.GetFromJsonAsync<ResultsSummary>($"{Url}?from=2026-12-25T00:00:00Z&to=2026-12-26T00:00:00Z");

        var demo = Assert.Single(summary!.Scenarios, s => s.ScenarioId == "demo");
        Assert.Equal((3, 1, 1, 2), (demo.Corrected, demo.CorrectedToNg, demo.CorrectedToOk, demo.Pending));
    }

    [Fact]
    public async Task ScenarioWithoutRecords_IsListedWithZero()
    {
        using var factory = new UVisionApiFactory();
        var summary = await factory.CreateClient().GetFromJsonAsync<ResultsSummary>($"{Url}?from=2020-01-01T00:00:00Z&to=2020-01-02T00:00:00Z");
        var demo = Assert.Single(summary!.Scenarios, s => s.ScenarioId == "demo");
        Assert.Equal(0, demo.Total);
        Assert.Empty(demo.Hours);
    }

    [Theory]
    [InlineData("from=2026-12-25&to=2026-12-26")]
    [InlineData("from=2026-12-25T00:00:00&to=2026-12-26T00:00:00")] // 시간대가 없다
    [InlineData("from=2026-12-26T00:00:00Z&to=2026-12-25T00:00:00Z")]
    [InlineData("from=2026-10-01T00:00:00Z&to=2026-12-25T00:00:00Z")]
    [InlineData("from=2026-12-25T00:00:00Z")]
    public async Task BadRange_Is400(string query)
    {
        using var factory = new UVisionApiFactory();
        var response = await factory.CreateClient().GetAsync($"{Url}?{query}");
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }
}
