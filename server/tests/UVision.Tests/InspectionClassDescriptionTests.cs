using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Vlm;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 검사(<c>inspection</c>) 클래스의 설명 — 판정 경로가 설명 있는 클래스를 VLM 에 넘기고(프롬프트의 «클래스 설명» 절), 설명이 없으면 넘기지 않는다.
/// </summary>
public class InspectionClassDescriptionTests : IClassFixture<PinFactory>
{
    private readonly PinFactory _factory;
    public InspectionClassDescriptionTests(PinFactory factory) => _factory = factory;

    private sealed class CapturingVlm : IVlmProvider
    {
        public ScenarioContext? Last { get; private set; }
        public string Name => "capturing";

        public Task<InspectionResult> InspectAsync(
            ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken cancellationToken = default)
        {
            Last = scenario;
            return Task.FromResult(new InspectionResult { Verdict = Verdict.OK, Findings = "", Confidence = 0.9 });
        }
    }

    private async Task<ScenarioContext?> InspectAsync(string id, string scenarioJson)
    {
        var vlm = new CapturingVlm();
        var client = _factory.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton<IVlmProvider>(vlm))).CreateClient();
        client.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        var created = await client.PostAsync("/api/u-vision/scenarios",
            new StringContent(scenarioJson, System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);

        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01]);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent(id), "scenario_id");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/api/u-vision/inspect", form)).StatusCode);
        return vlm.Last;
    }

    [Fact]
    public async Task DescribedClasses_ReachTheVlm()
    {
        var context = await InspectAsync("described-inspection",
            """{"scenario_id":"described-inspection","name":"설명","classes":[{"id":"OK","settleable":true,"description":"0.5 mm 미만 자국은 허용"},{"id":"SCRATCH","must_catch":true,"description":"0.5 mm 이상 선 모양 자국"},{"id":"DENT","must_catch":true}]}""");

        Assert.Equal(["OK", "SCRATCH"], context!.DescribedClasses!.Select(c => c.Id));
        Assert.Contains("[클래스 설명]", VlmPrompt.BuildSystemPrompt(context));
    }

    [Fact]
    public async Task WithoutDescriptions_NothingExtraReachesTheVlm()
    {
        var context = await InspectAsync("plain-inspection",
            """{"scenario_id":"plain-inspection","name":"설명 없음","classes":[{"id":"OK","settleable":true},{"id":"NG","must_catch":true}]}""");

        Assert.Null(context!.DescribedClasses);
    }
}
