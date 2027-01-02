using System.Globalization;
using HoneAI;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Inspection;
using UVision.Api.Services.Label;
using UVision.Api.Services.Scenarios;
using UVision.Api.Services.Training;
using UVision.Api.Storage;

namespace UVision.Api.Services.Questions;

/// <summary>문제 후보를 모으는 곳 — 지금은 결정 장부. 시험에서는 바꿔 끼운다.</summary>
public interface IQuestionCandidateSource
{
    /// <summary>주어진 날짜들에서 판정된 사진을 후보로 돌려준다(라벨 · 이미 물은 것을 거르는 일은 부르는 쪽 몫).</summary>
    Task<IReadOnlyList<QuestionCandidate>> ListAsync(
        string scenarioId, IReadOnlyList<string> dates, CancellationToken cancellationToken);
}

/// <summary>
/// 결정 장부(<c>{scenario}/ledger/{date}.jsonl</c>)에서 후보를 모은다. 불확실도는 판정 때 기억 단이 남긴 신호의 근사다
/// (<see cref="QuestionSignals"/>) — 기억이 자란 뒤에는 낡을 수 있고, 새 임베딩을 부르지 않는 대신 그렇다.
/// </summary>
public sealed class LedgerQuestionCandidateSource : IQuestionCandidateSource
{
    private readonly StoragePaths _paths;

    public LedgerQuestionCandidateSource(StoragePaths paths) => _paths = paths;

    public async Task<IReadOnlyList<QuestionCandidate>> ListAsync(
        string scenarioId, IReadOnlyList<string> dates, CancellationToken cancellationToken)
    {
        var candidates = new List<QuestionCandidate>();
        foreach (var date in dates)
        {
            var ledger = _paths.LedgerJsonl(scenarioId, date);
            if (!File.Exists(ledger))
                continue;
            var seen = new HashSet<string>(StringComparer.Ordinal);
            await foreach (var record in new JsonlProvenanceSink(ledger).ReadAsync(cancellationToken: cancellationToken))
            {
                if (!seen.Add(record.SubjectId))
                    continue;
                var annotations = record.Provenance.Annotations;
                var abstained = annotations?.ContainsKey("operative:abstained") == true;
                var memoryDistance = QuestionSignals.MemoryDistanceFromAnnotations(annotations);
                candidates.Add(new QuestionCandidate(
                    record.SubjectId, date, QuestionSignals.UncertaintyFromAnnotations(annotations),
                    QuestionSignals.PatchScoreFromAnnotations(annotations),
                    abstained ? null : annotations?.GetValueOrDefault("operative:class"), abstained,
                    memoryDistance, memoryDistance is not null && annotations?.ContainsKey("memory:agreed_class") != true,
                    annotations?.GetValueOrDefault(DecisionLedger.Annotations.Group)));
            }
        }
        return candidates;
    }
}

/// <summary>문제를 내는 일의 결과 — HTTP 를 모른다.</summary>
public abstract record QuestionOutcome
{
    public sealed record ScenarioMissing : QuestionOutcome;

    /// <summary>이 시나리오 유형은 단일 판정 문제를 낼 수 없다(오투입 확인은 기대 품번 상대라 사진 하나로 묻지 못한다).</summary>
    public sealed record Unsupported(string Reason) : QuestionOutcome;

    public sealed record NothingToAsk : QuestionOutcome;

    /// <param name="ShownReason">풀이자에게 보일 출제 이유 — 일반 문제는 기록된 이유, 심은 문제는 같은 모양의 일반 문제가 가질 이유(정답을 아는
    /// 문제라는 것이 드러나지 않게 — <c>ShownReason</c>).</param>
    public sealed record Asked(StoredQuestion Question, IReadOnlyList<string> Choices, string ShownReason) : QuestionOutcome;
}

/// <summary>답을 기록한 일의 결과.</summary>
public abstract record ReferOutcome
{
    public sealed record ScenarioMissing : ReferOutcome;

    public sealed record Unsupported(string Reason) : ReferOutcome;

    /// <summary>이미 사람이 정한 사진 — 넘기려면 라벨을 먼저 지운다.</summary>
    public sealed record AlreadyLabeled : ReferOutcome;

    public sealed record Referred(string QuestionId) : ReferOutcome;
}

public abstract record AnswerOutcome
{
    public sealed record ScenarioMissing : AnswerOutcome;

