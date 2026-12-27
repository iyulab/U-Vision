using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Reflection;
using System.Text;
using System.Text.Json;
using HoneAI;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Label;
using UVision.Api.Services.Mloop;
using UVision.Api.Services.Training;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 두 판의 겨루기 — 판결(순수), HoneAI 관문과의 대조, 낱장을 묻는 계약(fake handler), 그리고 점검 → 저장 → 조회의 엔진 경로.
/// 답하는 모델은 대역이다 — 실 <c>mloop serve</c> 왕복이 아니다.
/// </summary>
public class ModelDuelTests
{
    // 둘 다 맞힘 · 새 판만 · 쓰던 판만 · 둘 다 틀림. 앞의 ngShare 비율이 불량 사진이다.
    private static List<DuelItem> Items(int both, int candidateOnly, int championOnly, int none, Func<int, bool>? isNg = null)
    {
        var items = new List<DuelItem>();
        void Add(int n, bool candidate, bool champion)
        {
            for (var i = 0; i < n; i++)
            {
                var truth = (isNg ?? (k => k % 2 == 0))(items.Count) ? "NG" : "OK";
                var wrong = truth == "NG" ? "OK" : "NG";
                items.Add(new DuelItem
                {
                    Date = "2026-12-01", ImageId = $"img{items.Count}", Truth = truth,
                    Candidate = candidate ? truth : wrong, Champion = champion ? truth : wrong,
                });
            }
        }
        Add(both, true, true); Add(candidateOnly, true, false); Add(championOnly, false, true); Add(none, false, false);
        return items;
    }

    private static DuelRule Rule(IReadOnlyList<DuelRule> rules, string name) => Assert.Single(rules, r => r.Rule == name);

    // 기대값은 MLoop 의 짝 비교 소스를 같은 답으로 돌려 얻었다 — 우리 구현의 출력이 아니다.
    [Theory]
    [InlineData(148, 8, 3, 5, -0.07317073170731707, 0.006097560975609756)]
    [InlineData(145, 4, 11, 4, 0, 0.09146341463414634)]
    [InlineData(20, 9, 3, 8, -0.325, 0)]
    public void TheInterval_IsTheOneMLoopsPairedComparisonGives(int both, int mine, int theirs, int none, double low, double high)
    {
        var rule = Rule(DuelJudge.Judge(Items(both, mine, theirs, none), [], 30, 0.02), "error_margin");

        Assert.Equal(low, rule.Low!.Value, 12);
        Assert.Equal(high, rule.Value, 12);
    }

    [Fact]
    public void EveryRuleIsReported_EvenWhenTheFirstOneFails()
    {
        var rules = DuelJudge.Judge(Items(10, 0, 5, 0), ["NG"], 30, 0.02);

        Assert.Equal(["photos", "error_margin", "must_catch"], rules.Select(r => r.Rule));
        Assert.All(rules, r => Assert.False(r.Passed));
        Assert.Equal((15, 30), (rules[0].Value, rules[0].Limit));
    }

    [Fact]
    public void ACandidateThatMissesMoreMustCatchPhotos_Fails_HoweverBetterOverall()
    {
        // 새 판은 양품 20장을 더 맞히고 불량 1장을 더 놓친다.
        var items = Items(60, 20, 0, 0, i => i < 30);
        items[0] = items[0] with { Candidate = "OK" };

        var rules = DuelJudge.Judge(items, ["NG"], 30, 0.02);

        Assert.True(Rule(rules, "error_margin").Passed);
        var must = Rule(rules, "must_catch");
        Assert.Equal((false, 29, 30, 30, "NG"), (must.Passed, must.Value, must.Limit, must.Photos, must.Class));
    }

    [Fact]
    public void AnsweringAnotherMustCatchClass_IsWrong_ButNotAMiss()
    {
        var item = new DuelItem { Date = "2026-12-01", ImageId = "a", Truth = "dent", Candidate = "scratch", Champion = "dent" };

        var rules = DuelJudge.Judge([item], ["dent", "scratch"], 1, 0.02);

        Assert.False(Rule(rules, "error_margin").Passed);
        Assert.True(rules.Single(r => r.Class == "dent").Passed);
        Assert.False(rules.Single(r => r.Class == "scratch").Passed); // 그 불량의 사진이 없다 — 놓치지 않는다는 근거가 없다
    }

