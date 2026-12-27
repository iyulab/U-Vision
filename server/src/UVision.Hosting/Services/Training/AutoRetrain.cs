using System.Globalization;
using HoneAI.Learning;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Dataset;
using UVision.Api.Services.Scenarios;
using UVision.Api.Storage;

namespace UVision.Api.Services.Training;

/// <summary>자동 재학습 판정의 이유 어휘(wire <c>why</c>).</summary>
public static class AutoRetrainWhy
{
    public const string InFlight = "in_flight";
    public const string Interval = "interval";
    public const string NewLabels = "new_labels";
    public const string NewClass = "new_class";
    public const string NotEnoughLabels = "not_enough_labels";
    public const string FirstBuild = "first_build";
    public const string FirstBuildNotReady = "first_build_not_ready";
    public const string BasisUnknown = "basis_unknown";
}

/// <summary>
/// 자동 재학습 판정의 입력 — 순수 판정(<see cref="AutoRetrainPlanner"/>)이 읽는 것 전부.
/// </summary>
/// <param name="Runs">이 시나리오의 학습 기록(순서 무관).</param>
/// <param name="HasModel">레지스트리에 판이 하나라도 있는가 — 없으면 첫 모델을 판정한다.</param>
/// <param name="BasisCreatedAt">
/// 새 라벨을 세는 기준 시각 — 마지막으로 <b>완료한</b> 학습이 배운 데이터셋의 생성 시각, 그런 학습이 없으면 서빙 판의 데이터셋. 모르면 null.
/// 실패한 학습은 기준이 아니다(배운 것이 없다) — 최소 간격에만 센다.
/// </param>
/// <param name="Selected">지금 학습에 쓸 확정 라벨(<see cref="TrainingSetSelector"/>).</param>
/// <param name="Scope">시나리오의 규칙과 받는 클래스.</param>
/// <param name="BasisClasses">그 기준의 학습이 배운 클래스 — 모르면 null(새 클래스를 가리지 않는다).</param>
/// <param name="LastAttempt">마지막 자동 시작 시도(시작하지 못한 시도는 학습 기록이 없어 여기로만 안다).</param>
public sealed record AutoRetrainInput(
    IReadOnlyList<TrainingRun> Runs,
    bool HasModel,
    string? BasisCreatedAt,
    IReadOnlyList<TrainingCandidate> Selected,
    TrainingScope Scope,
    TrainingAutoAttempt? LastAttempt,
    IReadOnlyList<string>? BasisClasses = null);

/// <summary>판정 — <see cref="Start"/> 면 지금 시작한다.</summary>
public sealed record AutoRetrainPlan(
    bool Start, string Why, int? NewLabels, int Threshold, DateTimeOffset? NextEligibleAt, string PolicyReason,
    IReadOnlyList<string>? NewClasses = null);

