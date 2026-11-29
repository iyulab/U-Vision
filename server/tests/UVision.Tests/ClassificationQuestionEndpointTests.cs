using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Vlm;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 선별 시나리오의 «클래스 확인» 문제(원장 D-132 · D-142)를 실제 판정 → 결정 장부 → 후보 → 문제 → 답으로 끝까지 — 판정원의 답이 장부에
/// 어떻게 적히는지(<c>operative:class</c> · <c>operative:abstained</c>)를 문제 큐가 읽는 길이 시험 대역 없이 이어지는지 본다.
/// </summary>
public class ClassificationQuestionEndpointTests
{
    private const string Id = "surface";

    private static readonly ScenarioClass[] Classes =
    [
        new() { Id = "P-100", Label = "품번 100", Settleable = true },
        new() { Id = "P-200", Label = "품번 200" },
        new() { Id = "REJECT", Label = "분류 불가", MustCatch = true },
    ];

    private static async Task SeedAsync(UVisionApiFactory factory)
    {
        factory.CreateClient();
        var dir = Path.Combine(factory.DataPath, Id);
        Directory.CreateDirectory(dir);
        var scenario = new Scenario { ScenarioId = Id, Name = "표면 구분", Type = ScenarioVocabulary.Classification, Classes = [.. Classes] };
        await File.WriteAllTextAsync(Path.Combine(dir, "scenario.json"), JsonSerializer.Serialize(scenario, StoragePaths.Json));
    }

    private static HttpClient Client(UVisionApiFactory factory, string? picked) =>
        factory.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton<IVlmProvider>(new PickingVlm(picked)))).CreateClient();

    private static async Task<string> InspectAsync(HttpClient client)
    {
        using var form = new MultipartFormDataContent();
        var file = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3]);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent(Id), "scenario_id");
        var resp = await client.PostAsync("/api/u-vision/v2/inspect", form);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        return JsonDocument.Parse(await resp.Content.ReadAsStringAsync()).RootElement.GetProperty("decision_id").GetString()!;
    }

    private static async Task<JsonElement> NextAsync(HttpClient client, string by)
    {
        var resp = await client.GetAsync($"/api/u-vision/questions/next?scenario_id={Id}&by={by}");
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        return await resp.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task ADecidedPhoto_IsAskedAsAConfirmation_AndNoThenAnotherClassLabelsTheChosenClass()
    {
        using var factory = new UVisionApiFactory();
        await SeedAsync(factory);
        var client = Client(factory, "P-200");
        var decision = await InspectAsync(client);

        var next = await NextAsync(client, "tablet-1");

        Assert.Equal("confirm", next.GetProperty("form").GetString());
        Assert.Equal("P-200", next.GetProperty("predicted_class").GetString());
        Assert.Equal(decision, next.GetProperty("image_id").GetString());
        Assert.Equal(["P-100", "P-200", "REJECT"], next.GetProperty("choices").EnumerateArray().Select(e => e.GetString()!).ToArray());

        var answer = await client.PostAsJsonAsync("/api/u-vision/questions/answer", new QuestionAnswerInput
        {
            ScenarioId = Id, QuestionId = next.GetProperty("question_id").GetString()!, Choice = "REJECT", By = "tablet-1",
        });
        Assert.Equal(HttpStatusCode.OK, answer.StatusCode);

        var date = next.GetProperty("date").GetString()!;
        var labels = await (await client.GetAsync($"/api/u-vision/results/labels?scenario_id={Id}&date={date}"))
            .Content.ReadFromJsonAsync<JsonElement>();
        var label = labels.EnumerateArray().Single(l => l.GetProperty("image_id").GetString() == decision);
        Assert.Equal("REJECT", label.GetProperty("label").GetString());
        Assert.Equal("learn", label.GetProperty("history")[0].GetProperty("stream").GetString());
    }

    [Fact]
    public async Task AnAbstainedPhoto_IsAskedFirst_WithoutAClassToConfirm()
    {
        using var factory = new UVisionApiFactory();
        await SeedAsync(factory);
        var decided = await InspectAsync(Client(factory, "P-100"));
        var abstained = await InspectAsync(Client(factory, null)); // 판정원이 «모름» — 기권 기록(D-141)

        var next = await NextAsync(Client(factory, "P-100"), "tablet-1");

        Assert.Equal(abstained, next.GetProperty("image_id").GetString());
        Assert.NotEqual(decided, next.GetProperty("image_id").GetString());
        Assert.Equal("single", next.GetProperty("form").GetString());
        Assert.False(next.TryGetProperty("predicted_class", out _)); // 클래스가 없으니 «맞나요?» 를 물을 수 없다
        Assert.Equal("abstained", next.GetProperty("reason").GetString());
    }

    private sealed class PickingVlm(string? picked) : IVlmProvider
    {
        public string Name => "picking";

        public Task<InspectionResult> InspectAsync(
            ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken cancellationToken = default) =>
            Task.FromResult(new InspectionResult { Verdict = Verdict.OK, Findings = "", Confidence = 0.9, Class = picked });
    }
}
