using System.Globalization;
using System.Text.Json;
using HoneAI.Trust;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Authority;
using UVision.Api.Services.Scenarios;
using UVision.Api.Storage;

namespace UVision.Api.Services.Training;

/// <summary>
/// «나빠진 것이 분명한가»(순수) — 두 판이 갈린 사진만 세는 정확 부호 검정(한쪽 2.5%). 겨루기의 부트스트랩 구간을 쓰지 않는 까닭: 되돌림은 여러 번
/// 들여다보며 정하는데, 갈린 사진이 몇 장뿐일 때 그 구간은 너무 쉽게 «분명하다» 고 한다. 여섯 장이 모두 한쪽으로 갈려야 처음으로 분명해진다.
/// </summary>
public static class RollbackJudge
{
    private const double Alpha = 0.025;

    public static IReadOnlyList<DuelRule> Judge(IReadOnlyList<DuelItem> items, IReadOnlyList<string> mustCatch)
    {
        bool Caught(string answer) => mustCatch.Any(m => DuelJudge.Same(answer, m));
        var rules = new List<DuelRule> { Rule("worse", items, i => DuelJudge.Same(i.Candidate, i.Truth), i => DuelJudge.Same(i.Champion, i.Truth)) };
        foreach (var id in mustCatch)
            rules.Add(Rule("worse_miss", [.. items.Where(i => DuelJudge.Same(i.Truth, id))], i => Caught(i.Candidate), i => Caught(i.Champion)) with { Class = id });
        return rules;
    }

    private static DuelRule Rule(string name, IReadOnlyList<DuelItem> items, Func<DuelItem, bool> now, Func<DuelItem, bool> before)
    {
        // 같은 물건의 사진들은 표 하나다 — 두 장이 함께 갈린 것을 두 번 세면 «분명하다» 가 너무 쉽게 선다.
        var votes = items.GroupBy(i => i.GroupId ?? i.ImageId, StringComparer.Ordinal)
            .Select(g => g.Sum(i => (now(i) ? 1 : 0) - (before(i) ? 1 : 0))).ToList();
        int worse = votes.Count(v => v < 0), better = votes.Count(v => v > 0);
        return new() { Rule = name, Passed = !ClearlyMore(worse, better), Value = worse, Limit = better, Photos = items.Count };
    }

    /// <summary>둘이 같다면 갈린 사진이 이만큼 한쪽으로 쏠릴 확률이 2.5% 이하인가.</summary>
    public static bool ClearlyMore(int worse, int better)
    {
        var n = worse + better;
        if (worse <= better) return false;
        double term = Math.Pow(0.5, n), tail = 0; // C(n, n) / 2^n 부터 아래로
        for (var k = n; k >= worse; k--)
        {
            tail += term;
            term *= (double)k / (n - k + 1);
        }
        return tail <= Alpha;
    }
}