/// <summary>
/// 자동 재학습 판정(순수) — 재학습은 HoneAI <see cref="RetrainPolicy"/>(새 라벨 · 최소 간격 · 한 번에 하나)가 정하고, 첫 모델은 학습 준비의
/// 기준(<c>min_per_class</c> 를 채운 클래스가 둘 이상)이 정한다. 배운 적 없는 클래스가 기준을 채우면 새 라벨 수와 상관없이 다시 배운다. 낡음 · 강등 신호는 아직 재지 않는다(false) — 새 라벨과 새 클래스만 재학습을 연다.
/// </summary>
public static class AutoRetrainPlanner
{
    public static AutoRetrainPlan Decide(AutoRetrainInput input, TimeSpan minimumInterval, DateTimeOffset now)
    {
        var inFlight = input.Runs.Any(r => !TrainingStates.IsTerminal(r.State));
        // 사람이 멈춘 학습은 멈춘 때부터 센다 — 시작한 때부터 세면, 오래 돌던 학습을 멈추자마자 엔진이 같은 학습을 다시 시작할 수 있다.
        var lastTrainedAt = Latest(input.Runs
            .Select(r => r.State == TrainingStates.Cancelled ? r.CancelRequestedAt ?? r.StartedAt : r.StartedAt)
            .Append(input.LastAttempt?.At));
        DateTimeOffset? nextEligible = lastTrainedAt is { } last ? last + minimumInterval : null;

        if (!input.HasModel)
        {
            var least = input.Scope.Opening(input.Scope.Count(input.Selected));
            var threshold = input.Scope.Rules.MinPerClass;
            if (inFlight) return new(false, AutoRetrainWhy.InFlight, least, threshold, null, "a run is under way");
            if (nextEligible is { } at && now < at) return new(false, AutoRetrainWhy.Interval, least, threshold, at, "under the minimum interval");
            return least >= threshold
                ? new(true, AutoRetrainWhy.FirstBuild, input.Selected.Count, threshold, null, $"two or more classes have at least {threshold} labels")
                : new(false, AutoRetrainWhy.FirstBuildNotReady, least, threshold, null, $"the second class has {least} labels, under {threshold}");
        }

        var minimum = input.Scope.Rules.RebuildMinNewLabels;
        int? fresh = TryParse(input.BasisCreatedAt, out var since)
            ? input.Selected.Count(c => TryParse(c.LabeledAt, out var labeledAt) && labeledAt > since)
            : null;
        var decision = new RetrainPolicy { MinimumNewLabels = minimum, MinimumInterval = minimumInterval }
            .Decide(new RetrainSignals { LastTrainedAt = lastTrainedAt, RunInFlight = inFlight, NewLabels = fresh ?? 0 }, now);

        if (inFlight) return new(false, AutoRetrainWhy.InFlight, fresh, minimum, null, decision.Reason);
        if (nextEligible is { } eligible && now < eligible) return new(false, AutoRetrainWhy.Interval, fresh, minimum, eligible, decision.Reason);
        // 무엇에 견줘 «새» 인지 모르면 세지 않는다 — 0 으로 세어 «아직 아니다» 로 보이지 않게 이유를 따로 둔다.
        if (fresh is null) return new(false, AutoRetrainWhy.BasisUnknown, null, minimum, null, "the model's training data is unknown");
        // 모델이 모르던 클래스가 기준을 채웠다 — 배우기 전까지 그 클래스는 전용 모델이 답할 수 없으니 새 라벨 수를 기다리지 않는다.
        if (input.BasisClasses is { } known
            && input.Selected.Select(c => c.Label).Distinct(StringComparer.OrdinalIgnoreCase).Where(l => !known.Contains(l, StringComparer.OrdinalIgnoreCase)).ToList()
                is { Count: > 0 } learnable)
            return new(true, AutoRetrainWhy.NewClass, input.Selected.Count(c => learnable.Contains(c.Label, StringComparer.OrdinalIgnoreCase)),
                input.Scope.Rules.MinPerClass, null, "a class the model was not taught has enough labels", learnable);
        return decision.Start
            ? new(true, AutoRetrainWhy.NewLabels, fresh, minimum, null, decision.Reason)
            : new(false, AutoRetrainWhy.NotEnoughLabels, fresh, minimum, null, decision.Reason);
    }

    private static DateTimeOffset? Latest(IEnumerable<string?> isoTimes)
    {
        DateTimeOffset? latest = null;
        foreach (var iso in isoTimes)
            if (TryParse(iso, out var t) && (latest is null || t > latest))
                latest = t;
        return latest;
    }

    private static bool TryParse(string? iso, out DateTimeOffset value)
    {
        value = default;
        return iso is not null && DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out value);
    }
}

