using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Inspection;
using UVision.Api.Services.Training;
using UVision.Api.Storage;

namespace UVision.Api.Services.Scenarios;

/// <summary>
/// 판정 기준 글을 쓰기 전에 시험한다 — 답이 있는 사진에 지금 글과 새 글로 새로 물어 나란히 놓고 판결한다. 판정과 같은 길로 묻고
/// (<see cref="InspectionPipeline.AskTierAsync"/>) 판정 · 메트릭 · 장부 어디에도 쓰지 않는다. 글을 바꾸지 않는다 — 저장은 사람의 일이다.
/// <para>한 사진에 한 번에 하나씩 묻고, 라인이 판정하는 동안은 기다린다. 사진마다 저장하므로 멈추거나 엔진이 다시 켜져도 물은 답은 남는다.</para>
/// </summary>
public sealed class CriteriaTrials(
    IScenarioStore scenarios, IInspectionStore inspections, ILabelStore labels, InspectionPipeline pipeline,
    StoragePaths paths, TrainingOptions options, IHostApplicationLifetime lifetime, ILogger<CriteriaTrials> logger, TimeProvider? clock = null)
{
    /// <summary>한 번의 시험이 묻는 사진의 상한 — 사진마다 모델을 두 번 부른다. 시험지 먼저, 최근에 답한 것 먼저.</summary>
    public const int MaxPhotos = 100;

    /// <summary>모델이 이만큼 이어서 답하지 않으면 멈춘다 — 한 장의 실패(깨진 사진 · 한 번의 시간 초과)는 그 장만 건너뛴다.</summary>
    private const int SilentLimit = 3;

    // 쉬지 않는 라인이면 시험이 영영 나아가지 않는다 — 이만큼 기다린 뒤에는 한 장을 묻는다.
    private static readonly TimeSpan MaxYield = TimeSpan.FromSeconds(20);

    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    private readonly ConcurrentDictionary<string, Run> _running = new(StringComparer.Ordinal);

    // 시작 · 멈춤이 겹치지 않게 — 같은 시나리오를 두 번 시작하지 않는다.
    private readonly SemaphoreSlim _gate = new(1, 1);

    /// <summary>없는 시나리오면 null.</summary>
    public async Task<CriteriaStatus?> StatusAsync(string scenarioId, CancellationToken ct)
    {
        if (await scenarios.GetAsync(scenarioId, ct) is not { } scenario) return null;
        var trials = await ListAsync(scenarioId, ct);
        var mustCatch = MustCatch(scenario);
        var last = trials.LastOrDefault();
        var why = Unavailable(scenario);
        // 화면이 진행을 자주 묻는다 — 도는 동안은 시작할 때 센 것을 쓰고 라벨을 다시 훑지 않는다.
        var (photos, exam) = why is not null ? (0, 0)
            : _running.TryGetValue(scenarioId, out var run) && !run.Work.IsCompleted ? (run.Photos, run.ExamPhotos)
            : Count(await SheetAsync(scenario, ct));
        return new()
        {
            Unavailable = why,
            Photos = photos,
            ExamPhotos = exam,
            PhotosNeeded = options.DuelMinPhotos,
            Trial = last,
            TrialSummary = last is null ? null : CriteriaTrialJudge.Summarize(last, mustCatch),
            Changes = [.. (await ReadChangesAsync(scenarioId, ct)).Select(c => c with
            {
                // 바꾸기 전에 끝난 시험 가운데 같은 두 글을 견준 마지막 것.
                Trial = trials.LastOrDefault(t => t.Verdict is not null && t.Current.Trim() == c.From.Trim() && t.Proposed.Trim() == c.To.Trim()
                    && string.CompareOrdinal(t.FinishedAt, c.At) <= 0) is { } t ? CriteriaTrialJudge.Summarize(t, mustCatch) : null,
            }).Reverse()],
        };
    }

    /// <summary>시험을 시작하거나, 같은 두 글의 멈춘 · 실패한 시험을 이어서 한다.</summary>
    public async Task<CriteriaTrialStart> StartAsync(string scenarioId, string proposed, CancellationToken ct)
    {
        if (await scenarios.GetAsync(scenarioId, ct) is not { } scenario) return new CriteriaTrialStart.NotFound();
        if (Unavailable(scenario) is { } why) return new CriteriaTrialStart.Rejected(why);
        if (proposed.Trim() == scenario.Criteria.Trim()) return new CriteriaTrialStart.Rejected("새 글이 지금 쓰는 판정 기준과 같다");

        await _gate.WaitAsync(ct);
        try
        {
            if (IsRunning(scenarioId)) return new CriteriaTrialStart.Busy();
            var trials = await ListAsync(scenarioId, ct);
            var last = trials.LastOrDefault();
            var unfinished = last is { State: not CriteriaTrialStates.Done } ? last : null;
            // 시작한 뒤 지금 글이 바뀌었으면 이어 할 수 없다 — 앞의 답은 다른 글의 것이다.
            var resumed = unfinished?.Current == scenario.Criteria && unfinished.Proposed == proposed ? unfinished : null;
            var asked = (resumed?.Items ?? []).Select(i => CriteriaTrialJudge.Key(i.Date, i.ImageId)).ToHashSet(StringComparer.Ordinal);
            var all = await SheetAsync(scenario, ct);
            var sheet = all.Where(c => !asked.Contains(CriteriaTrialJudge.Key(c.Date, c.ImageId))).ToList();
            if (sheet.Count == 0 && asked.Count == 0) return new CriteriaTrialStart.Rejected("답이 있는 사진이 없다 — «사진 확인» 에서 답한 사진으로 시험한다");

            var trial = new CriteriaTrial
            {
                // 끝나지 않은 시험은 새 시험이 그 자리를 쓴다 — 판결을 보지 못했으니 되풀이로 세지 않는다.
                Number = (unfinished ?? last)?.Number is { } n ? unfinished is null ? n + 1 : n : 1,
                Current = scenario.Criteria,
                Proposed = proposed,
                State = CriteriaTrialStates.Running,
                StartedAt = resumed?.StartedAt ?? Now(),
                Planned = asked.Count + sheet.Count,
                Items = resumed?.Items ?? [],
            };
            await WriteAsync(scenarioId, trial, ct);
            var stop = CancellationTokenSource.CreateLinkedTokenSource(lifetime.ApplicationStopping);
            var (photos, exam) = Count(all);
            _running[scenarioId] = new(stop, Task.Run(() => RunAsync(scenario, trial, sheet, stop.Token), CancellationToken.None), photos, exam);
            return new CriteriaTrialStart.Started(trial);
        }
        finally { _gate.Release(); }
    }

    /// <summary>돌고 있는 시험을 멈춘다 — 물은 답은 남는다. 돌고 있지 않으면 false.</summary>
    public async Task<bool> StopAsync(string scenarioId, CancellationToken ct)
    {
        if (!_running.TryGetValue(scenarioId, out var run) || run.Work.IsCompleted) return false;
        await run.Stop.CancelAsync();
        await run.Work.WaitAsync(ct);
        return true;
    }

    private bool IsRunning(string scenarioId) => _running.TryGetValue(scenarioId, out var run) && !run.Work.IsCompleted;

    private static (int Photos, int Exam) Count(IReadOnlyList<TrainingCandidate> sheet) => (sheet.Count, sheet.Count(c => c.Exam));

    private sealed record Run(CancellationTokenSource Stop, Task Work, int Photos, int ExamPhotos);

    private async Task RunAsync(Scenario scenario, CriteriaTrial trial, IReadOnlyList<TrainingCandidate> sheet, CancellationToken stop)
    {
        var id = scenario.ScenarioId;
        var effective = EffectiveScenario.Resolve(scenario, mlEnabled: false);
        int skipped = 0, silent = 0;
        try
        {
            foreach (var photo in sheet)
            {
                if (await inspections.ReadImageAsync(id, photo.Date, photo.ImageId, stop) is not { } image)
                {
                    trial = trial with { Skipped = ++skipped };
                    continue;
                }
                string? current, proposed;
                try
                {
                    current = await AskAsync(scenario, image.Data, stop);
                    proposed = await AskAsync(scenario with { Criteria = trial.Proposed }, image.Data, stop);
                    silent = 0;
                }
                catch (JudgeSilentException) when (++silent < SilentLimit)
                {
                    trial = trial with { Skipped = ++skipped };
                    continue;
                }
                trial = trial with
                {
                    Items = [.. trial.Items, new CriteriaTrialItem
                    {
                        Date = photo.Date, ImageId = photo.ImageId, Truth = effective.ClassFor(photo.Label) ?? photo.Label,
                        Current = current, Proposed = proposed, Exam = photo.Exam, SawPrediction = photo.SawPrediction, GroupId = photo.GroupId,
                    }],
                };
                // 묻는 사이 시나리오가 지워졌으면 멈춘다 — 저장이 그 폴더를 되살리지 않게.
                if (await scenarios.GetAsync(id, stop) is null) return;
                await WriteAsync(id, trial, stop);
            }
            if (trial.Items.Count == 0) throw new JudgeSilentException();
            var seen = (await ListAsync(id, stop)).Where(t => t.Number != trial.Number)
                .SelectMany(t => t.Items).Select(i => CriteriaTrialJudge.Key(i.Date, i.ImageId)).ToHashSet(StringComparer.Ordinal);
            trial = CriteriaTrialJudge.Judge(trial, MustCatch(scenario), seen, options.DuelMinPhotos, options.DuelMargin)
                with { State = CriteriaTrialStates.Done };
        }
        catch (OperationCanceledException) { trial = trial with { State = CriteriaTrialStates.Stopped }; }
        catch (JudgeSilentException) { trial = trial with { State = CriteriaTrialStates.Failed }; }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "기준 글 시험이 멈췄다 (scenario={ScenarioId}, number={Number})", id, trial.Number);
            trial = trial with { State = CriteriaTrialStates.Failed };
        }

        try
        {
            // 도는 사이 시나리오가 지워졌으면 그 폴더를 되살리지 않는다.
            if (await scenarios.GetAsync(id, CancellationToken.None) is not null)
                await WriteAsync(id, trial with { FinishedAt = Now() }, CancellationToken.None);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            logger.LogWarning(ex, "기준 글 시험의 끝을 적지 못했다 (scenario={ScenarioId}, number={Number})", id, trial.Number);
        }
    }

    /// <summary>라인과 같은 방식으로 한 번 묻는다 — 보류면 null, 답을 받지 못했으면 <see cref="JudgeSilentException"/>.</summary>
    private async Task<string?> AskAsync(Scenario scenario, ReadOnlyMemory<byte> image, CancellationToken ct)
    {
        await YieldToLineAsync(ct);
        var opinion = await pipeline.AskTierAsync(scenario, null, image, ScenarioVocabulary.VlmTier, ct);
        if (opinion.Reason == InspectionPipeline.VlmUnavailable) throw new JudgeSilentException();
        return opinion.Status == "answered" ? opinion.Class : null;
    }

    private async Task YieldToLineAsync(CancellationToken ct)
    {
        var until = _clock.GetTimestamp();
        while (pipeline.Judging > 0 && _clock.GetElapsedTime(until) < MaxYield)
            await Task.Delay(TimeSpan.FromMilliseconds(200), _clock, ct);
    }

    /// <summary>물을 사진 — 시험지가 판결할 만큼 있으면 그것만, 모자라면 답이 있는 다른 사진도(사진별 답을 보는 데만 쓴다).</summary>
    private async Task<IReadOnlyList<TrainingCandidate>> SheetAsync(Scenario scenario, CancellationToken ct)
    {
        var effective = EffectiveScenario.Resolve(scenario, mlEnabled: false);
        var usable = (await new TrainingCandidateSource(inspections, labels).LoadAsync(scenario.ScenarioId, ct)).Items
            .Where(c => !c.Conflicted && effective.Declares(c.Label)).ToList();
        var enough = usable.Count(c => c.Exam) >= options.DuelMinPhotos;
        return [.. usable.Where(c => c.Exam || !enough)
            .OrderByDescending(c => c.Exam).ThenByDescending(c => c.LabeledAt, StringComparer.Ordinal).Take(MaxPhotos)];
    }

    private static string? Unavailable(Scenario scenario)
    {
        var type = ScenarioTypes.Of(scenario.Type);
        return type is { TakesPhotos: true, Trainable: true } ? null : "검사 · 다중 분류 시나리오의 판정 기준만 시험할 수 있다 — 다른 유형은 사진 한 장의 정답이 정해져 있지 않다";
    }

    private static IReadOnlyList<string> MustCatch(Scenario scenario) => ModelDuels.MustCatch(EffectiveScenario.Resolve(scenario, mlEnabled: false));

    /// <summary>번호 순서의 시험들 — 돌고 있지 않은 <c>running</c> 은 엔진이 꺼진 것이라 <c>stopped</c> 로 읽는다.</summary>
    private async Task<IReadOnlyList<CriteriaTrial>> ListAsync(string scenarioId, CancellationToken ct)
    {
        var found = new List<CriteriaTrial>();
        var dir = paths.CriteriaTrialsDir(scenarioId);
        if (!Directory.Exists(dir)) return found;
        var running = IsRunning(scenarioId);
        foreach (var file in Directory.EnumerateFiles(dir, "*.json"))
            if (await ModelDuels.ReadAsync<CriteriaTrial>(file, ct) is { } trial)
                found.Add(trial.State == CriteriaTrialStates.Running && !running ? trial with { State = CriteriaTrialStates.Stopped } : trial);
        return [.. found.OrderBy(t => t.Number)];
    }

    private async Task<IReadOnlyList<CriteriaChange>> ReadChangesAsync(string scenarioId, CancellationToken ct)
    {
        var path = paths.CriteriaLog(scenarioId);
        if (!File.Exists(path)) return [];
        var changes = new List<CriteriaChange>();
        await using var stream = await StoragePaths.OpenReadResilientAsync(path, ct);
        using var reader = new StreamReader(stream);
        while (await reader.ReadLineAsync(ct) is { } line)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            try { if (JsonSerializer.Deserialize<CriteriaChange>(line, StoragePaths.Json) is { } change) changes.Add(change); }
            catch (JsonException) { /* 잘린 줄 — 나머지는 그대로 읽는다 */ }
        }
        return changes;
    }

    private Task WriteAsync(string scenarioId, CriteriaTrial trial, CancellationToken ct) =>
        ModelDuels.WriteAsync(paths.CriteriaTrialFile(scenarioId, trial.Number), trial, ct);

    private string Now() => _clock.GetUtcNow().ToString("O", CultureInfo.InvariantCulture);

    /// <summary>모델이 답하지 않았다(시간 초과 · 연결 실패 · 읽지 못하는 사진) — 보류와 다르다.</summary>
    private sealed class JudgeSilentException : Exception;
}

/// <summary>시험 시작의 결과 — 호출부(HTTP)가 자기 표현으로 옮긴다.</summary>
public abstract record CriteriaTrialStart
{
    private CriteriaTrialStart() { }

    public sealed record Started(CriteriaTrial Trial) : CriteriaTrialStart;
    public sealed record NotFound : CriteriaTrialStart;
    public sealed record Busy : CriteriaTrialStart;
    public sealed record Rejected(string Reason) : CriteriaTrialStart;
}