    public sealed record QuestionMissing : AnswerOutcome;

    /// <summary>이미 답했거나 거둬들인 문제.</summary>
    public sealed record AlreadyClosed : AnswerOutcome;

    /// <summary>그 사이 다른 경로로 사진에 라벨이 붙어 라벨을 덮어쓰지 않고 문제를 거둬들였다.</summary>
    public sealed record AlreadyLabeled : AnswerOutcome;

    public sealed record InvalidChoice(string Detail) : AnswerOutcome;

    /// <summary><paramref name="Kind"/> 는 <c>label</c> 또는 <c>abstain</c>.</summary>
    public sealed record Recorded(string QuestionId, string Kind) : AnswerOutcome;
}

/// <summary>
/// 학습용 문제 큐 — 후보를 모아 하나 고르고(<see cref="QuestionSelector"/>) 문제로 기록하고, 답을 라벨(학습용 표식) 또는 기권으로 적는다.
/// 한 사진은 한 번만 묻는다(기권해도 다시 묻지 않는다). 같은 풀이자가 답하지 않은 문제가 있으면 새로 내지 않고 그것을 다시 보여 준다.
/// </summary>
public sealed class QuestionService
{
    // 순위 위쪽 사진마다 라벨을 확인하는 횟수의 상한 — 넘으면 목록으로 한 번에 거른다.
    private const int MaxPickAttempts = 25;

    private readonly IScenarioStore _scenarios;
    private readonly ILabelStore _labels;
    private readonly IQuestionStore _questions;
    private readonly IQuestionCandidateSource _candidates;
    private readonly QuestionsOptions _options;
    private readonly TimeProvider _clock;
    private readonly Random _rng;
    private readonly PlantFlow? _plants;

    // 문제를 내는 일과 답을 적는 일을 한 줄로 세운다 — 두 풀이자가 같은 사진을 받거나 같은 문제에 두 번 답하지 않게.
    // 저장소는 한 프로세스가 연다(라벨 저장소와 같은 전제).
    private readonly SemaphoreSlim _gate = new(1, 1);

    public QuestionService(
        IScenarioStore scenarios, ILabelStore labels, IQuestionStore questions, IQuestionCandidateSource candidates,
        QuestionsOptions options, TimeProvider? clock = null, Random? rng = null, PlantFlow? plants = null)
    {
        _scenarios = scenarios;
        _labels = labels;
        _questions = questions;
        _candidates = candidates;
        _options = options;
        _clock = clock ?? TimeProvider.System;
        _rng = rng ?? Random.Shared;
        _plants = plants;
    }

