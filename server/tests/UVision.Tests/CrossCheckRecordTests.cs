using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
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
/// 두 판정원에게 함께 물은 판정에서 사람이 볼 것이 빠지지 않는가 — 전용 모델이 판정하면 VLM 의 답과 이유가 곁에 남고,
/// 한쪽이 답하지 못했으면 교차 확인이 빠졌다고 결과 · 레코드 · 근거가 똑같이 말한다.
/// </summary>
public class CrossCheckRecordTests
{
    private static readonly byte[] Jpeg =
        [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01];

    private sealed class Vlm(Func<InspectionResult> answer) : IVlmProvider
    {
        public string Name => "scripted";
        public Task<InspectionResult> InspectAsync(
            ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken ct = default) => Task.FromResult(answer());
    }

    private sealed class DownClassifier : IMlClassifier
    {
        public string Name => "down";
        public bool IsEnabled => true;
        public Task<MlClassification> ClassifyAsync(
            ReadOnlyMemory<byte> image, string scenarioId, CancellationToken ct = default) =>
            Task.FromException<MlClassification>(new TimeoutException("no answer in time"));
    }

    /// <summary>한 번 판정하고 같은 판정의 세 보기를 돌려준다 — 결과 v2 · 저장된 레코드 · 판정 근거.</summary>
    private static async Task<JsonElement[]> JudgeAsync(
        UVisionApiFactory factory, AuthorityStage stage, Func<InspectionResult>? vlm = null)
    {
        await factory.Services.GetRequiredService<IAuthorityStore>().SetStageAsync("demo", stage, "test", "promote", null);
        var client = vlm is null
            ? factory.CreateClient()
            : factory.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton<IVlmProvider>(new Vlm(vlm)))).CreateClient();
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Jpeg);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent("demo"), "scenario_id");
        var resp = await client.PostAsync("/api/u-vision/v2/inspect", form);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        var result = Json(await resp.Content.ReadAsStringAsync());

        var id = result.GetProperty("decision_id").GetString();
        var date = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var record = Json(await client.GetStringAsync($"/api/u-vision/results?scenario_id=demo&date={date}")).EnumerateArray().Single();
        var evidence = Json(await client.GetStringAsync($"/api/u-vision/results/decision?scenario_id=demo&date={date}&image_id={id}"));
        return [result, record, evidence];
    }

    private static JsonElement Json(string text) => JsonDocument.Parse(text).RootElement;

    [Fact]
    public async Task TheModelDecides_WhatTheVlmSaidAndWhy_StaysBesideIt()
    {
        using var factory = new MlEnabledFactory();
        var views = await JudgeAsync(factory, AuthorityStage.MlPrimary,
            () => new InspectionResult { Verdict = Verdict.NG, Findings = "가장자리가 깨짐", Confidence = 0.7 });

        Assert.All(views, v =>
        {
            var vlm = v.GetProperty("vlm");
            Assert.Equal("NG", vlm.GetProperty("class").GetString());
            Assert.Equal("가장자리가 깨짐", vlm.GetProperty("findings").GetString());
            Assert.Equal(0.7, vlm.GetProperty("confidence").GetDouble(), 6);
            Assert.False(v.TryGetProperty("unanswered", out _));
        });
    }

    [Fact]
    public async Task TheModelDecides_AVlmThatDoesNotKnow_IsNotAMissingAnswer()
    {
        using var factory = new MlEnabledFactory();
        var views = await JudgeAsync(factory, AuthorityStage.MlPrimary,
            () => new InspectionResult { Verdict = Verdict.NG, Findings = "가려짐", Confidence = 0.2, Abstained = true });

        Assert.All(views, v =>
        {
            Assert.True(v.GetProperty("vlm").GetProperty("abstained").GetBoolean());
            Assert.Equal("가려짐", v.GetProperty("vlm").GetProperty("findings").GetString());
            Assert.False(v.GetProperty("vlm").TryGetProperty("class", out _));
            Assert.False(v.TryGetProperty("unanswered", out _));
        });
    }

    [Fact]
    public async Task TheModelDecides_ButTheVlmIsDown_TheMissingCrossCheckIsNamed()
    {
        using var factory = new MlEnabledFactory();
        var views = await JudgeAsync(factory, AuthorityStage.MlPrimary, () => throw new HttpRequestException("down"));

        Assert.All(views, v =>
        {
            Assert.Equal("vlm", v.GetProperty("unanswered").GetString());
            Assert.False(v.TryGetProperty("vlm", out _));
        });
    }

    [Fact]
    public async Task TheVlmDecides_ButTheModelDidNotAnswer_TheMissingCrossCheckIsNamed()
    {
        using var factory = UVisionApiFactory.Create(mlClassifier: new DownClassifier());
        var views = await JudgeAsync(factory, AuthorityStage.CoPrimary);
        // VLM 이 판정했으면 그 답이 곧 위 칸들이라 되풀이하지 않는다.
        Assert.All(views, v => Assert.Equal(("ml", false), (v.GetProperty("unanswered").GetString(), v.TryGetProperty("vlm", out _))));
    }

    [Fact]
    public async Task SilentStage_DoesNotMentionTheModel()
    {
        using var factory = UVisionApiFactory.Create(mlClassifier: new DownClassifier());
        Assert.All(await JudgeAsync(factory, AuthorityStage.Shadow), v => Assert.False(v.TryGetProperty("unanswered", out _)));
    }
}
