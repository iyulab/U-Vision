using System.Globalization;
using System.Text.Json;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Dataset;
using UVision.Api.Services.Scenarios;
using UVision.Api.Storage;

namespace UVision.Api.Services.Training;

/// <summary>겨루기의 상태 어휘(wire <c>state</c>).</summary>
public static class DuelStates
{
    public const string Off = "off";
    public const string Simulated = "simulated";
    public const string NoChampion = "no_champion";
    public const string NoCandidate = "no_candidate";
    public const string Waiting = "waiting";
    public const string Ready = "ready";
    public const string Failed = "failed";
    public const string Decided = "decided";
}

/// <summary>
/// 겨루기의 오케스트레이션 — 쓰는 판보다 새 판이 있으면 둘이 배운 적 없는 시험지를 두 판에 물어 판결을 남긴다. 바꾸는 것은 <see cref="ModelSwaps"/> 의 일이다.
/// 콘솔(<see cref="StatusAsync"/>)과 점검(<see cref="TickAsync"/>)이 같은 계획을 쓴다.
/// </summary>
public sealed class ModelDuels(
    IVersionPredictor predictor, IModelRegistry registry, IScenarioStore scenarios, IInspectionStore inspections, ILabelStore labels,
    IDatasetExporter exporter, StoragePaths paths, TrainingOptions options, ILogger<ModelDuels> logger, TimeProvider? clock = null)
{
    // 사진은 base64 로 실려 간다 — 한 번에 많이 묶으면 요청 본문과 엔진 메모리가 함께 커진다.
    private const int BatchSize = 8;

    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    private sealed record Plan(ModelDuelStatus Status, ExamSheet? Sheet = null);

    /// <summary>두 판이 배운 적 없는 시험지 — 쓰는 판이 배운 클래스의 사진만이다(<paramref name="Untaught"/> 는 배우지 않은 클래스라 뺀 장수). <paramref name="Learned"/> 는 배워서 뺀 장수, <paramref name="UnknownData"/> 는 학습 데이터를 모르는 판.</summary>
    internal sealed record ExamSheet(
        EffectiveScenario Scenario, ModelVersionManifest Candidate, ModelVersionManifest Champion,
        IReadOnlyList<TrainingCandidate> Exam, int Learned, IReadOnlyList<string> UnknownData,
        IReadOnlyList<string>? ChampionTaught, int Untaught);

    /// <summary>지금의 상태와 결과 — 없는 시나리오면 null.</summary>
    public async Task<ModelDuelStatus?> StatusAsync(string scenarioId, CancellationToken ct) =>
        (await PlanAsync(scenarioId, ct))?.Status;

    /// <summary>겨룰 짝과 시험지가 갖춰졌으면 겨룬다 — 끝낸 겨루기 또는 null. 실패하면 사정을 남기고 다음 점검이 다시 한다.</summary>
    public async Task<ModelDuel?> TickAsync(string scenarioId, CancellationToken ct)
    {
        if (predictor.Unavailable is not null) return null;
        if (await PlanAsync(scenarioId, ct) is not
            { Status.State: DuelStates.Ready or DuelStates.Failed, Sheet: { } sheet })
            return null;
        var (scenario, candidate, champion, exam, learned, unknown, taught, untaught) = sheet;

        try
        {
            var items = await AskBothAsync(scenarioId, sheet, exam, ct);
            var skipped = exam.Count - items.Count;
            var mustCatch = MustCatch(scenario);
            if (items.Count < options.DuelMinPhotos || Missing(mustCatch, taught, items.Select(i => i.Truth)).Count > 0)
                throw new InvalidOperationException($"시험지 {exam.Count}장 가운데 {skipped}장을 모델이 읽지 못해 겨룰 만큼 남지 않았다");

            var rules = DuelJudge.Judge(items, mustCatch, options.DuelMinPhotos, options.DuelMargin, taught);
            var seen = exam.Where(c => c.SawPrediction == true).Select(c => c.ImageId).ToHashSet(StringComparer.Ordinal);
            var duel = new ModelDuel
            {
                Candidate = candidate.Version,
                Champion = champion.Version,
                Passed = rules.All(r => r.Passed),
                At = Now(),
                Photos = items.Count,
                CandidateWrong = items.Count(i => !DuelJudge.Same(i.Candidate, i.Truth)),
                ChampionWrong = items.Count(i => !DuelJudge.Same(i.Champion, i.Truth)),
                Rules = rules,
                Items = items,
                Skipped = skipped > 0 ? skipped : null,
                Learned = learned > 0 ? learned : null,
                UnknownTrainingData = unknown.Count > 0 ? unknown : null,
                Untaught = untaught > 0 ? untaught : null,
                SawPrediction = items.Count(i => seen.Contains(i.ImageId)) is > 0 and var n ? n : null,
            };
            await WriteAsync(paths.ModelDuelFile(scenarioId, duel.Candidate, duel.Champion), duel, ct);
            logger.LogInformation("겨루기 끝 (scenario={ScenarioId}, {Candidate} vs {Champion}, photos={Photos}, wrong={New}/{Old}, passed={Passed})",
                scenarioId, duel.Candidate, duel.Champion, duel.Photos, duel.CandidateWrong, duel.ChampionWrong, duel.Passed);
            return duel;
        }
        catch (Exception ex) when (IsServerTrouble(ex, ct))
        {
            var detail = Describe(ex);
            await WriteAsync(paths.ModelDuelAttemptFile(scenarioId),
                new DuelAttempt { Candidate = candidate.Version, Champion = champion.Version, At = Now(), Detail = detail }, ct);
            logger.LogWarning(ex, "겨루지 못함 — 다음 점검에서 다시 (scenario={ScenarioId}, {Candidate} vs {Champion})",
                scenarioId, candidate.Version, champion.Version);
            return null;
        }
    }

    /// <summary>모델 서버나 사진 읽기의 문제 — 판결이 아니라 다음 점검에서 다시 할 일이다.</summary>
    internal static bool IsServerTrouble(Exception ex, CancellationToken ct) =>
        ex is InvalidOperationException or HttpRequestException or IOException || ex is TaskCanceledException && !ct.IsCancellationRequested;

    internal static string Describe(Exception ex) =>
        ex is TaskCanceledException ? "모델 서버가 제시간에 답하지 않았다" : MloopModelTrainer.Scrub(ex.Message) ?? ex.GetType().Name;

    /// <summary>등록된 두 판의 시험지 — 시나리오나 판이 없으면 null.</summary>
    internal async Task<ExamSheet?> SheetAsync(string scenarioId, string candidate, string champion, CancellationToken ct) =>
        await scenarios.GetAsync(scenarioId, ct) is { } scenario
        && await registry.ReadManifestAsync(scenarioId, candidate, ct) is { } a && await registry.ReadManifestAsync(scenarioId, champion, ct) is { } b
            ? await SheetAsync(scenarioId, EffectiveScenario.Resolve(scenario, mlEnabled: false), a, b, ct) : null;

    private async Task<ExamSheet> SheetAsync(
        string scenarioId, EffectiveScenario effective, ModelVersionManifest candidate, ModelVersionManifest champion, CancellationToken ct)
    {
        var learned = new HashSet<string>(StringComparer.Ordinal);
        var learnedGroups = new HashSet<string>(StringComparer.Ordinal);
        var unknown = new List<string>();
        var taught = champion.Classes;
        foreach (var version in new[] { candidate, champion })
        {
            var manifest = version.ExportId is { } export ? await exporter.ReadManifestAsync(scenarioId, export, ct) : null;
            if (manifest is null) unknown.Add(version.Version);
            else
            {
                learned.UnionWith(manifest.Items.Select(i => i.ImageId));
                learnedGroups.UnionWith(manifest.Items.Select(i => i.GroupId).OfType<string>());
                if (version == champion) taught ??= ModelClasses.Of(manifest);
            }
        }
        // 쓰는 판이 배우지 않은 클래스의 사진은 그 판이 맞힐 수 없다 — 섞으면 아는 클래스에서 나빠진 새 판이 그 점수로 이긴다. 그 클래스는 지금 VLM 이 맡는다.
        var usable = (await new TrainingCandidateSource(inspections, labels).LoadAsync(scenarioId, ct)).Items
            .Where(c => c.Exam && !c.Conflicted && effective.Declares(c.Label)).ToList();
        var untaught = usable.RemoveAll(c => !ModelClasses.Knows(taught, c.Label));
        var exam = usable.Where(c => !learned.Contains(c.ImageId) && !(c.GroupId is { } g && learnedGroups.Contains(g))).ToList();
        return new(effective, candidate, champion, exam, usable.Count - exam.Count, unknown, taught, untaught);
    }

    private async Task<Plan?> PlanAsync(string scenarioId, CancellationToken ct)
    {
        if (await scenarios.GetAsync(scenarioId, ct) is not { } scenario) return null;
        ModelDuelStatus Status(string state) => new() { State = state, PhotosNeeded = options.DuelMinPhotos };

        var type = ScenarioTypes.Of(scenario.Type);
        if (!type.TakesPhotos || type.NotTrainableBecause is not null) return new(Status(DuelStates.Off));

        var done = await ListAsync(scenarioId, ct);
        var latest = done.MaxBy(d => d.At, StringComparer.Ordinal);
        if (predictor.Unavailable is { } why) return new(Status(why) with { Duel = latest });

        var versions = await registry.ListVersionsAsync(scenarioId, ct);
        var active = (await registry.ReadPointerAsync(scenarioId, ct))?.ActiveVersion;
        var champion = versions.FirstOrDefault(v => v.Version == active);
        if (champion is null) return new(Status(DuelStates.NoChampion) with { Duel = latest });
        // 가장 새 판 하나만 — 그보다 앞선 후보는 더 적은 라벨로 배운 판이라 겨룰 까닭이 없다. 쓰는 판이 가장 새 판이면 겨룰 것이 없다.
        var candidate = versions[^1];
        if (candidate.Version == champion.Version) return new(Status(DuelStates.NoCandidate) with { Champion = champion.Version, Duel = latest });

        var pair = Status(DuelStates.Decided) with { Candidate = candidate.Version, Champion = champion.Version, Duel = latest };
        if (done.FirstOrDefault(d => d.Candidate == candidate.Version && d.Champion == champion.Version) is { } decided)
            return new(pair with { Duel = decided });

        var sheet = await SheetAsync(scenarioId, EffectiveScenario.Resolve(scenario, mlEnabled: false), candidate, champion, ct);
        var exam = sheet.Exam;
        var missing = Missing(MustCatch(sheet.Scenario), sheet.ChampionTaught, exam.Select(c => c.Label));
        var attempt = await ReadAsync<DuelAttempt>(paths.ModelDuelAttemptFile(scenarioId), ct);
        if (attempt?.Candidate != candidate.Version || attempt.Champion != champion.Version) attempt = null;
        var state = exam.Count < options.DuelMinPhotos || missing.Count > 0 ? DuelStates.Waiting
            : attempt is not null ? DuelStates.Failed : DuelStates.Ready;
        return new(
            pair with { State = state, Photos = exam.Count, MissingClasses = missing.Count > 0 ? missing : null, LastAttempt = attempt }, sheet);
    }

    /// <summary>사진마다 두 판의 답 — 둘 중 한 판이라도 읽지 못한 사진은 빠진다.</summary>
    internal async Task<List<DuelItem>> AskBothAsync(
        string scenarioId, ExamSheet sheet, IReadOnlyList<TrainingCandidate> photosToAsk, CancellationToken ct)
    {
        var (scenario, candidate, champion, _, _, _, _, _) = sheet;
        var items = new List<DuelItem>();
        foreach (var batch in photosToAsk.Chunk(BatchSize))
        {
            var photos = new List<(TrainingCandidate Row, ReadOnlyMemory<byte> Data)>();
            foreach (var row in batch)
                if (await inspections.ReadImageAsync(scenarioId, row.Date, row.ImageId, ct) is { } image)
                    photos.Add((row, image.Data));
            if (photos.Count == 0) continue;

            IReadOnlyList<ReadOnlyMemory<byte>> data = [.. photos.Select(p => p.Data)];
            var ours = await predictor.PredictAsync(candidate, data, ct);
            var theirs = await predictor.PredictAsync(champion, data, ct);
            for (var i = 0; i < photos.Count; i++)
                if (ours[i] is { } a && theirs[i] is { } b)
                    items.Add(new DuelItem
                    {
                        Date = photos[i].Row.Date,
                        ImageId = photos[i].Row.ImageId,
                        // 학습기의 클래스는 폴더 이름(소문자)이다 — 화면이 셋을 같은 글자로 보이게 시나리오의 id 로 맞춘다.
                        Truth = scenario.ClassFor(photos[i].Row.Label) ?? photos[i].Row.Label,
                        Candidate = scenario.ClassFor(a) ?? a,
                        Champion = scenario.ClassFor(b) ?? b,
                        GroupId = photos[i].Row.GroupId,
                    });
        }
        return items;
    }

    internal static List<string> MustCatch(EffectiveScenario scenario) => [.. scenario.Classes.Where(c => c.MustCatch).Select(c => c.Id)];

    private static List<string> Missing(List<string> mustCatch, IReadOnlyList<string>? taught, IEnumerable<string> truths)
    {
        var seen = truths.ToHashSet(StringComparer.OrdinalIgnoreCase);
        return [.. mustCatch.Where(id => ModelClasses.Knows(taught, id) && !seen.Contains(id))];
    }

    internal async Task<List<ModelDuel>> ListAsync(string scenarioId, CancellationToken ct)
    {
        var found = new List<ModelDuel>();
        var dir = paths.ModelDuelsDir(scenarioId);
        if (!Directory.Exists(dir)) return found;
        foreach (var file in Directory.EnumerateFiles(dir, "*-vs-*.json"))
            if (await ReadAsync<ModelDuel>(file, ct) is { } duel) found.Add(duel);
        return found;
    }

    internal static async Task<T?> ReadAsync<T>(string file, CancellationToken ct) where T : class
    {
        if (!File.Exists(file)) return null;
        try
        {
            await using var stream = await StoragePaths.OpenReadResilientAsync(file, ct);
            return await JsonSerializer.DeserializeAsync<T>(stream, StoragePaths.Json, ct);
        }
        catch (JsonException)
        {
            return null; // 잘린 파일 — 없던 것으로(다시 겨룬다)
        }
    }

    internal static Task WriteAsync<T>(string file, T value, CancellationToken ct)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        return StoragePaths.AtomicWriteJsonAsync(file, value, ct);
    }

    private string Now() => _clock.GetUtcNow().ToString("O", CultureInfo.InvariantCulture);
}
