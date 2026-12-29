using System.Globalization;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Label;
using UVision.Api.Services.Ml;
using UVision.Api.Services.Scenarios;
using UVision.Api.Services.Training;
using UVision.Api.Storage;

namespace UVision.Api.Services.Authority;

/// <summary>시험 사진 하나에서 두 판정원의 성적 — <paramref name="Vote"/> 는 전용 모델만 맞혔으면 1, VLM 만 맞혔으면 −1, 같으면 0.</summary>
public sealed record ExamVote(string Object, string LabeledAt, int Vote, bool SawPrediction);

/// <summary>
/// 스스로 올리고 내리기의 판단(순수). «비슷하면 올린다» 가 아니다 — 올려도 VLM 은 교차 확인으로 계속 불리므로 얻는 것은 정확도뿐이고,
/// 그래서 전용 모델이 분명히 더 맞힐 때만 올린다.
/// </summary>
public static class AutoReleaseJudge
{
    internal const int Looks = 4;
    internal static readonly TimeSpan HoldWindow = TimeSpan.FromDays(90);

    /// <summary>한 시험지의 지금. <paramref name="Verdict"/> 는 마지막으로 채운 자리에서 +1(전용 모델이 분명히 더 맞힘) · −1(VLM 이 분명히 더 맞힘) · 0.</summary>
    public sealed record Sheet(int Objects, int NextLook, int MlBetter, int VlmBetter, int SawPrediction, int Verdict, int JudgedObjects, int JudgedMl, int JudgedVlm);

    /// <summary>
    /// 물건을 답한 차례로 세워 시험지로 자른다. 견주는 것은 <paramref name="step"/> 개가 찰 때뿐이다 — 답이 하나 붙을 때마다 견주면 우연히
    /// 한쪽으로 쏠린 순간을 언젠가는 만난다. 네 번 보고도 분명하지 않으면 그 시험지를 버리고 새로 시작한다.
    /// </summary>
    public static Sheet Read(IEnumerable<ExamVote> votes, int step)
    {
        step = Math.Max(1, step);
        var objects = votes.GroupBy(v => v.Object, StringComparer.Ordinal)
            .Select(g => (At: g.Min(v => Time(v.LabeledAt)), Id: g.Key, Vote: Math.Sign(g.Sum(v => v.Vote)), Saw: g.Any(v => v.SawPrediction)))
            .OrderBy(o => o.At).ThenBy(o => o.Id, StringComparer.Ordinal).ToList();
        var size = step * Looks;
        var judged = objects.Count / step * step;
        var judgedFrom = judged == 0 ? 0 : (judged - 1) / size * size;
        var seen = objects[judgedFrom..judged];
        int ml = seen.Count(o => o.Vote > 0), vlm = seen.Count(o => o.Vote < 0);
        var verdict = RollbackJudge.ClearlyMore(ml, vlm) ? 1 : RollbackJudge.ClearlyMore(vlm, ml) ? -1 : 0;

        var current = objects[(objects.Count / size * size)..];
        return new(current.Count, (current.Count / step + 1) * step, current.Count(o => o.Vote > 0), current.Count(o => o.Vote < 0),
            current.Count(o => o.Saw), verdict, seen.Count, ml, vlm);
    }

    /// <summary>
    /// 올리기를 멈춘 까닭 — <c>held</c>(마지막으로 연 뒤 90일 안에 두 번 스스로 내려갔다) · <c>person</c>(마지막으로 단계를 바꾼 것이 사람의
    /// 내림이다) · 없으면 null. 한 번 멈추면 날이 지나도 사람이 열 때까지 그대로다.
    /// </summary>
    public static string? Stopped(IReadOnlyList<AuthorityTransition> history)
    {
        var fresh = history.Reverse().TakeWhile(t => t.Mode != Modes.Reopen).Reverse().ToList();
        var fell = fresh.Where(t => t.Mode == Modes.DemoteAuto).Select(t => Time(t.At)).ToList();
        if (fell.Zip(fell.Skip(1)).Any(p => p.Second - p.First <= HoldWindow)) return "held";
        return fresh.LastOrDefault()?.Mode == Modes.DemoteManual ? "person" : null;
    }

