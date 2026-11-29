namespace UVision.Api.Services.Label;

/// <summary>라벨 이벤트 모드 — 단일 출처(C1 provenance).</summary>
public static class LabelMode
{
    public const string Label = "label";   // 운영 라벨/해소(operative)
    public const string Audit = "audit";   // 블라인드 재라벨(측정 — operative 안 덮음)
    public const string Oracle = "oracle"; // ④-B 오라클 2차 의견 — 비operative 이벤트(operative 라벨 안 덮음)
    public const string Abstain = "abstain"; // 사람이 «모르겠음» — 라벨이 아니라 기권 이벤트(operative 라벨 안 덮음 · 학습 · export 에 안 들어감)
    public const string Retract = "retract"; // 사람이 라벨을 거둠 — 그 앞의 operative 라벨이 효력을 잃는다(이력 · 감사 · 오라클 소견은 남는다)
}

/// <summary>
/// 라벨이 어느 출제 흐름에서 왔는가 — 단일 출처. <see cref="Learn"/> 은 능동 선택으로 고른 사진의 라벨이라 어려운 사례가
/// 농축돼 있다: 기억 단 · 학습 정답으로는 쓰이지만, 재현율 · 격상 신호 · 감사 일관성 같은 <b>측정</b>은 읽지 않는다.
/// 표식이 없는 라벨(이전 사이드카 · 운영 화면의 라벨)은 <see cref="Measure"/> 로 읽는다.
/// </summary>
public static class LabelStream
{
    public const string Measure = "measure";
    public const string Learn = "learn";

    public static bool IsValid(string? stream) => stream is null or Measure or Learn;
}

/// <summary>
/// 라벨이 들어온 통로 — 단일 출처(원장 D-129). 출제 흐름(<see cref="LabelStream"/>)과 다른 축이다: 흐름은 «측정이 읽는가»,
/// 통로는 «사람이 어디서 붙였는가». 운영 화면 즉시 보정(<see cref="Operator"/>)은 작업자가 알아챈 것만 고치는 선택 편향이라
/// 학습용 흐름으로 쌓인다. 없으면 null(이전 이벤트 · 통로를 밝히지 않은 호출).
/// </summary>
public static class LabelVia
{
    public const string Operator = "operator";
    public const string Results = "results";
    public const string Question = "question";

    public static bool IsValid(string? via) => via is null or Operator or Results or Question;
}

/// <summary>감사 상태 — 단일 출처(C1).</summary>
public static class LabelAuditStatus
{
    public const string Unaudited = "unaudited";
    public const string Consistent = "consistent";
    public const string Conflicted = "conflicted";
    public const string Resolved = "resolved";
}

/// <summary>
/// 라벨 감사의 순수 로직(C1) — 안정 해시 표본 선정 + 감사 상태 평가. I/O·예외 없음
/// (<see cref="Services.DualCheck.DualCheckEvaluator"/> 와 동일 규율). 저장소 read-modify-write·블라인드
/// 강제는 store/endpoint 가 소유한다.
/// </summary>
public static class LabelAuditEvaluator
{
    /// <summary>FNV-1a 32-bit — 문화권·런타임 독립 안정 해시(<c>string.GetHashCode</c>는 런타임마다 달라 부적합).</summary>
    public static uint StableHash(string s)
    {
        const uint offset = 2166136261;
        const uint prime = 16777619;
        uint hash = offset;
        foreach (char c in s)
        {
            hash ^= c;
            hash *= prime;
        }
        return hash;
    }

    /// <summary>
    /// image_id 가 k% 표본에 드는가 — 결정론(RNG 없음). k=0 → 안 뽑음, k=100 → 항상.
    /// 같은 id 는 항상 같은 판정(재현 가능) + k 단조 상위집합.
    /// </summary>
    public static bool IsSampled(string imageId, int ratePercent) =>
        ratePercent > 0 && StableHash(imageId) % 100 < (uint)ratePercent;

    /// <summary>블라인드 재라벨 vs 직전 operative 라벨 → consistent/conflicted(ordinal — LabelSet 정합).</summary>
    public static string EvaluateAuditStatus(string priorOperativeLabel, string auditLabel) =>
        string.Equals(priorOperativeLabel, auditLabel, StringComparison.Ordinal)
            ? LabelAuditStatus.Consistent
            : LabelAuditStatus.Conflicted;
}
