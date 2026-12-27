using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using UVision.Api.Models;

namespace UVision.Api.Services.Training;

/// <summary>
/// 학습 후보 한 건 — 사람이 라벨한 검사 기록. 정답은 사람 확정(operative) 라벨뿐이다: 오라클은 검토 순서 · 2차 의견,
/// VLM 판정은 정답이 아니다(자기채점 순환).
/// </summary>
/// <param name="Label">사람 확정 라벨 — 시나리오의 클래스 id(이분 판정 · 오투입 확인은 OK/NG).</param>
/// <param name="LabeledAt">라벨을 마지막으로 쓴 시각(ISO 8601) — 재빌드 제안이 «모델 이후 새 라벨»을 센다.</param>
/// <param name="Conflicted">블라인드 감사에서 직전 라벨과 어긋나 아직 풀리지 않았다 — 정답으로 쓰지 않는다.</param>
/// <param name="HardNegative">판정원이 엇갈렸거나 검토가 필요했던 건(<c>requires_review</c> · 불일치) — 가장 값진 표본이라 늘 넣는다.</param>
/// <param name="Stream">라벨의 출제 흐름 표식(<see cref="Services.Label.LabelStream"/>) — 없으면 표식 없는 라벨. 선정에는 쓰지 않고 export 가 그대로 싣는다.</param>
/// <param name="Exam">시험지로 뗀 사진(<see cref="StoredLabel.IsExam"/>) — 학습에 넣지 않는다.</param>
/// <param name="GroupId">같은 물건을 찍은 사진들의 묶음 열쇠(요청의 <c>group_id</c>) — 없으면 사진 하나가 한 묶음이다.</param>
/// <param name="SawPrediction">답한 사람이 예측을 보고 답했는가 — 모르면 null.</param>
public sealed record TrainingCandidate(
    string ImageId, string Date, string Label, string LabeledAt, bool Conflicted, bool HardNegative, string? Stream = null, bool Exam = false,
    string? GroupId = null, bool? SawPrediction = null);

/// <summary>선정 결과 — 학습에 넣는 건과 뺀 이유별 수.</summary>
/// <param name="DroppedUndeclared">시나리오가 지금 선언하지 않은 클래스의 라벨(지운 클래스) — 사이드카는 그대로라 다시 선언하면 돌아온다.</param>
/// <param name="HeldForExam">두 모델을 겨룰 시험지라 뺀 라벨 — 배운 사진으로 시험을 치면 점수가 부풀어 오른다.</param>
/// <param name="Waiting">표본이 기준에 못 미쳐 이번 학습에서 뺀 클래스의 라벨 — 기준을 채우면 다음 학습에 들어간다.</param>
/// <param name="Untaught">이번 학습이 가르치지 않는 클래스와 지금 표본 수(한 장도 없는 클래스 포함) — 없으면 빈 목록.</param>
public sealed record TrainingSelection(
    IReadOnlyList<TrainingCandidate> Selected, int DroppedConflicted, int DroppedOkOverCap, int DroppedUndeclared, int HeldForExam,
    IReadOnlyList<TrainingCandidate> Waiting, IReadOnlyList<TrainingClassCount> Untaught)
{
    /// <summary>기록용 모양 — export manifest 가 남기고, 학습 준비가 «지금 만들면» 으로 미리 보인다(같은 값).</summary>
    public DatasetSelection ToRecord(ScenarioTraining rules) => new()
    {
        OkRatioCap = rules.OkRatioCap,
        HardNegatives = Selected.Count(c => c.HardNegative),
        DroppedConflicted = DroppedConflicted,
        DroppedOkOverCap = DroppedOkOverCap,
        DroppedUndeclared = DroppedUndeclared > 0 ? DroppedUndeclared : null,
        HeldForExam = HeldForExam > 0 ? HeldForExam : null,
        Untaught = Untaught.Count > 0 ? [.. Untaught.Select(c => new TrainingClassCountDto { Id = c.Id, Count = c.Count })] : null,
    };
}

/// <summary>
/// 학습 선정이 시나리오에서 받는 몫 — 선정 규칙과 지금 선언된 라벨. 라벨 어휘를 함께 받는 이유: 지운 클래스의 라벨을 학습기에
/// 다시 가르치지 않으려면 선정이 «지금의 선언»을 알아야 한다(메트릭 · 기억 동기화와 같은 규칙).
/// </summary>
/// <param name="NeedsOk">배울 클래스에 <c>OK</c> 가 꼭 있어야 하는가 — 검사는 그렇다(불량 유형만 배운 모델은 좋은 제품도 불량이라 답한다). 선별의 클래스에는 선악이 없다.</param>
public sealed record TrainingScope(ScenarioTraining Rules, IReadOnlyList<string> Labels, bool NeedsOk = true)
{
    public static TrainingScope Of(Scenarios.EffectiveScenario scenario) => new(scenario.Training, scenario.Labels, !scenario.IsClassification);