    /// <summary>지금 단계가 된 때 — 바뀐 적이 없으면 null.</summary>
    public static DateTimeOffset? StageSince(IReadOnlyList<AuthorityTransition> history) =>
        history.LastOrDefault(t => t.From != t.To) is { } moved ? Time(moved.At) : null;

    internal static DateTimeOffset Time(string iso) =>
        DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) ? at : DateTimeOffset.MinValue;

    public static class Modes
    {
        public const string PromoteAuto = "promote-auto";
        public const string DemoteAuto = "demote-auto";
        public const string DemoteManual = "demote-manual";
        public const string Reopen = "reopen";
    }
}

/// <summary>
/// 켠 시나리오(<c>trust.auto_release</c>)의 판정 권한을 시험 사진 성적으로 한 단계씩 올리고 내린다. 시험지는 지금 단계에서 지금 쓰는 판이
/// 실제 판정에서 답한 사진뿐이다 — 단계나 판이 바뀌면 새로 모은다. 모델에 다시 묻지 않고 메트릭 줄에 남은 두 답을 읽는다.
/// </summary>
public sealed class AutoRelease(
    IScenarioStore scenarios, IAuthorityStore authority, IModelRegistry registry, IMetricsStore metrics, ILabelStore labels,
    IMlClassifier classifier, AuthorityOptions options, ILogger<AutoRelease> logger)
{
    /// <summary>지금의 상태 — 선별이 아니거나 없는 시나리오면 null.</summary>
    public async Task<AutoReleaseStatus?> StatusAsync(string scenarioId, CancellationToken ct) => (await ReadAsync(scenarioId, ct))?.Status;

    /// <summary>한 번의 점검 — 단계를 바꿨으면 true.</summary>
    public async Task<bool> TickAsync(string scenarioId, CancellationToken ct)
    {
        if (await ReadAsync(scenarioId, ct) is not { Sheet: { } sheet } now || sheet.Verdict == 0) return false;
        var up = sheet.Verdict > 0;
        if (up ? now.Status.State != "collecting" : !AuthorityPromotionGuard.GivesMlAuthority(now.Stage)) return false;

        var target = (AuthorityStage)((int)now.Stage + sheet.Verdict);
        var reason = $"시험 사진 물건 {sheet.JudgedObjects}개 — 전용 모델이 더 맞힌 것 {sheet.JudgedMl} · VLM 이 더 맞힌 것 {sheet.JudgedVlm}";
        if (!await authority.SetStageAsync(scenarioId, target, "system",
                up ? AutoReleaseJudge.Modes.PromoteAuto : AutoReleaseJudge.Modes.DemoteAuto, reason, ct, onlyFrom: now.Stage))
            return false;
        logger.Log(up ? LogLevel.Information : LogLevel.Warning,
            "판정 권한을 스스로 {Direction} (scenario={ScenarioId}, {From}→{To}, {Reason})", up ? "올림" : "내림", scenarioId, now.Stage, target, reason);
        return true;
    }

    /// <summary>멈춘 올림을 사람이 다시 연다 — 멈춰 있지 않으면 false. 내려간 횟수는 여기서부터 다시 센다.</summary>
    public async Task<bool> ReopenAsync(string scenarioId, string note, string by, CancellationToken ct)
    {
        if (await ReadAsync(scenarioId, ct) is not { Status.State: "held" or "person" } now) return false;
        return await authority.SetStageAsync(scenarioId, now.Stage, by, AutoReleaseJudge.Modes.Reopen, note, ct, onlyFrom: now.Stage);
    }

    private sealed record Now(AuthorityStage Stage, AutoReleaseStatus Status, AutoReleaseJudge.Sheet? Sheet = null);

    private async Task<Now?> ReadAsync(string scenarioId, CancellationToken ct)
    {
        if (await scenarios.GetAsync(scenarioId, ct) is not { } scenario) return null;
        var effective = EffectiveScenario.Resolve(scenario, classifier.IsEnabled);
        if (!effective.IsClassification) return null;
        var state = await authority.ReadAsync(scenarioId, ct);
        var stage = AuthorityResolver.Resolve(state);
        Now Idle(string why) => new(stage, new() { State = why });

        // 검증이 막지만, 파일을 직접 고친 시나리오에서도 불량 판정은 사람 없이 넘어가지 않는다.
        if (effective.HasDefectClass) return Idle("must_catch");
        if (!effective.AutoRelease) return Idle("off");
        if (AuthorityPromotionGuard.MissingMlJudge(effective, classifier.IsEnabled) is not null) return Idle("no_ml");
        if (stage == AuthorityStage.Shadow) return Idle("hidden");

        var history = state?.History ?? [];
        var step = Math.Max(1, options.AutoReleaseMinObjects);
        var sheet = AutoReleaseJudge.Read(await VotesAsync(effective, AutoReleaseJudge.StageSince(history), ct), step);
        return new(stage, new()
        {
            State = stage == AuthorityStage.MlPrimary ? "top" : AutoReleaseJudge.Stopped(history) ?? "collecting",
            Objects = sheet.Objects,
            NextLook = sheet.NextLook,
            SheetSize = step * AutoReleaseJudge.Looks,
            MlBetter = sheet.MlBetter,
            VlmBetter = sheet.VlmBetter,
            SawPrediction = sheet.SawPrediction > 0 ? sheet.SawPrediction : null,
        }, sheet);
    }

    private async Task<List<ExamVote>> VotesAsync(EffectiveScenario scenario, DateTimeOffset? stageSince, CancellationToken ct)
    {
        var since = stageSince ?? DateTimeOffset.MinValue;
        // 판을 바꾼 바로 뒤에는 새 판이 답한 줄이 없다 — 앞 판의 성적으로 새 판에 권한을 주지 않는다.
        if (await registry.ReadPointerAsync(scenario.ScenarioId, ct) is { } pointer && AutoReleaseJudge.Time(pointer.UpdatedAt) is var served && served > since)
            since = served;

        var rows = new List<MetricsRow>();
        var truths = new Dictionary<string, StoredLabel>(StringComparer.Ordinal);
        var firstDay = since == DateTimeOffset.MinValue ? "" : since.UtcDateTime.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        foreach (var day in (await metrics.ListDatesAsync(scenario.ScenarioId, ct)).Where(d => string.CompareOrdinal(d, firstDay) >= 0).Order(StringComparer.Ordinal))
        {
            rows.AddRange((await metrics.ReadAsync(scenario.ScenarioId, day, ct)).Where(r => AutoReleaseJudge.Time(r.Timestamp) > since));
            foreach (var label in await labels.ListAsync(scenario.ScenarioId, day, ct))
                if (label.IsExam && label.Audit?.Status != LabelAuditStatus.Conflicted && label.OperativeLabel is { } truth && scenario.Declares(truth))
                    truths[label.ImageId] = label;
        }

        var votes = new List<ExamVote>();
        foreach (var row in AutoDemoteEvaluator.CurrentModelRows(rows))
            if (truths.TryGetValue(row.ImageId, out var label) && row.ClassVote(label.OperativeLabel!) is { } vote)
                votes.Add(new(row.ObjectKey, label.OperativeEvent?.At ?? label.Timestamp, vote, label.OperativeEvent?.SawPrediction == true));
        return votes;
    }
}

