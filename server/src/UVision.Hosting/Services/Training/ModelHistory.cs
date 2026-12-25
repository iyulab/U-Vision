using System.Globalization;
using System.Text;
using System.Text.Json;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Scenarios;
using UVision.Api.Storage;

namespace UVision.Api.Services.Training;

/// <summary>
/// 전용 모델에 지금까지 일어난 일 — 학습 기록 · 겨루기 결과 · 교체 상태에서 모은다. 거기 남지 않는 둘(사람이 쓰는 판을 고른 일 · 스스로 시작하려다 못 한
/// 학습)만 따로 한 줄씩 적는다(<c>{scenario}/training/history/log.jsonl</c>).
/// </summary>
public sealed class ModelHistory(
    ITrainingRunStore runs, IModelRegistry registry, IScenarioStore scenarios, ModelDuels duels, ModelSwaps swaps,
    StoragePaths paths, TrainingOptions options, ILogger<ModelHistory> logger, TimeProvider? clock = null)
{
    // 한 줄로 — 저장소의 다른 JSON 은 들여쓴다.
    private static readonly JsonSerializerOptions Line = new(StoragePaths.Json) { WriteIndented = false };

    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    private readonly SemaphoreSlim _gate = new(1, 1);

    /// <summary>사람이 쓰는 판을 골랐다.</summary>
    public Task PromotedAsync(string scenarioId, string version, string? before, string by) => LogAsync(scenarioId, new()
    { At = Now(), Kind = "promoted", Auto = false, By = by, Version = version, Other = before });

    /// <summary>스스로 시작하려다 못 했다 — 학습 기록이 없는 일이라 여기에만 남는다.</summary>
    public Task NotStartedAsync(string scenarioId, string at, string detail) => LogAsync(scenarioId, new()
    { At = at, Kind = "train_not_started", Auto = true, By = ModelSwaps.Engine, Note = detail });

    /// <summary>없는 시나리오면 null.</summary>
    public async Task<ModelHistoryResponse?> ReadAsync(string scenarioId, CancellationToken ct)
    {
        if (await scenarios.GetAsync(scenarioId, ct) is not { } scenario) return null;
        var training = EffectiveScenario.Resolve(scenario, mlEnabled: false).Training;

        var events = new List<ModelHistoryEvent>();
        foreach (var run in await runs.ListAsync(scenarioId, ct)) events.AddRange(OfRun(run));
        var changes = (await swaps.ReadAsync(scenarioId, ct)).Events;
        events.AddRange((await duels.ListAsync(scenarioId, ct))
            .Where(d => !changes.Any(e => e.Kind == "swapped" && e.Version == d.Candidate && e.Other == d.Champion))
            .Select(OfDuel));
        events.AddRange(changes.Select(OfChange));
        var logged = await ReadLogAsync(scenarioId, ct);
        events.AddRange(logged);
        // 적기 시작하기 전에 사람이 고른 판 — 마지막 한 번은 포인터에 남아 있다.
        if (await registry.ReadPointerAsync(scenarioId, ct) is { } pointer && pointer.UpdatedBy != ModelSwaps.Engine
            && !logged.Any(e => e.Kind == "promoted" && e.Version == pointer.ActiveVersion))
            events.Add(new() { At = pointer.UpdatedAt, Kind = "promoted", Auto = false, By = pointer.UpdatedBy, Version = pointer.ActiveVersion, Other = pointer.PreviousVersion });

        return new()
        {
            // 같은 때의 일은 적힌 순서의 거꾸로 — 되돌림과 그 때문의 멈춤이 한 때에 적힌다.
            Events = [.. events.Select((e, i) => (e, i)).OrderByDescending(x => Time(x.e.At)).ThenByDescending(x => x.i).Select(x => x.e)],
            Rules = new()
            {
                MinPerClass = training.MinPerClass,
                RebuildMinNewLabels = training.RebuildMinNewLabels,
                AutoRetrain = options.AutoRetrain,
                AutoSwap = options.AutoSwap,
                CheckMinutes = options.AutoRetrainCheckMinutes,
                MinIntervalHours = options.AutoRetrainMinIntervalHours,
                DuelMinPhotos = options.DuelMinPhotos,
                DuelMargin = options.DuelMargin,
                WatchPhotos = options.DuelMinPhotos * ModelSwaps.Looks,
                HoldAfterRollbacks = options.AutoSwapHoldAfterRollbacks,
                HoldWindowDays = (int)ModelSwaps.HoldWindow.TotalDays,
            },
        };
    }

    /// <summary>한 일의 근거 — 두 판이 같은 사진에 낸 답. 없으면 null.</summary>
    public Task<ModelDuel?> ProofAsync(string scenarioId, string candidate, string champion, bool watch, CancellationToken ct) =>
        ModelDuels.ReadAsync<ModelDuel>(
            watch ? paths.ModelWatchFile(scenarioId, candidate, champion) : paths.ModelDuelFile(scenarioId, candidate, champion), ct);

    private static IEnumerable<ModelHistoryEvent> OfRun(TrainingRun run)
    {
        ModelHistoryEvent Of(string kind, string at, bool auto, string by) => new()
        { At = at, Kind = kind, Auto = auto, By = auto ? ModelSwaps.Engine : by, RunId = run.RunId, ExportId = run.ExportId };

        yield return Of("train_started", run.StartedAt, run.Auto is not null, run.StartedBy) with { Start = run.Auto };
        var ended = run.CompletedAt ?? run.UpdatedAt;
        switch (run.State)
        {
            case TrainingStates.Completed:
                yield return Of("train_finished", ended, true, "") with
                { Version = run.RegisteredVersion, Minutes = (int)Math.Max(0, (Time(ended) - Time(run.StartedAt)).TotalMinutes) };
                break;
            case TrainingStates.Failed:
                yield return Of("train_failed", ended, run.AbandonedBy is null, run.AbandonedBy ?? "") with { Note = run.Message };
                break;
            case TrainingStates.Cancelled:
                yield return Of("train_cancelled", ended, false, run.CancelledBy ?? "");
                break;
        }
    }

    private static ModelHistoryEvent OfDuel(ModelDuel duel) => new()
    {
        At = duel.At, Kind = duel.Passed ? "duel_passed" : "duel_lost", Auto = true, By = ModelSwaps.Engine, Version = duel.Candidate, Other = duel.Champion,
        Photos = duel.Photos, VersionWrong = duel.CandidateWrong, OtherWrong = duel.ChampionWrong,
        Proof = new() { Candidate = duel.Candidate, Champion = duel.Champion, Watch = false },
    };

    private static ModelHistoryEvent OfChange(ModelSwapEvent e) => new()
    {
        At = e.At, Kind = e.Kind, Auto = e.Auto, By = e.By, Version = e.Version, Other = e.Other,
        Photos = e.Photos, VersionWrong = e.VersionWrong, OtherWrong = e.OtherWrong, Note = e.Note,
        Proof = e is { Version: { } version, Other: { } other }
            ? e.Kind == "rolled_back"
                ? new() { Candidate = other, Champion = version, Watch = true }
                : new() { Candidate = version, Champion = other, Watch = e.Kind == "kept" }
            : null,
    };

    /// <summary>기록은 일을 막지 않는다 — 판은 이미 바뀌었고 시도는 이미 실패했다.</summary>
    private async Task LogAsync(string scenarioId, ModelHistoryEvent entry)
    {
        await _gate.WaitAsync();
        try
        {
            await StoragePaths.AppendJsonlAsync(paths.ModelHistoryLog(scenarioId), Encoding.UTF8.GetBytes(JsonSerializer.Serialize(entry, Line) + "\n"));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            logger.LogWarning(ex, "모델에 한 일을 적지 못함 (scenario={ScenarioId}, kind={Kind})", scenarioId, entry.Kind);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<List<ModelHistoryEvent>> ReadLogAsync(string scenarioId, CancellationToken ct)
    {
        var found = new List<ModelHistoryEvent>();
        var file = paths.ModelHistoryLog(scenarioId);
        if (!File.Exists(file)) return found;
        await using var stream = await StoragePaths.OpenReadResilientAsync(file, ct);
        using var reader = new StreamReader(stream, Encoding.UTF8);
        while (await reader.ReadLineAsync(ct) is { } line)
        {
            try
            {
                if (line.Length > 0 && JsonSerializer.Deserialize<ModelHistoryEvent>(line, Line) is { } entry) found.Add(entry);
            }
            catch (JsonException)
            {
                // 잘린 줄 — 나머지는 읽는다
            }
        }
        return found;
    }

    private static DateTimeOffset Time(string iso) =>
        DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) ? at : DateTimeOffset.MinValue;

    private string Now() => _clock.GetUtcNow().ToString("O", CultureInfo.InvariantCulture);
}