    /// <summary>관문이 묻는 세 호출만 답하는 MLoop — 이미지 분류도 짝지어 견준다고 가정한 모습.</summary>
    public class PairingMLoop : DispatchProxy
    {
        public required IReadOnlyList<DuelItem> Items { get; set; }

        protected override object? Invoke(MethodInfo? method, object?[]? args) => method!.Name switch
        {
            nameof(IMLoopClient.GetInfoAsync) => Task.FromResult<MLoopModelInfo?>(null), // 엔진은 production 을 세우지 않는다
            nameof(IMLoopClient.EvaluateAsync) => Task.FromResult(Evaluate((MLoopEvaluationRequest)args![0]!)),
            _ => throw new NotSupportedException(method.Name),
        };

        private MLoopEvaluation Evaluate(MLoopEvaluationRequest request)
        {
            var candidate = request.ExperimentId == "candidate";
            var interval = Rule(DuelJudge.Judge(Items, [], 1, 0), "error_margin");
            double Count(string truth, string answer) => Items.Count(i => i.Truth == truth && (candidate ? i.Candidate : i.Champion) == answer);
            return new MLoopEvaluation(request.ExperimentId!, new Dictionary<string, double>(),
                new MLoopConfusion(["OK", "NG"], [[Count("OK", "OK"), Count("OK", "NG")], [Count("NG", "OK"), Count("NG", "NG")]]),
                candidate ? "champion" : null,
                candidate ? new MLoopPairedComparison("error_rate", Items.Count, 0, 0, 0, interval.Low!.Value, interval.Value, "") : null);
        }
    }

    [Fact]
    public async Task TheVerdict_IsTheOneHoneAIsEvidenceGateReaches_OnTheSameAnswers()
    {
        var random = new Random(3);
        int promoted = 0, refused = 0;
        for (var n = 0; n < 60; n++)
        {
            var items = Items(random.Next(15, 80), random.Next(0, 8), random.Next(0, 6), random.Next(0, 6), _ => random.Next(4) == 0);
            var mloop = DispatchProxy.Create<IMLoopClient, PairingMLoop>();
            ((PairingMLoop)(object)mloop).Items = items;
            var gate = new EvidencePromotionGate(mloop, new EvidenceCriteria
            { EvaluationDataPath = "exam", Margin = 0.02, MinimumRows = 30, MustCatch = ["NG"], MustCatchRecallMargin = 0 });

            var theirs = (await gate.JudgeAsync(new PromotionCandidate("r", "uv-s", "candidate") { BaselineExperimentId = "champion" }, TestContext.Current.CancellationToken)).Decision
                == PromotionDecision.Promote;
            var ours = DuelJudge.Judge(items, ["NG"], 30, 0.02).All(r => r.Passed);

            Assert.Equal(theirs, ours);
            if (ours) promoted++; else refused++;
        }
        Assert.True(promoted > 5 && refused > 5, $"한쪽 결정만 나왔다: {promoted}/{refused}"); // 대조가 빈말이 아니게
    }

    // ── 낱장을 묻는 계약 ──────────────────────────────────────────────────

