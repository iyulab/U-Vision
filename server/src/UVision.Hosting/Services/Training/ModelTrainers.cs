using System.IO.Compression;
using System.Text.RegularExpressions;
using HoneAI;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Mloop;
using UVision.Api.Storage;

namespace UVision.Api.Services.Training;

/// <summary>꺼진 학습기(<c>UVision:Training:Provider=none</c>, 기본) — 호출하면 안 된다(<see cref="IModelTrainer.IsEnabled"/> 가 false).</summary>
public sealed class DisabledModelTrainer : IModelTrainer
{
    public string Name => "none";
    public bool IsEnabled => false;

    private static InvalidOperationException Off() => new("학습 호출이 꺼져 있다(UVision:Training:Provider=none)");

    public Task<StagedData> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default) => throw Off();
    public Task ReleaseAsync(string uploadId, CancellationToken cancellationToken = default) => throw Off();
    public Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default) => throw Off();
    public Task CancelAsync(string jobId, CancellationToken cancellationToken = default) => throw Off();
    public Task<TrainingProgress> GetAsync(string jobId, CancellationToken cancellationToken = default) => throw Off();
}

/// <summary>
/// Mock 학습기 — 학습기 없이 학습 호출의 plumbing(시작 · 상태 · 후보 등록)을 구동하는 결정론적 구현(테스트 · 데모).
/// ⚠️ 정직성: 아무것도 학습하지 않는다 — 시작하면 곧바로 «완료» 하고 가짜 실험 id · 지표를 낸다. 모델 품질을 말할 수 없다.
/// </summary>
public sealed class MockModelTrainer : IModelTrainer
{
    public string Name => "mock";
    public bool IsEnabled => true;

    public Task<StagedData> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default) =>
        Task.FromResult(new StagedData("datasets/" + folderName, null));

    public Task ReleaseAsync(string uploadId, CancellationToken cancellationToken = default) => Task.CompletedTask;

    public Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default) =>
        Task.FromResult("mock-" + Guid.NewGuid().ToString("N")[..8]);

    public Task CancelAsync(string jobId, CancellationToken cancellationToken = default) => Task.CompletedTask; // 곧바로 끝나 멈출 것이 없다

    public Task<TrainingProgress> GetAsync(string jobId, CancellationToken cancellationToken = default) =>
        Task.FromResult(new TrainingProgress(
            TrainingStates.Completed, "mock — 학습하지 않았다", "exp-mock",
            new Dictionary<string, double> { ["macro_accuracy"] = 1.0 }));
}

/// <summary>
/// <c>mloop serve</c> 의 <c>POST /train</c> + <c>GET /jobs/{id}</c> 를 쓰는 학습기 — 프로세스 경계로만 소비한다(HTTP 계약은 HoneAI
/// <see cref="IMLoopClient"/> 의 <c>TrainAsync</c> · <c>GetJobAsync</c> 가 소유). 학습은 항상 <c>promote:false</c> 이고 MLoop 쪽 승격을
/// 부르지 않는다(후보는 <c>experiment</c> 로 예측한다).
/// <para>
/// 학습 데이터는 HTTP 로 건넨다: <see cref="StageAsync"/> 가 export 한 클래스 폴더를 zip 하나로 묶어 <c>POST /datasets</c>(MLoop 0.52+,
/// HoneAI <c>UploadDatasetAsync</c>)로 올리고, 서버가 돌려준 경로를 <c>dataFile</c> 로 쓴다 — 엔진과 MLoop 가 파일시스템을 나눌 필요가 없다.
/// 올린 데이터는 학습이 끝나면 엔진이 지운다(<see cref="ReleaseAsync"/>).
/// </para>
/// </summary>
public sealed partial class MloopModelTrainer(IMLoopClient client, IMLoopClient? uploadClient = null) : IModelTrainer
{
    private const string ImageClassification = "image-classification";

    public string Name => "mloop";
    public bool IsEnabled => true;

