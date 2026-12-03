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

    /// <summary>장부에 남는 기권 한 줄의 annotation — 실제 결정 없음 + 기권 표지(기억은 답했다).</summary>
    private static readonly Dictionary<string, string> AbstainedLine = new()
    {
        ["operative:verdict"] = "none",
        ["operative:source"] = "vlm",
        ["operative:stage"] = "advisory",
        ["operative:posture"] = "review_block",
        ["operative:abstained"] = "true",
        ["memory:agreed_class"] = "NG",
        ["memory:nearest_distance"] = "0.05",
    };

    private static readonly UVision.Api.Services.Scenarios.EffectiveScenario Inspection =
        UVision.Api.Services.Scenarios.EffectiveScenario.Resolve(
            new Scenario { ScenarioId = "demo", Name = "d", Criteria = "c" }, mlEnabled: false, memoryEnabled: true);

    [Fact]
    public void FlywheelCurve_AbstainedLine_IsNoOperativeDecision_NorAPassedDefect()
    {
        // 사람이 NG 로 정한 기권 사진 — 실제 판정이 없으니 «실제 판정 일치» 에 들지 않고, 막아 세웠으니 «불량 통과» 도 아니다.
        // 같은 줄은 기억의 답을 사람 라벨로 재는 데에는 그대로 쓰인다.
        var c = UVision.Api.Services.Memory.FlywheelCurve.FromAnnotations(AbstainedLine, Inspection, "NG")!;
        Assert.Null(c.OperativeClass);
        var p = Assert.Single(UVision.Api.Services.Memory.FlywheelCurve.Build([c], Inspection, bucketSize: 5, memoryMaxDistance: 0.15));
        Assert.Null(p.OperativeAgreement);
        Assert.Equal(1, p.LabeledDefects);
        Assert.Equal(0, p.OperativeMissed);
        Assert.Equal(1, p.MemoryAnswered);
        Assert.Equal(1.0, p.MemoryAgreement);
    }

    [Fact]
    public void MemoryReplay_AbstainedLine_HasNoTeacher()
    {
        var c = UVision.Api.Services.Memory.MemoryReplay.FromAnnotations(AbstainedLine, Inspection, "NG")!;
        Assert.Null(c.TeacherClass);          // 기권의 NG 보기를 교사 답으로 읽지 않는다
        Assert.Equal("NG", c.HumanLabel);     // 사람 라벨은 정답으로 남는다
    }

    [Fact]
    public async Task Training_TakesAnAbstainedPhotoOnlyOnceAPersonLabelledIt()
    {
        // 기권 사진은 사람이 정하면 학습 입력이 된다(가장 어려운 사진이 버려지지 않는다) — 정하지 않은 것은 NG 보기가 라벨로 새지 않는다.
        var root = Path.Combine(Path.GetTempPath(), "uvtest_" + Guid.NewGuid().ToString("N"));
        try
        {
            var paths = new StoragePaths(new StorageOptions { DataPath = root }, root);
            var inspections = new FileInspectionStore(paths);
            var labels = new FileLabelStore(paths);
            foreach (var id in new[] { "img_labelled", "img_unlabelled" })
                await inspections.SaveAsync(new byte[] { 1, 2, 3 }, ".jpg", new StoredResult
                {
                    ScenarioId = "demo", ImageId = id, Verdict = Verdict.NG, Findings = "가려짐", Confidence = 0,
                    Timestamp = "2026-11-28T10:00:00.0000000Z", ImageFile = id + ".jpg",
                    RequiresReview = true, Posture = "review_block", Abstained = true,
                });
            await labels.AppendLabelAsync("demo", "2026-11-28", "img_labelled", "OK", "dev");

            var loaded = await new UVision.Api.Services.Training.TrainingCandidateSource(inspections, labels).LoadAsync("demo", default);

            var only = Assert.Single(loaded.Items);
            Assert.Equal("img_labelled", only.ImageId);
            Assert.Equal("OK", only.Label);         // 사람이 정한 값 — 기권의 NG 보기가 아니다
            Assert.True(only.HardNegative);         // 검토 대기였던 사진은 어려운 사례로 표시된다
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
    }

    [Fact]
    public void Metrics_AbstainedVerification_StillCountsTheDeviceCodeMismatch()
    {
        // 오투입 확인에서 장치가 읽은 코드가 기대 품번과 다른데 VLM 이 «모름» — 대조 단의 불일치는 VLM 과 독립인 신호라 그대로 센다.
        var row = new MetricsRow
        {
            ImageId = "x", Timestamp = "2026-11-28T00:00:00Z", Verdict = Verdict.NG, MlDegraded = false, VlmOnly = true,
            Posture = "review_block", Match = "MISMATCH", Abstained = true,
        };
        var s = MetricsAggregator.Summarize("demo", "2026-11-28", [row], [], new AuthorityOptions());
        Assert.Equal(1, s.MatchMismatches);
        Assert.Equal(0, s.Inspections);
        Assert.Equal(1, s.Abstained);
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