/// <summary>
/// 겨루기를 통과한 판으로 바꾸고, 바꾼 뒤 앞 판과 견주며 지켜보다가 나빠진 것이 분명하면 되돌리고, 되돌림이 잇따르면 교체를 멈춘다.
/// 전용 ML 이 판정 권한을 갖지 않은 단계에서만 — 권한을 가진 단계에서는 쓰는 판을 하나도 옮기지 않는다(되돌림도 판정을 바꾼다).
/// </summary>
public sealed class ModelSwaps(
    ModelDuels duels, IVersionPredictor predictor, IModelRegistry registry, IAuthorityStore authority,
    StoragePaths paths, TrainingOptions options, ILogger<ModelSwaps> logger, TimeProvider? clock = null)
{
    public const string Engine = "engine";
    internal const int Looks = 4; // 지켜보기는 겨루기 한 번의 장수마다 한 번, 네 번까지
    internal static readonly TimeSpan HoldWindow = TimeSpan.FromDays(90);

    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    // 상태 파일은 읽고-고치고-쓰기다 — 점검과 관리자의 멈춤 · 풀기가 겹친다.
    private readonly SemaphoreSlim _gate = new(1, 1);

    private int Target => options.DuelMinPhotos * Looks;

    /// <summary>지금의 상태 — 없는 시나리오면 null.</summary>
    public async Task<ModelSwapStatus?> StatusAsync(string scenarioId, CancellationToken ct)
    {
        if (await duels.StatusAsync(scenarioId, ct) is not { } duel) return null;
        var state = await ReadAsync(scenarioId, ct);
        var mode = await ModeAsync(scenarioId, duel, state, ct);
        var watch = state.Watch;
        if (watch is { Outcome: null } && mode != "off")
            watch = watch with { Photos = Math.Min(watch.PhotosTarget, (await RowsAsync(scenarioId, watch, ct))?.Exam.Count ?? watch.Photos) };
        return new ModelSwapStatus
        {
            Mode = mode,
            Winner = Winner(duel) is { } won ? new() { Version = won.Candidate, WhyNot = await WhyNotAsync(scenarioId, won, mode, state, ct) } : null,
            Hold = state.Hold,
            Watch = watch,
            Live = watch is null ? null : await ModelDuels.ReadAsync<ModelDuel>(paths.ModelWatchFile(scenarioId, watch.Version, watch.Previous), ct),
            Events = [.. state.Events.Reverse()],
        };
    }

    /// <summary>한 번의 점검 — 지켜보던 판을 먼저 보고, 그 다음 이긴 판으로 바꾼다.</summary>
    public async Task TickAsync(string scenarioId, CancellationToken ct)
    {
        if (!options.AutoSwap || predictor.Unavailable is not null) return;
        await FinishMoveAsync(scenarioId, ct);
        await WatchAsync(scenarioId, ct);

        if (await duels.StatusAsync(scenarioId, ct) is not { } status || Winner(status) is not { } won) return;
        await ChangeAsync(scenarioId, async state =>
        {
            // 멈춤 · 단계 · 쓰는 판은 잠근 뒤에 다시 읽는다 — 겨루는 동안 사람이 바꿨을 수 있다.
            var mode = await ModeAsync(scenarioId, status, state, ct);
            if (await WhyNotAsync(scenarioId, won, mode, state, ct) is not null) return null;
            var at = Now();
            logger.LogInformation("모델 교체 (scenario={ScenarioId}, {From} → {To}, photos={Photos}, wrong={New}/{Old})",
                scenarioId, won.Champion, won.Candidate, won.Photos, won.CandidateWrong, won.ChampionWrong);
            return state with
            {
                Move = new() { From = won.Champion, To = won.Candidate, At = at },
                Watch = new() { Version = won.Candidate, Previous = won.Champion, Since = at, PhotosTarget = Target },
                Events = [.. state.Events, Did("swapped", at, won.Candidate, won.Champion, won.Photos, won.CandidateWrong, won.ChampionWrong)],
            };
        }, ct);
    }

    /// <summary>사람이 교체를 멈춘다 — 이미 멈췄으면 false.</summary>
    public Task<bool> HoldAsync(string scenarioId, string note, string by, CancellationToken ct) => ChangeAsync(scenarioId, state =>
    {
        if (state.Hold is not null) return Task.FromResult<ModelSwapState?>(null);
        var at = Now();
        return Task.FromResult<ModelSwapState?>(state with
        {
            Hold = new() { At = at, By = by, Auto = false, Note = note },
            Events = [.. state.Events, new() { At = at, Kind = "held", Auto = false, By = by, Note = note }],
        });
    }, ct);

    /// <summary>사람이 교체를 다시 연다 — 멈춰 있지 않으면 false. 되돌림 횟수는 여기서부터 다시 센다.</summary>
    public Task<bool> ReopenAsync(string scenarioId, string note, string by, CancellationToken ct) => ChangeAsync(scenarioId, state =>
        Task.FromResult(state.Hold is null ? null : state with
        {
            Hold = null,
            Events = [.. state.Events, new() { At = Now(), Kind = "reopened", Auto = false, By = by, Note = note }],
        }), ct);

    private async Task WatchAsync(string scenarioId, CancellationToken ct)
    {
        if ((await ReadAsync(scenarioId, ct)).Watch is not { Outcome: null } watch) return;
        if ((await registry.ReadPointerAsync(scenarioId, ct))?.ActiveVersion != watch.Version)
        {
            await EndAsync("replaced", null);
            return;
        }
        if (await PersonDecidesAsync(scenarioId, ct) || await RowsAsync(scenarioId, watch, ct) is not { } sheet) return;

        var rows = sheet.Exam.OrderBy(r => r.LabeledAt, StringComparer.Ordinal).Take(watch.PhotosTarget).ToList();
        var look = rows.Count / options.DuelMinPhotos * options.DuelMinPhotos;
        if (look <= watch.Judged) return;

        ModelDuel live;
        try
        {
            live = await CompareAsync(scenarioId, sheet, rows, watch, ct);
        }
        catch (Exception ex) when (ModelDuels.IsServerTrouble(ex, ct))
        {
            var detail = ModelDuels.Describe(ex);
            logger.LogWarning(ex, "바꾼 판을 견주지 못함 — 다음 점검에서 다시 (scenario={ScenarioId}, {Version} vs {Previous})", scenarioId, watch.Version, watch.Previous);
            await ChangeAsync(scenarioId, state => Task.FromResult(Same(state) ? state with { Watch = watch with { LastError = detail } } : null), ct);
            return;
        }

        watch = watch with { Photos = rows.Count, Judged = look, LastError = null };
        if (!live.Passed) await EndAsync("rolled_back", live);
        else if (rows.Count >= watch.PhotosTarget) await EndAsync("kept", live);
        else await ChangeAsync(scenarioId, state => Task.FromResult(Same(state) ? state with { Watch = watch } : null), ct);

        bool Same(ModelSwapState state) => state.Watch is { Outcome: null } w && w.Version == watch.Version && w.Since == watch.Since;

        Task EndAsync(string outcome, ModelDuel? seen) => ChangeAsync(scenarioId, async state =>
        {
            if (!Same(state)) return null;
            var ended = state with { Watch = watch with { Outcome = outcome } };
            if (seen is null) return ended;
            var at = Now();
            if (outcome == "kept")
                return ended with { Events = [.. state.Events, Did("kept", at, watch.Version, watch.Previous, seen.Photos, seen.CandidateWrong, seen.ChampionWrong)] };

            // 견주는 동안 사람이 판을 바꿨거나 ML 에 판정 권한을 줬으면 손대지 않는다.
            if ((await registry.ReadPointerAsync(scenarioId, ct))?.ActiveVersion != watch.Version || await PersonDecidesAsync(scenarioId, ct)) return null;
            ended = ended with
            {
                Move = new() { From = watch.Version, To = watch.Previous, At = at },
                Events = [.. state.Events, Did("rolled_back", at, watch.Previous, watch.Version, seen.Photos, seen.ChampionWrong, seen.CandidateWrong)],
            };
            logger.LogWarning("모델 되돌림 (scenario={ScenarioId}, {From} → {To}, photos={Photos}, wrong={New}/{Old})",
                scenarioId, watch.Version, watch.Previous, seen.Photos, seen.CandidateWrong, seen.ChampionWrong);
            if (ended.Hold is not null || !TooManyRollbacks(ended.Events)) return ended;
            logger.LogWarning("되돌림이 잇따라 교체를 멈춤 (scenario={ScenarioId})", scenarioId);
            return ended with
            {
                Hold = new() { At = at, By = Engine, Auto = true, Note = "" },
                Events = [.. ended.Events, new() { At = at, Kind = "held", Auto = true, By = Engine }],
            };
        }, ct);
    }

    /// <summary>앞에서 물은 사진은 다시 묻지 않는다 — 정답만 지금 라벨로 새로 본다(사람이 고쳤을 수 있다).</summary>
    private async Task<ModelDuel> CompareAsync(
        string scenarioId, ModelDuels.ExamSheet sheet, List<TrainingCandidate> rows, ModelWatch watch, CancellationToken ct)
    {
        var file = paths.ModelWatchFile(scenarioId, watch.Version, watch.Previous);
        var asked = ((await ModelDuels.ReadAsync<ModelDuel>(file, ct))?.Items ?? []).ToDictionary(i => i.ImageId, StringComparer.Ordinal);
        foreach (var item in await duels.AskBothAsync(scenarioId, sheet, [.. rows.Where(r => !asked.ContainsKey(r.ImageId))], ct))
            asked[item.ImageId] = item;
        var items = rows.Where(r => asked.ContainsKey(r.ImageId))
            .Select(r => asked[r.ImageId] with { Truth = sheet.Scenario.ClassFor(r.Label) ?? r.Label }).ToList();
        var rules = RollbackJudge.Judge(items, ModelDuels.MustCatch(sheet.Scenario));
        var live = new ModelDuel
        {
            Candidate = watch.Version,
            Champion = watch.Previous,
            Passed = rules.All(r => r.Passed),
            At = Now(),
            Photos = items.Count,
            CandidateWrong = items.Count(i => !DuelJudge.Same(i.Candidate, i.Truth)),
            ChampionWrong = items.Count(i => !DuelJudge.Same(i.Champion, i.Truth)),
            Rules = rules,
            Items = items,
            Skipped = rows.Count > items.Count ? rows.Count - items.Count : null,
        };
        await ModelDuels.WriteAsync(file, live, ct);
        return live;
    }

    /// <summary>바꾼 뒤 답한 시험지 — 바꾸기를 정한 겨루기의 사진은 뺀다(라벨을 고치면 답한 때가 새로워진다).</summary>
    private async Task<ModelDuels.ExamSheet?> RowsAsync(string scenarioId, ModelWatch watch, CancellationToken ct)
    {
        if (await duels.SheetAsync(scenarioId, watch.Version, watch.Previous, ct) is not { } sheet) return null;
        var decided = await ModelDuels.ReadAsync<ModelDuel>(paths.ModelDuelFile(scenarioId, watch.Version, watch.Previous), ct);
        var used = (decided?.Items ?? []).Select(i => i.ImageId).ToHashSet(StringComparer.Ordinal);
        var since = Time(watch.Since);
        return sheet with { Exam = [.. sheet.Exam.Where(r => !used.Contains(r.ImageId) && Time(r.LabeledAt) > since)] };
    }

    private static ModelDuel? Winner(ModelDuelStatus status) =>
        status is { State: DuelStates.Decided, Duel: { Passed: true } duel } && duel.Candidate == status.Candidate && duel.Champion == status.Champion ? duel : null;

    private async Task<string> ModeAsync(string scenarioId, ModelDuelStatus duel, ModelSwapState state, CancellationToken ct) =>
        !options.AutoSwap || duel.State is DuelStates.Off or DuelStates.Simulated ? "off"
        : await PersonDecidesAsync(scenarioId, ct) ? "person"
        : state.Hold is not null ? "held" : "auto";

    private async Task<bool> PersonDecidesAsync(string scenarioId, CancellationToken ct) =>
        AuthorityPromotionGuard.GivesMlAuthority(AuthorityResolver.Resolve(await authority.ReadAsync(scenarioId, ct)));

    private async Task<string?> WhyNotAsync(string scenarioId, ModelDuel won, string mode, ModelSwapState state, CancellationToken ct)
    {
        if (mode == "off") return "off";
        var pointer = await registry.ReadPointerAsync(scenarioId, ct);
        // 물러난 판은 다시 스스로 올리지 않는다 — 엔진이 되돌렸거나 사람이 내린 판이다.
        if (pointer?.PreviousVersion == won.Candidate || state.Events.Any(e => e.Kind == "swapped" && e.Version == won.Candidate)) return "served_before";
        if (mode == "person") return "authority";
        if (mode == "held") return "held";
        if (won.UnknownTrainingData?.Contains(won.Candidate) == true) return "unknown_training_data";
        var at = Time(won.At);
        if (state.Events.LastOrDefault(e => e.Kind == "reopened") is { } reopened && at <= Time(reopened.At)) return "won_while_held";
        return pointer is null || pointer.ActiveVersion != won.Champion || at <= Time(pointer.UpdatedAt) ? "newer_choice" : null;
    }

    private bool TooManyRollbacks(IReadOnlyList<ModelSwapEvent> events)
    {
        var fresh = events.Reverse().TakeWhile(e => e.Kind != "reopened").Reverse()
            .Where(e => e.Kind is "rolled_back" or "kept")
            // 끝까지 지켜보고 남긴 판이 «풂» 이다 — 그 앞의 되돌림은 잇단 것이 아니다.
            .Select(e => new StandingEvent(Time(e.At), e.Kind == "kept" ? StandingEventKind.Released : StandingEventKind.RolledBack));
        return AutoFreeze.Decide(fresh, new AutoFreezePolicy(options.AutoSwapHoldAfterRollbacks, 0, HoldWindow, null), _clock.GetUtcNow()) is not null;
    }

    private async Task<bool> ChangeAsync(string scenarioId, Func<ModelSwapState, Task<ModelSwapState?>> change, CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (await change(await ReadAsync(scenarioId, ct)) is not { } next) return false;
            await WriteAsync(scenarioId, next, ct);
            if (next.Move is not null) await MoveAsync(scenarioId, next, ct);
            return true;
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task FinishMoveAsync(string scenarioId, CancellationToken ct)
    {
        if ((await ReadAsync(scenarioId, ct)).Move is null) return;
        // 그 사이 ML 이 판정 권한을 가졌으면 옮기지 않고 잊는다 — 이 단계에서 쓰는 판은 사람이 정한다.
        var person = await PersonDecidesAsync(scenarioId, ct);
        await ChangeAsync(scenarioId, state => Task.FromResult(state.Move is null ? null : person ? state with { Move = null } : state), ct);
    }

    /// <summary>적어 둔 대로 포인터를 옮긴다 — 그 뒤 사람이 판을 골랐으면 그 선택을 둔다.</summary>
    private async Task MoveAsync(string scenarioId, ModelSwapState state, CancellationToken ct)
    {
        var move = state.Move!;
        if (await registry.ReadPointerAsync(scenarioId, ct) is { } pointer && Time(pointer.UpdatedAt) <= Time(move.At))
            await registry.MoveAsync(scenarioId, move.From, move.To, Engine, ct);
        await WriteAsync(scenarioId, state with { Move = null }, ct);
    }

    // 읽을 수 없는 파일을 «없음» 으로 보지 않는다 — 사람이 건 멈춤을 잊고 바꾸게 된다. 예외는 그 시나리오의 점검만 멈춘다.
    internal async Task<ModelSwapState> ReadAsync(string scenarioId, CancellationToken ct)
    {
        var file = paths.ModelSwapsFile(scenarioId);
        if (!File.Exists(file)) return new();
        await using var stream = await StoragePaths.OpenReadResilientAsync(file, ct);
        return await JsonSerializer.DeserializeAsync<ModelSwapState>(stream, StoragePaths.Json, ct) ?? new();
    }

    private Task WriteAsync(string scenarioId, ModelSwapState state, CancellationToken ct) =>
        ModelDuels.WriteAsync(paths.ModelSwapsFile(scenarioId), state, ct);

    private static ModelSwapEvent Did(string kind, string at, string version, string other, int photos, int versionWrong, int otherWrong) => new()
    { At = at, Kind = kind, Auto = true, By = Engine, Version = version, Other = other, Photos = photos, VersionWrong = versionWrong, OtherWrong = otherWrong };

    private static DateTimeOffset Time(string iso) =>
        DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) ? at : DateTimeOffset.MinValue;

    private string Now() => _clock.GetUtcNow().ToString("O", CultureInfo.InvariantCulture);
}
