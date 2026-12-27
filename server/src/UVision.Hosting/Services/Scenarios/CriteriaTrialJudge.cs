using UVision.Api.Models;
using UVision.Api.Services.Training;

namespace UVision.Api.Services.Scenarios;

/// <summary>기준 글 시험의 상태(wire <c>state</c>)와 판결(<c>verdict</c>) 어휘.</summary>
public static class CriteriaTrialStates
{
    public const string Running = "running";
    public const string Stopped = "stopped";
    public const string Failed = "failed";
    public const string Done = "done";

    public const string Passed = "passed";
    public const string NotPassed = "not_passed";
    public const string TooFew = "too_few";
    public const string Repeated = "repeated";
}

/// <summary>
/// 기준 글 시험의 판결(순수) — 견주는 규칙은 모델 겨루기(<see cref="DuelJudge"/>)의 것이다. 판결에는 무작위로 떼어 둔 시험지만 쓴다: 사람이 고친
/// 사진은 지금 글이 틀린 것만 모여 있어, 섞으면 아무 글이나 이긴다.
/// </summary>
public static class CriteriaTrialJudge
{
    /// <summary>같은 시험지로 이만큼 시험한 뒤에는 새 시험지가 더 있어야 판결한다 — 여러 번 고쳐 맞추면 우연히 이긴다.</summary>
    public const int FreeTrials = 3;

    /// <param name="seen">앞선 시험들이 물은 사진(<c>날짜/id</c>).</param>
    public static CriteriaTrial Judge(
        CriteriaTrial trial, IReadOnlyList<string> mustCatch, IReadOnlySet<string> seen, int minPhotos, double margin)
    {
        var exam = trial.Items.Where(i => i.Exam).ToList();
        var missing = mustCatch.Where(id => !exam.Any(i => DuelJudge.Same(i.Truth, id))).ToList();
        if (exam.Count < minPhotos || missing.Count > 0)
            return trial with { Verdict = CriteriaTrialStates.TooFew, MissingClasses = exam.Count >= minPhotos ? missing : null };

        var fresh = exam.Count(i => !seen.Contains(Key(i.Date, i.ImageId)));
        if (trial.Number > FreeTrials && fresh < minPhotos)
            return trial with { Verdict = CriteriaTrialStates.Repeated, PhotosShort = minPhotos - fresh };

        // 보류는 맞힌 답이 아니다 — 꼭 잡을 것 앞에서 보류가 늘어도 «잡았다» 로 세지 않는다.
        var rules = DuelJudge.Judge(
            [.. exam.Select(i => new DuelItem
            {
                Date = i.Date, ImageId = i.ImageId, Truth = i.Truth, GroupId = i.GroupId,
                Candidate = i.Proposed ?? "", Champion = i.Current ?? "",
            })], mustCatch, minPhotos, margin);
        return trial with { Verdict = rules.All(r => r.Passed) ? CriteriaTrialStates.Passed : CriteriaTrialStates.NotPassed, Rules = rules };
    }

    public static CriteriaTrialSummary? Summarize(CriteriaTrial trial, IReadOnlyList<string> mustCatch)
    {
        if (trial.Verdict is not { } verdict) return null;
        bool Wrong(string? answer, string truth) => answer is null || !DuelJudge.Same(answer, truth);
        bool Catches(string id) => mustCatch.Any(m => DuelJudge.Same(id, m));
        bool Missed(string? answer, string truth) => answer is not null && Catches(truth) && !Catches(answer);
        // 판결한 시험은 판결에 쓴 시험지만 센다 — 좋고 나쁨을 말하지 않는 시험은 물은 것 전부.
        var items = verdict == CriteriaTrialStates.TooFew ? trial.Items : [.. trial.Items.Where(i => i.Exam)];
        return new()
        {
            Number = trial.Number,
            Photos = items.Count,
            CurrentWrong = items.Count(i => Wrong(i.Current, i.Truth)),
            ProposedWrong = items.Count(i => Wrong(i.Proposed, i.Truth)),
            CurrentMissed = items.Count(i => Missed(i.Current, i.Truth)),
            ProposedMissed = items.Count(i => Missed(i.Proposed, i.Truth)),
            Verdict = verdict,
        };
    }

    public static string Key(string date, string imageId) => $"{date}/{imageId}";
}
