using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using UVision.Api.Configuration;
using UVision.Api.Endpoints;
using UVision.Api.Models;
using UVision.Api.Services.Health;
using UVision.Api.Services.Vlm;
using UVision.Api.Storage;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 판정원 연결 상태 — 콘솔 «연결 상태» 의 근거. 켜진 방식 · 끝점 · 마지막 성공 · 마지막 오류가 서버에서 읽히고,
/// 끝점은 관리자 PIN 뒤에만 나온다.
/// </summary>
public sealed class JudgeStatusTests
{
    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    // --- 추적기 ---

    [Fact]
    public void Tracker_RemembersSuccessAndErrorSeparately_AndCountsConsecutiveFailures()
    {
        var clock = new FixedClock(new DateTimeOffset(2026, 11, 30, 9, 0, 0, TimeSpan.Zero));
        var tracker = new JudgeHealthTracker(clock);

        Assert.Equal(new JudgeHealthSnapshot(null, null, null, 0), tracker.Read(JudgeRoles.Ml)); // 호출 없음

        tracker.Succeeded(JudgeRoles.Ml);
        clock.Now = clock.Now.AddHours(5);
        tracker.Failed(JudgeRoles.Ml, "연결 거부");
        tracker.Failed(JudgeRoles.Ml, "연결 거부 2");

        var read = tracker.Read(JudgeRoles.Ml);
        Assert.Equal(new DateTimeOffset(2026, 11, 30, 9, 0, 0, TimeSpan.Zero), read.LastSuccessAt); // 성공 기록은 오류가 지우지 않는다
        Assert.Equal(new DateTimeOffset(2026, 11, 30, 14, 0, 0, TimeSpan.Zero), read.LastErrorAt);
        Assert.Equal("연결 거부 2", read.LastError);
        Assert.Equal(2, read.ConsecutiveFailures);

        tracker.Succeeded(JudgeRoles.Ml, TimeSpan.FromSeconds(44.8));
        var after = tracker.Read(JudgeRoles.Ml);
        Assert.Equal(0, after.ConsecutiveFailures);
        Assert.Equal(44_800, after.LastDurationMs); // 닿았지만 느린 것이 보인다
        Assert.Equal("연결 거부 2", after.LastError); // 마지막 오류는 다음 오류까지 남는다 — «언제 마지막으로 났나» 를 볼 수 있게
        Assert.Equal(new JudgeHealthSnapshot(null, null, null, 0), tracker.Read(JudgeRoles.Vlm)); // 다른 역할은 영향 없음
    }