    public async Task<StagedData> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default)
    {
        StoragePaths.Id(folderName); // 화이트리스트 거부 — 업로드 파일 이름이 된다
        if (!Directory.Exists(classFoldersRoot))
            throw new InvalidOperationException("학습 데이터셋 폴더가 없다");

        // zip 의 맨 위가 곧 클래스 폴더다(MLoop 의 이미지 분류 폴더 모양). 사진은 이미 압축돼 있어 다시 줄이지 않는다.
        var zipPath = Path.Combine(Path.GetTempPath(), $"uv-train-{Guid.NewGuid():N}.zip");
        try
        {
            await Task.Run(() => ZipFile.CreateFromDirectory(classFoldersRoot, zipPath, CompressionLevel.NoCompression, includeBaseDirectory: false),
                cancellationToken);
            await using var content = await StoragePaths.OpenReadResilientAsync(zipPath, cancellationToken);
            // 과제를 같이 보내 서버가 폴더 모양을 지금 확인하게 한다(틀리면 학습 시작 전에 이유와 함께 거절).
            var dataset = await (uploadClient ?? client).UploadDatasetAsync(new MLoopDatasetUpload(folderName + ".zip", content, ImageClassification), cancellationToken);
            return new StagedData(dataset.DataPath, dataset.Id);
        }
        catch (MLoopClientException ex)
        {
            throw new InvalidOperationException(Scrub(ex.Message), ex);
        }
        finally
        {
            try { File.Delete(zipPath); } catch (IOException) { } // 임시 파일 — 지우지 못해도 학습은 계속된다
        }
    }

    public async Task ReleaseAsync(string uploadId, CancellationToken cancellationToken = default)
    {
        try
        {
            await client.DeleteDatasetAsync(uploadId, cancellationToken); // false = 이미 없다 — 할 일이 없다
        }
        catch (MLoopClientException ex)
        {
            throw new InvalidOperationException(Scrub(ex.Message), ex);
        }
    }

    public async Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default)
    {
        try
        {
            var job = await client.TrainAsync(
                // 이미지 분류의 라벨은 «열» 이 아니라 폴더 이름이다 — 라벨 열은 지정하지 않는다(클라이언트가 요청에서 뺀다).
                new MLoopTrainRequest(
                    DataPath: dataLocation, Label: null, Task: ImageClassification, Model: modelSlot,
                    AdditionalDataPaths: null, Weight: null, Promote: false, Balance: null, TimeLimitSeconds: null,
                    Metric: null, TestSplit: null, MaxRows: null),
                cancellationToken);
            return job.Id;
        }
        catch (MLoopClientException ex)
        {
            // 400(폴더 모양 · 모르는 task …) · 401/403 · 503 — 서버 본문이 메시지에 있다(경로는 지운다).
            throw new InvalidOperationException(Scrub(ex.Message), ex);
        }
    }

    public async Task CancelAsync(string jobId, CancellationToken cancellationToken = default)
    {
        try
        {
            await client.CancelJobAsync(jobId, cancellationToken); // null = 모르는 잡 — 다음 GetAsync 가 실패로 접는다
        }
        catch (MLoopClientException ex) when (ex.StatusCode == System.Net.HttpStatusCode.MethodNotAllowed)
        {
            throw new InvalidOperationException("이 학습기에는 학습 취소가 없다(MLoop 0.55 이상이 필요하다)", ex);
        }
        catch (MLoopClientException ex)
        {
            throw new InvalidOperationException(Scrub(ex.Message), ex);
        }
    }

    public async Task<TrainingProgress> GetAsync(string jobId, CancellationToken cancellationToken = default)
    {
        // 학습기가 그 잡을 모르면 null 이다(MLoop 를 다시 띄우면 잡을 잊을 수 있다) — 끝난 것도 진행 중인 것도 아니므로 실패로 접어
        // 사람이 다시 시작하게 한다.
        var job = await client.GetJobAsync(jobId, cancellationToken);
        if (job is null)
            return new TrainingProgress(TrainingStates.Failed, "학습기가 이 잡을 알지 못한다(학습기를 다시 띄웠는가?) — 다시 시작해야 한다");

        var state = (job.Status ?? "").ToLowerInvariant() switch
        {
            "completed" => TrainingStates.Completed,
            "failed" => TrainingStates.Failed,
            "cancelled" => TrainingStates.Cancelled,
            "running" => TrainingStates.Running,
            _ => TrainingStates.Queued,
        };
        var message = Scrub(job.StatusMessage);
        // 후보를 staging 에 둔다는 약속을 확인한다 — 학습기가 요청을 무시하고 승격했다면 알린다(사람이 알아야 한다).
        if (state == TrainingStates.Completed && job.Promoted == true)
            message = "학습기가 후보를 production 으로 승격했다(promote:false 를 무시) — " + message;
        return new TrainingProgress(state, message, state == TrainingStates.Completed ? job.ExperimentId : null,
            state == TrainingStates.Completed ? job.Metrics : null);
    }

    /// <summary>학습기의 문장에서 호스트 경로를 지우고 길이를 줄인다 — 엔진은 학습기의 호스트 정보를 중계하지 않는다(불변식 6).</summary>
    public static string? Scrub(string? message)
    {
        if (string.IsNullOrWhiteSpace(message)) return null;
        var clean = WindowsPath().Replace(UnixPath().Replace(message, "<경로>"), "<경로>");
        return clean.Length > 300 ? clean[..300] + "…" : clean;
    }

    // 드라이브 문자 경로(C:\… · C:/…) — 따옴표 · 공백 · 줄바꿈 앞까지.
    [GeneratedRegex(@"(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s'""<>|]*")]
    private static partial Regex WindowsPath();

    // 절대 유닉스 경로(/data/… 처럼 두 단계 이상) — URL 의 «//» 와 «a/b» 같은 상대 경로는 건드리지 않는다.
    [GeneratedRegex(@"(?<![\w:/.])/(?:[\w.\-]+/)+[\w.\-]*")]
    private static partial Regex UnixPath();
}

