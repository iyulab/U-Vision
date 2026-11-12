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

    public Task<string> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default) => throw Off();
    public Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default) => throw Off();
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

    public Task<string> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default) =>
        Task.FromResult("datasets/" + folderName);

    public Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default) =>
        Task.FromResult("mock-" + Guid.NewGuid().ToString("N")[..8]);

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
/// ⚠️ <b>데이터 전달은 임시 경로</b>다: MLoop 0.50.0 은 학습 데이터를 HTTP 로 받지 못하고 <c>dataFile</c> 이 프로젝트 폴더 안이어야 해서
/// <see cref="StageAsync"/> 가 <see cref="TrainingOptions.MloopDatasetsDir"/> 로 복사한다 — 엔진과 MLoop 프로젝트가 같은 파일시스템을
/// 본다는 전제다. TODO(upstream): MLoop 가 데이터셋을 HTTP 로 받으면 복사를 걷는다.
/// </para>
/// </summary>
public sealed partial class MloopModelTrainer(IMLoopClient client, TrainingOptions options) : IModelTrainer
{
    public string Name => "mloop";
    public bool IsEnabled => true;

    public async Task<string> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default)
    {
        StoragePaths.Id(folderName); // 화이트리스트 거부 — 폴더 이름이 그대로 경로가 된다
        if (!Directory.Exists(options.MloopDatasetsDir))
            throw new InvalidOperationException(
                "UVision:Training:MloopDatasetsDir 가 없다 — MLoop 프로젝트의 datasets 폴더를 엔진이 쓸 수 있어야 한다(같은 호스트 · 공유 볼륨)");
        if (!Directory.Exists(classFoldersRoot))
            throw new InvalidOperationException("학습 데이터셋 폴더가 없다");

        var destination = Path.Combine(options.MloopDatasetsDir, folderName);
        await Task.Run(() =>
        {
            // 같은 export 를 다시 학습하면 이전 복사본을 갈아 끼운다(남은 파일이 섞이지 않게).
            if (Directory.Exists(destination)) Directory.Delete(destination, recursive: true);
            CopyTree(classFoldersRoot, destination, cancellationToken);
        }, cancellationToken);
        // 상대 경로는 MLoop 프로젝트 루트 기준이다 — datasets 폴더는 프로젝트 루트 바로 아래에 있다.
        return "datasets/" + folderName;
    }

    public async Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default)
    {
        try
        {
            var job = await client.TrainAsync(
                // 이미지 분류의 라벨은 «열» 이 아니라 폴더 이름이라 MLoop 의 기본 라벨 열 이름("Label")을 그대로 쓴다. 비워 두면(null) 클라이언트가
                // 빈 문자열을 보내고 MLoop 이 «이름이 빈 열» 로 읽어 학습이 실패한다. TODO(upstream): 클라이언트가 null 을 보내지 않게 되면 걷는다.
                new MLoopTrainRequest(
                    DataPath: dataLocation, Label: "Label", Task: "image-classification", Model: modelSlot,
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

    private static void CopyTree(string source, string destination, CancellationToken ct)
    {
        Directory.CreateDirectory(destination);
        foreach (var file in Directory.EnumerateFiles(source))
        {
            ct.ThrowIfCancellationRequested();
            File.Copy(file, Path.Combine(destination, Path.GetFileName(file)), overwrite: true);
        }
        foreach (var dir in Directory.EnumerateDirectories(source))
            CopyTree(dir, Path.Combine(destination, Path.GetFileName(dir)), ct);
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
                if (string.IsNullOrWhiteSpace(options.MloopDatasetsDir))
                    throw new ArgumentException(
                        "training provider mloop 는 MloopDatasetsDir(MLoop 프로젝트의 datasets 폴더 — 엔진이 쓸 수 있는 경로) 설정이 필요합니다");
                if (options.TimeoutSeconds is < 1 or > 600)
                    throw new ArgumentException("UVision:Training:TimeoutSeconds 는 1~600 이어야 합니다");
                return new MloopModelTrainer(MloopClient.Create(endpoint, options.TimeoutSeconds, token), options);

            default:
                throw new ArgumentException($"알 수 없는 training provider: {options.Provider}");
        }
    }
}