    /// <param name="examOnly">
    /// 시험 몫의 사진만 낸다 — 겨루기의 시험지를 채우러 온 사람에게 학습용 문제를 섞으면 풀어도 시험지가 늘지 않는다. 시험 몫 안에서는 그대로
    /// 균등하게 뽑으므로 표본이 치우치지 않는다. 이 풀이자에게 열려 있는 학습용 문제 · 넘긴 사진 · 심은 문제는 그대로 두고 건너뛴다.
    /// </param>
    public async Task<QuestionOutcome> NextAsync(string scenarioId, string by, CancellationToken cancellationToken, bool examOnly = false)
    {
        var scenario = await _scenarios.GetAsync(scenarioId, cancellationToken);
        if (scenario is null)
            return new QuestionOutcome.ScenarioMissing();
        var effective = EffectiveScenario.Resolve(scenario, mlEnabled: false);
        if (UnsupportedReason(effective) is { } unsupported)
            return new QuestionOutcome.Unsupported(unsupported);
        // 선별의 문제 모양은 «클래스 확인» 이다: 결정된 클래스가 있으면 «○○가 맞나요?», 기권한 사진이면 «무엇인가요?». 불확실 규칙의
        // 문턱은 선언 클래스마다 잡고(검사의 «대표 OK» 대신), 정답 심기는 클래스 폴더의 기준 이미지가 정답을 안다.

        await _gate.WaitAsync(cancellationToken);
        try
        {
            var asked = await _questions.ListAsync(scenarioId, cancellationToken);
            // 풀이자가 이미 받은 문제가 열려 있으면 그것을 다시 보여 준다(새로고침 · 앱 재시작으로 문제를 건너뛰지 않게).
            var open = asked.Where(q => q.State == QuestionState.Open && q.AskedTo == by && (!examOnly || q.Reason == QuestionReason.Exam))
                .OrderBy(q => q.CreatedAt, StringComparer.Ordinal).FirstOrDefault();
            if (open is not null)
                return new QuestionOutcome.Asked(open, effective.Labels, ShownReason(open, effective, asked));

            // 다른 작업자가 넘긴 사진이 먼저다 — 사람이 답을 기다린다. 이 장치가 넘긴 것은 물을 것이 더 없을 때만 돌아온다.
            if (!examOnly && await TakeReferredAsync(asked, by, mine: false, cancellationToken) is { } referred)
                return new QuestionOutcome.Asked(referred, effective.Labels, referred.Reason);
            async Task<QuestionOutcome> OwnReferralOrNothingAsync() =>
                !examOnly && await TakeReferredAsync(asked, by, mine: true, cancellationToken) is { } own
                    ? new QuestionOutcome.Asked(own, effective.Labels, own.Reason)
                    : new QuestionOutcome.NothingToAsk();

            // 정답 심기 — 켜져 있고(기본 꺼짐) 이번이 심을 차례이면 일반 문제 대신 정답을 아는 기준 이미지 한 장. 심을 이미지가 없으면 일반 문제로.
            if (!examOnly && _plants is not null && PlantPicker.ShouldPlant(_options.PlantRate, _rng)
                && await _plants.PickAsync(scenario, effective, asked, by, _rng, cancellationToken) is { } plant)
            {
                var planted = new StoredQuestion
                {
                    QuestionId = Guid.NewGuid().ToString("N"),
                    ScenarioId = scenarioId,
                    Date = QuestionSource.Reference,
                    ImageId = plant.RefId,
                    Form = QuestionForm.Single,
                    Stream = LabelStream.Measure,
                    Reason = QuestionReason.Plant,
                    CreatedAt = _clock.GetUtcNow().UtcDateTime.ToString("o", CultureInfo.InvariantCulture),
                    AskedTo = by,
                    State = QuestionState.Open,
                    Source = QuestionSource.Reference,
                    SourceRef = plant.RefId,
                    SourceTruth = plant.Truth,
                };
                await _questions.CreateAsync(planted, cancellationToken);
                await _plants.RecordAskedAsync(planted, cancellationToken);
                return new QuestionOutcome.Asked(planted, effective.Labels, ShownReason(planted, effective, asked));
            }

            var dates = WindowDates();
            var candidates = await _candidates.ListAsync(scenarioId, dates, cancellationToken);
            var skip = new HashSet<(string Date, string Image)>(asked.Select(q => (q.Date, q.ImageId)));
            var pool = candidates.Where(c => !skip.Contains((c.Date, c.ImageId))).ToList();
            // 선별은 결정된 클래스가 지금도 선언돼 있거나(지운 클래스를 «맞나요?» 로 묻지 않는다) 기권한 사진만 문제가 된다.
            if (effective.IsClassification)
                pool = pool.Where(c => c.Abstained || (c.PredictedClass is { } p && effective.Declares(p))).ToList();
            if (pool.Count == 0)
                return await OwnReferralOrNothingAsync();

            // 시험 몫의 사진은 학습용으로 묻지 않는다. 이번이 시험 차례이면(또는 학습용으로 물을 것이 없으면) 그 가운데 하나를 균등하게 낸다.
            // 학습기가 없어도 뗀다 — 판정 기준 글을 시험할 때도 쓰고, 나중에 학습기를 켜면 첫 겨루기의 시험지가 이미 있다.
            var examShare = _options.ExamShare;
            var examPool = pool.Where(c => ExamPhotos.Holds(scenarioId, c.ExamKey, examShare)).ToList();
            pool = examOnly ? [] : pool.Except(examPool).ToList();
            pool = effective.IsClassification
                ? WithClassMemoryUncertainty(pool, candidates, asked, effective)
                : WithOperatingJudgeUncertainty(pool, candidates, asked);

            QuestionPick PickExam(IReadOnlyList<QuestionCandidate> from) => new(from[_rng.Next(from.Count)], QuestionReason.Exam, null, from.Count);
            QuestionPick PickLearn(IReadOnlyList<QuestionCandidate> from) => Pick(from, effective.IsClassification);
            var examFirst = examOnly || examPool.Count > 0 && _rng.NextDouble() < examShare;
            var pick = examFirst
                ? await PickUnlabeledAsync(scenarioId, examPool, dates, PickExam, cancellationToken)
                    ?? await PickUnlabeledAsync(scenarioId, pool, dates, PickLearn, cancellationToken)
                : await PickUnlabeledAsync(scenarioId, pool, dates, PickLearn, cancellationToken)
                    ?? await PickUnlabeledAsync(scenarioId, examPool, dates, PickExam, cancellationToken);
            if (pick is null)
                return await OwnReferralOrNothingAsync();
            var exam = pick.Reason == QuestionReason.Exam;
            // 결정된 클래스가 있는 선별 사진은 «○○가 맞나요?», 기권한 사진(클래스 없음)과 선별이 아닌 시나리오는 «무엇인가요?».
            // 시험 문제는 언제나 예측을 가린다 — 보이면 «맞다» 로 쏠려 그 판정원에게 유리한 시험지가 된다.
            var confirm = !exam && effective.IsClassification && !pick.Candidate.Abstained && pick.Candidate.PredictedClass is not null;
            var question = new StoredQuestion
            {
                QuestionId = Guid.NewGuid().ToString("N"),
                ScenarioId = scenarioId,
                Date = pick.Candidate.Date,
                ImageId = pick.Candidate.ImageId,
                Form = confirm ? QuestionForm.Confirm : QuestionForm.Single,
                PredictedClass = confirm ? pick.Candidate.PredictedClass : null,
                Stream = exam ? LabelStream.Measure : LabelStream.Learn,
                Reason = pick.Reason,
                Score = pick.Score,
                PoolSize = pick.PoolSize,
                RandomFloor = pick.RandomFloor,
                ExamShare = exam ? examShare : null,
                CreatedAt = _clock.GetUtcNow().UtcDateTime.ToString("o", CultureInfo.InvariantCulture),
                AskedTo = by,
                State = QuestionState.Open,
            };
            await _questions.CreateAsync(question, cancellationToken);
            return new QuestionOutcome.Asked(question, effective.Labels, ShownReason(question, effective, asked));
        }
        finally { _gate.Release(); }
    }

