using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Training;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 자동 재학습 — 판정(순수)과, 학습 점검이 실제 엔진 경로(데이터셋 export → 대역 학습기 → 기록 → 후보 등록)로 학습을 스스로 시작하는지.
/// 학습기는 대역이다(mock · 대본) — 실 <c>mloop serve</c> 왕복이 아니다.
/// </summary>
public class AutoRetrainTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 4, 12, 0, 0, TimeSpan.Zero);
    private static readonly ScenarioTraining Rules = new() { MinPerClass = 2, OkRatioCap = 3, RebuildMinNewLabels = 3 };

    private static TrainingCandidate Label(string label, DateTimeOffset at, int n) =>
        new($"img{n}", "2026-12-01", label, at.ToString("O", CultureInfo.InvariantCulture), false, false);

    private static TrainingRun Run(string state, DateTimeOffset startedAt, string exportId = "e1") => new()
    {
        RunId = "r" + startedAt.Ticks, ScenarioId = "s", State = state, ExportId = exportId, ModelName = "uv-s",
        StartedAt = startedAt.ToString("O", CultureInfo.InvariantCulture), UpdatedAt = startedAt.ToString("O", CultureInfo.InvariantCulture),
    };

    private static AutoRetrainPlan Decide(
        IReadOnlyList<TrainingRun> runs, bool hasModel, DateTimeOffset? basis, IReadOnlyList<TrainingCandidate> labels,
        TrainingAutoAttempt? attempt = null, double intervalHours = 24, IReadOnlyList<string>? basisClasses = null) =>
        AutoRetrainPlanner.Decide(
            new AutoRetrainInput(runs, hasModel, basis?.ToString("O", CultureInfo.InvariantCulture), labels, new TrainingScope(Rules, ["OK", "NG", "dent"]), attempt, basisClasses),
            TimeSpan.FromHours(intervalHours), Now);

    [Fact]
    public void FirstModel_StartsWhenTwoClassesReachTheThreshold()
    {
        var some = new[] { Label("OK", Now, 1), Label("OK", Now, 2), Label("NG", Now, 3) };

        var notYet = Decide([], hasModel: false, basis: null, some);
        var ready = Decide([], hasModel: false, basis: null, [.. some, Label("ng", Now, 4)]); // 대소문자 무시

        Assert.Equal((false, AutoRetrainWhy.FirstBuildNotReady, 1, 2), (notYet.Start, notYet.Why, notYet.NewLabels, notYet.Threshold));
        Assert.Equal((true, AutoRetrainWhy.FirstBuild, 4), (ready.Start, ready.Why, ready.NewLabels));
    }

    [Fact]
    public void Retrain_CountsOnlyLabelsAfterTheDataTheLastCompletedRunLearned()
    {
        var basis = Now.AddDays(-3);
        var labels = new[]
        {
            Label("OK", basis.AddHours(-1), 1), // 배운 데이터에 이미 있었다
            Label("OK", basis.AddHours(1), 2), Label("NG", basis.AddHours(2), 3),
        };

        var two = Decide([Run(TrainingStates.Completed, basis)], hasModel: true, basis, labels);
        var three = Decide([Run(TrainingStates.Completed, basis)], hasModel: true, basis, [.. labels, Label("NG", basis.AddHours(3), 4)]);

        Assert.Equal((false, AutoRetrainWhy.NotEnoughLabels, 2, 3), (two.Start, two.Why, two.NewLabels, two.Threshold));
        Assert.Equal((true, AutoRetrainWhy.NewLabels, 3), (three.Start, three.Why, three.NewLabels));
    }

    [Fact]
    public void AClassTheModelNeverLearned_StartsRetrainingWithoutWaitingForNewLabels_ButKeepsTheInterval()
    {
        var basis = Now.AddDays(-3);
        // 라벨은 모두 배운 데이터보다 먼저 붙었다 — «새 라벨» 로는 0 장이다.
        var labels = new[] { Label("OK", basis.AddDays(-1), 1), Label("NG", basis.AddDays(-1), 2), Label("dent", basis.AddDays(-1), 3), Label("dent", basis.AddDays(-1), 4) };

        var starts = Decide([Run(TrainingStates.Completed, basis)], true, basis, labels, basisClasses: ["ok", "NG"]);
        var known = Decide([Run(TrainingStates.Completed, basis)], true, basis, labels, basisClasses: ["OK", "NG", "dent"]);
        var tooSoon = Decide([Run(TrainingStates.Completed, Now.AddHours(-1))], true, basis, labels, basisClasses: ["OK", "NG"]);

        Assert.Equal((true, AutoRetrainWhy.NewClass, 2, 2), (starts.Start, starts.Why, starts.NewLabels, starts.Threshold));
        Assert.Equal(["dent"], starts.NewClasses);
        Assert.Equal((false, AutoRetrainWhy.NotEnoughLabels), (known.Start, known.Why));
        Assert.Equal((false, AutoRetrainWhy.Interval), (tooSoon.Start, tooSoon.Why));
    }

    [Fact]
    public void ARunUnderWay_OrOneStartedWithinTheInterval_Waits_FailedOnesIncluded()
    {
        var basis = Now.AddDays(-3);
        var labels = Enumerable.Range(0, 5).Select(i => Label("NG", basis.AddHours(i + 1), i)).ToArray();

        var running = Decide([Run(TrainingStates.Running, Now.AddDays(-2))], true, basis, labels);
        var failedRecently = Decide([Run(TrainingStates.Completed, basis), Run(TrainingStates.Failed, Now.AddHours(-5))], true, basis, labels);
        var attemptRecently = Decide([Run(TrainingStates.Completed, basis)], true, basis, labels,
            new TrainingAutoAttempt { At = Now.AddHours(-1).ToString("O"), Outcome = "failed", Detail = "학습기에 닿지 못함" });

        Assert.Equal((false, AutoRetrainWhy.InFlight), (running.Start, running.Why));
        Assert.Equal((false, AutoRetrainWhy.Interval, Now.AddHours(19)), (failedRecently.Start, failedRecently.Why, failedRecently.NextEligibleAt));
        Assert.Equal((false, AutoRetrainWhy.Interval), (attemptRecently.Start, attemptRecently.Why));
    }

    [Fact]
    public void ACancelledRun_HoldsTheIntervalFromWhenItWasCancelled()
    {
        var basis = Now.AddDays(-3);
        var labels = Enumerable.Range(0, 5).Select(i => Label("NG", basis.AddHours(i + 1), i)).ToArray();
        // 이틀 전에 시작해 한 시간 전에 사람이 멈췄다 — 시작 시각으로 세면 지금 바로 다시 시작한다.
        var cancelled = Run(TrainingStates.Cancelled, Now.AddDays(-2)) with { CancelRequestedAt = Now.AddHours(-1).ToString("O") };

        var plan = Decide([Run(TrainingStates.Completed, basis), cancelled], true, basis, labels);

        Assert.Equal((false, AutoRetrainWhy.Interval, Now.AddHours(23)), (plan.Start, plan.Why, plan.NextEligibleAt));
    }

    [Fact]
    public void AFailedRun_IsNotTheBasis_ItsDataWasNotLearned()
    {
        // 실패한 학습(오래전)이 더 최근이어도 새 라벨은 마지막 «완료» 의 데이터 뒤로 센다 — 호출자가 basis 를 그렇게 준다.
        var completedBasis = Now.AddDays(-10);
        var labels = Enumerable.Range(0, 3).Select(i => Label("OK", Now.AddDays(-5).AddHours(i), i)).ToArray();

        var plan = Decide([Run(TrainingStates.Completed, completedBasis), Run(TrainingStates.Failed, Now.AddDays(-4))], true, completedBasis, labels);

        Assert.Equal((true, 3), (plan.Start, plan.NewLabels));
    }

    [Fact]
    public void WhenTheModelsTrainingDataIsUnknown_ItDoesNotCountAsZero_ItSaysSo()
    {
        var plan = Decide([], hasModel: true, basis: null, [Label("OK", Now, 1)]);

        Assert.Equal((false, AutoRetrainWhy.BasisUnknown, (int?)null), (plan.Start, plan.Why, plan.NewLabels));
    }

    // ── 엔진 경로 ────────────────────────────────────────────────────────

    private static readonly byte[] Jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01];

    private static PinFactory WithLowThresholds()
    {
        var factory = new PinFactory();
        factory.SeedScenario(new Scenario
        {
            ScenarioId = "auto-demo",
            Name = "데모 검사",
            Criteria = "결함이 보이면 NG, 깨끗하면 OK.",
            Trust = new ScenarioTrust { Training = new ScenarioTraining { MinPerClass = 1, OkRatioCap = 3, RebuildMinNewLabels = 2 } },
        });
        return factory;
    }

    private static async Task LabelOneAsync(HttpClient client, string label)
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Jpeg);
        file.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent("auto-demo"), "scenario_id");
        var json = await (await client.PostAsync("/api/u-vision/inspect", form)).Content.ReadFromJsonAsync<JsonElement>();
        var today = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        (await client.PutAsJsonAsync("/api/u-vision/results/label", new LabelInput
        { ScenarioId = "auto-demo", Date = today, ImageId = json.GetProperty("image_id").GetString()!, Label = label })).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task TheCheck_StartsTheFirstModel_RegistersIt_ThenRetrainsOnNewLabels_WithoutPromoting()
    {
        using var factory = WithLowThresholds();
        var app = factory.WithWebHostBuilder(b => b
            .UseSetting("UVision:Training:Provider", "mock")
            .UseSetting("UVision:Training:AutoRetrainMinIntervalHours", "0"));
        var client = app.CreateClient();
        var check = app.Services.GetRequiredService<AutoRetrainService>();
        await LabelOneAsync(client, "OK");
        await LabelOneAsync(client, "NG");

        var before = await (await client.GetAsync("/api/u-vision/scenarios/auto-demo/training")).Content.ReadFromJsonAsync<JsonElement>();
        await check.CheckOnceAsync(CancellationToken.None); // 첫 모델 — 콘솔 요청 없이
        await check.CheckOnceAsync(CancellationToken.None); // 끝난 것을 당겨 와 후보로 올린다

        Assert.Equal((true, "first_build"), (before.GetProperty("auto").GetProperty("start").GetBoolean(), before.GetProperty("auto").GetProperty("why").GetString()));
        var first = await (await client.GetAsync("/api/u-vision/scenarios/auto-demo/training")).Content.ReadFromJsonAsync<JsonElement>();
        var run = Assert.Single(first.GetProperty("runs").EnumerateArray());
        Assert.Equal("completed", run.GetProperty("state").GetString());
        Assert.Equal("first_build", run.GetProperty("auto").GetProperty("why").GetString());
        Assert.Equal("started", first.GetProperty("auto").GetProperty("last_attempt").GetProperty("outcome").GetString());
        Assert.Equal("not_enough_labels", first.GetProperty("auto").GetProperty("why").GetString());
        var models = await (await client.GetAsync("/api/u-vision/scenarios/auto-demo/models")).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Single(models.GetProperty("versions").EnumerateArray());
        Assert.Equal(JsonValueKind.Null, models.GetProperty("active_version").ValueKind); // 승격은 사람

        // 새 라벨이 기준(2)에 닿으면 다시 — 기준 전에는 시작하지 않는다.
        await LabelOneAsync(client, "NG");
        await check.CheckOnceAsync(CancellationToken.None);
        Assert.Single((await client.GetFromJsonAsync<JsonElement>("/api/u-vision/scenarios/auto-demo/training")).GetProperty("runs").EnumerateArray());
        await LabelOneAsync(client, "OK");
        await check.CheckOnceAsync(CancellationToken.None);

        var second = await client.GetFromJsonAsync<JsonElement>("/api/u-vision/scenarios/auto-demo/training");
        var latest = second.GetProperty("runs").EnumerateArray().First();
        Assert.Equal(2, second.GetProperty("runs").GetArrayLength());
        Assert.Equal(("new_labels", 2, 2), (latest.GetProperty("auto").GetProperty("why").GetString(),
            latest.GetProperty("auto").GetProperty("new_labels").GetInt32(), latest.GetProperty("auto").GetProperty("threshold").GetInt32()));
    }

    private sealed class RefusingTrainer : IModelTrainer
    {
        public Task CancelAsync(string jobId, CancellationToken ct = default) => throw new NotSupportedException();
        public int Starts { get; private set; }
        public string Name => "scripted";
        public bool IsEnabled => true;
        public Task<StagedData> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StagedData("datasets/" + folderName, null));
        public Task ReleaseAsync(string uploadId, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default)
        {
            Starts++;
            throw new HttpRequestException("connection refused");
        }
        public Task<TrainingProgress> GetAsync(string jobId, CancellationToken cancellationToken = default) => throw new InvalidOperationException();
    }

    [Fact]
    public async Task AFailedStart_LeavesNoRunAndNoDataset_IsRecorded_AndWaitsTheInterval()
    {
        using var factory = WithLowThresholds();
        var trainer = new RefusingTrainer();
        var app = factory.WithWebHostBuilder(b => b
            .UseSetting("UVision:Training:Provider", "mock")
            .ConfigureTestServices(s => s.AddSingleton<IModelTrainer>(trainer)));
        var client = app.CreateClient();
        var check = app.Services.GetRequiredService<AutoRetrainService>();
        await LabelOneAsync(client, "OK");
        await LabelOneAsync(client, "NG");

        await check.CheckOnceAsync(CancellationToken.None);
        await check.CheckOnceAsync(CancellationToken.None); // 최소 간격(기본 24시간) 안 — 다시 해 보지 않는다

        Assert.Equal(1, trainer.Starts);
        var list = await client.GetFromJsonAsync<JsonElement>("/api/u-vision/scenarios/auto-demo/training");
        Assert.Empty(list.GetProperty("runs").EnumerateArray());
        var auto = list.GetProperty("auto");
        Assert.Equal(("interval", "failed"), (auto.GetProperty("why").GetString(), auto.GetProperty("last_attempt").GetProperty("outcome").GetString()));
        Assert.Contains("시작하지 못했다", auto.GetProperty("last_attempt").GetProperty("detail").GetString());
        var history = await client.GetFromJsonAsync<JsonElement>("/api/u-vision/scenarios/auto-demo/models/history");
        Assert.Equal("train_not_started", Assert.Single(history.GetProperty("events").EnumerateArray()).GetProperty("kind").GetString());
        // 그 시도가 만든 데이터셋은 남지 않는다 — 다음 시도마다 쌓이지 않게.
        var pin = factory.CreateClient();
        pin.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        var datasets = await pin.GetFromJsonAsync<JsonElement>("/api/u-vision/datasets/summary?scenario_id=auto-demo");
        Assert.Empty(datasets.GetProperty("datasets").EnumerateArray());
    }

    [Fact]
    public async Task WithAutoRetrainOff_TheCheckOnlyRegistersFinishedRuns_AndTheListSaysOff()
    {
        using var factory = WithLowThresholds();
        var app = factory.WithWebHostBuilder(b => b
            .UseSetting("UVision:Training:Provider", "mock")
            .UseSetting("UVision:Training:AutoRetrain", "false"));
        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        await LabelOneAsync(client, "OK");
        await LabelOneAsync(client, "NG");
        Assert.Equal(HttpStatusCode.Accepted, (await client.PostAsync("/api/u-vision/scenarios/auto-demo/training", null)).StatusCode);

        await app.Services.GetRequiredService<AutoRetrainService>().CheckOnceAsync(CancellationToken.None);

        // 콘솔이 목록을 읽기 전에 점검이 이미 후보를 올렸다.
        var models = await client.GetFromJsonAsync<JsonElement>("/api/u-vision/scenarios/auto-demo/models");
        Assert.Single(models.GetProperty("versions").EnumerateArray());
        var list = await client.GetFromJsonAsync<JsonElement>("/api/u-vision/scenarios/auto-demo/training");
        Assert.Single(list.GetProperty("runs").EnumerateArray());
        Assert.False(list.GetProperty("auto").GetProperty("enabled").GetBoolean());
        Assert.False(list.GetProperty("runs")[0].TryGetProperty("auto", out _)); // 사람이 시작한 학습
    }

    private sealed class RunningTrainer : IModelTrainer
    {
        public Task CancelAsync(string jobId, CancellationToken ct = default) => throw new NotSupportedException();
        public string Name => "scripted";
        public bool IsEnabled => true;
        public Task<StagedData> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StagedData("datasets/" + folderName, null));
        public Task ReleaseAsync(string uploadId, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default) => Task.FromResult("job-1");
        public Task<TrainingProgress> GetAsync(string jobId, CancellationToken cancellationToken = default) => Task.FromResult(new TrainingProgress(TrainingStates.Running));
    }

    [Fact]
    public async Task WhileARunIsUnderWay_TheListSaysInFlight_WithoutCountingLabels()
    {
        using var factory = WithLowThresholds();
        var app = factory.WithWebHostBuilder(b => b
            .UseSetting("UVision:Training:Provider", "mock")
            .ConfigureTestServices(s => s.AddSingleton<IModelTrainer>(new RunningTrainer())));
        var client = app.CreateClient();
        await LabelOneAsync(client, "OK");
        await LabelOneAsync(client, "NG");
        await app.Services.GetRequiredService<AutoRetrainService>().CheckOnceAsync(CancellationToken.None);

        var auto = (await client.GetFromJsonAsync<JsonElement>("/api/u-vision/scenarios/auto-demo/training")).GetProperty("auto");

        Assert.Equal(("in_flight", false), (auto.GetProperty("why").GetString(), auto.GetProperty("start").GetBoolean()));
        Assert.False(auto.TryGetProperty("new_labels", out _)); // 세지 않았다 — 0 으로 지어내지 않는다
        Assert.Equal(1, auto.GetProperty("threshold").GetInt32()); // 아직 판이 없다 — 첫 모델의 기준
    }
}