    /// <summary>사진 하나(내용 <c>[9]</c>)가 든 요청을 400 으로 거절하는 서버.</summary>
    private sealed class PickyHandler : HttpMessageHandler
    {
        public List<string> Urls { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Urls.Add(request.RequestUri!.PathAndQuery);
            var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct)).RootElement;
            var images = body.GetProperty("images").EnumerateArray().Select(i => i.GetString()).ToList();
            return images.Contains(Convert.ToBase64String([9]))
                ? new HttpResponseMessage(HttpStatusCode.BadRequest) { Content = new StringContent("""{"error":"not an image"}""", Encoding.UTF8, "application/json") }
                : new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(JsonSerializer.Serialize(new { experimentId = "exp-007", predictions = images.Select(_ => new { predictedLabel = "ng", confidence = 0.9 }) }),
                        Encoding.UTF8, "application/json"),
                };
        }
    }

    [Fact]
    public async Task ThePredictor_AsksTheVersionsExperiment_AndLeavesOutOnlyThePhotoTheServerCannotRead()
    {
        var handler = new PickyHandler();
        var predictor = new MloopVersionPredictor(MloopClient.Create("http://mloop.test", 5, null, handler));
        var version = Version("v2", "e2") with { Experiment = "exp-007" };

        var answers = await predictor.PredictAsync(version, [new byte[] { 1 }, new byte[] { 9 }, new byte[] { 3 }], TestContext.Current.CancellationToken);

        Assert.Equal(["ng", null, "ng"], answers);
        Assert.All(handler.Urls, u => Assert.True(u.Contains("name=uv-duel") && u.Contains("experiment=exp-007"), u));
    }

    [Theory]
    [InlineData("none", "mloop", "off")]
    [InlineData("mloop", "none", "off")]
    [InlineData("mock", "mloop", "simulated")]
    [InlineData("mloop", "mock", "simulated")]
    [InlineData("mloop", "mloop", null)]
    public void OnlyRealModelsDuel(string trainer, string judge, string? unavailable) =>
        Assert.Equal(unavailable, VersionPredictorFactory.Create(
            new TrainingOptions { Provider = trainer }, new MlOptions { Provider = judge, Endpoint = "http://mloop.test" }).Unavailable);

    [Theory]
    [InlineData(0, 0.02)]
    [InlineData(30, -0.1)]
    [InlineData(30, 1)]
    [InlineData(30, double.NaN)]
    public void ASettingThatCannotJudge_StopsTheStart(int photos, double margin) =>
        Assert.Throws<ArgumentException>(() => VersionPredictorFactory.Create(new TrainingOptions { DuelMinPhotos = photos, DuelMargin = margin }, new MlOptions()));

    // ── 엔진 경로 ────────────────────────────────────────────────────────

    private static ModelVersionManifest Version(string version, string? export) => new()
    { Version = version, ScenarioId = "duel-demo", ModelName = "uv-duel", ExportId = export, CreatedAt = "2026-12-01T00:00:00Z" };

    /// <summary>사진의 마지막 바이트가 정답(1 = NG)이다. 기본은 새 판(v2)이 늘 맞히고 다른 판은 늘 양품이라 한다.</summary>
    internal sealed class ScriptedPredictor : IVersionPredictor
    {
        public string? Unavailable { get; init; }
        public bool Down { get; set; }
        public int Asked { get; private set; }

        /// <summary>(판, 불량 사진인가) → 답.</summary>
        public Func<string, bool, string> Answer { get; set; } = (version, ng) => version == "v2" && ng ? "ng" : "ok";

        public Task<IReadOnlyList<string?>> PredictAsync(ModelVersionManifest version, IReadOnlyList<ReadOnlyMemory<byte>> images, CancellationToken ct)
        {
            if (Down) throw new InvalidOperationException("connection refused");
            Asked += images.Count;
            return Task.FromResult<IReadOnlyList<string?>>([.. images.Select(i => Answer(version.Version, i.Span[^1] == 1))]);
        }
    }

    internal sealed class Bench : IDisposable
    {
        private readonly PinFactory _factory = new();
        private readonly WebApplicationFactory<Program> _app;
        public ScriptedPredictor Predictor { get; }
        public HttpClient Client { get; }
        public IServiceProvider Services => _app.Services;

        public Bench(string? unavailable = null)
        {
            Predictor = new ScriptedPredictor { Unavailable = unavailable };
            _factory.SeedScenario(new Scenario { ScenarioId = "duel-demo", Name = "데모 검사", Criteria = "결함이 보이면 NG, 깨끗하면 OK." });
            _app = _factory.WithWebHostBuilder(b => b
                .UseSetting("UVision:Training:Provider", "mock")
                .UseSetting("UVision:Training:AutoRetrain", "false")
                .UseSetting("UVision:Training:DuelMinPhotos", "4")
                .ConfigureTestServices(s => s.AddSingleton<IVersionPredictor>(Predictor)));
            Client = _app.CreateClient();
        }

        public async Task<string> PhotoAsync(bool ng, string? stream = LabelStream.Measure)
        {
            var file = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, (byte)(ng ? 1 : 0)]);
            file.Headers.ContentType = new("image/jpeg");
            var form = new MultipartFormDataContent { { file, "image", "capture.jpg" }, { new StringContent("duel-demo"), "scenario_id" } };
            var json = await (await Client.PostAsync("/api/u-vision/inspect", form)).Content.ReadFromJsonAsync<JsonElement>();
            var id = json.GetProperty("image_id").GetString()!;
            await Services.GetRequiredService<ILabelStore>().AppendLabelAsync(
                "duel-demo", DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), id, ng ? "NG" : "OK", "tester", stream: stream);
            return id;
        }

        public Task<string> RegisterAsync(string? export = null) => Services.GetRequiredService<IModelRegistry>()
            .RegisterAsync("duel-demo", new ModelRegistration { ModelName = "uv-duel", ExportId = export });

        public Task PromoteAsync(string version) => Services.GetRequiredService<IModelRegistry>().PromoteAsync("duel-demo", version, "tester");
        public Task CheckAsync() => Services.GetRequiredService<AutoRetrainService>().CheckOnceAsync(CancellationToken.None);
        public Task<JsonElement> StatusAsync() => Client.GetFromJsonAsync<JsonElement>("/api/u-vision/scenarios/duel-demo/models/duel");
        public void Dispose() { _app.Dispose(); _factory.Dispose(); }
    }

    private static string State(JsonElement status) => status.GetProperty("state").GetString()!;

    [Fact]
    public async Task ACandidateWaitsForExamPhotos_ThenDuelsOnce()
    {
        using var bench = new Bench();
        Assert.Equal("no_champion", State(await bench.StatusAsync()));
        await bench.PromoteAsync(await bench.RegisterAsync());
        Assert.Equal("no_candidate", State(await bench.StatusAsync()));
        await bench.RegisterAsync();

        for (var i = 0; i < 4; i++) await bench.PhotoAsync(ng: false);
        await bench.PhotoAsync(ng: true, stream: null); // 시험 문제로 답한 것이 아니다
        await bench.CheckAsync();
        var waiting = await bench.StatusAsync();
        // 장수는 찼지만 놓치면 안 되는 불량이 한 장도 없다.
        Assert.Equal(("waiting", 4, 4), (State(waiting), waiting.GetProperty("photos").GetInt32(), waiting.GetProperty("photos_needed").GetInt32()));
        Assert.Equal("NG", Assert.Single(waiting.GetProperty("missing_classes").EnumerateArray()).GetString());
        Assert.Equal(0, bench.Predictor.Asked);

        var ng = await bench.PhotoAsync(ng: true);
        await bench.CheckAsync();
        var decided = await bench.StatusAsync();
        var duel = decided.GetProperty("duel");
        Assert.Equal(("decided", "v2", "v1", true, 5, 0, 1),
            (State(decided), duel.GetProperty("candidate").GetString(), duel.GetProperty("champion").GetString(), duel.GetProperty("passed").GetBoolean(),
                duel.GetProperty("photos").GetInt32(), duel.GetProperty("candidate_wrong").GetInt32(), duel.GetProperty("champion_wrong").GetInt32()));
        var row = Assert.Single(duel.GetProperty("items").EnumerateArray(), i => i.GetProperty("image_id").GetString() == ng);
        Assert.Equal(("NG", "NG", "OK"), (row.GetProperty("truth").GetString(), row.GetProperty("candidate").GetString(), row.GetProperty("champion").GetString()));
        Assert.Equal(["v2", "v1"], duel.GetProperty("unknown_training_data").EnumerateArray().Select(v => v.GetString()));

        var asked = bench.Predictor.Asked;
        await bench.PhotoAsync(ng: true);
        await bench.CheckAsync(); // 시험지가 늘어도 같은 짝은 다시 겨루지 않는다
        Assert.Equal(asked, bench.Predictor.Asked);
        var models = await bench.Client.GetFromJsonAsync<JsonElement>("/api/u-vision/scenarios/duel-demo/models");
        Assert.Equal("v1", models.GetProperty("active_version").GetString()); // 무엇으로 배웠는지 모르는 판은 이겨도 스스로 바꾸지 않는다

        await bench.PromoteAsync("v2");
        var after = await bench.StatusAsync();
        Assert.Equal(("no_candidate", "v2"), (State(after), after.GetProperty("duel").GetProperty("candidate").GetString())); // 마지막 결과는 남는다
    }

    [Fact]
    public async Task WhenTheServerIsDown_TheReasonIsShown_AndTheNextCheckTriesAgain()
    {
        using var bench = new Bench();
        await bench.PromoteAsync(await bench.RegisterAsync());
        await bench.RegisterAsync();
        for (var i = 0; i < 4; i++) await bench.PhotoAsync(ng: i % 2 == 0);
        bench.Predictor.Down = true;

        Assert.Equal("ready", State(await bench.StatusAsync()));
        await bench.CheckAsync();
        var failed = await bench.StatusAsync();
        Assert.Equal(("failed", "connection refused"), (State(failed), failed.GetProperty("last_attempt").GetProperty("detail").GetString()));

        bench.Predictor.Down = false;
        await bench.CheckAsync();
        var decided = await bench.StatusAsync();
        Assert.Equal("decided", State(decided));
        Assert.False(decided.TryGetProperty("last_attempt", out _));
    }

    [Fact]
    public async Task PhotosEitherVersionLearned_AreLeftOut()
    {
        using var bench = new Bench();
        // 사진이 아직 시험지가 아닐 때 학습 데이터셋에 들어갔고, 뒤에 시험 문제로도 답했다.
        var learned = await bench.PhotoAsync(ng: true, stream: null);
        await bench.PhotoAsync(ng: false, stream: null);
        var pin = bench.Client;
        pin.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        (await pin.PostAsync("/api/u-vision/scenarios/duel-demo/training", null)).EnsureSuccessStatusCode();
        await bench.CheckAsync(); // 끝난 학습이 v1 로 올라온다
        await bench.PromoteAsync("v1");
        await bench.RegisterAsync();
        await bench.Services.GetRequiredService<ILabelStore>().AppendLabelAsync(
            "duel-demo", DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), learned, "NG", "tester", stream: LabelStream.Measure);
        for (var i = 0; i < 4; i++) await bench.PhotoAsync(ng: i == 0);

        await bench.CheckAsync();

        var duel = (await bench.StatusAsync()).GetProperty("duel");
        Assert.Equal((4, 1), (duel.GetProperty("photos").GetInt32(), duel.GetProperty("learned").GetInt32()));
        Assert.DoesNotContain(duel.GetProperty("items").EnumerateArray(), i => i.GetProperty("image_id").GetString() == learned);
        Assert.Equal("v2", Assert.Single(duel.GetProperty("unknown_training_data").EnumerateArray()).GetString());
    }

    [Fact]
    public async Task SimulatedVersions_NeverDuel_AndAnUnknownScenarioIs404()
    {
        using var bench = new Bench(unavailable: "simulated");
        await bench.PromoteAsync(await bench.RegisterAsync());
        await bench.RegisterAsync();
        for (var i = 0; i < 4; i++) await bench.PhotoAsync(ng: i == 0);

        await bench.CheckAsync();

        Assert.Equal("simulated", State(await bench.StatusAsync()));
        Assert.Equal(0, bench.Predictor.Asked);
        Assert.Equal(HttpStatusCode.NotFound, (await bench.Client.GetAsync("/api/u-vision/scenarios/nope/models/duel")).StatusCode);
    }
}
