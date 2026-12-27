using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using HoneAI;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Inspection;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 판정원별 답(<c>GET /results/sources</c>) — 결과 표의 판정원별 열이 읽는 보기. 장부 한 파일에서 판정마다 실제로 쓴 단과 단별
/// 클래스 · 수치(뜻과 함께)를 돌려주고, 장부에 없는 것은 지어내지 않는다.
/// </summary>
public class JudgeSourcesTests
{
    private static readonly byte[] Jpeg =
        [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01];

    private static MultipartFormDataContent Form()
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Jpeg);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent("demo"), "scenario_id");
        return form;
    }

    private static string Today() => DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static async Task<JsonElement> InspectV2Async(HttpClient client)
    {
        var resp = await client.PostAsync("/api/u-vision/v2/inspect", Form());
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        return await resp.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<JsonElement> SourcesAsync(HttpClient client, string date)
    {
        var resp = await client.GetAsync($"/api/u-vision/results/sources?scenario_id=demo&date={date}");
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        return await resp.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task VlmOnly_TheVlmDecided_WithItsSelfReportedConfidence()
    {
        using var factory = new UVisionApiFactory();
        var client = factory.CreateClient();
        var v2 = await InspectV2Async(client);

        var row = Assert.Single((await SourcesAsync(client, Today())).EnumerateArray());
        Assert.Equal(v2.GetProperty("decision_id").GetString(), row.GetProperty("image_id").GetString());
        Assert.Equal("vlm", row.GetProperty("operative").GetString());
        var vlm = Assert.Single(row.GetProperty("judges").EnumerateArray());
        Assert.Equal("vlm", vlm.GetProperty("tier").GetString());
        Assert.Equal(v2.GetProperty("class").GetString(), vlm.GetProperty("class").GetString());
        Assert.Equal(v2.GetProperty("confidence").GetDouble(), vlm.GetProperty("score").GetDouble(), 4);
        // VLM 의 수치는 보정되지 않은 자기평가 — 확률로 읽히지 않게 뜻을 함께 준다.
        Assert.Equal("self_report", vlm.GetProperty("score_kind").GetString());
    }

    [Fact]
    public async Task MlPrimary_TheModelDecided_AndTheVlmAnswerIsStillThere()
    {
        using var factory = new MlEnabledFactory();
        await factory.Services.GetRequiredService<IAuthorityStore>()
            .SetStageAsync("demo", AuthorityStage.MlPrimary, "test", "promote", null);
        var client = factory.CreateClient();
        await InspectV2Async(client);

        var row = Assert.Single((await SourcesAsync(client, Today())).EnumerateArray());
        Assert.Equal("ml", row.GetProperty("operative").GetString());
        var judges = row.GetProperty("judges").EnumerateArray().ToList();
        Assert.Equal(["ml", "vlm"], judges.Select(j => j.GetProperty("tier").GetString()));
        Assert.Equal("probability", judges[0].GetProperty("score_kind").GetString());
        Assert.False(string.IsNullOrEmpty(judges[0].GetProperty("class").GetString()));
        // 확정하지 않은 VLM 의 답 — 레코드에는 남지 않고 장부에만 있다.
        Assert.Equal("self_report", judges[1].GetProperty("score_kind").GetString());
        Assert.Contains(judges[1].GetProperty("class").GetString(), new[] { "OK", "NG" });
    }

    [Fact]
    public async Task ShadowStage_HidesTheModelAnswer_LikeTheResponseAndTheRecordDo()
    {
        using var factory = new MlEnabledFactory();
        await factory.Services.GetRequiredService<IAuthorityStore>()
            .SetStageAsync("demo", AuthorityStage.Shadow, "test", "promote", null);
        var client = factory.CreateClient();
        await InspectV2Async(client);

        var row = Assert.Single((await SourcesAsync(client, Today())).EnumerateArray());
        Assert.Equal(["vlm"], row.GetProperty("judges").EnumerateArray().Select(j => j.GetProperty("tier").GetString()));
    }

    [Fact]
    public void Verification_TheMatchTierCarriesItsAnswer_AndMemoryItsDistance()
    {
        var provenance = new PredictionProvenance
        {
            Kind = JudgeKind.Vlm,
            TierId = "vlm",
            Confidence = 0.9,
            Path =
            [
                new TierStep("match", JudgeKind.System1, StepOutcome.Escalated),
                new TierStep("memory", JudgeKind.System1, StepOutcome.Shadowed),
                new TierStep("vlm", JudgeKind.Vlm, StepOutcome.Settled),
            ],
            Annotations = new Dictionary<string, string>
            {
                ["operative:source"] = "vlm",
                ["match:class"] = "MISMATCH",
                ["memory:agreed_class"] = "OK",
                ["memory:nearest_distance"] = "0.12",
            },
        };

        var judges = JudgeSourcesReader.From("img", provenance).Judges;

        Assert.Equal("MISMATCH", judges[0].Class);
        Assert.Equal("OK", judges[1].Class);
        Assert.Equal(0.12, judges[1].Score);
        Assert.Equal("distance", judges[1].ScoreKind);
    }

    [Fact]
    public async Task ADayWithoutJudgments_IsEmpty_AndABadDateIsRefused()
    {
        using var factory = new UVisionApiFactory();
        var client = factory.CreateClient();
        Assert.Equal(0, (await SourcesAsync(client, "2020-01-01")).GetArrayLength());
        var bad = await client.GetAsync("/api/u-vision/results/sources?scenario_id=demo&date=../x");
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
    }

    [Fact]
    public void AnOldLineWithoutTierAnswers_KnowsOnlyTheClassOfTheJudgeThatDecided()
    {
        var provenance = new PredictionProvenance
        {
            Kind = JudgeKind.Vlm,
            TierId = "vlm",
            Confidence = 0.9,
            Path = [new TierStep("ml", JudgeKind.Ml, StepOutcome.Shadowed), new TierStep("vlm", JudgeKind.Vlm, StepOutcome.Settled)],
            Annotations = new Dictionary<string, string> { ["operative:source"] = "vlm", ["operative:class"] = "NG" },
        };

        var sources = JudgeSourcesReader.From("img_old", provenance);

        Assert.Equal("vlm", sources.Operative);
        Assert.Null(sources.Judges[0].Class); // ML 이 무엇이라 답했는지는 적혀 있지 않다 — 지어내지 않는다
        Assert.Equal("NG", sources.Judges[1].Class);
        Assert.Null(sources.Judges[1].Score); // 라우터의 신뢰도는 그 단의 자기평가와 같은 값이라는 보장이 없다
    }

    [Fact]
    public async Task ReplayAndCurves_DoNotReadLabelsFromTheLearningStream()
    {
        // 운영 화면 즉시 보정(통로 operator → 학습용 흐름)은 측정의 정답이 아니다 — 재생 · 플라이휠 곡선도 메트릭과 같이 거른다.
        using var factory = new UVisionApiFactory();
        var client = factory.CreateClient();
        var corrected = (await InspectV2Async(client)).GetProperty("decision_id").GetString()!;
        var reviewed = (await InspectV2Async(client)).GetProperty("decision_id").GetString()!;
        await client.PutAsJsonAsync("/api/u-vision/results/label", new LabelInput
        { ScenarioId = "demo", Date = Today(), ImageId = corrected, Label = "NG", Via = "operator" });
        await client.PutAsJsonAsync("/api/u-vision/results/label", new LabelInput
        { ScenarioId = "demo", Date = Today(), ImageId = reviewed, Label = "NG", Via = "results" });

        var entries = new Dictionary<string, string?>();
        await foreach (var e in UVision.Api.Services.Memory.ReplaySource.ReadAsync(
            "demo", UVision.Api.Services.Memory.ReplayWindow.Of(Today(), 1, null), factory.Services.GetRequiredService<ILabelStore>(), factory.Services.GetRequiredService<StoragePaths>()))
            entries[e.SubjectId] = e.HumanLabel;

        Assert.Null(entries[corrected]);
        Assert.Equal("NG", entries[reviewed]);
    }

    [Fact]
    public async Task Verification_TheLedgerKeepsTheMatchAnswer_AndTheTableReadsIt()
    {
        using var factory = new UVisionApiFactory();
        factory.SeedScenario(new Scenario { ScenarioId = "part", Name = "오투입", Type = "verification" });
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Jpeg);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent("part"), "scenario_id");
        form.Add(new StringContent("FL-A100"), "expected_part");
        form.Add(new StringContent("FL-B200"), "observed_code");
        var client = factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/api/u-vision/v2/inspect", form)).StatusCode);

        var rows = await (await client.GetAsync($"/api/u-vision/results/sources?scenario_id=part&date={Today()}"))
            .Content.ReadFromJsonAsync<JsonElement>();
        var match = Assert.Single(rows.EnumerateArray()).GetProperty("judges").EnumerateArray()
            .Single(j => j.GetProperty("tier").GetString() == "match");
        Assert.Equal("MISMATCH", match.GetProperty("class").GetString());
    }
}
