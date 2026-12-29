using UVision.Api.Models;

namespace UVision.Api.Storage;

/// <summary>
/// 사람 라벨 사이드카 저장소 — 불변 VLM 레코드와 분리된 가변 주석.
/// 결과의 날짜 버킷(<paramref name="date"/>) 아래 <c>{image_id}.label.json</c>.
/// </summary>
public interface ILabelStore
{
    /// <summary>
    /// operative 라벨(또는 해소)을 append 한다 — read-modify-append(이력 누적, 덮어쓰지 않음).
    /// 직전 audit 상태가 conflicted 면 이 쓰기가 resolved 로 전이시킨다(C1). <paramref name="by"/>=device id.
    /// <paramref name="stream"/>=출제 흐름 표식(<see cref="Services.Label.LabelStream"/>) — null 이면 표식 없음(측정용으로 읽힘).
    /// </summary>
    /// <paramref name="via"/>=라벨이 들어온 통로(<see cref="Services.Label.LabelVia"/>) — null 이면 남기지 않음.
    /// <paramref name="seen"/>=쓰는 이가 보고 있던 라벨(빈 문자열 = 라벨 없음) — 그 사이 다른 라벨로 바뀌었으면 쓰지 않고
    /// <see cref="LabelChangedException"/>. null 이면 견주지 않는다. 지금 라벨이 쓰려는 라벨과 이미 같으면 어긋난 것이 아니다.
    /// <paramref name="exam"/>=시험 몫의 묶음에 온 답(<see cref="LabelEvent.Exam"/>), <paramref name="sawPrediction"/>=예측을 보고 답했는가. 반환 = 쓴 뒤의 라벨.
    Task<StoredLabel> AppendLabelAsync(
        string scenarioId, string date, string imageId, string label, string by,
        CancellationToken cancellationToken = default, string? stream = null, string? via = null, string? seen = null,
        bool exam = false, bool? sawPrediction = null);

    /// <summary>
    /// 블라인드 재라벨을 append 하고 감사 상태를 계산한다(C1) — operative 라벨은 불변(측정).
    /// 라벨 없는 이미지면 <see cref="InvalidOperationException"/>. 반환=상태 + 공개된 직전 operative 라벨.
    /// </summary>
    Task<AuditOutcome> AppendAuditAsync(
        string scenarioId, string date, string imageId, string auditLabel, string by,
        CancellationToken cancellationToken = default);

    /// <summary>라벨 사이드카를 읽는다. 없으면 null(미라벨).</summary>
    Task<StoredLabel?> ReadAsync(
        string scenarioId, string date, string imageId,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// 오라클 2차 의견(④-B)을 history 에 mode:"oracle" 이벤트로 append 한다 — operative 라벨·audit 불변.
    /// 사이드카 없으면(미라벨) Label=null 로 신규 생성. 멱등성(중복 oracle 방지)은 호출 측(스윕)이 보장.
    /// </summary>
    Task AppendOracleAsync(
        string scenarioId, string date, string imageId, string label, string by,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// 사람의 «모르겠음» 을 history 에 mode:"abstain" 이벤트로 append 한다 — 라벨이 아니라 기권이라 operative 라벨 · audit 불변.
    /// 사이드카 없으면(미라벨) Label=null 로 신규 생성한다(미라벨 그대로). <paramref name="stream"/> 은 라벨과 같은 출제 흐름 표식.
    /// </summary>
    Task AppendAbstainAsync(
        string scenarioId, string date, string imageId, string by,
        CancellationToken cancellationToken = default, string? stream = null, string? via = null);

    /// <summary>
    /// 사람 라벨을 거둔다(미라벨로 환원) — 사이드카는 지우지 않고 거둔 사실을 이력에 더한다: 앞선 라벨 · 감사 · 오라클 소견이 남는다.
    /// 효력 있는 라벨이 없으면(사이드카 없음 · 이미 거둠) no-op. <paramref name="seen"/> 은 라벨 쓰기와 같은 견줌.
    /// </summary>
    Task RetractAsync(
        string scenarioId, string date, string imageId, string by,
        CancellationToken cancellationToken = default, string? seen = null);

    /// <summary>시나리오·날짜의 모든 라벨(표 병합용). 없으면 빈 리스트.</summary>
    Task<IReadOnlyList<StoredLabel>> ListAsync(
        string scenarioId, string date, CancellationToken cancellationToken = default);
}

/// <summary>쓰는 이가 보고 있던 라벨이 그 사이 바뀌었다 — 남의 정정을 말없이 덮지 않는다.</summary>
public sealed class LabelChangedException(string? currentLabel, string changedAt)
    : Exception($"라벨이 그 사이 바뀌었다: {currentLabel ?? "(없음)"}")
{
    /// <summary>지금 효력 있는 라벨 — 없으면(거뒀으면) null.</summary>
    public string? CurrentLabel { get; } = currentLabel;

    /// <summary>바뀐 시각. ISO-8601 UTC.</summary>
    public string ChangedAt { get; } = changedAt;
}

/// <summary>블라인드 재라벨 결과 — 감사 상태 + 공개된 직전 operative 라벨(C1).</summary>
public sealed record AuditOutcome
{
    public required string Status { get; init; }
    public required string PriorLabel { get; init; }
}