    /// <summary>
    /// 후보에서 아직 라벨이 없는 사진 하나를 고른다. 라벨이 이미 붙은 사진을 거르려고 라벨 목록을 읽지 않는다(사진마다 파일 하나라 공유에서
    /// 수 초~수십 초) — 고른 사진 하나만 확인하고, 이미 라벨이 있으면 빼고 다시 고른다. 낡은 정보로 낸 문제도 답할 때 한 번 더 막힌다.
    /// </summary>
    private async Task<QuestionPick?> PickUnlabeledAsync(
        string scenarioId, List<QuestionCandidate> pool, IReadOnlyList<string> dates,
        Func<IReadOnlyList<QuestionCandidate>, QuestionPick> pick, CancellationToken cancellationToken)
    {
        pool = [.. pool];
        for (var attempt = 0; attempt < MaxPickAttempts && pool.Count > 0; attempt++)
        {
            var tried = pick(pool);
            if (!await IsLabeledAsync(scenarioId, tried.Candidate, cancellationToken))
                return tried;
            pool.Remove(tried.Candidate);
        }
        if (pool.Count == 0)
            return null;

        // 라벨이 붙은 사진이 순위 위쪽에 몰렸다 — 한 번 목록으로 거른다(드문 경로).
        var labeled = new HashSet<(string Date, string Image)>();
        foreach (var date in dates)
            foreach (var l in await _labels.ListAsync(scenarioId, date, cancellationToken))
                if (l.OperativeLabel is not null || l.AbstainCount > 0)
                    labeled.Add((date, l.ImageId));
        pool = pool.Where(c => !labeled.Contains((c.Date, c.ImageId))).ToList();
        return pool.Count > 0 ? pick(pool) : null;
    }

    /// <summary>사진 하나로 묻는 문제를 내지 않는 유형이면 그 까닭.</summary>
    private static string? UnsupportedReason(EffectiveScenario effective) =>
        effective.IsVerification ? "오투입 확인 시나리오는 기대 품번 상대로 판정하므로 사진 하나로 묻는 문제를 내지 않는다"
        // 계수의 OK/NG 는 센 개수가 허용 범위 안인가에서 나온 파생값이라 «이 사진은 무엇인가» 의 답이 아니고(카드에는 기대 개수도 없다), 개수 정답도 아니다.
        : effective.IsCounting ? "계수 시나리오의 OK/NG 는 센 개수에서 나온 값이라 사진 하나로 묻는 문제를 내지 않는다 — 개수는 결과 화면의 근거 상자로 확인한다"
        : null;