/// <summary>설정의 Provider 값으로 학습기를 고른다(<see cref="Ml.MlClassifierFactory"/> 와 같은 꼴). 잘못된 값 · 빠진 필수 설정은 기동에서 멈춘다.</summary>
public static class ModelTrainerFactory
{
    public static IModelTrainer Create(TrainingOptions options, MlOptions ml)
    {
        // 자동 재학습의 값은 학습기 종류와 무관하게 거부한다 — 켜고 나서야 드러나는 설정 오류를 만들지 않는다.
        if (!(options.AutoRetrainMinIntervalHours is >= 0 and <= 8760))
            throw new ArgumentException("UVision:Training:AutoRetrainMinIntervalHours 는 0~8760 이어야 합니다");
        if (options.AutoRetrainCheckMinutes is < 1 or > 1440)
            throw new ArgumentException("UVision:Training:AutoRetrainCheckMinutes 는 1~1440 이어야 합니다");
        switch (options.Provider.ToLowerInvariant())
        {
            case "none":
                return new DisabledModelTrainer();

            case "mock":
                return new MockModelTrainer();

            case "mloop":
                var endpoint = string.IsNullOrWhiteSpace(options.Endpoint) ? ml.Endpoint : options.Endpoint;
                var token = string.IsNullOrEmpty(options.Token) ? ml.Token : options.Token;
                if (string.IsNullOrWhiteSpace(endpoint))
                    throw new ArgumentException("training provider mloop 는 Endpoint(mloop serve base URL, 비면 UVision:Ml:Endpoint) 설정이 필요합니다");
                if (options.TimeoutSeconds is < 1 or > 600)
                    throw new ArgumentException("UVision:Training:TimeoutSeconds 는 1~600 이어야 합니다");
                if (options.UploadTimeoutSeconds is < 1 or > 3600)
                    throw new ArgumentException("UVision:Training:UploadTimeoutSeconds 는 1~3600 이어야 합니다");
                // 업로드만 긴 시간 제한의 클라이언트로 — 시작 · 상태 조회가 오래 매달리지 않게 둘을 나눈다.
                return new MloopModelTrainer(MloopClient.Create(endpoint, options.TimeoutSeconds, token),
                    MloopClient.Create(endpoint, options.UploadTimeoutSeconds, token, askFirst: true));

            default:
                throw new ArgumentException($"알 수 없는 training provider: {options.Provider}");
        }
    }
}
