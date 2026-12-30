using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Inspection;
using Xunit;

namespace UVision.Tests;

/// <summary>기기가 알린 남은 캡처를 관리 화면이 읽고, 조용해진 기기는 언제부터인지 드러난다.</summary>
public sealed class TabletReportsTests : IDisposable
{
    private const string Api = "/api/u-vision/";
    private readonly UVisionApiFactory _factory = new();
    private readonly MovingClock _clock = new();

    private sealed class MovingClock : TimeProvider
    {
        public DateTimeOffset Now = new(2026, 1, 2, 3, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private WebApplicationFactory<Program> Host() =>
        _factory.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton<TimeProvider>(_clock)));

    private HttpClient Start() => Host().CreateClient();

    public void Dispose() => _factory.Dispose();

    private static Task<HttpResponseMessage> Report(HttpClient c, string id, int waiting, string? oldest = null, string? label = null) =>
        c.PostAsJsonAsync(Api + "tablets/report", new { device_id = id, device_label = label, waiting, oldest_captured_at = oldest });

    private static async Task<TabletState[]> List(HttpClient c) => (await c.GetFromJsonAsync<TabletState[]>(Api + "tablets"))!;

    [Fact]
    public async Task Keeps_the_last_word_of_each_tablet_across_a_restart()
    {
        using (var host = Host())
        {
            var c = host.CreateClient();
            Assert.Empty(await List(c));
            Assert.Equal(HttpStatusCode.NoContent, (await Report(c, "tab-1", 3, "2026-01-02T02:50:00Z", " 라인 A ")).StatusCode);
            await Report(c, "tab-2", 2);
            await Report(c, "tab-2", 0);
        }
        _clock.Now += TimeSpan.FromMinutes(5);
        using var again = Start();
        var tablets = await List(again);
        Assert.Equal(["tab-1", "tab-2"], tablets.Select(t => t.DeviceId));
        Assert.Equal(("라인 A", 3, "2026-01-02T02:50:00Z", 300L),
            (tablets[0].DeviceLabel, tablets[0].Waiting, tablets[0].OldestCapturedAt, tablets[0].SecondsSince));
        Assert.Equal((0, null), (tablets[1].Waiting, tablets[1].OldestCapturedAt));

        _clock.Now += TabletReports.ForgetAfter;
        Assert.Empty(await List(again));
    }

    [Theory]
    [InlineData("../x", 1, null, null)]
    [InlineData("", 1, null, null)]
    [InlineData("tab", -1, null, null)]
    [InlineData("tab", 1, "yesterday", null)]
    [InlineData("tab", 1, "2026-01-02T03:04:05", null)]
    [InlineData("tab", 1, null, "a\nb")]
    public async Task Refuses_what_is_out_of_shape(string id, int waiting, string? oldest, string? label)
    {
        using var c = Start();
        Assert.Equal(HttpStatusCode.BadRequest, (await Report(c, id, waiting, oldest, label)).StatusCode);
        Assert.Empty(await List(c));
    }

    [Fact]
    public async Task Drops_the_quietest_when_there_are_too_many()
    {
        using var c = Start();
        await Report(c, "first", 1);
        var dir = Path.Combine(_factory.DataPath, "edge", "tablets");
        File.SetLastWriteTimeUtc(Path.Combine(dir, "first.json"), DateTime.UtcNow.AddDays(-1));
        for (var i = 1; i < TabletReports.MaxTablets; i++) File.WriteAllText(Path.Combine(dir, $"t{i}.json"), "{}");
        await Report(c, "last", 1);
        Assert.False(File.Exists(Path.Combine(dir, "first.json")));
        Assert.Equal(TabletReports.MaxTablets, Directory.GetFiles(dir).Length);
    }
}
