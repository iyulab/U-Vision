using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Ml;
using UVision.Api.Services.Vlm;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 모델이 배우지 않은 클래스가 남은 시나리오의 판정 — VLM 이 아는 클래스로 답한 사진에서만 모델의 답을 쓴다. 모델과 VLM 은 대역이다.
/// </summary>
public class UntaughtClassTests
{
    private const string Id = "partly";

    /// <summary>모르는 클래스의 사진에도 자신 있게 «ok» 라 답하는 모델.</summary>
    private sealed class PartlyTaught(IReadOnlyList<string>? taught) : IMlClassifier
    {
        public string Name => "partly";
        public bool IsEnabled => true;

        public Task<MlClassification> ClassifyAsync(ReadOnlyMemory<byte> image, string scenarioId, CancellationToken cancellationToken = default) =>
            Task.FromResult(new MlClassification
            {
                Label = "ok", Confidence = 0.99, Scores = new Dictionary<string, double> { ["ok"] = 0.99 }, ModelVersion = "v1", TaughtClasses = taught,
            });
    }

    /// <summary><c>null</c> 이면 답하지 못한다.</summary>
    private sealed class Vlm(string? answer) : IVlmProvider
    {
        public string Name => "fixed";

        public Task<InspectionResult> InspectAsync(ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken cancellationToken = default) =>
            answer is null
                ? throw new HttpRequestException("down")
                : Task.FromResult(new InspectionResult
                {
                    Verdict = answer == "OK" ? Verdict.OK : Verdict.NG, Findings = "", Confidence = 0.9, DefectClass = answer == "OK" ? null : answer,
                });
    }

    private static async Task<(HttpResponseMessage Response, JsonElement Body, string DataPath)> InspectAsync(
        UVisionApiFactory factory, string? vlm, IReadOnlyList<string>? taught, AuthorityStage stage = AuthorityStage.Advisory)
    {
        factory.SeedScenario(new Scenario
        {
            ScenarioId = Id, Name = "세 클래스",
            Classes = [new() { Id = "OK", Settleable = true }, new() { Id = "scratch", MustCatch = true }, new() { Id = "dent", MustCatch = true }],
        });
        var app = factory.WithWebHostBuilder(b => b.ConfigureTestServices(s =>
        {
            s.AddSingleton<IVlmProvider>(new Vlm(vlm));
            s.AddSingleton<IMlClassifier>(new PartlyTaught(taught));
        }));
        var client = app.CreateClient();
        if (stage != AuthorityStage.Advisory)
            await app.Services.GetRequiredService<IAuthorityStore>().SetStageAsync(Id, stage, "test", "promote", null, default);
        var file = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3]);
        file.Headers.ContentType = new("image/jpeg");
        var response = await client.PostAsync("/api/u-vision/v2/inspect",
            new MultipartFormDataContent { { file, "image", "a.jpg" }, { new StringContent(Id), "scenario_id" } });
        return (response, await response.Content.ReadFromJsonAsync<JsonElement>(), factory.DataPath);
    }

    private static JsonElement MlStep(JsonElement body) =>
        body.GetProperty("path").EnumerateArray().Single(s => s.GetProperty("tier").GetString()!.StartsWith("ml"));

    private static JsonElement Metric(string dataPath) => JsonDocument.Parse(
        SharedFileReader.ReadLines(Directory.GetFiles(Path.Combine(dataPath, Id, "metrics"), "*.jsonl").Single()).Single()).RootElement;

    [Fact]
    public async Task WhenTheVlmSeesAnUntaughtClass_TheModelStandsDown_AndItIsNotADisagreement()
    {
        using var factory = new UVisionApiFactory();
        var (_, body, data) = await InspectAsync(factory, "dent", ["OK", "scratch"]);

        Assert.Equal("dent", body.GetProperty("class").GetString());
        Assert.Equal("abstained", MlStep(body).GetProperty("outcome").GetString());
        Assert.Contains("class not taught to the model", string.Concat(
            SharedFileReader.ReadLines(Directory.GetFiles(Path.Combine(data, Id, "ledger"), "*.jsonl").Single())));
        Assert.False(body.TryGetProperty("requires_review", out var review) && review.ValueKind == JsonValueKind.True);
        var metric = Metric(data);
        Assert.True(metric.GetProperty("vlm_only").GetBoolean());
        Assert.True(metric.GetProperty("ml_untaught").GetBoolean());
    }

    [Theory]
    [InlineData("scratch", new[] { "OK", "scratch" })]        // VLM 이 아는 클래스로 답함 — 견준다
    [InlineData("dent", new[] { "OK", "scratch", "dent" })]   // 모두 배움
    [InlineData("dent", null)]                                // 무엇을 배웠는지 모르는 판 — 지금처럼
    public async Task OtherwiseTheModelIsHeard(string vlm, string[]? taught)
    {
        using var factory = new UVisionApiFactory();
        var (_, body, data) = await InspectAsync(factory, vlm, taught);

        Assert.NotEqual("abstained", MlStep(body).GetProperty("outcome").GetString());
        Assert.False(Metric(data).TryGetProperty("ml_untaught", out _));
    }

    [Fact]
    public async Task EvenAsThePrimaryJudge_TheModelLeavesAnUntaughtClassToTheVlm()
    {
        using var factory = new UVisionApiFactory();
        var (response, body, _) = await InspectAsync(factory, "dent", ["OK", "scratch"], AuthorityStage.MlPrimary);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("dent", body.GetProperty("class").GetString());
    }

    [Fact]
    public async Task EvenAsThePrimaryJudge_TheModelDoesNotDecideAlone_WhenTheVlmIsSilent()
    {
        using var factory = new UVisionApiFactory();
        var (response, _, _) = await InspectAsync(factory, null, ["OK", "scratch"], AuthorityStage.MlPrimary);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode); // 모델의 «ok» 는 dent 를 모르고 한 말이다
    }
}