/// <summary>
/// 자동 재학습의 오케스트레이션 — 판정의 입력을 저장소에서 모으고(<see cref="PlanAsync"/>), 판정이 «시작» 이면 <see cref="TrainingService"/>
/// 로 시작한다(<see cref="TickAsync"/>). 같은 판정을 콘솔(학습 목록의 <c>auto</c>)과 점검이 함께 쓴다 — 두 곳이 다른 말을 하지 않게.
/// 끝난 학습은 후보로 올라갈 뿐이다 — 쓰는 판으로 바뀌는 것은 겨루기 뒤다(<see cref="ModelSwaps"/>).
/// </summary>
public sealed class AutoRetrainer(
    TrainingService training, ITrainingRunStore runs, IScenarioStore scenarios, IInspectionStore inspections, ILabelStore labels,
    IModelRegistry registry, IDatasetExporter exporter, StoragePaths paths, TrainingOptions options, ModelHistory history, ILogger<AutoRetrainer> logger,
    TimeProvider? clock = null)
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public bool Enabled => training.Enabled && options.AutoRetrain;

    /// <summary>
    /// 지금의 판정 — 학습하지 않는 시나리오 · 없는 시나리오면 null. <paramref name="current"/> 는 이미 읽은 학습 기록(없으면 저장소에서).
    /// </summary>
    public async Task<(AutoRetrainPlan Plan, TrainingAutoAttempt? LastAttempt)?> PlanAsync(
        string scenarioId, IReadOnlyList<TrainingRun>? current, CancellationToken ct)
    {
        var scenario = await scenarios.GetAsync(scenarioId, ct);
        if (scenario is null) return null;
        var type = ScenarioTypes.Of(scenario.Type);
        if (!type.TakesPhotos || type.NotTrainableBecause is not null) return null;

        var effective = EffectiveScenario.Resolve(scenario, mlEnabled: false);
        var all = current ?? await runs.ListAsync(scenarioId, ct);
        var hasModel = (await registry.ListVersionsAsync(scenarioId, ct)).Count > 0;
        var lastAttempt = await ReadAttemptAsync(scenarioId, ct);
        // 진행 중이면 답은 정해져 있다 — 콘솔이 진행 중에 몇 초마다 다시 읽으므로 라벨 전체를 읽지 않고 끝낸다.
        if (all.Any(r => !TrainingStates.IsTerminal(r.State)))
            return (new AutoRetrainPlan(false, AutoRetrainWhy.InFlight, null,
                hasModel ? effective.Training.RebuildMinNewLabels : effective.Training.MinPerClass, null, "a run is under way"), lastAttempt);

        var candidates = await new TrainingCandidateSource(inspections, labels).LoadAsync(scenarioId, ct);
        var scope = TrainingScope.Of(effective);
        var basis = await BasisAsync(scenarioId, all, ct);
        var input = new AutoRetrainInput(all, hasModel, basis?.CreatedAt, TrainingSetSelector.Select(candidates.Items, scope).Selected,
            scope, lastAttempt, basis is null ? null : ModelClasses.Of(basis));
        return (AutoRetrainPlanner.Decide(input, TimeSpan.FromHours(options.AutoRetrainMinIntervalHours), _clock.GetUtcNow()), lastAttempt);
    }

    /// <summary>판정이 «시작» 이면 시작한다 — 시작한 학습 또는 null. 시작하지 못하면 그 사정을 시도 기록에 남긴다(최소 간격에 센다).</summary>
    public async Task<TrainingRun?> TickAsync(string scenarioId, CancellationToken ct)
    {
        if (!Enabled) return null;
        var current = await training.ListAsync(scenarioId, ct); // 진행 중인 학습을 당겨 와 끝난 것을 후보로 올린다
        if (await PlanAsync(scenarioId, current, ct) is not ({ Start: true } plan, _)) return null;

        var at = _clock.GetUtcNow().ToString("O", CultureInfo.InvariantCulture);
        try
        {
            var run = await training.StartAsync(scenarioId, exportId: null, by: null, ct,
                new TrainingAutoStart { Why = plan.Why, NewLabels = plan.NewLabels ?? 0, Threshold = plan.Threshold, Classes = plan.NewClasses });
            await WriteAttemptAsync(scenarioId, new TrainingAutoAttempt { At = at, Outcome = "started", RunId = run.RunId }, ct);
            logger.LogInformation("자동 학습 시작 (scenario={ScenarioId}, run={RunId}, why={Why}, new_labels={NewLabels})",
                scenarioId, run.RunId, plan.Why, plan.NewLabels);
            return run;
        }
        catch (TrainingRefusedException ex)
        {
            // 사람이 막 시작한 학습과 겹친 409 도 여기로 온다 — 시도로 적어 두면 최소 간격 동안 다시 묻지 않는다(진행 중인 학습이 어차피 막는다).
            await WriteAttemptAsync(scenarioId, new TrainingAutoAttempt { At = at, Outcome = "failed", Detail = ex.Message }, ct);
            await history.NotStartedAsync(scenarioId, at, ex.Message);
            logger.LogWarning("자동 학습을 시작하지 못함 (scenario={ScenarioId}, status={Status}): {Detail}", scenarioId, ex.StatusCode, ex.Message);
            return null;
        }
    }

    /// <summary>마지막으로 완료한 학습이 배운 데이터셋, 없으면 서빙 판의 데이터셋 — 모르면 null.</summary>
    private async Task<DatasetExportManifest?> BasisAsync(string scenarioId, IReadOnlyList<TrainingRun> all, CancellationToken ct)
    {
        var lastCompleted = all.Where(r => r.State == TrainingStates.Completed)
            .OrderByDescending(r => r.StartedAt, StringComparer.Ordinal).FirstOrDefault();
        var exportId = lastCompleted?.ExportId;
        if (exportId is null
            && (await registry.ReadPointerAsync(scenarioId, ct))?.ActiveVersion is { } active
            && await registry.ReadManifestAsync(scenarioId, active, ct) is { ExportId: { } served })
            exportId = served;
        return exportId is null ? null : await exporter.ReadManifestAsync(scenarioId, exportId, ct);
    }

    private async Task<TrainingAutoAttempt?> ReadAttemptAsync(string scenarioId, CancellationToken ct)
    {
        var file = paths.TrainingAutoAttemptFile(scenarioId);
        if (!File.Exists(file)) return null;
        try
        {
            await using var stream = await StoragePaths.OpenReadResilientAsync(file, ct);
            return await System.Text.Json.JsonSerializer.DeserializeAsync<TrainingAutoAttempt>(stream, StoragePaths.Json, ct);
        }
        catch (System.Text.Json.JsonException)
        {
            return null; // 잘린 파일 — 시도가 없던 것으로(다음 시도가 다시 쓴다)
        }
    }

    private Task WriteAttemptAsync(string scenarioId, TrainingAutoAttempt attempt, CancellationToken ct)
    {
        var file = paths.TrainingAutoAttemptFile(scenarioId);
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        return StoragePaths.AtomicWriteJsonAsync(file, attempt, ct);
    }
}