    [Fact]
    public void Outages_SurviveARestart_AndEndAtTheFirstAnswer()
    {
        var root = Directory.CreateTempSubdirectory("uv-outage-").FullName;
        try
        {
            var start = new DateTimeOffset(2026, 11, 30, 9, 0, 0, TimeSpan.Zero);
            var clock = new FixedClock(start);
            var paths = new StoragePaths(new StorageOptions { DataPath = root }, root);
            JudgeOutageLog Log() => new(paths, NullLogger<JudgeOutageLog>.Instance);

            var tracker = new JudgeHealthTracker(clock, Log());
            tracker.Succeeded(JudgeRoles.Vlm);
            tracker.Failed(JudgeRoles.Training, "판정원이 아니다");
            Assert.False(File.Exists(paths.JudgeOutagesFile())); // 평소에는 아무것도 쓰지 않는다
            tracker.Failed(JudgeRoles.Vlm, "http://judge.local refused");
            clock.Now = start.AddMinutes(10);
            tracker.Failed(JudgeRoles.Vlm, "refused");
            Assert.DoesNotContain("judge.local", File.ReadAllText(paths.JudgeOutagesFile())); // 무인증으로 읽히는 이력이다

            var log = Log(); // 엔진이 다시 섰다
            tracker = new JudgeHealthTracker(clock, log);
            Assert.Null(Assert.Single(log.Between(start.AddHours(5), start.AddHours(6))).EndedAt); // 끝나지 않은 것은 이어진다
            clock.Now = start.AddMinutes(30);
            tracker.Failed(JudgeRoles.Vlm, "refused");
            tracker.Reached(JudgeRoles.Vlm, answers: false);
            clock.Now = start.AddMinutes(40);
            tracker.Reached(JudgeRoles.Vlm, answers: true);
            clock.Now = start.AddMinutes(50);
            tracker.Succeeded(JudgeRoles.Vlm);
            tracker.Succeeded(JudgeRoles.Vlm);

            var one = Assert.Single(Log().Between(start.AddMinutes(45), start.AddHours(1)));
            Assert.Equal(new JudgeOutage
            {
                Role = "vlm", StartedAt = start, LastFailedAt = start.AddMinutes(30), Failures = 3,
                ReachableAt = start.AddMinutes(40), EndedAt = start.AddMinutes(50),
            }, one);
            Assert.Empty(log.Between(start.AddHours(1), start.AddHours(2)));
            Assert.Empty(log.Between(start.AddHours(-1), start));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void Outages_KeepOnlyTheNewest_AndStartOverWhenTheFileIsBroken()
    {
        var root = Directory.CreateTempSubdirectory("uv-outage-").FullName;
        try
        {
            var start = new DateTimeOffset(2026, 11, 30, 9, 0, 0, TimeSpan.Zero);
            var paths = new StoragePaths(new StorageOptions { DataPath = root }, root);
            Directory.CreateDirectory(Path.GetDirectoryName(paths.JudgeOutagesFile())!);
            File.WriteAllText(paths.JudgeOutagesFile(), "[{");
            var log = new JudgeOutageLog(paths, NullLogger<JudgeOutageLog>.Instance);
            for (var i = 0; i <= JudgeOutageLog.MaxKept; i++)
            {
                log.Failed(JudgeRoles.Ml, start.AddMinutes(i));
                log.Succeeded(JudgeRoles.Ml, start.AddMinutes(i).AddSeconds(30));
            }

            var kept = log.Between(start, start.AddDays(1));
            Assert.Equal(JudgeOutageLog.MaxKept, kept.Count);
            Assert.Equal(start.AddMinutes(1), kept[0].StartedAt);
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void Tracker_TruncatesLongErrorsAndNamesEmptyOnes()
    {
        var tracker = new JudgeHealthTracker(TimeProvider.System);
        tracker.Failed(JudgeRoles.Vlm, new string('x', 5000));
        tracker.Failed(JudgeRoles.Memory, "  ");

        Assert.Equal(JudgeHealthTracker.MaxMessageLength + 1, tracker.Read(JudgeRoles.Vlm).LastError!.Length); // 상한 + «…»
        Assert.Equal("알 수 없는 오류", tracker.Read(JudgeRoles.Memory).LastError);
    }

    [Theory]
    [InlineData("http://ml-box:8081/predict?key=abc", "http://ml-box:8081")]
    [InlineData("https://user:secret@vlm.internal/v1", "https://vlm.internal")]
    [InlineData("", null)]
    [InlineData("not a url", null)]
    [InlineData("ftp://host/x", null)]
    public void Origin_KeepsOnlySchemeHostPort(string endpoint, string? expected) =>
        Assert.Equal(expected, JudgeStatusEndpoints.Origin(endpoint));

    // --- 엔드포인트 ---

    private const string Url = "/api/u-vision/admin/judges";

    private sealed class DownVlm : IVlmProvider
    {
        public string Name => "down-vlm";
        public Task<InspectionResult> InspectAsync(
            ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken ct = default) =>
            throw new InvalidOperationException("simulated VLM endpoint down");
    }

    [Fact]
    public async Task AFailedVlmCall_ShowsUpAsTheLastError_WithoutAnyLastSuccess()
    {
        using var factory = new PinFactory().WithWebHostBuilder(b =>
            b.ConfigureTestServices(s => s.AddSingleton<IVlmProvider>(new DownVlm())));
        var c = factory.CreateClient();
        c.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);

        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01]);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent("demo"), "scenario_id");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await c.PostAsync("/api/u-vision/inspect", form)).StatusCode);

        var vlm = JsonDocument.Parse(await c.GetStringAsync(Url)).RootElement.GetProperty("judges")
            .EnumerateArray().Single(j => j.GetProperty("role").GetString() == "vlm");
        Assert.Equal("down-vlm", vlm.GetProperty("provider").GetString());
        Assert.False(vlm.GetProperty("simulated").GetBoolean());
        Assert.Contains("simulated VLM endpoint down", vlm.GetProperty("last_error").GetString());
        Assert.Equal(1, vlm.GetProperty("consecutive_failures").GetInt32());
        Assert.False(vlm.TryGetProperty("last_success_at", out _));
    }

    [Fact]
    public async Task ConnectionTest_SaysWhyItFailed_AndTheStatusRemembersIt()
    {
        using var factory = new PinFactory().WithWebHostBuilder(b =>
            b.ConfigureTestServices(s => s.AddSingleton<IVlmProvider>(new DownVlm())));
        var c = factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.PostAsync(Url + "/vlm/test", null)).StatusCode);
        c.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);

        var resp = await c.PostAsync(Url + "/vlm/test", null);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode); // 시험의 실패는 결과이지 요청의 실패가 아니다
        var result = JsonDocument.Parse(await resp.Content.ReadAsStringAsync()).RootElement;
        Assert.False(result.GetProperty("ok").GetBoolean());
        Assert.Contains("simulated VLM endpoint down", result.GetProperty("error").GetString());
        Assert.Contains("\"consecutive_failures\":1", await c.GetStringAsync(Url));
    }

    public sealed class Gate(PinFactory factory) : IClassFixture<PinFactory>
    {
        [Fact]
        public async Task WithoutPin_IsRefused_BecauseEndpointsAreInternalAddresses()
        {
            var resp = await factory.CreateClient().GetAsync(Url);
            Assert.Equal(HttpStatusCode.Unauthorized, resp.StatusCode);
        }

        [Fact]
        public async Task WithPin_ListsFourJudges_DefaultInstallIsMockVlmAndOffTheRest()
        {
            var c = factory.CreateClient();
            c.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
            var doc = JsonDocument.Parse(await c.GetStringAsync(Url));
            var judges = doc.RootElement.GetProperty("judges").EnumerateArray().ToDictionary(j => j.GetProperty("role").GetString()!);

            Assert.Equal(new[] { "memory", "ml", "training", "vlm" }, judges.Keys.Order().ToArray());
            Assert.True(judges["vlm"].GetProperty("enabled").GetBoolean());
            Assert.True(judges["vlm"].GetProperty("simulated").GetBoolean());
            foreach (var off in new[] { "ml", "memory", "training" })
            {
                Assert.False(judges[off].GetProperty("enabled").GetBoolean()); // 꺼짐 ≠ 오류
                Assert.False(judges[off].GetProperty("simulated").GetBoolean());
                Assert.Equal(0, judges[off].GetProperty("consecutive_failures").GetInt32());
                Assert.False(judges[off].TryGetProperty("last_error", out _));
            }
        }

        [Fact]
        public async Task ConnectionTest_Answered_LeavesNoRecord()
        {
            var c = factory.CreateClient();
            c.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
            var result = JsonDocument.Parse(await (await c.PostAsync(Url + "/vlm/test", null)).Content.ReadAsStringAsync()).RootElement;
            Assert.True(result.GetProperty("ok").GetBoolean());
            Assert.False(result.TryGetProperty("error", out _));
            Assert.DoesNotContain("connection-test", await c.GetStringAsync("/api/u-vision/scenarios"));
            Assert.Contains("last_success_at", await c.GetStringAsync(Url));
        }

        [Fact]
        public async Task AnInspection_RecordsTheVlmsLastSuccess()
        {
            var sid = $"js_{Guid.NewGuid():N}"[..10];
            factory.SeedScenario(new Scenario { ScenarioId = sid, Name = "a", Criteria = "c" });
            var c = factory.CreateClient();
            c.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);

            var form = new MultipartFormDataContent();
            var file = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01]);
            file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
            form.Add(file, "image", "capture.jpg");
            form.Add(new StringContent(sid), "scenario_id");
            Assert.Equal(HttpStatusCode.OK, (await c.PostAsync("/api/u-vision/inspect", form)).StatusCode);

            var vlm = JsonDocument.Parse(await c.GetStringAsync(Url)).RootElement.GetProperty("judges")
                .EnumerateArray().Single(j => j.GetProperty("role").GetString() == "vlm");
            Assert.True(vlm.TryGetProperty("last_success_at", out var at) && at.ValueKind == JsonValueKind.String);
            Assert.Equal(0, vlm.GetProperty("consecutive_failures").GetInt32());
        }
    }
}