    /// <summary>넘긴 사진 가운데 가장 오래 기다린 것을 이 풀이자에게 배정한다. 그 사이 라벨이 붙은 것은 거둬들인다.</summary>
    private async Task<StoredQuestion?> TakeReferredAsync(
        IReadOnlyList<StoredQuestion> asked, string by, bool mine, CancellationToken cancellationToken)
    {
        foreach (var q in asked
            .Where(q => q.State == QuestionState.Open && q.Reason == QuestionReason.Referred && q.AskedTo == "" && (q.ReferredBy == by) == mine)
            .OrderBy(q => q.CreatedAt, StringComparer.Ordinal))
        {
            if ((await _labels.ReadAsync(q.ScenarioId, q.Date, q.ImageId, cancellationToken))?.OperativeLabel is not null)
                await _questions.TryCloseAsync(q.ScenarioId, q.QuestionId, QuestionState.Withdrawn, null, by, cancellationToken);
            else if (await _questions.TryAssignAsync(q.ScenarioId, q.QuestionId, by, cancellationToken) is { } taken)
                return taken;
        }
        return null;
    }

    /// <summary>
    /// 작업자가 «모르겠음» 으로 넘긴 사진을 확인 줄에 올린다. 라벨도 기권도 적지 않는다 — 넘긴 사실은 문제 기록에만 남는다.
    /// 이미 열린 문제가 있는 사진이면 새로 만들지 않는다.
    /// </summary>
    public async Task<ReferOutcome> ReferAsync(
        string scenarioId, string date, string imageId, string by, CancellationToken cancellationToken)
    {
        var scenario = await _scenarios.GetAsync(scenarioId, cancellationToken);
        if (scenario is null)
            return new ReferOutcome.ScenarioMissing();
        if (UnsupportedReason(EffectiveScenario.Resolve(scenario, mlEnabled: false)) is { } unsupported)
            return new ReferOutcome.Unsupported(unsupported);

        await _gate.WaitAsync(cancellationToken);
        try
        {
            if ((await _labels.ReadAsync(scenarioId, date, imageId, cancellationToken))?.OperativeLabel is not null)
                return new ReferOutcome.AlreadyLabeled();
            var open = (await _questions.ListAsync(scenarioId, cancellationToken))
                .FirstOrDefault(q => q.State == QuestionState.Open && q.Date == date && q.ImageId == imageId);
            if (open is not null)
                return new ReferOutcome.Referred(open.QuestionId);
            var question = new StoredQuestion
            {
                QuestionId = Guid.NewGuid().ToString("N"),
                ScenarioId = scenarioId,
                Date = date,
                ImageId = imageId,
                Form = QuestionForm.Single,
                Stream = LabelStream.Learn,
                Reason = QuestionReason.Referred,
                CreatedAt = _clock.GetUtcNow().UtcDateTime.ToString("o", CultureInfo.InvariantCulture),
                AskedTo = "",
                ReferredBy = by,
                State = QuestionState.Open,
            };
            await _questions.CreateAsync(question, cancellationToken);
            return new ReferOutcome.Referred(question.QuestionId);
        }
        finally { _gate.Release(); }
    }