/// <summary>
/// 학습 점검 타이머 — 학습기가 켜져 있으면 <see cref="TrainingOptions.AutoRetrainCheckMinutes"/> 마다 학습하는 시나리오마다 진행 중인 학습을
/// 당겨 와 끝난 것을 후보로 올리고(콘솔을 열지 않아도), 자동 재학습이 켜져 있으면 시작할지 보고, 새 판이 있으면 쓰는 판과 겨루고, 이긴 판으로 바꾸거나 바꾼 판을 지켜본다. 학습기가 꺼져 있으면 바로 끝난다(부수효과 0).
/// 한 시나리오의 실패는 그 시나리오만 — 다음 시나리오 · 다음 주기는 그대로 돈다.
/// </summary>
public sealed class AutoRetrainService(
    AutoRetrainer auto, TrainingService training, ModelDuels duels, ModelSwaps swaps, IScenarioStore scenarios, TrainingOptions options, ILogger<AutoRetrainService> log)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!training.Enabled)
            return;
        var delay = TimeSpan.FromMinutes(Math.Max(1, options.AutoRetrainCheckMinutes));
        while (!stoppingToken.IsCancellationRequested)
        {
            try { await Task.Delay(delay, stoppingToken); }
            catch (OperationCanceledException) { break; }
            await CheckOnceAsync(stoppingToken);
        }
    }

    /// <summary>한 번의 점검 — 시나리오마다 따로 잡는다.</summary>
    public async Task CheckOnceAsync(CancellationToken ct)
    {
        IReadOnlyList<Scenario> all;
        try { all = await scenarios.ListAsync(ct); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
        catch (Exception ex) { log.LogWarning(ex, "학습 점검 — 시나리오 목록을 읽지 못함, 다음 주기 재시도"); return; }

        foreach (var scenario in all)
        {
            var type = ScenarioTypes.Of(scenario.Type);
            if (!type.TakesPhotos || type.NotTrainableBecause is not null) continue;
            try
            {
                if (auto.Enabled) await auto.TickAsync(scenario.ScenarioId, ct);
                else await training.ListAsync(scenario.ScenarioId, ct);
                await duels.TickAsync(scenario.ScenarioId, ct); // 방금 올라온 후보도 이 점검에서 겨룬다
                await swaps.TickAsync(scenario.ScenarioId, ct);
            }
            // 종료 신호만 점검을 끝낸다 — 학습기 호출의 시간 초과도 OperationCanceledException 이다.
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
            catch (Exception ex) { log.LogWarning(ex, "학습 점검 실패 (scenario={ScenarioId}) — 다음 주기 재시도", scenario.ScenarioId); }
        }
    }
}
