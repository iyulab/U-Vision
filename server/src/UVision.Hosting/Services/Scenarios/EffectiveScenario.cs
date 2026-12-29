using System.Text.RegularExpressions;
using UVision.Api.Models;
using UVision.Api.Services.Counting;

namespace UVision.Api.Services.Scenarios;

/// <summary>
/// 유효 시나리오 — v2 필드가 모두 값을 가진 시나리오. 빈 v2 필드는 v1 동작과 같은 값으로 파생하므로,
/// v1 만 적힌 <c>scenario.json</c> 은 지금과 같은 판정을 내리는 v2 로 읽힌다. 판정 라우터의 정책 · 조각 키 ·
/// 단 순서는 여기서만 나온다.
/// </summary>
public sealed record EffectiveScenario(
    string ScenarioId,
    string Type,
    string Trigger,
    IReadOnlyList<ScenarioClass> Classes,
    IReadOnlyList<string> Tiers,
    string SliceKey,
    ScenarioTargets Targets,
    ScenarioTraining Training,
    string? PatchEncoder = null,
    int? ExpectedCount = null,
    int? CountTolerance = null,
    double? MinConfidence = null,
    IReadOnlyList<string>? CountClasses = null,
    IReadOnlyDictionary<string, int>? ExpectedByClass = null,
    string? ExtraPolicy = null,
    double? MemoryMaxDistance = null,
    bool AutoRelease = false)
{
    /// <summary>v1 검사의 클래스 — OK 는 아래 단이 확정할 수 있고, NG 는 언제나 꼭대기로 간다.</summary>
    public static readonly IReadOnlyList<ScenarioClass> InspectionClasses =
    [
        new() { Id = ScenarioVocabulary.Ok, Settleable = true },
        new() { Id = ScenarioVocabulary.Ng, MustCatch = true },
    ];

    /// <summary>오투입 확인의 클래스 — 일치는 아래 단이 확정할 수 있고, 불일치는 언제나 꼭대기로 간다.</summary>
    public static readonly IReadOnlyList<ScenarioClass> VerificationClasses =
    [
        new() { Id = ScenarioVocabulary.Match, Settleable = true },
        new() { Id = ScenarioVocabulary.Mismatch, MustCatch = true },
    ];

    public bool IsVerification => Type == ScenarioVocabulary.Verification;

    /// <summary>
    /// 선별 · 식별 — 클래스는 값 중립이고 OK 가 없어도 된다. 결과는 v2 의 <c>class</c> 이고, OK/NG 는 그 보기일 뿐이다(<see cref="VerdictOf"/>:
    /// 꼭 잡을 클래스면 NG). v1 로는 부를 수 없다.
    /// </summary>
    public bool IsClassification => Type == ScenarioVocabulary.Classification;

    /// <summary>
    /// 개수를 세어 판정하는가 — 판정 클래스는 검사와 같은 OK/NG(허용 범위 안/밖)이고, 세는 일은 검출기 단이 한다.
    /// 세는 물건의 종류(<see cref="CountClasses"/>)는 판정 클래스와 다른 말이다.
    /// </summary>
    public bool IsCounting => Type == ScenarioVocabulary.Counting;

    /// <summary>스트림 감시 — 판정 라우터를 타지 않는다(사건은 엣지 규칙이 낸다). <c>/inspect</c> 로 부를 수 없다.</summary>
    public bool IsMonitoring => Type == ScenarioVocabulary.Monitoring;

    /// <summary>
    /// 종류별 기대로 구성을 확인하는가 — 계수의 한 모양이다(같은 검출기 단 · OK/NG). 총 개수만 견주는 계수와 달리 기대가
    /// <see cref="ExpectedByClass"/> 에 있고 과잉은 <see cref="ExtraPolicy"/> 가 정한다.
    /// </summary>
    public bool IsComposition => IsCounting && ExpectedByClass is not null;

    /// <summary>
    /// 불량 유형 — 검사에서 OK 가 아닌 클래스. 선언하지 않은 검사는 <c>NG</c> 하나, 오투입 확인은 없다(불일치는
    /// 유형이 아니라 대조 결과).
    /// </summary>
    public IReadOnlyList<string> DefectClasses => DefectTypes.Select(c => c.Id).ToList();

    /// <summary><see cref="DefectClasses"/> 의 클래스 그대로 — 표시 이름이 필요한 곳(프롬프트)이 쓴다.</summary>
    public IReadOnlyList<ScenarioClass> DefectTypes => IsVerification || IsClassification
        ? []
        : Classes.Where(c => c.Id != ScenarioVocabulary.Ok).ToList();

    /// <summary>
    /// 검사에서 설명(<c>description</c>)이 있는 클래스 — VLM 프롬프트의 «클래스 설명» 절이 싣는다(OK 와 불량 유형 모두). 설명이 하나도 없으면
    /// null 이라 프롬프트가 설명 이전과 byte 같다. 선별은 설명을 <see cref="PickableClasses"/> 로 싣는다.
    /// </summary>
    public IReadOnlyList<ScenarioClass>? DescribedInspectionClasses =>
        Type == ScenarioVocabulary.Inspection && Classes.Where(c => c.Description is not null).ToList() is { Count: > 0 } described
            ? described
            : null;

    /// <summary>
    /// VLM 이 고를 클래스 전체(설명 포함) — 선별만. 검사는 OK/NG(+불량 유형)을 묻고 선별은 클래스를 직접 묻는다.
    /// </summary>
    public IReadOnlyList<ScenarioClass>? PickableClasses => IsClassification ? Classes : null;

    /// <summary>
    /// 결과가 클래스 id 로 남는가 — 선별은 언제나, 검사는 NG 를 유형으로 나눌 때(불량 유형이 <c>NG</c> 하나뿐이면 지금의 이분 판정이다).
    /// 오투입 확인은 아니다(verdict 가 곧 클래스).
    /// </summary>
    public bool IsMultiClass => IsClassification || (!IsVerification && DefectClasses is not [ScenarioVocabulary.Ng]);

    /// <summary>
    /// 사람 라벨로 받는 값. 검사는 클래스 id, 오투입 확인은 OK/NG(화면이 일치/불일치로 읽는다) — 판정 레코드의
    /// <c>verdict</c> 와 같은 말로 라벨을 남겨 비교 · 학습 입력이 한 체계에 있게 한다.
    /// </summary>
    public IReadOnlyList<string> Labels => IsVerification
        ? [ScenarioVocabulary.Ok, ScenarioVocabulary.Ng]
        : Classes.Select(c => c.Id).ToList();

    /// <summary>
    /// 사람 라벨이 지금 선언된 값인가(<see cref="Labels"/>, 대소문자 무시). 시나리오에서 지운 클래스의 라벨은 사이드카에 그대로 남지만
    /// (다시 선언하면 돌아온다) 읽는 곳 모두 — 메트릭 정답 · 학습 선정 · export · 학습 준비 · 기억 동기화 — 가 이 규칙 하나로 빼고 뺀 수를
    /// 드러낸다. 읽는 곳마다 다르게 다루면 같은 라벨이 메트릭에서는 OK, 학습에서는 별도 클래스, 기억에서는 없음이 된다.
    /// </summary>
    public bool Declares(string label) => Declares(Labels, label);

    /// <inheritdoc cref="Declares(string)"/>
    public static bool Declares(IReadOnlyList<string> labels, string label) =>
        labels.Any(l => string.Equals(l, label, StringComparison.OrdinalIgnoreCase));

    /// <summary>
    /// 이분 판정(<see cref="Verdict"/>)을 이 시나리오의 클래스 id 로 — 유형을 모르는 판정원(권한 단계 · 오투입 대조)의
    /// 답을 옮길 때. 오투입 확인은 «기대 품번과 같다/다르다»로 읽는다.
    /// </summary>
    public string ClassOf(Verdict verdict) => IsVerification
        ? (verdict == Verdict.OK ? ScenarioVocabulary.Match : ScenarioVocabulary.Mismatch)
        : verdict.ToString();

    /// <summary>
    /// VLM 답의 클래스. 다중분류에서 NG 는 선언한 불량 유형 하나를 대야 한다 — 못 대면 답이 아니다(null).
    /// 이분 판정 · 오투입 확인은 유형을 묻지 않으므로 <see cref="InspectionResult.DefectClass"/> 를 보지 않는다.
    /// </summary>
    public string? ClassOf(InspectionResult result)
    {
        // 선별은 VLM 이 OK/NG 가 아니라 클래스를 직접 댄다 — 선언하지 않은 클래스(또는 못 댐)는 답이 아니다(null, fail-closed).
        if (IsClassification) return result.Class is { } picked ? ClassFor(picked) : null;
        if (!IsMultiClass || result.Verdict == Verdict.OK) return ClassOf(result.Verdict);
        return result.DefectClass is { } defect && ClassFor(defect) is { } id && id != ScenarioVocabulary.Ok ? id : null;
    }

    /// <summary>라벨(ML · 사람 · 오라클)을 선언한 클래스 id 로 — 대소문자 무시. 선언에 없으면 null.</summary>
    public string? ClassFor(string label) =>
        Classes.FirstOrDefault(c => string.Equals(c.Id, label, StringComparison.OrdinalIgnoreCase))?.Id;

    /// <summary>
    /// 메트릭 집계가 라벨을 NG 쪽으로 셀 규칙 — 불량 유형을 나누는 시나리오만 돌려준다(그 밖은 집계의 이분 판정 기본값).
    /// </summary>
    public Func<string, bool>? NgLabelRule => IsMultiClass ? label => VerdictOf(label) == Verdict.NG : null;

    /// <summary>
    /// 클래스의 v1 보기 — 검사는 좋은 쪽(OK · MATCH)만 OK 이고 불량 유형은 모두 NG. 선별은 클래스에 선악이 없으므로 <b>꼭 잡을
    /// 클래스(<c>must_catch</c>)면 NG</b>, 아니면 OK 다(잡아야 할 것이 없으면 늘 OK) — 메트릭의 NG recall 이 must_catch recall 인 것과
    /// 같은 정의다.
    /// </summary>
    public Verdict VerdictOf(string classId) =>
        IsClassification
            ? ScenarioClass.ViewOf(Classes, classId)
            : string.Equals(classId, IsVerification ? ScenarioVocabulary.Match : ScenarioVocabulary.Ok, StringComparison.OrdinalIgnoreCase)
                ? Verdict.OK
                : Verdict.NG;

    /// <summary>불량으로 세는 클래스가 있는가 — 놓치면 안 되는 클래스를 두지 않은 선별만 false 이고, 그때 불량 재현율은 성립하지 않는다.</summary>
    public bool HasDefectClass => !IsClassification || Classes.Any(c => c.MustCatch);

    /// <param name="scenario">저장된 시나리오(경계에서 <see cref="Validate"/> 를 통과한 것).</param>
    /// <param name="mlEnabled">전용 ML 판정원이 켜져 있는가 — 단 순서를 파생할 때만 쓴다.</param>
    /// <param name="memoryEnabled">확정 사례 기억 단이 켜져 있는가 — 단 순서를 파생할 때만 쓴다(검사에만).</param>
    public static EffectiveScenario Resolve(Scenario scenario, bool mlEnabled, bool memoryEnabled = false)
    {
        var type = scenario.Type ?? ScenarioVocabulary.Inspection;
        var verification = type == ScenarioVocabulary.Verification;
        var counting = type == ScenarioVocabulary.Counting;
        var monitoring = type == ScenarioVocabulary.Monitoring;
        return new(
            scenario.ScenarioId,
            type,
            monitoring ? ScenarioVocabulary.Stream : scenario.Trigger ?? ScenarioVocabulary.Still,
            scenario.Classes is { Count: > 0 } classes ? classes : verification ? VerificationClasses : InspectionClasses,
            monitoring ? []
                : scenario.Judges is { Count: > 0 } judges ? judges.Select(j => j.Tier).ToList()
                : verification ? [ScenarioVocabulary.MatchTier, ScenarioVocabulary.VlmTier]
                : counting ? [ScenarioVocabulary.DetectorTier]
                : [.. InspectionTiers(mlEnabled, memoryEnabled)],
            scenario.Trust?.SliceKey ?? ScenarioVocabulary.ScenarioSlice,
            scenario.Trust?.Targets ?? ScenarioTargets.Default,
            scenario.Trust?.Training ?? ScenarioTraining.Default,
            scenario.PatchEncoder,
            counting ? scenario.ExpectedCount : null,
            counting ? scenario.CountTolerance : null,
            counting ? scenario.MinConfidence : null,
            counting ? scenario.CountClasses : null,
            counting ? scenario.ExpectedByClass : null,
            counting && scenario.ExpectedByClass is not null ? scenario.ExtraPolicy ?? ExtraPolicies.Ng : null,
            !verification && !counting ? scenario.MemoryMaxDistance : null,
            scenario.Trust?.AutoRelease == true);
    }

    /// <summary>
    /// 경계 검증 — 지어지지 않은 값 · 모순된 구성을 거부한다(변형하지 않는다). 위반이면 사람이 읽을 사유, 아니면 null.
    /// </summary>
    /// <param name="input">요청 본문.</param>
    /// <param name="existing">수정이면 지금 저장된 시나리오 — 생략한 유형 · 계수 필드는 보존되므로(<c>FileScenarioStore.UpdateAsync</c>)
    /// 합쳐진 모양으로 검증한다. 생성이면 null.</param>
    public static string? Validate(ScenarioInput input, Scenario? existing = null)
    {
        var type = input.Type ?? existing?.Type ?? ScenarioVocabulary.Inspection;
        var typeChanged = input.Type is not null && input.Type != (existing?.Type ?? ScenarioVocabulary.Inspection);
        if (input.Type is { } requested && !ScenarioVocabulary.Types.Contains(requested))
            return $"type 은 아직 {string.Join(", ", ScenarioVocabulary.Types)} 만 지원한다: {requested}";
        if (input.Trigger is { } trigger && !ScenarioVocabulary.Triggers.Contains(trigger))
            return $"trigger 는 아직 {string.Join(", ", ScenarioVocabulary.Triggers)} 만 지원한다: {trigger}";

        // 스트림 감시: trigger 와 type 은 한 쌍이다. trigger 는 합친 값(수정이면 저장된 것)으로 본다.
        var mergedTrigger = input.Trigger ?? (typeChanged ? null : existing?.Trigger);
        if (type == ScenarioVocabulary.Monitoring && mergedTrigger is not null and not ScenarioVocabulary.Stream)
            return $"monitoring 의 trigger 는 {ScenarioVocabulary.Stream} 이다: {mergedTrigger}";
        if (type != ScenarioVocabulary.Monitoring && mergedTrigger == ScenarioVocabulary.Stream)
            return $"trigger {ScenarioVocabulary.Stream} 은 type 이 monitoring 일 때만 줄 수 있다: {type}";
        if (type == ScenarioVocabulary.Monitoring
            && (input.Classes is not null || input.Judges is not null || input.Trust is not null
                || input.PatchEncoder is not null || input.MemoryMaxDistance is not null))
            return "monitoring 은 판정 라우터를 타지 않는다 — classes · judges · trust · patch_encoder · memory_max_distance 를 줄 수 없다";

        if (input.Classes is { } classes)
        {
            if (classes.Count == 0)
                return "classes 가 비었다 — 생략하면 OK/NG 로 파생된다";
            if (classes.Any(c => !ClassId.IsMatch(c.Id ?? "")))
                return "classes[].id 는 영숫자 · '_' · '-' 1~64자";
            if (classes.Select(c => c.Id).Distinct(StringComparer.OrdinalIgnoreCase).Count() != classes.Count)
                return "classes[].id 가 겹친다(대소문자 무시)";
            if (classes.FirstOrDefault(c => c.Label is { } l && !DisplayLabel.IsMatch(l)) is { } badLabel)
                return $"classes[].label 은 앞뒤 공백 · 제어문자 · ',' · '=' 없이 1~32자: {badLabel.Id}";
            if (classes.Where(c => c.Label is not null).Select(c => c.Label).Distinct(StringComparer.OrdinalIgnoreCase).Count()
                != classes.Count(c => c.Label is not null))
                return "classes[].label 이 겹친다(대소문자 무시)";
            if (classes.Any(c => c.Settleable && c.MustCatch))
                return "한 클래스가 settleable 이면서 must_catch 일 수 없다";
            if (classes.FirstOrDefault(c => c.Color is { } color && !ScenarioVocabulary.ClassColors.Contains(color)) is { } badColor)
                return $"classes[].color 는 {string.Join(", ", ScenarioVocabulary.ClassColors)} 중 하나: {badColor.Id}";
            if (classes.FirstOrDefault(c => c.Alert is { } alert && !ScenarioVocabulary.Alerts.Contains(alert)) is { } badAlert)
                return $"classes[].alert 는 {string.Join(", ", ScenarioVocabulary.Alerts)} 중 하나: {badAlert.Id}";
            // 설명은 VLM 에 «이 클래스가 무엇인가» 를 알리는 글 — 프롬프트가 클래스를 싣는 유형(선별 · 검사)만 받는다. 오투입 확인의
            // 클래스는 같다/다르다로 고정이고, 계수 · 감시는 VLM 이 클래스를 고르지 않는다.
            if (!ScenarioTypes.Of(type).DescribesClasses && classes.Any(c => c.Description is not null))
                return $"classes[].description 은 type 이 classification · inspection 일 때만 줄 수 있다: {type}";
            if (classes.FirstOrDefault(c => c.Description is { } d && !ClassDescription.IsMatch(d)) is { } badDescription)
                return $"classes[].description 은 앞뒤 공백 없이 1~{MaxClassDescription}자(제어문자 · 줄바꿈 제외): {badDescription.Id}";
            if (type == ScenarioVocabulary.Classification)
            {
                // 선별은 값 중립인 클래스 둘 이상 — OK 도 불량 유형도 요구하지 않는다. 확정 권한(settleable)과 꼭 잡을 값(must_catch)은 클래스마다 선택이다.
                if (classes.Count < 2)
                    return "classification 의 classes 는 둘 이상이어야 한다";
            }
            else if (type == ScenarioVocabulary.Verification)
            {
                // 대조는 같다/다르다 둘뿐이고, 다른 쪽은 꼭 잡을 값이다.
                if (!(classes.Count == 2
                      && classes.Any(c => c.Id == ScenarioVocabulary.Match)
                      && classes.Any(c => c.Id == ScenarioVocabulary.Mismatch && c.MustCatch)))
                    return $"{type} 의 classes 는 MATCH · MISMATCH 둘이고 MISMATCH 는 must_catch 여야 한다";
            }
            else
            {
                // 검사는 OK 하나와 불량 유형(이분 판정이면 NG 하나). 불량 유형은 v1 에서 모두 NG 로 보이고, 꼭 잡을 값이다.
                if (!classes.Any(c => c.Id == ScenarioVocabulary.Ok && !c.MustCatch))
                    return $"{type} 의 classes 에는 must_catch 가 아닌 OK 가 있어야 한다";
                var defects = classes.Where(c => c.Id != ScenarioVocabulary.Ok).ToList();
                if (defects.Count == 0)
                    return $"{type} 의 classes 에 불량 유형이 없다 — OK 밖에 NG(또는 유형 여럿)를 둔다";
                if (defects.Any(c => !c.MustCatch))
                    return $"{type} 의 불량 유형은 모두 must_catch 여야 한다: {string.Join(", ", defects.Where(c => !c.MustCatch).Select(c => c.Id))}";
            }
        }

        // 선별은 클래스가 곧 시나리오의 어휘라 파생 기본값이 없다 — 합친 모양(수정이면 저장된 것, 유형이 바뀌면 옮기지 않는다)에 둘 이상이 있어야 한다.
        if (type == ScenarioVocabulary.Classification && (input.Classes ?? (typeChanged ? null : existing?.Classes)) is not { Count: >= 2 })
            return "classification 시나리오는 classes(둘 이상)가 필수다";

        if (input.Judges is { } judges)
        {
            if (judges.Count == 0)
                return "judges 가 비었다 — 생략하면 ML 활성 여부로 파생된다";
            var allowed = ScenarioVocabulary.TiersFor(type);
            if (judges.Any(j => !allowed.Contains(j.Tier ?? "")))
                return $"{type} 의 judges[].tier 는 {string.Join(", ", allowed)} 중 하나";
            if (judges.Select(j => j.Tier).Distinct(StringComparer.Ordinal).Count() != judges.Count)
                return "judges[].tier 가 겹친다";
            // 꼭대기는 VLM — 아래 단이 모두 기권해도 답할 단이 있어야 하고, 지금 교사는 VLM 이다. 계수는 검출기 한 단이 꼭대기다.
            var top = ScenarioTypes.Of(type).TopTier ?? ScenarioVocabulary.VlmTier;
            if (judges[^1].Tier != top)
                return $"judges 의 마지막(꼭대기)은 {top} 이어야 한다";
        }

        if (input.Trust is { } trust)
        {
            if (trust.SliceKey is { } slice && !ScenarioVocabulary.SliceKeys.Contains(slice))
                return $"trust.slice_key 는 아직 {string.Join(", ", ScenarioVocabulary.SliceKeys)} 만 지원한다: {slice}";
            if (trust.Targets is { } t
                && (t.Agreement is <= 0 or > 1 || t.MaxMissRate is < 0 or >= 1 || t.SampleSize <= 0))
                return "trust.targets 범위: 0 < agreement ≤ 1 · 0 ≤ max_miss_rate < 1 · sample_size > 0";
            if (trust.Training is { } tr
                && (tr.MinPerClass <= 0 || tr.OkRatioCap <= 0 || tr.RebuildMinNewLabels <= 0))
                return "trust.training 범위: min_per_class > 0 · ok_ratio_cap > 0 · rebuild_min_new_labels > 0";
        }

        // 저장된 값을 보존하는 수정도 합친 모양으로 본다 — 켜 둔 채 꼭 잡을 클래스를 더하면 사람 없이 불량 판정이 넘어간다.
        if ((input.Trust ?? existing?.Trust)?.AutoRelease == true)
        {
            if (type != ScenarioVocabulary.Classification)
                return $"trust.auto_release 는 type 이 classification 일 때만 켤 수 있다: {type}";
            if ((input.Classes ?? existing?.Classes)?.FirstOrDefault(c => c.MustCatch) is { } mustCatch)
                return $"놓치면 안 되는 클래스가 있는 시나리오는 trust.auto_release 를 켤 수 없다(먼저 끈다): {mustCatch.Id}";
        }

        // 인코더 id 는 MLoop 에 등록한 이름이라 어휘를 미리 못 박지 않는다 — 글자만 화이트리스트로 거른다(변형 없이 거부).
        // 이 이름이 MLoop 에 없으면 거부가 아니라 기억 단 기권이다(임베딩 실패와 같다).
        if (input.PatchEncoder is { Length: > 0 } patchEncoder && !EncoderId.IsMatch(patchEncoder))
            return "patch_encoder 는 영숫자로 시작하는 영숫자 · '.' · '_' · '-' 1~64자(빈 문자열은 지움)";

        // 기억 단 거리 문턱은 코사인 거리라 0 초과 2 이하다. 0 은 «지움» 표시(수정에서만 뜻이 있다) — 문턱이 될 수 없는 값이다.
        // 확정 사례 기억은 검사에만 서므로 다른 유형에 주면 거부한다(변형하지 않는다).
        if (input.MemoryMaxDistance is { } memoryDistance)
        {
            if (!double.IsFinite(memoryDistance) || memoryDistance < 0 || memoryDistance > 2)
                return "memory_max_distance 는 0 초과 2 이하의 코사인 거리(0 은 지움)";
            if (memoryDistance > 0 && !ScenarioTypes.Of(type).ImageDecidedClasses)
                return $"memory_max_distance 는 type 이 inspection 또는 classification 일 때만 줄 수 있다: {type}";
        }

        return ValidateCounting(input, existing, type, typeChanged) ?? ValidateStream(input, existing, type, typeChanged);
    }

    // 스트림 감시 필드는 monitoring 에만 뜻이 있다 — 다른 유형에 주면 거부한다(변형하지 않는다). monitoring 은 합친 모양으로 검증한다.
    private static string? ValidateStream(ScenarioInput input, Scenario? existing, string type, bool typeChanged)
    {
        if (type != ScenarioVocabulary.Monitoring)
            return input.Sources is not null || input.Rules is not null || input.Outputs is not null
                ? $"sources · rules · outputs 는 type 이 monitoring 일 때만 줄 수 있다: {type}"
                : null;
        return StreamValidator.Validate(StreamFields.Merge(input, existing, typeChanged));
    }

    // 계수 필드는 계수 시나리오에만 뜻이 있다 — 다른 유형에 주면 거부한다(변형하지 않는다). 기대는 필수이고 두 모양 중 정확히
    // 하나: 센 총 개수를 기대와 견주는 expected_count, 종류마다 기대를 두는 expected_by_class(구성 확인). 기대 없이 세기만
    // 하는 시나리오는 아직 짓지 않았다.
    private static string? ValidateCounting(ScenarioInput input, Scenario? existing, string type, bool typeChanged)
    {
        var supplied = input.ExpectedCount is not null || input.CountTolerance is not null
            || input.MinConfidence is not null || input.CountClasses is not null
            || input.ExpectedByClass is not null || input.ExtraPolicy is not null;
        if (type != ScenarioVocabulary.Counting)
            return supplied ? $"expected_count · count_tolerance · expected_by_class · extra_policy · min_confidence · count_classes 는 type 이 counting 일 때만 줄 수 있다: {type}" : null;

        // 생략은 보존이다 — 합친 값으로 검증한다(유형이 바뀌면 옮기지 않는다, 기대의 모양을 바꾸면 다른 모양은 지운다).
        var merged = CountingFields.Merge(input, existing, typeChanged);
        var expected = merged.ExpectedCount;
        var tolerance = merged.CountTolerance;
        var minConfidence = merged.MinConfidence;
        var kinds = merged.CountClasses;
        var byClass = merged.ExpectedByClass;
        // 판정 클래스는 OK/NG 둘 — 개수 부족 · 초과를 유형으로 나누는 것은 아직 짓지 않았다(파이프라인이 OK/NG 만 낸다).
        var classes = input.Classes ?? (typeChanged ? null : existing?.Classes);
        if (classes is not null
            && !(classes.Count == 2 && classes.Any(c => c.Id == ScenarioVocabulary.Ok) && classes.Any(c => c.Id == ScenarioVocabulary.Ng)))
            return "counting 의 classes 는 OK · NG 둘만 둘 수 있다(생략하면 OK/NG 로 파생된다)";

        if (expected is null && byClass is null)
            return "counting 시나리오는 expected_count(센 총 개수를 견줄 기대) 또는 expected_by_class(종류별 기대)가 필수다";
        if (expected is not null && byClass is not null)
            return "expected_count 와 expected_by_class 는 함께 줄 수 없다 — 총 개수로 견줄지 종류별로 견줄지 하나만";
        if (byClass is null && merged.ExtraPolicy is not null)
            return "extra_policy 는 expected_by_class 와 함께만 줄 수 있다";
        if (byClass is not null)
        {
            if (tolerance is not null)
                return "count_tolerance 는 expected_count 와 함께만 줄 수 있다(종류별 기대에는 허용 오차가 없다 — 모자라면 언제나 NG)";
            if (merged.ExtraPolicy is { } policy && !ExtraPolicies.All.Contains(policy))
                return $"extra_policy 는 {string.Join(", ", ExtraPolicies.All)} 중 하나: {policy}";
            if (byClass.Count is 0 or > MaxCountClasses || byClass.Keys.Any(k => !CountClassId.IsMatch(k)))
                return $"expected_by_class 는 앞뒤 공백 · 제어문자 없는 1~64자 종류 이름 1~{MaxCountClasses}개";
            if (byClass.Values.Any(n => n is < 0 or > MaxCount))
                return $"expected_by_class 의 개수는 0~{MaxCount}";
            // 세는 종류를 좁히면 기대 종류가 센 결과에 못 들어와 언제나 누락이 된다 — 모순이라 거부한다.
            if (kinds is { Count: > 0 } && byClass.Keys.Any(k => !kinds.Contains(k, StringComparer.Ordinal)))
                return "count_classes 는 비어 있거나 expected_by_class 의 종류를 모두 포함해야 한다(세지 않는 종류의 기대는 언제나 누락이다)";
        }
        if (expected is < 0 or > MaxCount)
            return $"expected_count 는 0~{MaxCount}";
        if (tolerance is < 0 or > MaxCount)
            return $"count_tolerance 는 0~{MaxCount}";
        if (minConfidence is { } m && !(m > 0 && m <= 1))
            return "min_confidence 는 0 초과 1 이하";
        if (kinds is not null)
        {
            if (kinds.Count > MaxCountClasses || kinds.Any(k => k is null || !CountClassId.IsMatch(k)))
                return $"count_classes 는 앞뒤 공백 · 제어문자 없는 1~64자 이름 {MaxCountClasses}개 이하";
            if (kinds.Distinct(StringComparer.Ordinal).Count() != kinds.Count)
                return "count_classes 가 겹친다";
        }
        return null;
    }

    /// <summary>기대 개수 · 허용 오차의 상한 — 화면 · 검증용 방어선이지 제품 한계가 아니다.</summary>
    public const int MaxCount = 100_000;

    private const int MaxCountClasses = 64;

    // 세는 종류는 검출기가 내는 라벨이라 판정 클래스 id 보다 넓게 받는다 — 줄을 끊거나 앞뒤가 흐린 값만 거른다.
    private static readonly Regex CountClassId = new(@"^(?=\S)[^\p{C}]{1,64}(?<=\S)\z", RegexOptions.Compiled);

    // 검사의 기본 단 순서 — 비용 순(기억 → 전용 ML → VLM). 꺼진 판정원의 단은 없다.
    private static IEnumerable<string> InspectionTiers(bool mlEnabled, bool memoryEnabled)
    {
        if (memoryEnabled) yield return ScenarioVocabulary.MemoryTier;
        if (mlEnabled) yield return ScenarioVocabulary.MlTier;
        yield return ScenarioVocabulary.VlmTier;
    }

    private static readonly Regex EncoderId = new(@"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\z", RegexOptions.Compiled);

    private static readonly Regex ClassId = new(@"^[A-Za-z0-9_-]{1,64}\z", RegexOptions.Compiled); // \z — $ 는 끝 줄바꿈 앞에서도 맞는다

    // 표시 이름은 프롬프트에 «id(이름)» 로 들어가고 관리 화면은 «id=이름, …» 으로 적는다 — 줄을 끊거나 목록 · 쌍을
    // 흐리는 문자(제어문자 · ',' · '=')와 앞뒤 공백을 받지 않는다.
    /// <summary>클래스 설명의 길이 상한 — 프롬프트에 그대로 실리는 글이라 짧게 묶는다(현장 말 한두 문장).</summary>
    public const int MaxClassDescription = 400;

    private static readonly Regex ClassDescription = new(@"^(?=\S)[^\p{C}]{1,400}(?<=\S)\z", RegexOptions.Compiled);

    private static readonly Regex DisplayLabel = new(@"^(?=\S)[^\p{C},=]{1,32}(?<=\S)\z", RegexOptions.Compiled);
}