/// <summary>스스로 올리고 내리기의 점검 타이머 — 전용 모델이 꺼진 엔진에서는 바로 끝난다. 한 시나리오의 실패는 그 시나리오만 거른다.</summary>
public sealed class AutoReleaseService(
    AutoRelease release, IScenarioStore scenarios, IMlClassifier classifier, AuthorityOptions options, ILogger<AutoReleaseService> log)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!classifier.IsEnabled) return;
        var delay = TimeSpan.FromMinutes(Math.Max(1, options.AutoReleaseCheckMinutes));
        while (!stoppingToken.IsCancellationRequested)
        {
            try { await Task.Delay(delay, stoppingToken); }
            catch (OperationCanceledException) { break; }
            await CheckOnceAsync(stoppingToken);
        }
    }

    public async Task CheckOnceAsync(CancellationToken ct)
    {
        try
        {
            foreach (var scenario in await scenarios.ListAsync(ct))
            {
                if (scenario.Trust?.AutoRelease != true) continue;
                try { await release.TickAsync(scenario.ScenarioId, ct); }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    log.LogWarning(ex, "판정 권한 점검 실패 (scenario={ScenarioId}) — 다음 주기 재시도", scenario.ScenarioId);
                }
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        catch (Exception ex) { log.LogWarning(ex, "판정 권한 점검 — 시나리오 목록을 읽지 못함, 다음 주기 재시도"); }
    }
}
