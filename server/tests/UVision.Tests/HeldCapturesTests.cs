using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Inspection;
using UVision.Api.Services.Vlm;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>판정원이 멈춘 동안 찍은 사진은 남고, 돌아온 뒤 같은 레코드에 한 번 판정된다.</summary>
public sealed class HeldCapturesTests : IDisposable
{
    private readonly UVisionApiFactory _factory = new();
    private readonly SwitchedVlm _vlm = new();
    private readonly HttpClient _client;

    public HeldCapturesTests() =>
        _client = _factory.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton<IVlmProvider>(_vlm))).CreateClient();

    public void Dispose() => _factory.Dispose();

    private sealed class SwitchedVlm : IVlmProvider
    {
        public bool Down = true;
        public bool Unsure;
        public int Calls;
        public int TakesMs = 30;
        public string Name => "switched";

        public async Task<InspectionResult> InspectAsync(ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken ct = default)
        {
            Interlocked.Increment(ref Calls);
            if (Down) throw new InvalidOperationException("down");
            await Task.Delay(TakesMs, ct);
            return new InspectionResult { Verdict = Unsure ? Verdict.NG : Verdict.OK, Findings = "ok", Confidence = 0.9, Abstained = Unsure };
        }
    }

    private async Task<HttpResponseMessage> CaptureAsync(string? key = null, string path = "v2/inspect", byte tail = 1)
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, tail]);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent("demo"), "scenario_id");
        form.Add(new StringContent("tab-1"), "device_id");
        form.Add(new StringContent("2026-01-02T03:04:05Z"), "captured_at");
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/u-vision/" + path) { Content = form };
        if (key is not null) request.Headers.Add(InspectionReplays.KeyHeader, key);
        return await _client.SendAsync(request);
    }

    private async Task<UnjudgedCaptures> WaitingAsync() =>
        (await _client.GetFromJsonAsync<UnjudgedCaptures>("/api/u-vision/results/unjudged"))!;

    private Task<HttpResponseMessage> JudgeAsync(UnjudgedCapture c) =>
        _client.PostAsJsonAsync("/api/u-vision/results/judge", new { scenario_id = c.ScenarioId, date = c.Date, image_id = c.ImageId });

    private async Task<StoredResult[]> RecordsAsync() =>
        (await _client.GetFromJsonAsync<StoredResult[]>("/api/u-vision/results?scenario_id=demo"))!;

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage r) => await r.Content.ReadFromJsonAsync<JsonElement>();

    private int Lines(string segment)
    {
        var dir = Path.Combine(_factory.DataPath, "demo", segment);
        return Directory.Exists(dir) ? Directory.EnumerateFiles(dir, "*.jsonl").Sum(f => File.ReadLines(f).Count(l => l.Length > 0)) : 0;
    }

    [Fact]
    public async Task AfterRecovery_TheSameRecordIsJudgedOnce()
    {
        var failed = await CaptureAsync();
        Assert.Equal(HttpStatusCode.ServiceUnavailable, failed.StatusCode);
        var heldId = (await BodyAsync(failed)).GetProperty("decision_id").GetString();
        var before = Assert.Single(await RecordsAsync());
        var waiting = Assert.Single((await WaitingAsync()).Items);
        Assert.Equal(heldId, waiting.ImageId);
        Assert.Equal("vlm_unavailable", waiting.Reason);
        Assert.StartsWith("2026-01-02T03:04:05", waiting.TakenAt);

        _vlm.Down = false;
        var judged = await JudgeAsync(waiting);

        Assert.Equal(HttpStatusCode.OK, judged.StatusCode);
        Assert.Equal("OK", (await BodyAsync(judged)).GetProperty("class").GetString());
        var after = Assert.Single(await RecordsAsync());
        Assert.Equal((before.ImageId, before.Timestamp, before.CapturedAt, before.DeviceId), (after.ImageId, after.Timestamp, after.CapturedAt, after.DeviceId));
        Assert.Equal(Verdict.OK, after.Verdict);
        Assert.Null(after.Unjudged);
        Assert.Null(after.RequiresReview);
        Assert.NotNull(after.JudgedAt);
        Assert.Equal(0, (await WaitingAsync()).Total);

        // 근거는 채워진 판정의 것이다.
        var evidence = await _client.GetFromJsonAsync<JsonElement>(
            $"/api/u-vision/results/decision?scenario_id=demo&date={waiting.Date}&image_id={waiting.ImageId}");
        Assert.Equal("vlm", evidence.GetProperty("settled_by").GetProperty("tier").GetString());
    }

    [Fact]
    public async Task ACaptureJudgedLater_IsOneAttemptInTheMetrics()
    {
        await CaptureAsync();
        _vlm.Down = false;
        await CaptureAsync(tail: 2);
        await JudgeAsync(Assert.Single((await WaitingAsync()).Items));

        var m = (await _client.GetFromJsonAsync<MetricsSummary>("/api/u-vision/metrics?scenario_id=demo"))!;

        Assert.Equal((1, 1, 2), (m.FailClosed, m.FailClosedRecovered, m.Inspections));
        Assert.Equal(0.5, m.FailClosedRate); // 두 장 가운데 한 장
    }

    [Fact]
    public async Task TheTimestamp_IsWhenTheCaptureArrived_NotWhenTheJudgeAnswered()
    {
        _vlm.Down = false;
        _vlm.TakesMs = 800;
        await CaptureAsync(tail: 2); // 첫 요청의 준비 시간을 재지 않는다
        var sent = DateTimeOffset.UtcNow;
        var timestamp = DateTimeOffset.Parse((await BodyAsync(await CaptureAsync())).GetProperty("timestamp").GetString()!);

        Assert.InRange(timestamp - sent, TimeSpan.Zero, TimeSpan.FromMilliseconds(700));
    }

    [Fact]
    public async Task Health_SaysWhetherTheJudgeAnswers_WithoutWhereItIsOrWhatItSaid()
    {
        async Task<JsonElement> HealthAsync() => await _client.GetFromJsonAsync<JsonElement>("/api/u-vision/health");
        Assert.False((await HealthAsync()).TryGetProperty("judge_calls", out _)); // 아직 부른 적이 없다

        await CaptureAsync();
        var down = Assert.Single((await HealthAsync()).GetProperty("judge_calls").EnumerateArray());
        Assert.Equal("vlm", down.GetProperty("role").GetString());
        Assert.Equal(1, down.GetProperty("consecutive_failures").GetInt32());
        Assert.False(down.TryGetProperty("last_error", out _));
        Assert.False(down.TryGetProperty("endpoint", out _));

        _vlm.Down = false;
        await CaptureAsync(tail: 2);
        var back = Assert.Single((await HealthAsync()).GetProperty("judge_calls").EnumerateArray());
        Assert.Equal(0, back.GetProperty("consecutive_failures").GetInt32());
        Assert.True(back.GetProperty("last_duration_ms").GetInt64() > 0);

        string At(int hours) => Uri.EscapeDataString(DateTimeOffset.UtcNow.AddHours(hours).ToString("o"));
        var outage = Assert.Single((await _client.GetFromJsonAsync<JsonElement>($"/api/u-vision/judge-outages?from={At(-1)}&to={At(1)}")).EnumerateArray());
        Assert.Equal(1, outage.GetProperty("failures").GetInt32());
        Assert.True(outage.TryGetProperty("ended_at", out _));
        Assert.Equal(HttpStatusCode.BadRequest, (await _client.GetAsync($"/api/u-vision/judge-outages?from={At(1)}&to={At(-1)}")).StatusCode);
    }

    [Fact]
    public async Task JudgingTwiceAtOnce_AsksTheJudgeOnce()
    {
        await CaptureAsync();
        var waiting = Assert.Single((await WaitingAsync()).Items);
        _vlm.Down = false;
        _vlm.Calls = 0;

        var answers = await Task.WhenAll(JudgeAsync(waiting), JudgeAsync(waiting), JudgeAsync(waiting));

        foreach (var a in answers)
            Assert.Equal("OK", (await BodyAsync(a)).GetProperty("class").GetString());
        Assert.Equal(1, _vlm.Calls);
        Assert.Equal(2, Lines("ledger")); // 처음의 실패 한 줄 + 판정 한 줄
    }

    [Fact]
    public async Task StillDown_KeepsWaiting_WithoutAnotherRecordOrCount()
    {
        await CaptureAsync();
        var waiting = Assert.Single((await WaitingAsync()).Items);

        var again = await JudgeAsync(waiting);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, again.StatusCode);
        Assert.Equal(waiting.ImageId, (await BodyAsync(again)).GetProperty("decision_id").GetString());
        Assert.Single(await RecordsAsync());
        Assert.Equal(1, (await WaitingAsync()).Total);
        Assert.Equal(1, Lines("metrics"));
        Assert.Equal(1, Lines("ledger"));
    }

    [Theory]
    [InlineData("inspect")]
    [InlineData("v2/inspect")]
    public async Task ResendingTheSameKey_FillsTheHeldRecord(string path)
    {
        var first = await CaptureAsync("k-1", path);
        await CaptureAsync("k-1", path); // 아직 멈춰 있다
        Assert.Equal(HttpStatusCode.ServiceUnavailable, first.StatusCode);
        var held = Assert.Single(await RecordsAsync());

        _vlm.Down = false;
        var judged = await CaptureAsync("k-1", path);
        var replayed = await CaptureAsync("k-1", path);

        Assert.Equal(HttpStatusCode.OK, judged.StatusCode);
        Assert.Equal(await judged.Content.ReadAsStringAsync(), await replayed.Content.ReadAsStringAsync());
        Assert.Equal(held.ImageId, Assert.Single(await RecordsAsync()).ImageId);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await CaptureAsync("k-1", path, tail: 9)).StatusCode);
    }

    [Fact]
    public async Task ResendingAKey_WhoseCaptureWasJudgedMeanwhile_ReturnsThatVerdict()
    {
        await CaptureAsync("k-2");
        _vlm.Down = false;
        await JudgeAsync(Assert.Single((await WaitingAsync()).Items));
        _vlm.Calls = 0;

        var resent = await CaptureAsync("k-2");

        Assert.Equal("OK", (await BodyAsync(resent)).GetProperty("class").GetString());
        Assert.Equal(0, _vlm.Calls);
        Assert.Single(await RecordsAsync());
    }

    [Fact]
    public async Task ACaptureAPersonDecided_NoLongerWaits()
    {
        await CaptureAsync();
        var waiting = Assert.Single((await WaitingAsync()).Items);

        await _factory.Services.GetRequiredService<ILabelStore>()
            .AppendLabelAsync(waiting.ScenarioId, waiting.Date, waiting.ImageId, "NG", "tab-1");

        Assert.Equal(0, (await WaitingAsync()).Total);
    }

    [Fact]
    public async Task AnUnsureJudge_TurnsItIntoAnAbstention()
    {
        await CaptureAsync();
        _vlm.Down = false;
        _vlm.Unsure = true;

        var judged = await JudgeAsync(Assert.Single((await WaitingAsync()).Items));

        Assert.True((await BodyAsync(judged)).GetProperty("abstained").GetBoolean());
        var record = Assert.Single(await RecordsAsync());
        Assert.True(record.Abstained);
        Assert.Null(record.Unjudged);
        Assert.Equal(0, (await WaitingAsync()).Total);
    }

    [Fact]
    public async Task AMarkerWithoutARecord_IsCleanedUp()
    {
        await CaptureAsync();
        var waiting = Assert.Single((await WaitingAsync()).Items);
        Directory.Delete(Path.Combine(_factory.DataPath, "demo", waiting.Date), recursive: true); // 보존 삭제가 그 날을 지웠다
        var marker = Assert.Single(Directory.EnumerateFiles(Path.Combine(_factory.DataPath, "demo", "unjudged")));
        File.SetLastWriteTimeUtc(marker, DateTime.UtcNow.AddHours(-1));

        Assert.Equal(0, (await WaitingAsync()).Total);
        Assert.False(File.Exists(marker));
        Assert.Equal(HttpStatusCode.NotFound, (await JudgeAsync(waiting)).StatusCode);
    }

    [Fact]
    public async Task TheDaySummary_CountsItApartFromVerdictsAndAbstentions()
    {
        await CaptureAsync();
        var now = DateTimeOffset.UtcNow;
        var summary = await _client.GetFromJsonAsync<ResultsSummary>(
            $"/api/u-vision/results/summary?from={now.AddHours(-1):yyyy-MM-ddTHH:mm:ssZ}&to={now.AddHours(1):yyyy-MM-ddTHH:mm:ssZ}");

        var demo = Assert.Single(summary!.Scenarios, s => s.ScenarioId == "demo");
        Assert.Equal((1, 0, 0, 0, 1), (demo.Total, demo.Ok, demo.Ng, demo.Abstained, demo.Unjudged));
    }

    [Theory]
    [InlineData("../x", "2026-01-02", "img_1", HttpStatusCode.BadRequest)]
    [InlineData("demo", "nope", "img_1", HttpStatusCode.BadRequest)]
    [InlineData("demo", "2026-01-02", "img_1", HttpStatusCode.NotFound)]
    public async Task JudgeRefuses_WhatIsNotThere(string scenarioId, string date, string imageId, HttpStatusCode expected)
    {
        var r = await _client.PostAsJsonAsync("/api/u-vision/results/judge", new { scenario_id = scenarioId, date, image_id = imageId });
        Assert.Equal(expected, r.StatusCode);
    }
}
