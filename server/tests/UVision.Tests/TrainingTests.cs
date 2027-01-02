using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Dataset;
using UVision.Api.Services.Mloop;
using UVision.Api.Services.Models;
using UVision.Api.Services.Training;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 전용 ML 학습의 호출 경계(관리자 «학습 시작») — 학습기(MLoop)는 대본대로 답하는 대역이다(fake HTTP handler · 대본 학습기).
/// 실 <c>mloop serve</c> 왕복이 아니다 — 그것은 실 서버로 따로 확인한다.
/// </summary>
public class TrainingTests
{
    // ── MloopModelTrainer: 요청 · 상태 접기 ───────────────────────────────

    private sealed class ScriptedHandler(Func<HttpRequestMessage, (HttpStatusCode, string)> script) : HttpMessageHandler
    {
        public List<(HttpMethod Method, string Uri, string? Body)> Requests { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add((request.Method, request.RequestUri!.PathAndQuery,
                request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken)));
            var (status, body) = script(request);
            return new HttpResponseMessage(status) { Content = new StringContent(body, System.Text.Encoding.UTF8, "application/json") };
        }
    }

    private static MloopModelTrainer Trainer(ScriptedHandler handler) =>
        new(MloopClient.Create("http://mloop.test", 30, "jwt-admin", handler));

    [Fact]
    public async Task Mloop_Start_SendsAFolderTrainRequest_WithoutPromotion_AndTheScenarioSlot()
    {
        var handler = new ScriptedHandler(_ => (HttpStatusCode.Accepted,
            """{"jobId":"job-1","modelName":"uv-pills","status":"Queued","message":"Training job created."}"""));

        var jobId = await Trainer(handler).StartAsync("uv-pills", "datasets/uv-pills-x");

        Assert.Equal("job-1", jobId);
        var (method, uri, body) = Assert.Single(handler.Requests);
        Assert.Equal(HttpMethod.Post, method);
        Assert.Equal("/train", uri);
        using var json = JsonDocument.Parse(body!);
        var root = json.RootElement;
        Assert.Equal("datasets/uv-pills-x", root.GetProperty("dataFile").GetString());
        Assert.Equal("image-classification", root.GetProperty("task").GetString());
        Assert.False(root.GetProperty("promote").GetBoolean());
        // 이미지 분류의 라벨은 열이 아니라 폴더 이름이다 — 라벨 열을 보내지 않는다(HoneAI 0.17.1+ 는 비운 라벨을 요청에서 뺀다).
        Assert.False(root.TryGetProperty("labelColumn", out _));
        // 모델 칸은 `name` 으로 정해진다 — `modelName` 은 MLoop 0.50.0 이 받아들이고 무시한다(칸이 default 로 간다).
        Assert.Equal("uv-pills", root.GetProperty("name").GetString());
    }

    [Theory]
    [InlineData("Queued", TrainingStates.Queued)]
    [InlineData("Running", TrainingStates.Running)]
    [InlineData("Completed", TrainingStates.Completed)]
    [InlineData("Failed", TrainingStates.Failed)]
    public async Task Mloop_Get_FoldsTheStatusIntoTheFourEngineStates(string status, string expected)
    {
        var handler = new ScriptedHandler(_ => (HttpStatusCode.OK,
            $$"""{"jobId":"job-1","modelName":"uv-pills","status":"{{status}}","statusMessage":"m","experimentId":"exp-003","metrics":{"macro_accuracy":1,"log_loss":0.02},"promoted":false}"""));

        var progress = await Trainer(handler).GetAsync("job-1");

        Assert.Equal(expected, progress.State);
        if (expected == TrainingStates.Completed)
        {
            Assert.Equal("exp-003", progress.Experiment);
            Assert.Equal(0.02, progress.Metrics!["log_loss"], precision: 9);
        }
        else
        {
            Assert.Null(progress.Experiment); // 끝나지 않은 학습은 후보가 아니다
        }
    }

    [Fact]
    public async Task Mloop_Get_UnknownJob_IsFolded_IntoFailed_SoAPersonRestarts()
    {
        var handler = new ScriptedHandler(_ => (HttpStatusCode.NotFound, """{"error":"Job not found"}"""));

        var progress = await Trainer(handler).GetAsync("job-gone");

        Assert.Equal(TrainingStates.Failed, progress.State);
        Assert.Contains("알지 못한다", progress.Message);
    }

    [Fact]
    public async Task Mloop_Get_WhenTheServerPromotedDespiteTheRequest_SaysSo()
    {
        var handler = new ScriptedHandler(_ => (HttpStatusCode.OK,
            """{"jobId":"job-1","status":"Completed","experimentId":"exp-001","metrics":{"macro_accuracy":1},"promoted":true}"""));

        var progress = await Trainer(handler).GetAsync("job-1");

        Assert.Contains("production 으로 승격", progress.Message);
    }

    [Theory]
    [InlineData("No class subfolders found in 'C:\\Users\\someone\\proj\\datasets\\coco'. Image classification requires", "<경로>")]
    [InlineData("Data directory must be within the project directory: ..\\..\\", null)]
    [InlineData("not found: /data/mloop/proj/datasets/x", "<경로>")]
    public void Scrub_RemovesHostPaths_FromTheLearnersSentences(string message, string? mustContain)
    {
        var clean = MloopModelTrainer.Scrub(message)!;

        Assert.DoesNotContain("someone", clean);
        Assert.DoesNotContain("/data/mloop", clean);
        if (mustContain is not null) Assert.Contains(mustContain, clean);
    }

    [Fact]
    public void Scrub_LeavesUrlsAndPlainSentencesAlone_AndCapsTheLength()
    {
        Assert.Equal("Training started", MloopModelTrainer.Scrub("Training started"));
        Assert.Contains("http://host:5000/jobs/1", MloopModelTrainer.Scrub("see http://host:5000/jobs/1")!);
        Assert.Null(MloopModelTrainer.Scrub("  "));
        Assert.True(MloopModelTrainer.Scrub(new string('x', 1000))!.Length <= 301);
    }

    [Fact]
    public async Task Mloop_Cancel_DeletesTheJob_AndACancelledJobReadsAsCancelled()
    {
        var handler = new ScriptedHandler(r => (HttpStatusCode.OK,
            r.Method == HttpMethod.Delete
                ? """{"id":"j1","status":"Running","cancelRequestedAt":"2026-12-07T00:00:00Z"}"""
                : """{"id":"j1","status":"Cancelled"}"""));
        var trainer = Trainer(handler);

        await trainer.CancelAsync("j1", TestContext.Current.CancellationToken);
        var progress = await trainer.GetAsync("j1", TestContext.Current.CancellationToken);

        Assert.Equal((HttpMethod.Delete, "/jobs/j1"), (handler.Requests[0].Method, handler.Requests[0].Uri));
        Assert.Equal(TrainingStates.Cancelled, progress.State);
    }

    [Fact]
    public async Task Mloop_Cancel_OnAServerWithoutIt_NamesTheVersionItNeeds()
    {
        var trainer = Trainer(new ScriptedHandler(_ => (HttpStatusCode.MethodNotAllowed, "")));

        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => trainer.CancelAsync("j1", TestContext.Current.CancellationToken));

        Assert.Contains("0.55", ex.Message);
    }

    // ── 데이터 전달: POST /datasets 로 zip 업로드 ─────────────────────────

    // mloop serve 0.53.1 의 실제 201 응답 모양(2026-11-28 실측) — 경로 칸 이름은 `dataFile` 이다.
    private const string UploadedDataset =
        """{"id":"ds-1","kind":"directory","dataFile":"datasets/uploads/ds-1/content","files":2,"bytes":6,"createdAt":"2026-11-28T00:10:43Z"}""";

    [Fact]
    public async Task Mloop_Stage_UploadsTheClassFoldersAsOneZip_ForImageClassification_AndReturnsTheServerPath()
    {
        var root = Directory.CreateTempSubdirectory("uv-train-");
        try
        {
            Directory.CreateDirectory(Path.Combine(root.FullName, "ok"));
            Directory.CreateDirectory(Path.Combine(root.FullName, "ng"));
            await File.WriteAllBytesAsync(Path.Combine(root.FullName, "ok", "a.jpg"), [1, 2, 3]);
            await File.WriteAllBytesAsync(Path.Combine(root.FullName, "ng", "b.jpg"), [4, 5, 6]);
            var handler = new ScriptedHandler(_ => (HttpStatusCode.Created, UploadedDataset));

            var staged = await Trainer(handler).StageAsync(root.FullName, "uv-pills-e1");

            Assert.Equal("datasets/uploads/ds-1/content", staged.Location);
            Assert.Equal("ds-1", staged.UploadId); // 다 쓴 뒤 지울 업로드
            var (method, uri, body) = Assert.Single(handler.Requests);
            Assert.Equal(HttpMethod.Post, method);
            Assert.StartsWith("/datasets", uri);
            Assert.Contains("image-classification", uri); // 과제를 보내 서버가 폴더 모양을 업로드 때 확인한다
            // zip 의 맨 위가 클래스 폴더다(기준 폴더 이름이 끼지 않는다) — 항목 이름은 zip 안에 평문으로 있다.
            Assert.Contains("ok/a.jpg", body!);
            Assert.Contains("ng/b.jpg", body!);
            Assert.DoesNotContain(Path.GetFileName(root.FullName) + "/", body!);
        }
        finally
        {
            root.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task Mloop_Stage_WithAMissingFolder_OrAPathTrickInTheName_Refuses_AndARejectedUploadSaysWhy()
    {
        var trainer = Trainer(new ScriptedHandler(_ => (HttpStatusCode.BadRequest,
            """{"error":"An image-classification folder needs one subfolder per class."}""")));

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            trainer.StageAsync(Path.Combine(Path.GetTempPath(), "uv-nope-" + Guid.NewGuid().ToString("N")), "uv-x"));
        await Assert.ThrowsAsync<ArgumentException>(() => trainer.StageAsync(Path.GetTempPath(), "..\\escape"));

        var root = Directory.CreateTempSubdirectory("uv-train-");
        try
        {
            await File.WriteAllBytesAsync(Path.Combine(root.FullName, "loose.jpg"), [1]);
            var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => trainer.StageAsync(root.FullName, "uv-x"));
            Assert.Contains("subfolder per class", ex.Message);
        }
        finally
        {
            root.Delete(recursive: true);
        }
    }

    /// <summary>토큰이 만료되면 학습기는 머리만 보고 401 을 돌려준다 — 데이터가 커도 그 까닭이 보여야 한다(전송이 끊겼다는 말만 남지 않게).</summary>
    [Fact]
    public async Task ALargeUpload_RefusedBeforeItsBodyIsRead_StillSaysWhy()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        await using var learner = builder.Build();
        learner.Run(async context =>
        {
            context.Response.StatusCode = 401;
            await context.Response.WriteAsync("token expired");
        });
        await learner.StartAsync(TestContext.Current.CancellationToken);
        var root = Directory.CreateTempSubdirectory("uv-train-");
        try
        {
            Directory.CreateDirectory(Path.Combine(root.FullName, "ok"));
            await File.WriteAllBytesAsync(Path.Combine(root.FullName, "ok", "a.jpg"), new byte[40_000_000], TestContext.Current.CancellationToken);
            var trainer = ModelTrainerFactory.Create(new TrainingOptions { Provider = "mloop", Endpoint = learner.Urls.Single() }, new MlOptions());

            var ex = await Assert.ThrowsAsync<InvalidOperationException>(() =>
                trainer.StageAsync(root.FullName, "uv-pills-e1", TestContext.Current.CancellationToken));

            Assert.Contains("401", ex.Message);
        }
        finally
        {
            root.Delete(recursive: true);
        }
    }

    [Theory]
    [InlineData("none", typeof(DisabledModelTrainer))]
    [InlineData("mock", typeof(MockModelTrainer))]
    public void Factory_PicksTheProvider(string provider, Type expected) =>
        Assert.IsType(expected, ModelTrainerFactory.Create(new TrainingOptions { Provider = provider }, new MlOptions()));

    [Fact]
    public void Factory_MloopNeedsAnEndpoint_AndAnUnknownProviderStopsAtStartup()
    {
        Assert.Throws<ArgumentException>(() => ModelTrainerFactory.Create(new TrainingOptions { Provider = "mloop" }, new MlOptions()));
        Assert.IsType<MloopModelTrainer>(ModelTrainerFactory.Create(new TrainingOptions { Provider = "mloop", Endpoint = "http://m" }, new MlOptions()));
        Assert.IsType<MloopModelTrainer>(ModelTrainerFactory.Create(
            new TrainingOptions { Provider = "mloop" }, new MlOptions { Endpoint = "http://m" })); // 엔드포인트는 Ml 의 것을 따른다
        Assert.Throws<ArgumentException>(() => ModelTrainerFactory.Create(new TrainingOptions { Provider = "nope" }, new MlOptions()));
    }

    // ── 후보는 experiment 로 예측한다 ─────────────────────────────────────

    [Fact]
    public async Task ActiveVersionWithAnExperiment_MakesTheMlTierPredictThatExperiment()
    {
        var dir = Directory.CreateTempSubdirectory("uv-bind-");
        try
        {
            var paths = new StoragePaths(new StorageOptions { DataPath = dir.FullName }, dir.FullName);
            var registry = new FileModelRegistry(paths);
            var version = await registry.RegisterAsync("pills", new ModelRegistration { ModelName = "uv-pills", Experiment = "exp-003" });
            await registry.PromoteAsync("pills", version, "t");
            var handler = new ScriptedHandler(_ => (HttpStatusCode.OK,
                """{"modelName":"uv-pills","experimentId":"exp-003","task":"image-classification","count":1,"predictions":[{"predictionId":"p","predictedLabel":"few","probabilities":{"few":0.9,"many":0.1},"confidence":0.9}],"warnings":[]}"""));
            var classifier = new UVision.Api.Services.Ml.MloopClassifier(
                MloopClient.Create("http://mloop.test", 15, "t", handler),
                new MlOptions { Provider = "mloop", Endpoint = "http://mloop.test" },
                new ModelBindingResolver(registry, Microsoft.Extensions.Logging.Abstractions.NullLogger<ModelBindingResolver>.Instance));

            await classifier.ClassifyAsync(new byte[] { 0xFF, 0xD8, 1, 2 }, "pills");

            var (_, uri, _) = Assert.Single(handler.Requests);
            Assert.Contains("name=uv-pills", uri);
            Assert.Contains("experiment=exp-003", uri);
        }
        finally
        {
            dir.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task ActiveVersionWithoutAnExperiment_KeepsTheOldRequestShape()
    {
        var dir = Directory.CreateTempSubdirectory("uv-bind-");
        try
        {
            var paths = new StoragePaths(new StorageOptions { DataPath = dir.FullName }, dir.FullName);
            var registry = new FileModelRegistry(paths);
            var version = await registry.RegisterAsync("pills", new ModelRegistration { ModelName = "pills-v1" });
            await registry.PromoteAsync("pills", version, "t");
            var handler = new ScriptedHandler(_ => (HttpStatusCode.OK,
                """{"modelName":"pills-v1","task":"image-classification","count":1,"predictions":[{"predictionId":"p","predictedLabel":"few","probabilities":{"few":0.9},"confidence":0.9}],"warnings":[]}"""));
            var classifier = new UVision.Api.Services.Ml.MloopClassifier(
                MloopClient.Create("http://mloop.test", 15, "t", handler),
                new MlOptions { Provider = "mloop", Endpoint = "http://mloop.test" },
                new ModelBindingResolver(registry, Microsoft.Extensions.Logging.Abstractions.NullLogger<ModelBindingResolver>.Instance));

            await classifier.ClassifyAsync(new byte[] { 0xFF, 0xD8, 1, 2 }, "pills");

            Assert.DoesNotContain("experiment", Assert.Single(handler.Requests).Uri);
            var manifest = await File.ReadAllTextAsync(paths.ModelManifest("pills", version));
            Assert.DoesNotContain("experiment", manifest); // additive · nullable — 이전 manifest 와 byte 같다
        }
        finally
        {
            dir.Delete(recursive: true);
        }
    }

    // ── 재시작 · 크래시 사이의 멱등 ───────────────────────────────────────

    private sealed class CompletedTrainer : IModelTrainer
    {
        public string Name => "scripted";
        public bool IsEnabled => true;
        public List<string> Released { get; } = [];
        public bool RefuseRelease { get; set; }
        public Task<StagedData> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StagedData("datasets/" + folderName, "up-1"));
        public Task ReleaseAsync(string uploadId, CancellationToken cancellationToken = default)
        {
            if (RefuseRelease) throw new InvalidOperationException("a job still trains on it");
            Released.Add(uploadId);
            return Task.CompletedTask;
        }
        public Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default) => Task.FromResult("job-1");
        public Task CancelAsync(string jobId, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<TrainingProgress> GetAsync(string jobId, CancellationToken cancellationToken = default) =>
            Task.FromResult(new TrainingProgress(TrainingStates.Completed, null, "exp-007", new Dictionary<string, double> { ["micro_accuracy"] = 1 }));
    }

    [Fact]
    public async Task AFinishedRun_ReleasesItsUploadedData_Once_AndRetriesWhenTheLearnerRefused()
    {
        var dir = Directory.CreateTempSubdirectory("uv-train-release-");
        try
        {
            var paths = new StoragePaths(new StorageOptions { DataPath = dir.FullName }, dir.FullName);
            var runs = new FileTrainingRunStore(paths);
            var trainer = new CompletedTrainer { RefuseRelease = true };
            var service = new TrainingService(trainer, runs, null!, new FileDatasetExporter(paths, null!, null!), null!, new FileModelRegistry(paths), paths,
                Microsoft.Extensions.Logging.Abstractions.NullLogger<TrainingService>.Instance);
            const string now = "2026-11-28T00:00:00.0000000Z";
            await runs.WriteAsync(new TrainingRun
            {
                RunId = "r1", ScenarioId = "pills", State = TrainingStates.Running, ExportId = "exp-a", ModelName = "uv-pills", JobId = "job-1",
                DataUpload = "up-1", StartedAt = now, UpdatedAt = now,
            });

            // 학습이 끝나 후보가 올라가도 학습기가 지우기를 거절하면 칸을 남긴다(다음 조회에서 다시).
            var first = await service.GetAsync("pills", "r1", CancellationToken.None);
            Assert.Equal(TrainingStates.Completed, first!.State);
            Assert.Equal("v1", first.RegisteredVersion);
            Assert.Equal("up-1", first.DataUpload);

            trainer.RefuseRelease = false;
            var second = await service.GetAsync("pills", "r1", CancellationToken.None);
            Assert.Null(second!.DataUpload);
            Assert.Equal(["up-1"], trainer.Released);

            var third = await service.GetAsync("pills", "r1", CancellationToken.None); // 다 지웠으면 다시 부르지 않는다
            Assert.Null(third!.DataUpload);
            Assert.Equal(["up-1"], trainer.Released);
            Assert.Equal("v1", third.RegisteredVersion);
        }
        finally
        {
            dir.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task ACrashAfterRegisteringTheCandidate_AndBeforeSavingTheRun_DoesNotRegisterASecondCandidate()
    {
        var dir = Directory.CreateTempSubdirectory("uv-train-crash-");
        try
        {
            var paths = new StoragePaths(new StorageOptions { DataPath = dir.FullName }, dir.FullName);
            var registry = new FileModelRegistry(paths);
            var runs = new FileTrainingRunStore(paths);
            var service = new TrainingService(new CompletedTrainer(), runs, null!, new FileDatasetExporter(paths, null!, null!), null!, registry, paths,
                Microsoft.Extensions.Logging.Abstractions.NullLogger<TrainingService>.Instance);
            const string now = "2026-11-13T00:00:00.0000000Z";
            // 사건: 후보 v1 이 레지스트리에 올라갔는데 학습 기록에는 아직 «진행 중» 으로 남은 채 엔진이 죽었다.
            await registry.RegisterAsync("pills", new ModelRegistration { ModelName = "uv-pills", ExportId = "exp-a", Experiment = "exp-007", Note = "학습 r1" });
            await runs.WriteAsync(new TrainingRun
            {
                RunId = "r1", ScenarioId = "pills", State = TrainingStates.Running, ExportId = "exp-a", ModelName = "uv-pills", JobId = "job-1", StartedAt = now, UpdatedAt = now,
            });

            var run = await service.GetAsync("pills", "r1", CancellationToken.None);

            Assert.Equal("v1", run!.RegisteredVersion);                                       // 이미 있는 후보를 이어받는다
            Assert.Single(await registry.ListVersionsAsync("pills"));                          // 둘째 후보가 생기지 않았다
            Assert.Equal("v1", (await runs.ReadAsync("pills", "r1"))!.RegisteredVersion);       // 기록에도 남았다
        }
        finally
        {
            dir.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task ARunsCandidateIsRegisteredOnce_NoMatterHowOftenItIsRead_AndAnotherRunGetsItsOwn()
    {
        var dir = Directory.CreateTempSubdirectory("uv-train-once-");
        try
        {
            var paths = new StoragePaths(new StorageOptions { DataPath = dir.FullName }, dir.FullName);
            var registry = new FileModelRegistry(paths);
            var runs = new FileTrainingRunStore(paths);
            var service = new TrainingService(new CompletedTrainer(), runs, null!, new FileDatasetExporter(paths, null!, null!), null!, registry, paths,
                Microsoft.Extensions.Logging.Abstractions.NullLogger<TrainingService>.Instance);
            const string now = "2026-11-13T00:00:00.0000000Z";
            foreach (var id in new[] { "r1", "r2" })
                await runs.WriteAsync(new TrainingRun
                {
                    RunId = id, ScenarioId = "pills", State = TrainingStates.Running, ExportId = "exp-" + id, ModelName = "uv-pills", JobId = "job-" + id, StartedAt = now, UpdatedAt = now,
                });

            await service.GetAsync("pills", "r1", CancellationToken.None);
            await service.GetAsync("pills", "r1", CancellationToken.None);
            await service.GetAsync("pills", "r2", CancellationToken.None);

            Assert.Equal(["v1", "v2"], (await registry.ListVersionsAsync("pills")).Select(v => v.Version));
        }
        finally
        {
            dir.Delete(recursive: true);
        }
    }

    // ── 엔드포인트: 시작 → 상태 → 후보 등록 ───────────────────────────────

    private static readonly byte[] Jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01];

    private static string Today => DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static HttpClient Pin(HttpClient client)
    {
        client.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        return client;
    }

    private static async Task LabelOneAsync(HttpClient client, string label)
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Jpeg);
        file.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "image", "capture.jpg");
        form.Add(new StringContent("demo"), "scenario_id");
        var json = await (await client.PostAsync("/api/u-vision/inspect", form)).Content.ReadFromJsonAsync<JsonElement>();
        await client.PutAsJsonAsync("/api/u-vision/results/label", new LabelInput
        { ScenarioId = "demo", Date = Today, ImageId = json.GetProperty("image_id").GetString()!, Label = label });
    }

    private sealed class RunningTrainer : IModelTrainer
    {
        public string Name => "scripted";
        public bool IsEnabled => true;
        public Task<StagedData> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StagedData("datasets/" + folderName, null));
        public Task ReleaseAsync(string uploadId, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default) => Task.FromResult("job-1");
        public Task CancelAsync(string jobId, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<TrainingProgress> GetAsync(string jobId, CancellationToken cancellationToken = default) => Task.FromResult(new TrainingProgress(TrainingStates.Running));
    }

    private static HttpClient MockProviderClient(PinFactory factory) =>
        Pin(factory.WithWebHostBuilder(b => b.UseSetting("UVision:Training:Provider", "mock")).CreateClient());

    [Fact]
    public async Task Disabled_ByDefault_StartIs409_AndTheListSaysDisabled()
    {
        using var factory = new PinFactory();
        var client = Pin(factory.CreateClient());

        var start = await client.PostAsync("/api/u-vision/scenarios/demo/training", null);
        var list = await (await client.GetAsync("/api/u-vision/scenarios/demo/training")).Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(HttpStatusCode.Conflict, start.StatusCode);
        Assert.False(list.GetProperty("enabled").GetBoolean());
        Assert.Equal("none", list.GetProperty("provider").GetString());
        Assert.Empty(list.GetProperty("runs").EnumerateArray());
    }

    [Fact]
    public async Task Start_RequiresTheAdminPin()
    {
        using var factory = new PinFactory();
        var client = factory.WithWebHostBuilder(b => b.UseSetting("UVision:Training:Provider", "mock")).CreateClient(); // 헤더 없음

        var start = await client.PostAsync("/api/u-vision/scenarios/demo/training", null);

        Assert.Equal(HttpStatusCode.Unauthorized, start.StatusCode);
    }

    [Fact]
    public async Task Start_WithoutLabeledData_IsRefused409_AndLeavesNoRecord()
    {
        using var factory = new PinFactory();
        var client = MockProviderClient(factory);

        var start = await client.PostAsync("/api/u-vision/scenarios/demo/training", null);
        var list = await (await client.GetAsync("/api/u-vision/scenarios/demo/training")).Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(HttpStatusCode.Conflict, start.StatusCode);
        Assert.Contains("모자란다", await start.Content.ReadAsStringAsync());
        Assert.True(list.GetProperty("enabled").GetBoolean());
        Assert.Empty(list.GetProperty("runs").EnumerateArray());
    }

    [Fact]
    public async Task Start_UnknownScenario_Is404()
    {
        using var factory = new PinFactory();
        var client = MockProviderClient(factory);

        Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsync("/api/u-vision/scenarios/nope/training", null)).StatusCode);
    }

    [Fact]
    public async Task Start_ThenRead_RunsToCompletion_AndRegistersACandidateVersion_WithoutPromotingIt()
    {
        using var factory = new PinFactory();
        var client = MockProviderClient(factory);
        await LabelOneAsync(client, "OK");
        await LabelOneAsync(client, "NG");

        var start = await client.PostAsync("/api/u-vision/scenarios/demo/training", null);

        Assert.Equal(HttpStatusCode.Accepted, start.StatusCode);
        var run = await start.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("queued", run.GetProperty("state").GetString());
        Assert.Equal("uv-demo", run.GetProperty("model_name").GetString());
        var runId = run.GetProperty("run_id").GetString()!;
        Assert.Contains($"scenarios/demo/training/{runId}", start.Headers.Location!.ToString());

        // 읽으면 학습기의 상태를 당겨 오고, 완료하면 후보 버전을 등록한다.
        var done = await (await client.GetAsync($"/api/u-vision/scenarios/demo/training/{runId}")).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("completed", done.GetProperty("state").GetString());
        Assert.Equal("exp-mock", done.GetProperty("experiment").GetString());
        var version = done.GetProperty("registered_version").GetString()!;

        var models = await (await client.GetAsync("/api/u-vision/scenarios/demo/models")).Content.ReadFromJsonAsync<JsonElement>();
        var manifest = models.GetProperty("versions").EnumerateArray().Single(v => v.GetProperty("version").GetString() == version);
        Assert.Equal("exp-mock", manifest.GetProperty("experiment").GetString());
        Assert.Equal("uv-demo", manifest.GetProperty("model_name").GetString());
        Assert.Equal(run.GetProperty("export_id").GetString(), manifest.GetProperty("export_id").GetString());
        Assert.Equal(JsonValueKind.Null, models.GetProperty("active_version").ValueKind); // 승격은 사람이 한다

        // 다시 읽어도 등록은 한 번이다(멱등).
        await client.GetAsync($"/api/u-vision/scenarios/demo/training/{runId}");
        var again = await (await client.GetAsync("/api/u-vision/scenarios/demo/models")).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Single(again.GetProperty("versions").EnumerateArray());
    }

    [Fact]
    public async Task Start_WhileARunIsActive_Is409()
    {
        using var factory = new PinFactory();
        var client = Pin(factory.WithWebHostBuilder(b => b
            .UseSetting("UVision:Training:Provider", "mock")
            .ConfigureTestServices(s => s.AddSingleton<IModelTrainer>(new RunningTrainer()))).CreateClient());
        await LabelOneAsync(client, "OK");
        await LabelOneAsync(client, "NG");
        Assert.Equal(HttpStatusCode.Accepted, (await client.PostAsync("/api/u-vision/scenarios/demo/training", null)).StatusCode);

        var second = await client.PostAsync("/api/u-vision/scenarios/demo/training", null);

        Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);
        Assert.Contains("진행 중", await second.Content.ReadAsStringAsync());
    }

    private sealed class HoldingTrainer : IModelTrainer
    {
        public int Gets;
        public List<string> Released { get; } = [];
        public bool RefuseRelease = true; // 잡이 데이터를 쥐고 있는 동안 학습기는 지우기를 거절한다
        public string Name => "scripted";
        public bool IsEnabled => true;
        public Task<StagedData> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StagedData("datasets/" + folderName, "upload-1"));
        public Task ReleaseAsync(string uploadId, CancellationToken cancellationToken = default)
        {
            if (RefuseRelease) throw new InvalidOperationException("dataset in use");
            Released.Add(uploadId);
            return Task.CompletedTask;
        }
        public Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default) => Task.FromResult("job-1");
        public Task CancelAsync(string jobId, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<TrainingProgress> GetAsync(string jobId, CancellationToken cancellationToken = default)
        {
            Interlocked.Increment(ref Gets);
            return Task.FromResult(new TrainingProgress(TrainingStates.Running));
        }
    }

    private sealed class RefusingTrainer : IModelTrainer
    {
        public string Name => "scripted";
        public bool IsEnabled => true;
        public Task<StagedData> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default) =>
            throw new InvalidOperationException("401 token expired");
        public Task ReleaseAsync(string uploadId, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default) => Task.FromResult("job-1");
        public Task CancelAsync(string jobId, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<TrainingProgress> GetAsync(string jobId, CancellationToken cancellationToken = default) => Task.FromResult(new TrainingProgress(TrainingStates.Running));
    }

    /// <summary>학습이 시작조차 못 하면 화면은 «연결 상태» 를 보라고 한다 — 거기서도 학습기의 오류가 보여야 한다.</summary>
    [Fact]
    public async Task Start_TheLearnerRefuses_Is502_AndTheLearnersStatusKeepsTheReason()
    {
        using var factory = new PinFactory();
        var client = Pin(factory.WithWebHostBuilder(b => b
            .UseSetting("UVision:Training:Provider", "mock")
            .ConfigureTestServices(s => s.AddSingleton<IModelTrainer>(new RefusingTrainer()))).CreateClient());
        await LabelOneAsync(client, "OK");
        await LabelOneAsync(client, "NG");

        var start = await client.PostAsync("/api/u-vision/scenarios/demo/training", null);

        Assert.Equal(HttpStatusCode.BadGateway, start.StatusCode);
        var judges = await client.GetStringAsync("/api/u-vision/admin/judges");
        Assert.Contains("token expired", judges);
    }

    [Fact]
    public async Task Abandon_FoldsARunningRunIntoFailed_StopsAskingTheLearner_AndFreesTheScenarioForANewRun()
    {
        using var factory = new PinFactory();
        var trainer = new HoldingTrainer();
        var client = Pin(factory.WithWebHostBuilder(b => b
            .UseSetting("UVision:Training:Provider", "mock")
            .ConfigureTestServices(s => s.AddSingleton<IModelTrainer>(trainer))).CreateClient());
        await LabelOneAsync(client, "OK");
        await LabelOneAsync(client, "NG");
        var runId = (await (await client.PostAsync("/api/u-vision/scenarios/demo/training", null)).Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("run_id").GetString()!;

        // 진행 중인 학습을 읽으면 학습기가 답한 시각이 남는다.
        var running = await (await client.GetAsync($"/api/u-vision/scenarios/demo/training/{runId}")).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("running", running.GetProperty("state").GetString());
        Assert.True(running.TryGetProperty("learner_seen_at", out _));

        var abandon = await client.PostAsJsonAsync($"/api/u-vision/scenarios/demo/training/{runId}/abandon", new { by = "kim" });
        Assert.Equal(HttpStatusCode.OK, abandon.StatusCode);
        var run = await abandon.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("failed", run.GetProperty("state").GetString());
        Assert.Equal("kim", run.GetProperty("abandoned_by").GetString());
        Assert.Equal("upload-1", run.GetProperty("data_upload").GetString()); // 잡이 쥐고 있어 아직 못 지웠다

        // 더 묻지 않는다 — 다음 조회는 데이터 지우기만 다시 해 본다.
        var asked = trainer.Gets;
        trainer.RefuseRelease = false;
        var after = await (await client.GetAsync($"/api/u-vision/scenarios/demo/training/{runId}")).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(asked, trainer.Gets);
        Assert.Equal("failed", after.GetProperty("state").GetString());
        Assert.False(after.TryGetProperty("data_upload", out _));
        Assert.Equal(["upload-1"], trainer.Released);

        // 이미 끝난 학습은 멈출 것이 없다. 시나리오는 새 학습을 받는다.
        Assert.Equal(HttpStatusCode.Conflict,
            (await client.PostAsync($"/api/u-vision/scenarios/demo/training/{runId}/abandon", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, (await client.PostAsync("/api/u-vision/scenarios/demo/training", null)).StatusCode);
    }

    [Fact]
    public async Task Abandon_RequiresThePin_AndAnUnknownRunIs404()
    {
        using var factory = new PinFactory();
        var anon = factory.WithWebHostBuilder(b => b.UseSetting("UVision:Training:Provider", "mock")).CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized,
            (await anon.PostAsync("/api/u-vision/scenarios/demo/training/20260101-000000-aaaaaa/abandon", null)).StatusCode);

        var client = MockProviderClient(factory);
        Assert.Equal(HttpStatusCode.NotFound,
            (await client.PostAsync("/api/u-vision/scenarios/demo/training/20260101-000000-aaaaaa/abandon", null)).StatusCode);
    }

    private sealed class CancellableTrainer : IModelTrainer
    {
        public string State = TrainingStates.Running;
        public string? Refusal;
        public List<string> Cancelled { get; } = [];
        public List<string> Released { get; } = [];
        public string Name => "scripted";
        public bool IsEnabled => true;
        public Task<StagedData> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StagedData("datasets/" + folderName, "upload-1"));
        public Task ReleaseAsync(string uploadId, CancellationToken cancellationToken = default)
        {
            Released.Add(uploadId);
            return Task.CompletedTask;
        }
        public Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default) => Task.FromResult("job-1");
        public Task CancelAsync(string jobId, CancellationToken cancellationToken = default)
        {
            if (Refusal is not null) throw new InvalidOperationException(Refusal);
            Cancelled.Add(jobId);
            return Task.CompletedTask;
        }
        public Task<TrainingProgress> GetAsync(string jobId, CancellationToken cancellationToken = default) => Task.FromResult(new TrainingProgress(State));
    }

    private static async Task<(HttpClient Client, string RunPath)> StartedAsync(PinFactory factory, IModelTrainer trainer)
    {
        var client = Pin(factory.WithWebHostBuilder(b => b
            .UseSetting("UVision:Training:Provider", "mock")
            .ConfigureTestServices(s => s.AddSingleton(trainer))).CreateClient());
        await LabelOneAsync(client, "OK");
        await LabelOneAsync(client, "NG");
        var run = await (await client.PostAsync("/api/u-vision/scenarios/demo/training", null)).Content.ReadFromJsonAsync<JsonElement>();
        return (client, $"/api/u-vision/scenarios/demo/training/{run.GetProperty("run_id").GetString()}");
    }

    [Fact]
    public async Task Cancel_StaysActiveUntilTheLearnerStops_ThenReadsCancelled_WithoutACandidate_AndFreesTheScenario()
    {
        using var factory = new PinFactory();
        var trainer = new CancellableTrainer();
        var (client, path) = await StartedAsync(factory, trainer);

        var cancel = await client.PostAsJsonAsync(path + "/cancel", new { by = "kim" });
        Assert.Equal(HttpStatusCode.OK, cancel.StatusCode);
        var stopping = await cancel.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("running", stopping.GetProperty("state").GetString()); // 도는 잡은 안전 지점까지 돈다
        Assert.True(stopping.TryGetProperty("cancel_requested_at", out _));
        Assert.Equal("kim", stopping.GetProperty("cancelled_by").GetString());
        Assert.Equal(["job-1"], trainer.Cancelled);
        Assert.Empty(trainer.Released); // 잡이 아직 데이터를 쥐고 있다
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsync("/api/u-vision/scenarios/demo/training", null)).StatusCode);

        trainer.State = TrainingStates.Cancelled;
        var ended = await (await client.GetAsync(path)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("cancelled", ended.GetProperty("state").GetString());
        Assert.True(ended.TryGetProperty("completed_at", out _));
        Assert.Equal(["upload-1"], trainer.Released);
        var models = await (await client.GetAsync("/api/u-vision/scenarios/demo/models")).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Empty(models.GetProperty("versions").EnumerateArray());

        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsync(path + "/cancel", null)).StatusCode); // 끝난 학습에는 취소할 것이 없다
        Assert.Equal(HttpStatusCode.Accepted, (await client.PostAsync("/api/u-vision/scenarios/demo/training", null)).StatusCode);
    }

    [Fact]
    public async Task Cancel_TheLearnerRefuses_Is502_AndTheRunKeepsNoCancelMark()
    {
        using var factory = new PinFactory();
        var (client, path) = await StartedAsync(factory, new CancellableTrainer { Refusal = "no cancel here" });

        var cancel = await client.PostAsync(path + "/cancel", null);
        var run = await (await client.GetAsync(path)).Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(HttpStatusCode.BadGateway, cancel.StatusCode);
        Assert.Contains("no cancel here", await cancel.Content.ReadAsStringAsync());
        Assert.Equal("running", run.GetProperty("state").GetString());
        Assert.False(run.TryGetProperty("cancel_requested_at", out _));
    }

    [Fact]
    public async Task Cancel_RequiresThePin_AndAnUnknownRunIs404()
    {
        using var factory = new PinFactory();
        var anon = factory.WithWebHostBuilder(b => b.UseSetting("UVision:Training:Provider", "mock")).CreateClient();
        const string path = "/api/u-vision/scenarios/demo/training/20260101-000000-aaaaaa/cancel";

        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsync(path, null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await MockProviderClient(factory).PostAsync(path, null)).StatusCode);
    }

    [Fact]
    public async Task Start_ForACountingScenario_Is409()
    {
        using var factory = new PinFactory();
        factory.SeedScenario(new Scenario { ScenarioId = "pills", Name = "알약", Type = "counting", ExpectedCount = 3 });
        var client = MockProviderClient(factory);

        var start = await client.PostAsync("/api/u-vision/scenarios/pills/training", null);

        Assert.Equal(HttpStatusCode.Conflict, start.StatusCode);
    }
}
