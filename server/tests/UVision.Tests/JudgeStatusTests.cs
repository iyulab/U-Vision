using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using UVision.Api.Endpoints;
using UVision.Api.Models;
using UVision.Api.Services.Health;
using UVision.Api.Services.Vlm;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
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
