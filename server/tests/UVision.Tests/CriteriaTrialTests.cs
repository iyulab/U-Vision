using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Scenarios;
using UVision.Api.Services.Vlm;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 판정 기준 글을 쓰기 전에 시험한다 — 답이 있는 사진에 두 글로 새로 묻고, 무작위로 떼어 둔 시험지로만 좋고 나쁨을 말하며, 판정 기록은 건드리지 않는다.
/// </summary>
public class CriteriaTrialTests
{
    private const string Id = "criteria-demo";
    private const string Old = "보이는 대로 OK.";
    private const string New = "결함이 보이면 NG.";
    private const string Base = $"/api/u-vision/scenarios/{Id}";
    private static string Today => DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    // ---- 판결(순수)

    private static CriteriaTrial Trial(int number, params CriteriaTrialItem[] items) => new()
    {
        Number = number, Current = Old, Proposed = New, State = CriteriaTrialStates.Running, StartedAt = "", Planned = items.Length, Items = items,
    };

    private static CriteriaTrialItem Item(int i, string truth, string? current, string? proposed, bool exam = true) =>
        new() { Date = "2026-12-01", ImageId = $"p{i}", Truth = truth, Current = current, Proposed = proposed, Exam = exam };

    private static readonly HashSet<string> Unseen = [];
    private static CriteriaTrial Judge(CriteriaTrial trial, IReadOnlySet<string>? seen = null) =>
        CriteriaTrialJudge.Judge(trial, ["NG"], seen ?? Unseen, minPhotos: 4, margin: 0.02);

    [Fact]
    public void Corrections_DoNotCountTowardsTheVerdict()
    {
        // 사람이 고친 사진은 지금 글이 틀린 것만 모였다 — 아무리 많아도 새 글이 낫다는 증거가 아니다.
        var trial = Judge(Trial(1, [.. Enumerable.Range(0, 20).Select(i => Item(i, "NG", "OK", "NG", exam: false)), Item(90, "NG", "NG", "NG")]));

        Assert.Equal(CriteriaTrialStates.TooFew, trial.Verdict);
        Assert.Null(trial.Rules);
    }

    [Fact]
    public void WithoutAPhotoOfWhatMustBeCaught_NothingIsSaid()
    {
        var trial = Judge(Trial(1, [.. Enumerable.Range(0, 8).Select(i => Item(i, "OK", "NG", "OK"))]));

        Assert.Equal(CriteriaTrialStates.TooFew, trial.Verdict);
        Assert.Equal(["NG"], trial.MissingClasses!);
    }

    [Fact]
    public void FromTheFourthTrial_NewExamPhotosAreNeeded()
    {
        CriteriaTrialItem[] items = [Item(0, "NG", "OK", "NG"), Item(1, "NG", "OK", "NG"), Item(2, "OK", "OK", "OK"), Item(3, "OK", "OK", "OK"), Item(4, "OK", "OK", "OK")];
        HashSet<string> seen = ["2026-12-01/p0", "2026-12-01/p1", "2026-12-01/p2"];

        Assert.Equal(CriteriaTrialStates.Passed, Judge(Trial(3, items), seen).Verdict);
        var fourth = Judge(Trial(4, items), seen);
        Assert.Equal((CriteriaTrialStates.Repeated, 2), (fourth.Verdict, fourth.PhotosShort));
        Assert.Equal(CriteriaTrialStates.Passed, Judge(Trial(4, items)).Verdict);
    }

    [Fact]
    public void AnAbstention_IsWrong_ButNotAMiss()
    {
        var trial = Judge(Trial(1, Item(0, "NG", "NG", null), Item(1, "NG", "NG", "OK"), Item(2, "OK", "OK", "OK"), Item(3, "OK", "NG", "OK")));

        Assert.Equal(CriteriaTrialStates.NotPassed, trial.Verdict);
        var sum = CriteriaTrialJudge.Summarize(trial, ["NG"])!;
        Assert.Equal((4, 1, 2, 0, 1), (sum.Photos, sum.CurrentWrong, sum.ProposedWrong, sum.CurrentMissed, sum.ProposedMissed));
    }

    // ---- 엔진

    /// <summary>글에 «NG» 가 있으면 사진을 읽어 답하고, 없으면 늘 OK — 끝 바이트 1 이 결함이다.</summary>
    private sealed class ReadingVlm : IVlmProvider
    {
        public string Name => "reading";
        public volatile bool Down;
        public volatile TaskCompletionSource? Hold;
        public ConcurrentQueue<string> Asked { get; } = new();

        public async Task<InspectionResult> InspectAsync(ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken cancellationToken = default)
        {
            Asked.Enqueue(scenario.Criteria);
            if (Hold is { } hold) await hold.Task.WaitAsync(cancellationToken);
            if (Down) throw new HttpRequestException("connection refused");
            var defect = image.Span[^1] == 1 && scenario.Criteria.Contains("NG", StringComparison.Ordinal);
            return new() { Verdict = defect ? Verdict.NG : Verdict.OK, Confidence = 0.9, Findings = "" };
        }
    }

