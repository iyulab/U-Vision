using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Inspection;
using UVision.Api.Services.Label;
using UVision.Api.Services.Questions;
using UVision.Api.Services.Training;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>같은 물건을 찍은 사진들의 묶음(<c>group_id</c>) — 촬영부터 라벨 · 데이터셋 · 겨루기까지. 답하는 모델은 대역이다.</summary>
public class PhotoGroupTests
{
    private const string Id = "grouped";
    private static string Today => DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static readonly string Exam = Key(held: true);
    private static readonly string Learn = Key(held: false);

    private static string Key(bool held, int skip = 0) =>
        Enumerable.Range(0, 1000).Select(i => $"part-{i}").Where(k => ExamPhotos.Holds(Id, k, 0.2) == held).Skip(skip).First();

    private sealed class Rig : IDisposable
    {
        private readonly PinFactory _factory = new();
        private readonly WebApplicationFactory<Program> _app;
        public ModelDuelTests.ScriptedPredictor Predictor { get; } = new()
        {
            Answer = (version, defect) => !defect ? "ok" : version == "v2" ? "scratch" : "ok",
        };
        public HttpClient Client { get; }
        public ILabelStore Labels => _app.Services.GetRequiredService<ILabelStore>();
        public IModelRegistry Models => _app.Services.GetRequiredService<IModelRegistry>();
        public string DataPath => _factory.DataPath;

        public Rig(string trainer = "mock")
        {
            _factory.SeedScenario(new Scenario
            {
                ScenarioId = Id, Name = "묶음 검사",
                Classes = [new() { Id = "OK", Settleable = true }, new() { Id = "scratch", MustCatch = true }, new() { Id = "dent", MustCatch = true }],
            });
            _app = _factory.WithWebHostBuilder(b => b
                .UseSetting("UVision:Training:Provider", trainer)
                .UseSetting("UVision:Training:AutoRetrain", "false")
                .UseSetting("UVision:Questions:ExamShare", "0.2")
                .UseSetting("UVision:Training:DuelMinPhotos", "4")
                .ConfigureTestServices(s => s.AddSingleton<IVersionPredictor>(Predictor)));
            Client = _app.CreateClient();
            Client.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        }