    public async Task<AnswerOutcome> AnswerAsync(
        string scenarioId, string questionId, string? choice, bool abstain, string by, CancellationToken cancellationToken,
        bool rejectedPredicted = false)
    {
        if (abstain == (choice is not null))
            return new AnswerOutcome.InvalidChoice("choice 와 abstain 중 정확히 하나만 주어야 한다");

        var scenario = await _scenarios.GetAsync(scenarioId, cancellationToken);
        if (scenario is null)
            return new AnswerOutcome.ScenarioMissing();

        await _gate.WaitAsync(cancellationToken);
        try
        {
            var question = await _questions.ReadAsync(scenarioId, questionId, cancellationToken);
            if (question is null)
                return new AnswerOutcome.QuestionMissing();
            if (question.State != QuestionState.Open)
                return new AnswerOutcome.AlreadyClosed();

            if (!abstain)
            {
                var allowed = EffectiveScenario.Resolve(scenario, mlEnabled: false).Labels;
                if (!LabelSet.IsValid(choice!, allowed))
                    return new AnswerOutcome.InvalidChoice($"허용되지 않은 라벨: '{choice}'");
            }

            // 심은 문제의 답은 라벨이 아니다 — 풀이자의 정답률로만 적는다(풀 응답 + 정답 심기 기록).
            if (question.Source == QuestionSource.Reference && _plants is not null)
            {
                await _plants.RecordAnsweredAsync(question, EffectiveScenario.Resolve(scenario, mlEnabled: false), abstain ? null : choice, by, cancellationToken);
                await _questions.TryCloseAsync(
                    scenarioId, questionId, abstain ? QuestionState.Abstained : QuestionState.Answered, abstain ? null : choice, by, cancellationToken);
                return new AnswerOutcome.Recorded(questionId, abstain ? "abstain" : "label");
            }

            // 그 사이 다른 경로(결과 목록의 라벨 달기)로 라벨이 붙었으면 덮어쓰지 않는다.
            var existing = await _labels.ReadAsync(scenarioId, question.Date, question.ImageId, cancellationToken);
            if (existing?.OperativeLabel is not null)
            {
                await _questions.TryCloseAsync(scenarioId, questionId, QuestionState.Withdrawn, null, by, cancellationToken);
                return new AnswerOutcome.AlreadyLabeled();
            }

            // 확인형의 «예측이 틀렸다» 는 라벨이 아니라 문제 기록에만 남긴다 — 고른 클래스가 예측과 다르거나 «아니다» 뒤 «모르겠음» 이면 true, «맞다» 면 false.
            var confirm = question.Form == QuestionForm.Confirm && question.PredictedClass is not null;
            bool? rejected = !confirm ? null
                : abstain ? (rejectedPredicted ? true : null)
                : !string.Equals(choice, question.PredictedClass, StringComparison.OrdinalIgnoreCase);

            if (abstain)
            {
                await _labels.AppendAbstainAsync(
                    scenarioId, question.Date, question.ImageId, by, cancellationToken, question.Stream, LabelVia.Question);
                await _questions.TryCloseAsync(
                    scenarioId, questionId, QuestionState.Abstained, null, by, cancellationToken, rejected);
                return new AnswerOutcome.Recorded(questionId, "abstain");
            }

            await _labels.AppendLabelAsync(
                scenarioId, question.Date, question.ImageId, choice!, by, cancellationToken, question.Stream, LabelVia.Question);
            await _questions.TryCloseAsync(
                scenarioId, questionId, QuestionState.Answered, choice, by, cancellationToken, rejected);
            return new AnswerOutcome.Recorded(questionId, "label");
        }
        finally { _gate.Release(); }
    }

    /// <summary>
    /// 불확실도는 켜진 판정자 중 가장 강한 것의 것이다. 후보에 패치 점수가 있으면 패치 판정자 기준 — 점수가 대표 표본의 정상 라벨로
    /// 잡은 문턱과 가까울수록 불확실하다. 문턱이 아직 없으면(대표 정상 라벨이 모자람) 신호 없음 = 무작위 시작이고, 전역 기억 단의
    /// 불확실도로 대신하지 않는다(패치 판정자에는 무작위보다 나쁘다). 패치 점수가 하나도 없으면 전역 기억 단 신호 그대로.
    /// </summary>
    private static List<QuestionCandidate> WithOperatingJudgeUncertainty(
        List<QuestionCandidate> pool, IReadOnlyList<QuestionCandidate> allInWindow, IReadOnlyList<StoredQuestion> asked)
    {
        if (!pool.Any(c => c.PatchScore is not null))
            return pool;

        var scoreOf = allInWindow.Where(c => c.PatchScore is not null)
            .ToDictionary(c => (c.Date, c.ImageId), c => c.PatchScore!.Value);
        var representativeOk = new List<double>();
        foreach (var q in asked)
        {
            if (q.State == QuestionState.Answered && q.Answer == ScenarioVocabulary.Ok
                && QuestionThreshold.IsRepresentative(q.Reason) && scoreOf.TryGetValue((q.Date, q.ImageId), out var score))
                representativeOk.Add(score);
        }
        var threshold = QuestionThreshold.Calibrate(representativeOk);

        return pool.Select(c => c with
        {
            Uncertainty = c.PatchScore is { } s && threshold is { } t ? QuestionSignals.UncertaintyFromPatchScore(s, t) : null,
        }).ToList();
    }