    /// <inheritdoc cref="Scenarios.EffectiveScenario.Declares(string)"/>
    public bool Declares(string label) => Scenarios.EffectiveScenario.Declares(Labels, label);

    /// <summary>선언한 클래스마다 표본 수 — 표본이 없는 클래스도 0 으로.</summary>
    public IReadOnlyList<TrainingClassCount> Count(IEnumerable<TrainingCandidate> rows)
    {
        var byLabel = rows.GroupBy(c => c.Label, StringComparer.OrdinalIgnoreCase).ToDictionary(g => g.Key, g => g.Count(), StringComparer.OrdinalIgnoreCase);
        return [.. Labels.Select(id => new TrainingClassCount(id, byLabel.GetValueOrDefault(id)))];
    }

    /// <summary>
    /// 첫 모델을 여는 표본 수 — 분류에는 클래스가 둘 이상 필요하므로 «둘째로 많은 클래스» 의 수다(검사는 <c>OK</c> 와 가장 많은 불량 가운데
    /// 적은 쪽). 이 수가 기준(<c>min_per_class</c>)에 닿으면 기준을 채운 클래스들로 배운다.
    /// </summary>
    public int Opening(IReadOnlyList<TrainingClassCount> counts) => OpeningClass(counts)?.Count ?? 0;

    /// <summary><see cref="Opening"/> 의 클래스 — 첫 모델이 지금 무엇을 기다리는지 화면이 이름으로 말한다. 클래스가 둘이 안 되면 null.</summary>
    public TrainingClassCount? OpeningClass(IReadOnlyList<TrainingClassCount> counts)
    {
        var ok = NeedsOk ? counts.FirstOrDefault(c => TrainingSetSelector.IsOk(c.Id)) : null;
        var rest = counts.Where(c => c != ok).OrderByDescending(c => c.Count).ToList();
        if (ok is null) return rest.ElementAtOrDefault(1);
        return rest.FirstOrDefault() is not { } defect ? null : ok.Count < defect.Count ? ok : defect;
    }
}

/// <summary>
/// 학습 데이터 선정 규칙 — 순수 함수. 선언 밖 라벨(지운 클래스) · 시험지로 뗀 라벨 · 열린 감사 충돌이 있는 라벨 · 표본이 기준에 못 미친 클래스
/// (배울 클래스가 둘 이상 남을 때만)는 빼고, NG 쪽(불량 유형 전부)과 검토 건은
/// 전량 넣고, 나머지 OK 는 NG 쪽 건수 × <see cref="ScenarioTraining.OkRatioCap"/> 까지만 넣는다(희소한 NG 가 묻히지 않게).
/// OK 표본은 image_id 해시 순이라 결정론적이고 날짜에 치우치지 않는다.
/// </summary>
public static class TrainingSetSelector
{
    public static TrainingSelection Select(IEnumerable<TrainingCandidate> candidates, TrainingScope scope)
    {
        var rules = scope.Rules;
        var usable = candidates.ToList();
        var undeclared = usable.RemoveAll(c => !scope.Declares(c.Label));
        // 묶음의 한 장이라도 시험지면 그 묶음은 통째로 뺀다 — 같은 물건의 다른 사진으로 배우면 시험을 미리 본 것이 된다.
        var examGroups = usable.Where(c => c is { Exam: true, GroupId: not null }).Select(c => c.GroupId!).ToHashSet(StringComparer.Ordinal);
        var exam = usable.RemoveAll(c => c.Exam || (c.GroupId is { } g && examGroups.Contains(g)));
        var conflicted = usable.RemoveAll(c => c.Conflicted);

        // 드문 클래스 하나가 첫 학습을 영영 막지 않게, 기준을 채운 클래스들로 배운다. 배울 만큼 모이지 않았으면 가르지 않는다(사람이 시작한 학습은 그대로 담는다).
        var counts = scope.Count(usable);
        IReadOnlyList<TrainingClassCount> untaught = scope.Opening(counts) >= rules.MinPerClass ? [.. counts.Where(c => c.Count < rules.MinPerClass)] : [];
        var thin = untaught.Select(c => c.Id).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var waiting = usable.Where(c => thin.Contains(c.Label)).ToList();
        usable.RemoveAll(c => thin.Contains(c.Label));

        var cappedOk = usable.Where(c => IsOk(c.Label) && !c.HardNegative).ToList();
        var always = usable.Except(cappedOk).ToList();
        var ngSide = usable.Count(c => !IsOk(c.Label));

        // NG 가 하나도 없으면 상한을 정할 기준이 없다 — OK 만으로는 어차피 학습할 수 없으니(내보내기 경고) 그대로 둔다.
        var cap = ngSide == 0 ? cappedOk.Count : (int)Math.Ceiling(ngSide * rules.OkRatioCap);
        var keptOk = cappedOk.OrderBy(c => Rank(c.ImageId), StringComparer.Ordinal).Take(cap).ToList();

        var selected = always.Concat(keptOk)
            .OrderBy(c => c.Date, StringComparer.Ordinal)
            .ThenBy(c => c.ImageId, StringComparer.Ordinal)
            .ToList();
        return new TrainingSelection(selected, conflicted, cappedOk.Count - keptOk.Count, undeclared, exam, waiting, untaught);
    }