    private sealed class Rig : IDisposable
    {
        private readonly PinFactory _factory = new();
        private readonly WebApplicationFactory<Program> _app;
        public ReadingVlm Vlm { get; } = new();
        public HttpClient Client { get; }
        public string DataPath => _factory.DataPath;

        public Rig(string? type = null)
        {
            _factory.SeedScenario(new Scenario { ScenarioId = Id, Name = "글 시험", Criteria = Old, Type = type });
            _app = _factory.WithWebHostBuilder(b => b
                .UseSetting("UVision:Training:DuelMinPhotos", "4")
                .ConfigureTestServices(s => s.AddSingleton<IVlmProvider>(Vlm)));
            Client = _app.CreateClient();
            Client.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        }

        public async Task PhotoAsync(bool defect, bool exam = true)
        {
            var file = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 0, 0, (byte)(defect ? 1 : 0)]);
            file.Headers.ContentType = new("image/jpeg");
            using var form = new MultipartFormDataContent { { file, "image", "a.jpg" }, { new StringContent(Id), "scenario_id" } };
            var body = await (await Client.PostAsync("/api/u-vision/inspect", form)).Content.ReadFromJsonAsync<JsonElement>();
            await _app.Services.GetRequiredService<ILabelStore>().AppendLabelAsync(
                Id, Today, body.GetProperty("image_id").GetString()!, defect ? "NG" : "OK", "tester", exam: exam);
        }

        public Task<HttpResponseMessage> StartAsync(string criteria = New) =>
            Client.PostAsJsonAsync($"{Base}/criteria/trial", new CriteriaTrialInput { Criteria = criteria });

        public async Task<CriteriaStatus> StatusAsync() => (await Client.GetFromJsonAsync<CriteriaStatus>($"{Base}/criteria"))!;

        public async Task<CriteriaStatus> SettledAsync()
        {
            for (var i = 0; i < 200; i++)
            {
                var status = await StatusAsync();
                if (status.Trial is { State: not CriteriaTrialStates.Running }) return status;
                await Task.Delay(25);
            }
            throw new TimeoutException("시험이 끝나지 않았다");
        }

        public async Task SaveAsync(string criteria) =>
            (await Client.PutAsJsonAsync(Base, new ScenarioInput { Name = "글 시험", Criteria = criteria })).EnsureSuccessStatusCode();

        public void Dispose() { _app.Dispose(); _factory.Dispose(); }
    }

    [Fact]
    public async Task ATrial_AsksBothTexts_AndLeavesTheInspectionRecordAlone()
    {
        using var rig = new Rig();
        for (var i = 0; i < 6; i++) await rig.PhotoAsync(defect: i < 2);
        await rig.PhotoAsync(defect: true, exam: false);
        var before = await rig.Client.GetStringAsync("/api/u-vision/metrics?scenario_id=" + Id);
        rig.Vlm.Asked.Clear();

        var ready = await rig.StatusAsync();
        Assert.Equal((6, 6, 4), (ready.Photos, ready.ExamPhotos, ready.PhotosNeeded)); // 시험지가 충분하면 그것만
        Assert.Equal(HttpStatusCode.Accepted, (await rig.StartAsync()).StatusCode);
        var done = await rig.SettledAsync();

        Assert.Equal((CriteriaTrialStates.Done, CriteriaTrialStates.Passed), (done.Trial!.State, done.Trial.Verdict));
        Assert.Equal((6, 2, 0, 2, 0), (done.TrialSummary!.Photos, done.TrialSummary.CurrentWrong, done.TrialSummary.ProposedWrong, done.TrialSummary.CurrentMissed, done.TrialSummary.ProposedMissed));
        Assert.Equal((6, 6), (rig.Vlm.Asked.Count(c => c == Old), rig.Vlm.Asked.Count(c => c == New)));
        Assert.Equal(before, await rig.Client.GetStringAsync("/api/u-vision/metrics?scenario_id=" + Id));
        var scenario = (await rig.Client.GetFromJsonAsync<List<Scenario>>("/api/u-vision/scenarios"))!.Single(s => s.ScenarioId == Id);
        Assert.Equal(Old, scenario.Criteria); // 시험은 글을 바꾸지 않는다
        Assert.Empty(done.Changes);
    }

    [Fact]
    public async Task EverySaveThatChangesTheText_IsKept_WithTheTrialThatComparedThem()
    {
        using var rig = new Rig();
        for (var i = 0; i < 5; i++) await rig.PhotoAsync(defect: i < 2);
        await rig.StartAsync();
        await rig.SettledAsync();

        await rig.SaveAsync(New);
        await rig.SaveAsync(New); // 바뀌지 않았다
        await rig.SaveAsync(Old); // 되돌린 것도 기록이다

        var changes = (await rig.StatusAsync()).Changes;
        Assert.Equal([(New, Old), (Old, New)], changes.Select(c => (c.From, c.To)));
        Assert.Null(changes[0].Trial);
        Assert.Equal((1, CriteriaTrialStates.Passed), (changes[1].Trial!.Number, changes[1].Trial!.Verdict));
    }

    [Fact]
    public async Task WhenTheModelStopsAnswering_TheAnswersSoFarStay_AndTheSameTrialGoesOn()
    {
        using var rig = new Rig();
        for (var i = 0; i < 8; i++) await rig.PhotoAsync(defect: i < 2);
        rig.Vlm.Down = true;
        await rig.StartAsync();
        var failed = await rig.SettledAsync();
        Assert.Equal((CriteriaTrialStates.Failed, 0, 8), (failed.Trial!.State, failed.Trial.Items.Count, failed.Trial.Planned));
        Assert.Null(failed.Trial.Verdict);

        rig.Vlm.Down = false;
        await rig.StartAsync();
        var done = await rig.SettledAsync();
        Assert.Equal((1, CriteriaTrialStates.Done, 8), (done.Trial!.Number, done.Trial.State, done.Trial.Items.Count));
        Assert.Null(done.Trial.Skipped);
    }

    [Fact]
    public async Task ARunningTrial_RefusesASecond_AndStops()
    {
        using var rig = new Rig();
        for (var i = 0; i < 5; i++) await rig.PhotoAsync(defect: i < 2);
        rig.Vlm.Hold = new(TaskCreationOptions.RunContinuationsAsynchronously);
        await rig.StartAsync();

        Assert.Equal(HttpStatusCode.Conflict, (await rig.StartAsync("다른 글 NG")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await rig.Client.PostAsync($"{Base}/criteria/trial/stop", null)).StatusCode);
        Assert.Equal(CriteriaTrialStates.Stopped, (await rig.StatusAsync()).Trial!.State);
        Assert.Equal(HttpStatusCode.Conflict, (await rig.Client.PostAsync($"{Base}/criteria/trial/stop", null)).StatusCode);

        rig.Vlm.Hold = null;
        await rig.StartAsync("다른 글 NG"); // 판결을 보지 못한 시험은 되풀이로 세지 않는다
        Assert.Equal((1, "다른 글 NG", CriteriaTrialStates.Done), ((await rig.SettledAsync()).Trial!.Number, (await rig.StatusAsync()).Trial!.Proposed, (await rig.StatusAsync()).Trial!.State));
    }

    [Fact]
    public async Task DeletingTheScenarioWhileItIsTried_LeavesNoFolderBehind()
    {
        using var rig = new Rig();
        for (var i = 0; i < 5; i++) await rig.PhotoAsync(defect: i < 2);
        var hold = rig.Vlm.Hold = new(TaskCreationOptions.RunContinuationsAsynchronously);
        rig.Vlm.Asked.Clear();
        await rig.StartAsync();
        while (rig.Vlm.Asked.IsEmpty) await Task.Delay(10);

        (await rig.Client.DeleteAsync(Base)).EnsureSuccessStatusCode();
        rig.Vlm.Hold = null;
        hold.SetResult();
        await Task.Delay(300);
        Assert.False(Directory.Exists(Path.Combine(rig.DataPath, Id)));
    }

    [Fact]
    public async Task ATrialCutOffByARestart_ReadsAsStopped()
    {
        using var rig = new Rig();
        var dir = Path.Combine(rig.DataPath, Id, "criteria", "trials");
        Directory.CreateDirectory(dir);
        await File.WriteAllTextAsync(Path.Combine(dir, "0001.json"), JsonSerializer.Serialize(Trial(1)));

        Assert.Equal(CriteriaTrialStates.Stopped, (await rig.StatusAsync()).Trial!.State);
    }

    [Fact]
    public async Task WhatCannotBeTried_IsRefusedWithTheReason()
    {
        using var rig = new Rig();
        Assert.Equal(HttpStatusCode.BadRequest, (await rig.StartAsync()).StatusCode); // 답이 있는 사진이 없다
        await rig.PhotoAsync(defect: true);
        Assert.Equal(HttpStatusCode.BadRequest, (await rig.StartAsync(" " + Old + " ")).StatusCode); // 같은 글
        Assert.Equal(HttpStatusCode.NotFound, (await rig.Client.GetAsync("/api/u-vision/scenarios/none/criteria")).StatusCode);
        rig.Client.DefaultRequestHeaders.Remove("X-Admin-Pin");
        Assert.Equal(HttpStatusCode.Unauthorized, (await rig.StartAsync()).StatusCode);

        using var verification = new Rig("verification");
        Assert.NotNull((await verification.StatusAsync()).Unavailable);
        Assert.Equal(HttpStatusCode.BadRequest, (await verification.StartAsync()).StatusCode);
    }
}