    /// <summary>
    /// 선별의 불확실도 — 예측 클래스의 문턱에 견준 기억 거리(<see cref="ClassMemoryUncertainty"/>). 문턱은 대표 표본으로 낸 문제에 사람이 답한 클래스와
    /// 그 사진의 기억 거리로 잡는다(지금 선언된 클래스만). 거리를 남기지 않은 후보 · 문턱이 없는 클래스의 후보는 신호 없음.
    /// </summary>
    private static List<QuestionCandidate> WithClassMemoryUncertainty(
        List<QuestionCandidate> pool, IReadOnlyList<QuestionCandidate> allInWindow, IReadOnlyList<StoredQuestion> asked, EffectiveScenario effective)
    {
        var distanceOf = allInWindow.Where(c => c.MemoryDistance is not null)
            .ToDictionary(c => (c.Date, c.ImageId), c => c.MemoryDistance!.Value);
        var representative = asked
            .Where(q => q.State == QuestionState.Answered && q.Source != QuestionSource.Reference && QuestionThreshold.IsRepresentative(q.Reason)
                && q.Answer is { } a && effective.Declares(a) && distanceOf.ContainsKey((q.Date, q.ImageId)))
            .Select(q => (q.Answer!, distanceOf[(q.Date, q.ImageId)]));
        var thresholds = ClassMemoryUncertainty.Thresholds(representative);
        return pool.Select(c => c with { Uncertainty = ClassMemoryUncertainty.Of(c, thresholds) }).ToList();
    }

    /// <summary>
    /// 풀이자에게 보일 이유 — 심은 문제와 시험 문제는 같은 모양의 일반 문제가 지금 가질 무작위 쪽 이유로 가린다. 선별의 single 일반 문제는 기권 사진뿐이다.
    /// 검사는 규칙을 따른다: 무작위 규칙이면 <c>random</c>, 불확실 규칙이면 문턱이 선 뒤(불확실로 낸 문제가 있다)는 <c>random_floor</c>, 그 전은
    /// <c>cold_start</c> — 그 규칙의 일반 문제가 갖지 않는 <c>random</c> 을 보이면 심은 문제가 드러난다.
    /// </summary>
    private string ShownReason(StoredQuestion q, EffectiveScenario effective, IReadOnlyList<StoredQuestion> asked) =>
        q.Source is not null || q.Reason == QuestionReason.Exam
            ? effective.IsClassification ? QuestionReason.Abstained
            : _options.Rule != QuestionsOptions.UncertainRule ? QuestionReason.Random
            : asked.Any(a => a.Reason == QuestionReason.Uncertain) ? QuestionReason.RandomFloor
            : QuestionReason.ColdStart
            : q.Reason;

    /// <summary>사진 하나에 사람 라벨이나 기권 기록이 이미 있는가 — 사이드카 한 건을 읽는다.</summary>
    private async Task<bool> IsLabeledAsync(string scenarioId, QuestionCandidate candidate, CancellationToken cancellationToken)
    {
        var existing = await _labels.ReadAsync(scenarioId, candidate.Date, candidate.ImageId, cancellationToken);
        return existing is not null && (existing.OperativeLabel is not null || existing.AbstainCount > 0);
    }

    private QuestionPick Pick(IReadOnlyList<QuestionCandidate> pool, bool classification)
    {
        if (classification)
            return QuestionSelector.PickClassification(
                pool, _options.Rule == QuestionsOptions.UncertainRule ? new QuestionPolicy(_options.RandomFloor) : null, _rng);
        return _options.Rule == QuestionsOptions.UncertainRule
            ? QuestionSelector.Pick(pool, new QuestionPolicy(_options.RandomFloor), _rng)!
            : new QuestionPick(pool[_rng.Next(pool.Count)], QuestionReason.Random, null, pool.Count);
    }

    /// <summary>오늘부터 거슬러 올라가는 후보 날짜 창(UTC 날짜 버킷, 결과의 날짜 버킷과 같다).</summary>
    private List<string> WindowDates()
    {
        var today = DateOnly.FromDateTime(_clock.GetUtcNow().UtcDateTime);
        return Enumerable.Range(0, _options.WindowDays)
            .Select(i => today.AddDays(-i).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture))
            .ToList();
    }
}