        public async Task<HttpResponseMessage> SendAsync(string? group, bool defect = false, string? key = null)
        {
            var file = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 0, 0, (byte)(defect ? 1 : 0)]);
            file.Headers.ContentType = new("image/jpeg");
            var form = new MultipartFormDataContent { { file, "image", "a.jpg" }, { new StringContent(Id), "scenario_id" } };
            if (group is not null) form.Add(new StringContent(group), "group_id");
            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/u-vision/v2/inspect") { Content = form };
            if (key is not null) request.Headers.Add(InspectionReplays.KeyHeader, key);
            return await Client.SendAsync(request);
        }

        public async Task<string> PhotoAsync(string? group, string label, bool? sawPrediction = null)
        {
            var body = await (await SendAsync(group, label != "OK")).Content.ReadFromJsonAsync<JsonElement>();
            var id = body.GetProperty("decision_id").GetString()!;
            (await Client.PutAsJsonAsync("/api/u-vision/results/label", new LabelInput
            { ScenarioId = Id, Date = Today, ImageId = id, Label = label, SawPrediction = sawPrediction })).EnsureSuccessStatusCode();
            return id;
        }

        public Task CheckAsync() => _app.Services.GetRequiredService<AutoRetrainService>().CheckOnceAsync(CancellationToken.None);

        public async Task UseThresholdAsync(int perClass)
        {
            var scenario = (await _app.Services.GetRequiredService<IScenarioStore>().GetAsync(Id))!;
            _factory.SeedScenario(scenario with { Trust = new() { Training = ScenarioTraining.Default with { MinPerClass = perClass } } });
        }

        public async Task<bool> IsExamAsync(string id) => (await Labels.ReadAsync(Id, Today, id))!.IsExam;
        public void Dispose() { _app.Dispose(); _factory.Dispose(); }
    }

    private static async Task<HttpResponseMessage> UploadReferenceAsync(Rig rig, byte last)
    {
        var file = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 0, 0, last]);
        file.Headers.ContentType = new("image/jpeg");
        return await rig.Client.PostAsync($"/api/u-vision/scenarios/{Id}/references",
            new MultipartFormDataContent { { file, "image", "a.jpg" }, { new StringContent("ok"), "label" } });
    }

    [Fact]
    public async Task AnExamPhoto_CannotBecomeAReference_EvenBeforeItIsAnswered()
    {
        using var rig = new Rig();
        await rig.SendAsync(Learn, defect: true);
        Assert.Equal(HttpStatusCode.Created, (await UploadReferenceAsync(rig, 1)).StatusCode);

        var body = await (await rig.SendAsync(Exam)).Content.ReadFromJsonAsync<JsonElement>();
        var refused = await UploadReferenceAsync(rig, 0);
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Equal($"{Today}/{body.GetProperty("decision_id").GetString()}",
            (await refused.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("exam_photo").GetString());
        // 찍은 적 없는 사진은 그대로 받는다.
        Assert.Equal(HttpStatusCode.Created, (await UploadReferenceAsync(rig, 9)).StatusCode);
    }

    [Fact]
    public async Task APhotoWithoutAGroup_IsRefusedOnlyWhileItCanStillBecomeAnExamPhoto()
    {
        using var rig = new Rig();
        string id;
        do id = (await (await rig.SendAsync(null)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("decision_id").GetString()!;
        while (!ExamPhotos.Holds(Id, id, 0.2));
        Assert.Equal(HttpStatusCode.Conflict, (await UploadReferenceAsync(rig, 0)).StatusCode);

        await rig.Labels.AppendLabelAsync(Id, Today, id, "OK", "", TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.Created, (await UploadReferenceAsync(rig, 0)).StatusCode);
    }

    [Fact]
    public async Task TheLabelResponse_SaysWhetherThePhotoIsAnExamPhoto()
    {
        using var rig = new Rig();
        foreach (var (group, exam) in new[] { (Exam, true), (Learn, false) })
        {
            var id = (await (await rig.SendAsync(group)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("decision_id").GetString()!;
            var saved = await (await rig.Client.PutAsJsonAsync("/api/u-vision/results/label", new LabelInput
            { ScenarioId = Id, Date = Today, ImageId = id, Label = "OK" })).Content.ReadFromJsonAsync<LabelSaved>();
            Assert.Equal(exam, saved!.Exam);
        }
    }

    [Fact]
    public async Task TheKey_IsEchoed_AndKept_AndBadOnesAreRefused()
    {
        using var rig = new Rig();

        var body = await (await rig.SendAsync("tray-7_A")).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("tray-7_A", body.GetProperty("group_id").GetString());
        var stored = File.ReadAllText(Path.Combine(rig.DataPath, Id, Today, body.GetProperty("decision_id").GetString() + ".json"));
        Assert.Equal("tray-7_A", JsonDocument.Parse(stored).RootElement.GetProperty("group_id").GetString());

        foreach (var none in new[] { null, "" })
            Assert.False((await (await rig.SendAsync(none)).Content.ReadFromJsonAsync<JsonElement>()).TryGetProperty("group_id", out _));
        Assert.Equal(HttpStatusCode.BadRequest, (await rig.SendAsync("a\nb")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await rig.SendAsync(new string('a', 129))).StatusCode);
    }

    [Fact]
    public async Task ARetryUnderAnotherGroup_IsNotTheSameRequest()
    {
        using var rig = new Rig();
        var first = await (await rig.SendAsync("a", key: "k-1")).Content.ReadAsStringAsync();

        Assert.Equal(first, await (await rig.SendAsync("a", key: "k-1")).Content.ReadAsStringAsync());
        Assert.False((await rig.SendAsync("b", key: "k-1")).IsSuccessStatusCode);
    }

    [Fact]
    public async Task AnAnswerForAnExamGroup_BecomesAnExamPhoto_NotAMeasurement()
    {
        using var rig = new Rig();

        var held = await rig.PhotoAsync(Exam, "OK", sawPrediction: true);
        Assert.True(await rig.IsExamAsync(held));
        var last = (await rig.Labels.ReadAsync(Id, Today, held))!.History![^1];
        Assert.Equal((true, true, null), (last.Exam, last.SawPrediction, last.Stream));
        Assert.False(await rig.IsExamAsync(await rig.PhotoAsync(Learn, "OK")));
        Assert.False(await rig.IsExamAsync(await rig.PhotoAsync(null, "OK"))); // 열쇠가 없으면 지금처럼 학습에 쓴다
    }

    [Fact]
    public async Task WithoutATrainer_PhotosAreStillHeldBack_ForCriteriaTrialsAndTheFirstDuel()
    {
        using var rig = new Rig(trainer: "none");

        Assert.True(await rig.IsExamAsync(await rig.PhotoAsync(Exam, "OK")));
    }

    [Fact]
    public async Task TheDuel_ComparesOnlyClassesTheServingVersionLearned()
    {
        using var rig = new Rig();
        await rig.Models.RegisterAsync(Id, new ModelRegistration { ModelName = "m", Classes = ["OK", "scratch"] });
        await rig.Models.PromoteAsync(Id, "v1", "tester");
        await rig.Models.RegisterAsync(Id, new ModelRegistration { ModelName = "m", Classes = ["OK", "scratch", "dent"] });

        await rig.PhotoAsync(Exam, "OK", sawPrediction: true);
        await rig.PhotoAsync(Exam, "OK", sawPrediction: false);
        await rig.PhotoAsync(Key(true, 1), "scratch");
        await rig.PhotoAsync(Key(true, 2), "scratch");
        await rig.PhotoAsync(Key(true, 3), "dent"); // 쓰는 판이 배운 적 없다 — 견줄 상대가 없다

        // 놓치면 안 되는 dent 도 기다리게 하지 않는다.
        using var status = await rig.Client.GetAsync($"/api/u-vision/scenarios/{Id}/models/duel");
        Assert.Equal("ready", (await status.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("state").GetString());
        await rig.CheckAsync();

        var duel = (await rig.Client.GetFromJsonAsync<JsonElement>($"/api/u-vision/scenarios/{Id}/models/duel")).GetProperty("duel");
        Assert.Equal((4, 1, 1, 0, 2), (duel.GetProperty("photos").GetInt32(), duel.GetProperty("untaught").GetInt32(),
            duel.GetProperty("saw_prediction").GetInt32(), duel.GetProperty("candidate_wrong").GetInt32(), duel.GetProperty("champion_wrong").GetInt32()));
        Assert.DoesNotContain(duel.GetProperty("rules").EnumerateArray(), r => r.TryGetProperty("class", out var c) && c.GetString() == "dent");
        Assert.All(duel.GetProperty("items").EnumerateArray(), i => Assert.True(i.TryGetProperty("group_id", out _)));
    }

    [Fact]
    public void PhotosOfOnePart_AreOnePieceOfEvidence()
    {
        // 40장 — 4장이 엇갈린다. 따로 찍은 40개와, 네 장씩 찍은 10개는 같은 비율이라도 확실한 정도가 다르다.
        List<DuelItem> Photos(int perPart) => [.. Enumerable.Range(0, 40).Select(i => new DuelItem
        {
            Date = "2026-12-01", ImageId = $"img{i}", GroupId = perPart == 1 ? null : $"part{i / perPart}",
            Truth = "OK", Champion = "OK", Candidate = i < 4 ? "NG" : "OK",
        })];
        double High(int perPart) => DuelJudge.Judge(Photos(perPart), [], 1, 0.02).Single(r => r.Rule == "error_margin").Value;

        Assert.True(High(4) > High(1), $"{High(4)} > {High(1)}");
    }

    [Fact]
    public async Task ADatasetThatLeavesAClassOut_NamesIt_AndTheVersionKnowsWhatItLearned()
    {
        using var rig = new Rig();
        for (var i = 0; i < 6; i++) await rig.PhotoAsync(null, i < 3 ? "OK" : "scratch");
        await rig.PhotoAsync(null, "dent");
        await rig.UseThresholdAsync(3);

        (await rig.Client.PostAsync($"/api/u-vision/scenarios/{Id}/training", null)).EnsureSuccessStatusCode();
        await rig.CheckAsync();

        var version = (await rig.Models.ListVersionsAsync(Id)).Single();
        Assert.Equal(["OK", "scratch"], version.Classes);
    }
}
