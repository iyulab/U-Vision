using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using IronHive.Abstractions.Messages;
using IronHive.Abstractions.Messages.Content;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Vlm;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 판정 기준에 없는 이상 — 물을 때만 따로 한 번 더 묻고, OK 판정은 그대로 둔 채 표시와 검토 대기만 남긴다.
/// </summary>
public class UnlistedAnomalyTests : IClassFixture<PinFactory>
{
    private readonly PinFactory _factory;
    public UnlistedAnomalyTests(PinFactory factory) => _factory = factory;

    private sealed class SeesSomething(Verdict verdict) : IVlmProvider
    {
        public ScenarioContext? Last { get; private set; }
        public string Name => "sees-something";

        public Task<InspectionResult> InspectAsync(
            ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken cancellationToken = default)
        {
            Last = scenario;
            return Task.FromResult(new InspectionResult
            {
                Verdict = verdict, Findings = "기준대로", Confidence = 0.9,
                UnlistedAnomaly = scenario.ReportUnlisted ? "센서 망이 빠져 있다" : null,
            });
        }
    }

    private async Task<(JsonElement Body, ScenarioContext Context)> InspectAsync(string id, Verdict verdict, bool on, string type = "inspection")
    {
        var vlm = new SeesSomething(verdict);
        var client = _factory.WithWebHostBuilder(b =>
        {
            b.UseSetting("UVision:Vlm:ReportUnlisted", on ? "true" : "false");
            b.ConfigureTestServices(s => s.AddSingleton<IVlmProvider>(vlm));
        }).CreateClient();
        client.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        var created = await client.PostAsync("/api/u-vision/scenarios", new StringContent(
            $$"""{"scenario_id":"{{id}}","name":"n","criteria":"c","type":"{{type}}"}""", System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);

        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01]);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent(id), "scenario_id");
        if (type == "verification") form.Add(new StringContent("P-1"), "expected_part");
        var response = await client.PostAsync("/api/u-vision/v2/inspect", form);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement, vlm.Last!);
    }

    [Fact]
    public async Task Ok_KeepsItsVerdict_AndWaitsForReviewWithoutBlocking()
    {
        var (body, context) = await InspectAsync("unlisted-ok", Verdict.OK, on: true);

        Assert.True(context.ReportUnlisted);
        Assert.Equal("OK", body.GetProperty("class").GetString());
        Assert.Equal("센서 망이 빠져 있다", body.GetProperty("unlisted_anomaly").GetString());
        Assert.True(body.GetProperty("requires_review").GetBoolean());
        Assert.False(body.TryGetProperty("posture", out _));
    }

    [Fact]
    public async Task Ng_CarriesNoMark()
    {
        var (body, _) = await InspectAsync("unlisted-ng", Verdict.NG, on: true);

        Assert.False(body.TryGetProperty("unlisted_anomaly", out _));
        Assert.False(body.TryGetProperty("requires_review", out _));
    }

    [Fact]
    public async Task Off_AsksNothing()
    {
        var (body, context) = await InspectAsync("unlisted-off", Verdict.OK, on: false);

        Assert.False(context.ReportUnlisted);
        Assert.False(body.TryGetProperty("unlisted_anomaly", out _));
    }

    [Fact]
    public async Task Verification_IsNotAsked()
    {
        var (_, context) = await InspectAsync("unlisted-part", Verdict.OK, on: true, type: "verification");

        Assert.False(context.ReportUnlisted);
    }

    /// <summary>두 물음을 스키마로 가려 답하는 모델 — 표시 물음의 답 · 실패 · 멈춤을 시험이 고른다.</summary>
    private sealed class TwoQuestions(string judged, Func<CancellationToken, Task<string>> unlisted) : IMessageService
    {
        public List<MessageRequest> Requests { get; } = [];

        public async Task<MessageResponse> GenerateMessageAsync(MessageRequest request, CancellationToken cancellationToken = default)
        {
            lock (Requests) Requests.Add(request);
            var text = request.System!.Contains("unlisted_anomaly") ? await unlisted(cancellationToken) : judged;
            return new MessageResponse
            {
                DoneReason = MessageDoneReason.EndTurn,
                Message = Message.Assistant([new TextMessageContent { Value = text }]),
            };
        }

        public IReadOnlyDictionary<string, IMessageGenerator> Generators => throw new NotSupportedException();
        public IAsyncEnumerable<StreamingMessageResponse> GenerateStreamingMessageAsync(
            MessageRequest request, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public Task<int> CountTokensAsync(MessageRequest request, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();
    }

    private const string Ok = """{"verdict":"OK","findings":"x","confidence":0.8}""";
    private const string Ng = """{"verdict":"NG","findings":"x","confidence":0.8}""";
    private const string Seen = """{"unlisted_anomaly":"망이 빠짐"}""";
    private static readonly ScenarioContext Asked = new() { ScenarioId = "s", Criteria = "c", ReportUnlisted = true };
    private static readonly byte[] Photo = [0xFF, 0xD8];

    private static (IronHiveVlmProvider Provider, TwoQuestions Service) Provider(string judged, Func<CancellationToken, Task<string>> unlisted)
    {
        var service = new TwoQuestions(judged, unlisted);
        return (new IronHiveVlmProvider(service, "openai-compatible", "m"), service);
    }

    [Fact]
    public async Task TheMark_IsASeparateQuestion_AndTheJudgingPromptStaysTheSame()
    {
        var (provider, service) = Provider(Ok, _ => Task.FromResult(Seen));

        var result = await provider.InspectAsync(Photo, Asked);

        Assert.Equal("망이 빠짐", result.UnlistedAnomaly);
        Assert.Equal(2, service.Requests.Count);
        var plain = VlmPrompt.BuildSystemPrompt(Asked with { ReportUnlisted = false });
        Assert.Contains(service.Requests, r => r.System == plain);
    }

    [Fact]
    public async Task NotAsked_IsOneCall()
    {
        var (provider, service) = Provider(Ok, _ => Task.FromResult(Seen));

        Assert.Null((await provider.InspectAsync(Photo, Asked with { ReportUnlisted = false })).UnlistedAnomaly);
        Assert.Single(service.Requests);
    }

    [Fact]
    public async Task AFailedMark_KeepsTheVerdict()
    {
        var (provider, _) = Provider(Ok, _ => throw new HttpRequestException("down"));

        var result = await provider.InspectAsync(Photo, Asked);

        Assert.Equal(Verdict.OK, result.Verdict);
        Assert.Null(result.UnlistedAnomaly);
    }

    [Fact]
    public async Task Ng_DoesNotWaitForTheMark()
    {
        var (provider, _) = Provider(Ng, async ct => { await Task.Delay(Timeout.Infinite, ct); return Seen; });

        var result = await provider.InspectAsync(Photo, Asked, TestContext.Current.CancellationToken).WaitAsync(TimeSpan.FromSeconds(30), TestContext.Current.CancellationToken);

        Assert.Equal(Verdict.NG, result.Verdict);
    }

    [Fact]
    public async Task TimeLimitDuringTheMark_KeepsTheVerdictAlreadyGiven()
    {
        using var limit = new CancellationTokenSource();
        var (provider, _) = Provider(Ok, async ct => { limit.CancelAfter(50); await Task.Delay(Timeout.Infinite, ct); return Seen; });

        var result = await provider.InspectAsync(Photo, Asked, limit.Token);

        Assert.Equal(Verdict.OK, result.Verdict);
        Assert.Null(result.UnlistedAnomaly);
    }

    [Theory]
    [InlineData("\"망이 빠짐\"", "망이 빠짐")]
    [InlineData("\" \"", null)]
    [InlineData("\"없음.\"", null)]
    [InlineData("\"null\"", null)]
    [InlineData("null", null)]
    public void ParseUnlisted_BlankMeansNothingSeen(string value, string? expected) =>
        Assert.Equal(expected, IronHiveVlmProvider.ParseUnlisted($$"""{"unlisted_anomaly":{{value}}}"""));
}