    /// <summary>좋은 쪽 라벨인가 — 검사 · 오투입 확인 모두 사람 라벨의 좋은 쪽은 <c>OK</c> 다.</summary>
    public static bool IsOk(string label) => string.Equals(label, ScenarioVocabulary.Ok, StringComparison.OrdinalIgnoreCase);

    private static string Rank(string imageId) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(imageId)));
}

/// <summary>클래스 하나의 학습 표본 수.</summary>
public sealed record TrainingClassCount(string Id, int Count);

/// <summary>
/// 학습 준비 신호 — 빌드 · 재빌드는 관리자가 하고, 이 신호는 «할 때가 됐다»만 알린다. 판단할 근거가
/// 없으면 null 이다(신호를 false 로 위장하지 않는다).
/// </summary>
/// <param name="Classes">시나리오 클래스마다 학습에 쓸 수 있는 표본 수 — 기준에 못 미쳐 이번에 빠지는 클래스의 것도 센다.</param>
/// <param name="MinPerClass">클래스당 기준.</param>
/// <param name="BuildReady">쓰는 모델이 없을 때 — 기준에 닿은 클래스가 둘 이상인가(검사는 <c>OK</c> 포함). 모델이 있으면 null.</param>
/// <param name="Opening">쓰는 모델이 없을 때 — 첫 모델을 여는 클래스(<see cref="TrainingScope.OpeningClass"/>). 모델이 있으면 null.</param>
/// <param name="ActiveVersion">쓰는 모델 버전(없으면 null).</param>
/// <param name="NewLabelsSinceModel">쓰는 모델의 데이터셋 이후 새로 확정된 라벨 수 — 모델의 학습 데이터를 모르면 null.</param>
/// <param name="RebuildSuggested">새 라벨이 재빌드 기준에 닿았나 — 모델이 없거나 학습 데이터를 모르면 null.</param>
public sealed record TrainingReadinessResult(
    IReadOnlyList<TrainingClassCount> Classes,
    int MinPerClass,
    bool? BuildReady,
    string? ActiveVersion,
    int? NewLabelsSinceModel,
    bool? RebuildSuggested,
    TrainingClassCount? Opening = null);

public static class TrainingReadiness
{
    /// <param name="selection">선정(<see cref="TrainingSetSelector"/>).</param>
    /// <param name="activeVersion">쓰는 모델 버전 — 없으면 콜드스타트.</param>
    /// <param name="activeDatasetCreatedAt">쓰는 모델이 배운 데이터셋의 생성 시각 — 모르면 null.</param>
    public static TrainingReadinessResult Evaluate(
        TrainingScope scope, TrainingSelection selection, string? activeVersion, string? activeDatasetCreatedAt)
    {
        var rules = scope.Rules;
        var counts = scope.Count(selection.Selected.Concat(selection.Waiting));

        if (activeVersion is null)
            return new(counts, rules.MinPerClass, scope.Opening(counts) >= rules.MinPerClass, null, null, null, scope.OpeningClass(counts));

        if (activeDatasetCreatedAt is null || !TryParse(activeDatasetCreatedAt, out var since))
            return new(counts, rules.MinPerClass, null, activeVersion, null, null);

        var fresh = selection.Selected.Count(c => TryParse(c.LabeledAt, out var at) && at > since);
        return new(counts, rules.MinPerClass, null, activeVersion, fresh, fresh >= rules.RebuildMinNewLabels);
    }

    private static bool TryParse(string iso, out DateTimeOffset value) =>
        DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out value);
}
