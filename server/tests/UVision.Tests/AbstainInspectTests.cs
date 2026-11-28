using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Label;
using UVision.Api.Services.Metrics;
using UVision.Api.Services.Vlm;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 기권을 1급 결과로(D-128) — 판정원이 «모름» 으로 답하면 판정은 없고 기록이 남아 사람 확인을 기다린다. 판정원 호출 실패(레코드 없는
/// 503)와 갈리고, 기권 행은 재현율 · 오경보 · 재생 · 곡선에 판정으로 들지 않는다.
/// </summary>
public class AbstainInspectTests
{
    private static readonly byte[] Jpeg =
        [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01];

    private static string Today => DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static MultipartFormDataContent Form(string scenarioId = "demo")
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Jpeg);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent(scenarioId), "scenario_id");
        return form;
    }

    /// <summary>판정 칸을 null 로 답한 VLM — 스키마가 받는 «모름».</summary>
    private sealed class UnsureVlm : IVlmProvider
    {
        public string Name => "unsure";
        public Task<InspectionResult> InspectAsync(
            ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken ct = default) =>
            Task.FromResult(IronHiveVlmProvider.ParseAnswer(
                """{"verdict":null,"findings":"검사 대상이 화면에 없다","confidence":0.4}""", typed: false)!);
    }

    private static HttpClient Client(UVisionApiFactory factory) =>
        factory.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton<IVlmProvider>(new UnsureVlm())))
            .CreateClient();

    private static JsonElement Json(string text) => JsonDocument.Parse(text).RootElement;

    [Fact]
    public void ParseAnswer_NullVerdict_IsAnAbstention_NotAnAnswer()
    {
        var unsure = IronHiveVlmProvider.ParseAnswer("""{"verdict":null,"findings":"가려짐","confidence":0.3}""", typed: false)!;
        Assert.True(unsure.Abstained);
        Assert.Equal("가려짐", unsure.Findings);

        var answered = IronHiveVlmProvider.ParseAnswer("""{"verdict":"OK","findings":"","confidence":0.9}""", typed: false)!;
        Assert.False(answered.Abstained);
        Assert.Equal(Verdict.OK, answered.Verdict);

        var typed = IronHiveVlmProvider.ParseAnswer(
            """{"verdict":null,"defect_class":null,"findings":"흐림","confidence":0.2}""", typed: true)!;
        Assert.True(typed.Abstained);
    }

    [Fact]
    public void Schemas_AcceptNullAsTheUnsureAnswer()
    {
        const string nullable = "\"verdict\":{\"type\":[\"string\",\"null\"],\"enum\":[\"OK\",\"NG\",null]}";
        Assert.Contains(nullable, IronHiveVlmProvider.BinarySchema().ToJsonString());
        Assert.Contains(nullable, IronHiveVlmProvider.TypedSchema(["scratch"]).ToJsonString());
        Assert.Contains("\"required\":[\"verdict\",\"findings\",\"confidence\"]", IronHiveVlmProvider.BinarySchema().ToJsonString());
    }

    [Fact]
    public void Prompt_TellsTheModelNotToGuess()
    {
        var prompt = VlmPrompt.BuildSystemPrompt(new ScenarioContext { ScenarioId = "demo", Name = "d", Criteria = "c" });
        Assert.Contains("verdict 를 null 로 답하고", prompt);
    }

    [Fact]
    public async Task V2_Abstention_Is200_WithARecordWaitingForReview()
    {
        using var factory = new UVisionApiFactory();
        var resp = await Client(factory).PostAsync("/api/u-vision/v2/inspect", Form());

        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        var body = Json(await resp.Content.ReadAsStringAsync());
        Assert.True(body.GetProperty("abstained").GetBoolean());
        Assert.Equal("vlm_abstained", body.GetProperty("reason").GetString());
        Assert.Equal("NG", body.GetProperty("verdict").GetString());           // fail-closed 보기 — OK 로 보이지 않는다
        Assert.True(body.GetProperty("requires_review").GetBoolean());
        Assert.Equal("review_block", body.GetProperty("posture").GetString());
        Assert.Equal("검사 대상이 화면에 없다", body.GetProperty("findings").GetString());
        Assert.False(body.TryGetProperty("class", out _));
        Assert.False(body.TryGetProperty("settled_by", out _));
        Assert.False(body.TryGetProperty("detection_unavailable", out _));

        var id = body.GetProperty("decision_id").GetString()!;
        Assert.StartsWith("img_", id);
        var dir = Path.Combine(factory.DataPath, "demo", Today);
        var record = Json(await File.ReadAllTextAsync(Path.Combine(dir, id + ".json")));
        Assert.Equal("NG", record.GetProperty("verdict").GetString());
        Assert.True(record.GetProperty("abstained").GetBoolean());
        Assert.True(record.GetProperty("requires_review").GetBoolean());
        Assert.True(File.Exists(Path.Combine(dir, id + ".jpg")));               // 사진이 남는다 — 사람 보정 · 학습 입력으로
    }

    [Fact]
    public async Task V1_Abstention_Stays503_ButNamesTheRecord()
    {
        using var factory = new UVisionApiFactory();
        var resp = await Client(factory).PostAsync("/api/u-vision/inspect", Form());

        Assert.Equal(HttpStatusCode.ServiceUnavailable, resp.StatusCode);
        var body = Json(await resp.Content.ReadAsStringAsync());
        Assert.True(body.GetProperty("detection_unavailable").GetBoolean());
        Assert.Equal("vlm_abstained", body.GetProperty("reason").GetString());
        var id = body.GetProperty("image_id").GetString()!;
        Assert.True(File.Exists(Path.Combine(factory.DataPath, "demo", Today, id + ".json")));
    }

    [Fact]
    public async Task LedgerAndMetrics_RecordNoDecision_ButTheAbstention()
    {
        using var factory = new UVisionApiFactory();
        var body = Json(await (await Client(factory).PostAsync("/api/u-vision/v2/inspect", Form())).Content.ReadAsStringAsync());
        var id = body.GetProperty("decision_id").GetString()!;

        var line = (await File.ReadAllLinesAsync(Path.Combine(factory.DataPath, "demo", "ledger", Today + ".jsonl")))
            .Single(l => l.Trim().Length > 0);
        Assert.Contains(id, line);                                              // 장부가 레코드를 가리킨다
        var ledger = Json(line);
        var notes = ledger.GetProperty("provenance").GetProperty("annotations");
        Assert.Equal("none", notes.GetProperty("operative:verdict").GetString()); // 재생 · 곡선이 교사 답으로 읽지 않는다
        Assert.Equal("true", notes.GetProperty("operative:abstained").GetString());

        var metric = (await File.ReadAllLinesAsync(Path.Combine(factory.DataPath, "demo", "metrics", Today + ".jsonl")))
            .Where(l => l.Trim().Length > 0).Select(Json).Single();
        Assert.True(metric.GetProperty("abstained").GetBoolean());
        Assert.Equal(id, metric.GetProperty("image_id").GetString());
    }

    [Fact]
    public async Task JudgeSources_ShowNoOperativeJudge_AndTheVlmAbstaining()
    {
        using var factory = new UVisionApiFactory();
        var client = Client(factory);
        var body = Json(await (await client.PostAsync("/api/u-vision/v2/inspect", Form())).Content.ReadAsStringAsync());

        var resp = await client.GetAsync($"/api/u-vision/results/sources?scenario_id=demo&date={Today}");
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        var row = Json(await resp.Content.ReadAsStringAsync()).EnumerateArray().Single();
        Assert.Equal(body.GetProperty("decision_id").GetString(), row.GetProperty("image_id").GetString());
        Assert.False(row.TryGetProperty("operative", out _));                 // 아무도 확정하지 않았다
        var vlm = row.GetProperty("judges").EnumerateArray().Single();
        Assert.Equal("abstained", vlm.GetProperty("outcome").GetString());
        Assert.Equal("vlm abstained", vlm.GetProperty("detail").GetString());
    }

    [Fact]
    public async Task V2_ResentWithTheSameKey_ReturnsTheSameRecord_NotASecond()
    {
        using var factory = new UVisionApiFactory();
        var client = Client(factory);
        async Task<string> SendAsync()
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/u-vision/v2/inspect") { Content = Form() };
            request.Headers.Add("Idempotency-Key", "cap-abstain-1");
            var resp = await client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            return Json(await resp.Content.ReadAsStringAsync()).GetProperty("decision_id").GetString()!;
        }

        var first = await SendAsync();
        var second = await SendAsync();

        Assert.Equal(first, second);
        Assert.Single(Directory.GetFiles(Path.Combine(factory.DataPath, "demo", Today), "img_*.json"));
    }

    [Fact]
    public async Task MlPrimary_VlmAbstaining_IsOnlyAMissingCrossCheck()
    {
        // ML 이 주 판정원이면 VLM 의 «모름» 은 교차검증이 빠진 것뿐이다 — ML 이 판정한다(기권 레코드가 아니다).
        using var factory = new MlEnabledFactory();
        var store = (IAuthorityStore)factory.Services.GetService(typeof(IAuthorityStore))!;
        await store.SetStageAsync("demo", AuthorityStage.MlPrimary, "test", "promote", null, default);
        var body = Json(await (await Client(factory).PostAsync("/api/u-vision/v2/inspect", Form())).Content.ReadAsStringAsync());

        Assert.False(body.TryGetProperty("abstained", out _));
        Assert.Equal("ml", body.GetProperty("settled_by").GetProperty("kind").GetString());
    }

    [Fact]
    public void Metrics_AbstainedRows_StayOutOfRecallAndFalseAlarms_EvenWhenLabeled()
    {
        MetricsRow Decided(string id, Verdict v) => new()
        {
            ImageId = id, Timestamp = "2026-11-28T00:00:00Z", Verdict = v, VlmConfidence = 0.9, MlDegraded = false, VlmOnly = true,
        };
        var rows = new[]
        {
            Decided("a", Verdict.NG),
            Decided("b", Verdict.OK),
            new MetricsRow
            {
                ImageId = "x", Timestamp = "2026-11-28T00:00:01Z", Verdict = Verdict.NG, MlDegraded = false, VlmOnly = true,
                Posture = "review_block", Abstained = true,
            },
        };
        StoredLabel Label(string id, string label) => new() { ImageId = id, Label = label, Timestamp = "2026-11-28T01:00:00Z" };
        // 기권 사진에 사람이 NG · OK 를 붙여도 VLM 이 «잡았다» · «오경보» 로 세지 않는다.
        var withAbstainNg = MetricsAggregator.Summarize(
            "demo", "2026-11-28", rows, [Label("a", "NG"), Label("b", "OK"), Label("x", "NG")], new AuthorityOptions());
        var withAbstainOk = MetricsAggregator.Summarize(
            "demo", "2026-11-28", rows, [Label("a", "NG"), Label("b", "OK"), Label("x", "OK")], new AuthorityOptions());

        foreach (var s in new[] { withAbstainNg, withAbstainOk })
        {
            Assert.Equal(2, s.Inspections);
            Assert.Equal(1, s.Abstained);
            Assert.Equal(1, s.LabeledNg);
            Assert.Equal(1, s.LabeledOk);
            Assert.Equal(1.0, s.VlmNgRecall);
            Assert.Equal(0.0, s.VlmFalseAlarmRate);
            Assert.Equal(1.0 / 3, s.AbstainRate!.Value, 6);
        }
    }

    [Fact]
    public void Metrics_WithoutAbstentions_OmitTheRate()
    {
        var row = new MetricsRow
        {
            ImageId = "a", Timestamp = "2026-11-28T00:00:00Z", Verdict = Verdict.OK, MlDegraded = false, VlmOnly = true,
        };
        var s = MetricsAggregator.Summarize("demo", "2026-11-28", [row], [], new AuthorityOptions());
        Assert.Equal(0, s.Abstained);
        Assert.Null(s.AbstainRate);
    }
}
