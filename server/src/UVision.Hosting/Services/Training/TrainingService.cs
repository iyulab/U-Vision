using System.Globalization;
using UVision.Api.Models;
using UVision.Api.Services.Dataset;
using UVision.Api.Services.Scenarios;
using UVision.Api.Storage;

namespace UVision.Api.Services.Training;

/// <summary>학습을 시작할 수 없는 사정 — 엔드포인트가 상태 코드와 문장으로 옮긴다.</summary>
public sealed class TrainingRefusedException(int statusCode, string detail) : Exception(detail)
{
    public int StatusCode { get; } = statusCode;
}

/// <summary>
/// 전용 ML 학습을 돌리는 오케스트레이션 — 데이터셋 export → 학습기에 전달 → 시작 → 상태 따라가기 → 완료하면 후보 버전을
/// 레지스트리에 올린다. 판정 경로가 아니다. 시작은 관리자 요청 또는 자동 재학습(<see cref="AutoRetrainer"/>)이고, 후보를 승격하는 것은 사람이다.
/// <para>
/// 상태는 <b>읽을 때</b> 학습기에서 당겨 온다 — 콘솔이 읽거나 학습 점검(<see cref="AutoRetrainService"/>)이 읽을 때 완료가 등록된다. 등록은
/// 멱등하다(<see cref="TrainingRun.RegisteredVersion"/> 이 있으면 다시 하지 않는다).
/// </para>
/// </summary>
public sealed class TrainingService(
    IModelTrainer trainer, ITrainingRunStore runs, IScenarioStore scenarios, IDatasetExporter exporter,
    DatasetExportTrimmer trimmer, IModelRegistry registry, StoragePaths paths, ILogger<TrainingService> logger,
    Health.JudgeHealthTracker? health = null)
{
    // 시작 · 상태 갱신 · 등록의 원자성 — 단일 호스트 단일 프로세스 전제(레지스트리와 같다).
    private readonly SemaphoreSlim _lock = new(1, 1);

    public bool Enabled => trainer.IsEnabled;
    public string Provider => trainer.Name;

    /// <summary>학습기의 모델 칸 이름 — 시나리오마다 하나.</summary>
    public static string SlotOf(string scenarioId) => "uv-" + scenarioId;

    /// <param name="auto">엔진이 스스로 시작하면 그 근거(기록의 <c>auto</c>) — 사람이 시작하면 null.</param>
    public async Task<TrainingRun> StartAsync(
        string scenarioId, string? exportId, string? by, CancellationToken ct, TrainingAutoStart? auto = null)
    {
        if (!trainer.IsEnabled)
            throw new TrainingRefusedException(409, "학습 호출이 꺼져 있다(UVision:Training:Provider=none) — 학습은 사람이 mloop 로 한다");

        var scenario = await scenarios.GetAsync(scenarioId, ct)
            ?? throw new TrainingRefusedException(404, $"시나리오 없음: {scenarioId}");
        if (!ScenarioTypes.Of(scenario.Type).TakesPhotos)
            throw new TrainingRefusedException(409, PhotoSurface.MonitoringDetail("학습"));
        if (ScenarioTypes.Of(scenario.Type).NotTrainableBecause is { } notTrainable)
            throw new TrainingRefusedException(409, notTrainable);

        await _lock.WaitAsync(ct);
        try
        {
            // 활성 학습이 있으면 둘째를 받지 않는다 — 상태를 한 번 당겨 와 끝났는지 본다.
            foreach (var existing in await runs.ListAsync(scenarioId, ct))
            {
                var current = TrainingStates.IsTerminal(existing.State) ? existing : await RefreshLockedAsync(existing, ct);
                if (!TrainingStates.IsTerminal(current.State))
                    throw new TrainingRefusedException(409, $"이 시나리오의 학습이 이미 진행 중이다({current.RunId}) — 끝난 뒤에 시작한다");
            }

            DatasetExportManifest manifest;
            string? madeHere = null; // 이 호출이 만든 export — 시작하지 못하면 지운다(시작하지 못한 학습은 아무것도 남기지 않는다)
            if (exportId is not null)
            {
                manifest = await exporter.ReadManifestAsync(scenarioId, exportId, ct)
                    ?? throw new TrainingRefusedException(404, $"데이터셋 export 없음: {exportId}");
            }
            else
            {
                exportId = NewId();
                var scope = TrainingScope.Of(EffectiveScenario.Resolve(scenario, mlEnabled: false));
                madeHere = exportId;
                manifest = await exporter.ExportAsync(scenarioId, exportId, scope, ct);
                await trimmer.TrimAsync(scenarioId, exportId, ct);
            }
            if (manifest.Total == 0 || manifest.Classes.Count < 2)
                throw Discarding(scenarioId, madeHere, new TrainingRefusedException(409,
                    "학습할 데이터가 모자란다 — 사람이 확정한 라벨이 둘 이상의 클래스에 있어야 한다"
                    + (manifest.Warnings.Count > 0 ? " (" + string.Join("; ", manifest.Warnings) + ")" : "")));

            var slot = SlotOf(scenarioId);
            var runId = NewId();
            string jobId;
            StagedData? staged = null;
            try
            {
                staged = await trainer.StageAsync(
                    paths.DatasetImagesRoot(scenarioId, manifest.ExportId), $"{slot}-{manifest.ExportId}", ct);
                jobId = await trainer.StartAsync(slot, staged.Location, ct);
                health?.Succeeded(Health.JudgeRoles.Training);
            }
            catch (Exception ex) when (IsLearnerFailure(ex, ct))
            {
                // 학습기에 닿지 못했거나 요청을 거절했다 — 기록을 남기지 않는다(시작하지 못한 것은 학습이 아니다). 올린 데이터는 바로 지운다.
                logger.LogWarning(ex, "학습 시작 실패 (scenario={ScenarioId}, export={ExportId})", scenarioId, manifest.ExportId);
                health?.Failed(Health.JudgeRoles.Training, MloopModelTrainer.Scrub(ex.Message)); // 화면이 «연결 상태» 로 보낸다 — 거기에도 까닭이 있어야 한다
                if (staged?.UploadId is { } orphan) await TryReleaseAsync(orphan, scenarioId, ct);
                throw Discarding(scenarioId, madeHere, new TrainingRefusedException(502, "학습기가 학습을 시작하지 못했다: " + (MloopModelTrainer.Scrub(ex.Message) ?? ex.GetType().Name)));
            }

            var now = Now();
            var run = new TrainingRun
            {
                RunId = runId,
                ScenarioId = scenarioId,
                State = TrainingStates.Queued,
                ExportId = manifest.ExportId,
                ModelName = slot,
                JobId = jobId,
                DataUpload = staged.UploadId,
                StartedBy = by ?? "",
                Auto = auto,
                StartedAt = now,
                UpdatedAt = now,
            };
            await runs.WriteAsync(run, ct);
            return run;
        }
        finally
        {
            _lock.Release();
        }
    }

    /// <summary>학습 기록(최근 먼저) — 진행 중인 것은 학습기에서 상태를 당겨 오고, 완료하면 후보를 등록한다.</summary>
    public async Task<IReadOnlyList<TrainingRun>> ListAsync(string scenarioId, CancellationToken ct)
    {
        var all = await runs.ListAsync(scenarioId, ct);
        if (!all.Any(NeedsRefresh))
            return all;

        await _lock.WaitAsync(ct);
        try
        {
            var result = new List<TrainingRun>();
            foreach (var run in all)
                result.Add(NeedsRefresh(run) ? await RefreshLockedAsync(run, ct) : run);
            return result;
        }
        finally
        {
            _lock.Release();
        }
    }

    public async Task<TrainingRun?> GetAsync(string scenarioId, string runId, CancellationToken ct)
    {
        var run = await runs.ReadAsync(scenarioId, runId, ct);
        if (run is null || !NeedsRefresh(run)) return run;
        await _lock.WaitAsync(ct);
        try
        {
            return await RefreshLockedAsync(run, ct);
        }
        finally
        {
            _lock.Release();
        }
    }

    /// <summary>
    /// 진행 중인 학습을 학습기에서 취소한다 — 학습기가 받아들이면 기록에 요청 시각을 남기고 지금 모습을 다시 읽는다. 대기 중이던 잡은 바로
    /// <c>cancelled</c> 가 되고, 도는 잡은 학습기가 멈출 때까지 진행 중으로 남아 다음 조회가 접는다. 그 사이 학습이 끝났으면 완료로 읽는다.
    /// 없는 기록은 null, 이미 끝난 학습은 409, 학습기가 거절하거나 닿지 못하면 502(기록은 그대로).
    /// </summary>
    public async Task<TrainingRun?> CancelAsync(string scenarioId, string runId, string? by, CancellationToken ct)
    {
        await _lock.WaitAsync(ct);
        try
        {
            var run = await runs.ReadAsync(scenarioId, runId, ct);
            if (run is null) return null;
            if (TrainingStates.IsTerminal(run.State))
                throw new TrainingRefusedException(409, $"이미 끝난 학습이다({run.State}) — 취소할 것이 없다");

            try
            {
                await trainer.CancelAsync(run.JobId ?? "", ct);
            }
            catch (Exception ex) when (IsLearnerFailure(ex, ct))
            {
                logger.LogWarning(ex, "학습 취소 실패 (scenario={ScenarioId}, run={RunId})", scenarioId, runId);
                throw new TrainingRefusedException(502, "학습기가 취소를 받지 못했다: " + (MloopModelTrainer.Scrub(ex.Message) ?? ex.GetType().Name));
            }

            // 학습기가 받아들였다는 사실을 먼저 적는다 — 이어지는 상태 읽기가 실패해도 «취소 요청됨» 은 남는다.
            var now = Now();
            var requested = run with { CancelRequestedAt = run.CancelRequestedAt ?? now, CancelledBy = run.CancelledBy ?? by ?? "", UpdatedAt = now };
            await runs.WriteAsync(requested, ct);
            return await RefreshLockedAsync(requested, ct);
        }
        finally
        {
            _lock.Release();
        }
    }

    /// <summary>
    /// 사람이 진행 중인 학습을 «멈춘 것으로 처리» 한다 — 기록을 실패로 접고 학습기에 더 묻지 않는다. 학습기가 답하지 않아 취소
    /// (<see cref="CancelAsync"/>)도 받지 못할 때의 길이라 학습기 쪽 잡은 멈추지 않는다. 올린 학습 데이터는 지워 보되, 잡이 아직 쥐고 있어 거절되면 남겨 다음 조회에서 다시 지운다.
    /// 없는 기록은 null, 이미 끝난 학습은 409.
    /// </summary>
    public async Task<TrainingRun?> AbandonAsync(string scenarioId, string runId, string? by, CancellationToken ct)
    {
        await _lock.WaitAsync(ct);
        try
        {
            var run = await runs.ReadAsync(scenarioId, runId, ct);
            if (run is null) return null;
            if (TrainingStates.IsTerminal(run.State))
                throw new TrainingRefusedException(409, $"이미 끝난 학습이다({run.State}) — 멈출 것이 없다");

            var now = Now();
            var abandoned = run with
            {
                State = TrainingStates.Failed,
                Message = "관리자가 멈춘 것으로 처리했다 — 엔진은 이 학습을 더 따라가지 않는다(학습기 쪽 잡은 끝날 때까지 돌 수 있다)",
                AbandonedBy = by ?? "",
                UpdatedAt = now,
                CompletedAt = now,
            };
            if (abandoned.DataUpload is { } upload && await TryReleaseAsync(upload, scenarioId, ct))
                abandoned = abandoned with { DataUpload = null };
            await runs.WriteAsync(abandoned, ct);
            return abandoned;
        }
        finally
        {
            _lock.Release();
        }
    }

    private static bool NeedsRefresh(TrainingRun run) =>
        !TrainingStates.IsTerminal(run.State) || (run.State == TrainingStates.Completed && run.RegisteredVersion is null) || run.DataUpload is not null;

    /// <summary>끝났고 등록할 것도 없다(실패 · 취소됐거나 후보가 올라갔다).</summary>
    private static bool IsSettled(TrainingRun run) =>
        run.State is TrainingStates.Failed or TrainingStates.Cancelled || run.State == TrainingStates.Completed && run.RegisteredVersion is not null;

    private static bool IsLearnerFailure(Exception ex, CancellationToken ct) =>
        ex is InvalidOperationException or IOException or UnauthorizedAccessException or HttpRequestException
        || ex is TaskCanceledException && !ct.IsCancellationRequested;

    /// <summary>다 쓴 학습 데이터를 학습기에서 지운다 — 실패는 degrade(로그만, 기록에 남겨 다음 조회에서 다시 지운다).</summary>
    private async Task<bool> TryReleaseAsync(string uploadId, string scenarioId, CancellationToken ct)
    {
        try
        {
            await trainer.ReleaseAsync(uploadId, ct);
            return true;
        }
        catch (Exception ex) when (IsLearnerFailure(ex, ct))
        {
            logger.LogWarning(ex, "학습 데이터를 학습기에서 지우지 못했다 — 다음 조회에서 다시 지운다 (scenario={ScenarioId})", scenarioId);
            return false;
        }
    }

    /// <summary>잠금을 쥔 채 한 번의 기록을 학습기의 지금 모습으로 갱신한다(학습기에 닿지 못하면 그대로 둔다).</summary>
    private async Task<TrainingRun> RefreshLockedAsync(TrainingRun run, CancellationToken ct)
    {
        if (IsSettled(run))
        {
            // 끝났고 등록도 끝났다 — 남은 일은 올린 데이터를 지우는 것뿐이다.
            if (run.DataUpload is not { } held || !await TryReleaseAsync(held, run.ScenarioId, ct)) return run;
            var released = run with { DataUpload = null };
            await runs.WriteAsync(released, ct);
            return released;
        }

        TrainingProgress progress;
        string? seenAt;
        if (run.State == TrainingStates.Completed)
        {
            progress = new TrainingProgress(TrainingStates.Completed, run.Message, run.Experiment, run.Metrics); // 등록만 남았다
            seenAt = run.LearnerSeenAt;
        }
        else
        {
            try
            {
                progress = await trainer.GetAsync(run.JobId ?? "", ct);
                seenAt = Now();
                health?.Succeeded(Health.JudgeRoles.Training);
            }
            catch (Exception ex) when (ex is InvalidOperationException or HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                logger.LogWarning(ex, "학습 상태를 읽지 못했다 — 기록을 그대로 둔다 (scenario={ScenarioId}, run={RunId})", run.ScenarioId, run.RunId);
                health?.Failed(Health.JudgeRoles.Training, ex.Message);
                return run;
            }
        }

        var now = Now();
        var updated = run with
        {
            State = progress.State,
            Message = progress.Message,
            Experiment = progress.Experiment ?? run.Experiment,
            Metrics = progress.Metrics ?? run.Metrics,
            LearnerSeenAt = seenAt,
            UpdatedAt = now,
            CompletedAt = TrainingStates.IsTerminal(progress.State) ? run.CompletedAt ?? now : null,
        };

        if (updated.State == TrainingStates.Completed && updated.RegisteredVersion is null)
        {
            if (updated.Experiment is null)
            {
                updated = updated with { State = TrainingStates.Failed, Message = "학습이 끝났는데 학습기가 실험 id 를 주지 않았다 — 후보를 등록하지 못했다" };
            }
            else
            {
                // 후보 버전 — 승격하지 않는다(active 불변). 승격은 사람이 레지스트리 · 권한 관문으로 한다.
                // 등록과 기록 저장 사이에 엔진이 죽었다면 후보는 이미 올라가 있다 — 같은 학습(모델 칸 · 데이터셋 · 실험)의 판이 있으면 이어받는다
                // (기록의 «등록은 멱등» 이 크래시 창에서도 참이게; 실험 id 는 한 학습의 결과라 같은 셋이 두 번 나오지 않는다).
                var existing = (await registry.ListVersionsAsync(run.ScenarioId, ct)).FirstOrDefault(v =>
                    v.ModelName == run.ModelName && v.ExportId == run.ExportId && v.Experiment == updated.Experiment);
                var version = existing?.Version ?? await registry.RegisterAsync(run.ScenarioId, new ModelRegistration
                {
                    ModelName = run.ModelName,
                    ExportId = run.ExportId,
                    Experiment = updated.Experiment,
                    Metrics = updated.Metrics,
                    Classes = await exporter.ReadManifestAsync(run.ScenarioId, run.ExportId, ct) is { } dataset ? ModelClasses.Of(dataset) : null,
                    Note = $"학습 {run.RunId}",
                    By = run.StartedBy,
                }, ct);
                updated = updated with { RegisteredVersion = version };
            }
        }

        // 학습이 끝났으면(등록까지 끝난 뒤) 올린 데이터를 지운다 — 실패하면 칸을 남겨 다음 조회에서 다시.
        if (updated.DataUpload is { } upload && IsSettled(updated) && await TryReleaseAsync(upload, run.ScenarioId, ct))
            updated = updated with { DataUpload = null };

        if (updated != run) await runs.WriteAsync(updated, ct);
        return updated;
    }

    private static string Now() => DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);

    /// <summary>이 호출이 만든 export 를 지우고 그 예외를 돌려준다 — 지우기 실패는 degrade(로그만, 데이터셋 목록에 남는다).</summary>
    private TrainingRefusedException Discarding(string scenarioId, string? exportId, TrainingRefusedException refusal)
    {
        if (exportId is null) return refusal;
        try
        {
            var dir = paths.DatasetDir(scenarioId, exportId);
            if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            logger.LogWarning(ex, "시작하지 못한 학습의 데이터셋을 지우지 못함 (scenario={ScenarioId}, export={ExportId})", scenarioId, exportId);
        }
        return refusal;
    }

    /// <summary>타임스탬프로 시작하는 id(정렬 가능 + 충돌 방지 짧은 suffix) — <see cref="StoragePaths.Id"/> 허용 문자만.</summary>
    private static string NewId() =>
        DateTime.UtcNow.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture) + "-" + Guid.NewGuid().ToString("N")[..6];
}
