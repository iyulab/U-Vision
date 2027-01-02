using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api;
using UVision.Api.Auth;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Label;
using UVision.Api.Services.Memory;
using UVision.Api.Services.Metrics;
using UVision.Api.Services.Scenarios;
using UVision.Api.Services.Vlm;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 시나리오에서 지운 클래스의 사람 라벨 — 사이드카는 그대로 두고(다시 선언하면 돌아온다), 읽는 곳 모두(메트릭 · 학습 선정 ·
/// export · 학습 준비 · 기억 동기화)가 같은 규칙으로 뺀 뒤 뺀 수를 드러낸다.
/// </summary>
public class RemovedClassLabelTests
{
    private const string Id = "parts";

    private sealed class Factory : UVisionApiFactory
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            base.ConfigureWebHost(builder);
            builder.UseSetting($"{UVisionOptions.SectionName}:Memory:Provider", "mock");
            builder.UseSetting($"{UVisionOptions.SectionName}:Memory:SyncIntervalSeconds", "3600");
            builder.ConfigureTestServices(s =>
            {
                s.AddSingleton(new AdminPinOptions { Pin = PinFactory.Pin });
                s.AddSingleton<IVlmProvider>(new FixedVlm());
            });
        }
    }

    private sealed class FixedVlm : IVlmProvider
    {
        public string Name => "fixed";

        public Task<InspectionResult> InspectAsync(
            ReadOnlyMemory<byte> image, ScenarioContext scenario, CancellationToken cancellationToken = default) =>
            Task.FromResult(new InspectionResult { Verdict = Verdict.OK, Findings = "", Confidence = 0.9, Class = "A" });
    }

    private static readonly string Today = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static Scenario Parts(params ScenarioClass[] classes) => new()
    {
        ScenarioId = Id, Name = "구분", Type = ScenarioVocabulary.Classification, Classes = [.. classes],
    };

    private static readonly ScenarioClass A = new() { Id = "A", Settleable = true };
    private static readonly ScenarioClass B = new() { Id = "B" };
    private static readonly ScenarioClass C = new() { Id = "C", MustCatch = true };

    private static MultipartFormDataContent Form(byte tail)
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, tail]);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent(Id), "scenario_id");
        return form;
    }

    /// <summary>A · B · C 로 판정하고 라벨을 단 뒤(A 둘 · B 둘 · C 셋) C 를 지운다 — 관리 화면과 같은 PUT 으로.</summary>
    private static async Task<(Factory Factory, HttpClient Client)> SeedAndRemoveCAsync()
    {
        var factory = new Factory();
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        Assert.Equal(HttpStatusCode.Created, (await client.PostAsJsonAsync("/api/u-vision/scenarios", Parts(A, B, C))).StatusCode);

        byte tail = 1;
        foreach (var label in new[] { "A", "A", "B", "B", "C", "C", "C" })
        {
            var r = await (await client.PostAsync("/api/u-vision/v2/inspect", Form(tail++))).Content.ReadFromJsonAsync<JsonElement>();
            var put = await client.PutAsJsonAsync("/api/u-vision/results/label", new LabelInput
            { ScenarioId = Id, Date = Today, ImageId = r.GetProperty("decision_id").GetString()!, Label = label });
            Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        }

        var removed = await client.PutAsJsonAsync($"/api/u-vision/scenarios/{Id}", Parts(A, B));
        Assert.Equal(HttpStatusCode.OK, removed.StatusCode);
        return (factory, client);
    }

    [Fact]
    public async Task Metrics_DoNotCountTheRemovedClassAsTruth_AndShowHowManyWereLeftOut()
    {
        var (factory, client) = await SeedAndRemoveCAsync();
        using var owned = factory;

        var m = await client.GetFromJsonAsync<JsonElement>($"/api/u-vision/metrics?scenario_id={Id}&date={Today}");

        Assert.Equal(4, m.GetProperty("labeled").GetInt32());
        Assert.Equal(3, m.GetProperty("labeled_undeclared").GetInt32());
        Assert.Equal(0, m.GetProperty("labeled_ng").GetInt32());   // C 는 must_catch 였지만 더는 선언이 아니다
        Assert.Equal(4, m.GetProperty("labeled_ok").GetInt32());
    }

    [Fact]
    public async Task Export_LeavesTheRemovedClassOut_AndRecordsTheCount()
    {
        var (factory, client) = await SeedAndRemoveCAsync();
        using var owned = factory;

        var post = await client.PostAsync($"/api/u-vision/datasets/export?scenario_id={Id}", null);
        Assert.Equal(HttpStatusCode.Created, post.StatusCode);
        var manifest = await post.Content.ReadFromJsonAsync<JsonElement>();

        Assert.DoesNotContain(manifest.GetProperty("classes").EnumerateArray(), c => c.GetProperty("class_dir").GetString() == "c");
        Assert.Equal(4, manifest.GetProperty("total").GetInt32());
        Assert.Equal(3, manifest.GetProperty("selection").GetProperty("dropped_undeclared").GetInt32());
    }

    [Fact]
    public async Task Readiness_CountsOnlyDeclaredClasses_AndShowsTheDropped()
    {
        var (factory, client) = await SeedAndRemoveCAsync();
        using var owned = factory;

        var r = await client.GetFromJsonAsync<JsonElement>($"/api/u-vision/datasets/readiness?scenario_id={Id}");

        Assert.Equal(["A", "B"], r.GetProperty("classes").EnumerateArray().Select(c => c.GetProperty("id").GetString()));
        Assert.Equal(3, r.GetProperty("dropped_undeclared").GetInt32());
    }

    [Fact]
    public async Task Readiness_PreviewsTheSelectionTheNextExportRecords()
    {
        var (factory, client) = await SeedAndRemoveCAsync();
        using var owned = factory;

        var preview = (await client.GetFromJsonAsync<JsonElement>($"/api/u-vision/datasets/readiness?scenario_id={Id}")).GetProperty("selection");
        var post = await client.PostAsync($"/api/u-vision/datasets/export?scenario_id={Id}", null);
        var recorded = (await post.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("selection");

        // 콘솔이 «만들기 전에» 보이는 선정이 만든 뒤 manifest 에 남는 선정과 같아야 미리보기가 거짓말하지 않는다.
        Assert.Equal(recorded.GetRawText(), preview.GetRawText());
        Assert.Equal(3, preview.GetProperty("dropped_undeclared").GetInt32());
    }

    [Fact]
    public async Task Readiness_CountsWhatTheExportWillHold_EvenWhenAPhotoIsGone()
    {
        var (factory, client) = await SeedAndRemoveCAsync();
        using var owned = factory;
        // 레코드는 있는데 사진이 없어진 판정 하나(파일 손상 · 사람이 지움) — 학습할 수 없는 건이다.
        // 선언된 클래스(A)의 사진이라야 학습 장수가 바뀐다 — 폴더의 첫 사진은 지운 클래스(C)의 것일 수 있다.
        var paths = factory.Services.GetRequiredService<StoragePaths>();
        var labeledA = (await factory.Services.GetRequiredService<ILabelStore>().ListAsync(Id, Today))
            .First(l => l.OperativeLabel == "A").ImageId;
        File.Delete(Directory.EnumerateFiles(paths.DateDir(Id, Today))
            .Single(f => Path.GetFileNameWithoutExtension(f) == labeledA && !f.EndsWith(".json", StringComparison.Ordinal)));

        var r = await client.GetFromJsonAsync<JsonElement>($"/api/u-vision/datasets/readiness?scenario_id={Id}");
        var post = await client.PostAsync($"/api/u-vision/datasets/export?scenario_id={Id}", null);
        var manifest = await post.Content.ReadFromJsonAsync<JsonElement>();

        // 미리보기의 «선정 N장» 은 만든 데이터셋의 장수와 같아야 한다.
        Assert.Equal(manifest.GetProperty("total").GetInt32(), r.GetProperty("classes").EnumerateArray().Sum(c => c.GetProperty("count").GetInt32()));
        Assert.Equal(3, manifest.GetProperty("total").GetInt32());
    }

    [Fact]
    public async Task MemorySync_RemembersOnlyDeclaredClasses()
    {
        var (factory, _) = await SeedAndRemoveCAsync();
        using var owned = factory;

        Assert.Equal(4, await factory.Services.GetRequiredService<CaseMemory>().SyncOnceAsync(CancellationToken.None));
    }

    [Fact]
    public void Metrics_CountTheRemovedClassLikeLabeled_OnlyWhenTheLabelJoinsAJudgment()
    {
        var effective = EffectiveScenario.Resolve(Parts(A, B), mlEnabled: false);
        var rows = new[] { Row("a"), Row("c") };
        var labels = new[] { Label("a", "A"), Label("c", "C"), Label("orphan", "C") };   // orphan 은 판정 행이 없다

        var s = MetricsAggregator.Summarize(
            Id, Today, rows, labels, new AuthorityOptions(), effective.NgLabelRule, isDeclared: effective.Declares);

        Assert.Equal(1, s.Labeled);
        Assert.Equal(1, s.LabeledUndeclared);
    }

    [Fact]
    public void Metrics_CountCorrectionsKeptForLearning_ApartFromUnlabeledPhotos()
    {
        var rows = new[] { Row("a"), Row("b"), Row("c") };
        var fixedOnTheLine = Label("b", "A") with
        {
            History = [new LabelEvent { Label = "A", By = "tablet", At = Today + "T13:00:00.0000000Z", Mode = LabelMode.Label, Stream = LabelStream.Learn }],
        };

        var s = MetricsAggregator.Summarize(Id, Today, rows, [Label("a", "A"), fixedOnTheLine], new AuthorityOptions());

        Assert.Equal(1, s.Labeled);            // 측정에는 그대로 들지 않는다
        Assert.Equal(1, s.LabeledLearning);
        Assert.Null(MetricsAggregator.Summarize(Id, Today, rows, [Label("a", "A")], new AuthorityOptions()).LabeledLearning);
    }

    private static MetricsRow Row(string imageId) => new()
    {
        ImageId = imageId, Timestamp = Today + "T12:00:00.0000000Z", Verdict = Verdict.OK, VlmConfidence = 0.9,
        MlDegraded = false, VlmOnly = true, Class = "A",
    };

    private static StoredLabel Label(string imageId, string label) => new()
    {
        ImageId = imageId, Label = label, Timestamp = Today + "T13:00:00.0000000Z",
    };

    [Fact]
    public async Task RedeclaringTheClass_BringsItsLabelsBack()
    {
        var (factory, client) = await SeedAndRemoveCAsync();
        using var owned = factory;
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync($"/api/u-vision/scenarios/{Id}", Parts(A, B, C))).StatusCode);

        var m = await client.GetFromJsonAsync<JsonElement>($"/api/u-vision/metrics?scenario_id={Id}&date={Today}");

        Assert.Equal(7, m.GetProperty("labeled").GetInt32());
        Assert.False(m.TryGetProperty("labeled_undeclared", out _));   // 뺀 것이 없으면 칸이 없다(byte 보존)
        Assert.Equal(3, m.GetProperty("labeled_ng").GetInt32());
    }
}
