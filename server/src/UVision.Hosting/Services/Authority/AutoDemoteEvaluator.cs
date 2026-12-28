using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Training;

namespace UVision.Api.Services.Authority;

/// <summary>
/// 권한 단계의 안전쪽 자동격하 판정(A1, 순수). ML 이 조용히 열화하면 한 단계 내린다 — 격상은 사람,
/// 격하는 자동(NG-safety 비대칭). 발동 오케스트레이션(주기·atomic 쓰기·degrade-safe)은 inspect 가 소유.
/// </summary>
public static class AutoDemoteEvaluator
{
    /// <summary>
    /// 자동격하가 읽을 메트릭 행 — 같은 날짜 버킷 안에서 ML 모델 판이 바뀌었으면 «가장 최근에 답한 판» 의 행만 남긴다.
    /// 판이 섞인 버킷의 재현율은 좋은 옛 판의 적중이 나빠진 새 판의 놓침을 가려(예: 옛 판 1200건 적중 · 새 판 60건 전부 놓침 = 0.952)
    /// 격하해야 할 때 격하하지 않는다 — 안전쪽 비대칭이 깨지는 방향이다. 격상 신호의 기준 판과 같은 규칙이다.
    /// 판 신원을 하나도 싣지 않은 버킷(옛 행 · 신원을 보고하지 않는 서버 · mock)은 그대로 돌려준다 — 이전과 같은 판정.
    /// 신원 없는 degrade 행은 새 판이 답했는지 알 수 없어 함께 빠진다(재현율 분모에 원래 들지 않는다).
    /// </summary>
    public static IReadOnlyList<MetricsRow> CurrentModelRows(IReadOnlyList<MetricsRow> rows)
    {
        var current = rows.LastOrDefault(r => r.MlModel is not null)?.MlModel;
        if (current is null)
            return rows;
        // ML 을 묻지 않은 행(vlm_only)은 모델 판이 없는 정상 행이라 남긴다 — VLM 쪽 항을 이전과 같게 둔다.
        return rows
            .Where(r => r.VlmOnly || string.Equals(r.MlModel, current, StringComparison.Ordinal))
            .ToList();
    }

    /// <summary>
    /// 마지막 격상 시각 — 이력에서 단계가 올라간 마지막 전이. 격하(자동 · 수동)는 바닥을 옮기지 않는다: 자동 격하를 부른 근거가
    /// 다음 단계 격하에도 그대로 쓰여야 나빠진 모델이 한 단계씩 며칠에 걸쳐 내려가지 않는다. 이력이 없거나 읽을 수 없으면 null(창 전체).
    /// </summary>
    public static DateTimeOffset? LastPromotedAt(AuthorityState? state)
    {
        var promoted = state?.History.LastOrDefault(t =>
            (int)AuthorityStageJsonConverter.Parse(t.To) > (int)AuthorityStageJsonConverter.Parse(t.From))?.At;
        return DateTimeOffset.TryParse(promoted, System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.RoundtripKind, out var at) ? at : null;
    }

    /// <summary>
    /// 자동 격하가 읽을 창의 행 — 마지막 격상 뒤의 판정만(<paramref name="since"/> 가 null 이면 창 전체), 그 가운데 현 모델 판의 것
    /// (<see cref="CurrentModelRows"/>). 격상은 사람이 그때의 근거를 보고(근거가 약하면 알고 확인하고) 정한 것이라, 그 앞의 근거로 곧바로
    /// 되돌리지 않는다 — 격하는 새 단계에서 쌓인 증거로 한다. 시각을 읽을 수 없는 행은 남긴다(안전쪽).
    /// </summary>
    public static IReadOnlyList<MetricsRow> WindowRows(IReadOnlyList<MetricsRow> rows, DateTimeOffset? since)
    {
        if (since is { } floor)
            rows = rows.Where(r => !DateTimeOffset.TryParse(r.Timestamp, System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.RoundtripKind, out var at) || at >= floor).ToList();
        return CurrentModelRows(rows);
    }

    /// <summary>
    /// 자동 격하 이력의 사유 한 줄 — 창 · 두 재현율 · 바닥 · 표본. 사람이 이력만 보고 «왜 내려갔나» 를 읽게 한다.
    /// </summary>
    public static string Reason(MetricsSummary summary, AuthorityOptions options, int windowDays, DateTimeOffset? since = null) =>
        LosesToVlm(summary) && summary.Classification!.MlVsVlm is { } c
            ? $"{Window(windowDays, since)}: 사람 라벨과 견준 {c.Compared}개 가운데 VLM 만 맞힌 것 {c.VlmBetter} · 전용 모델만 맞힌 것 {c.MlBetter} (ML 을 물은 판정 {summary.MlChecked}건)"
            : string.Create(System.Globalization.CultureInfo.InvariantCulture,
                $"{Window(windowDays, since)}: ML 불량 재현율 {summary.MlNgRecall:0.###} — VLM {summary.VlmNgRecall:0.###} 이나 바닥 {options.RecallFloor:0.###} 보다 낮음 (ML 을 물은 판정 {summary.MlChecked}건)");

    private static string Window(int windowDays, DateTimeOffset? since) => string.Create(System.Globalization.CultureInfo.InvariantCulture,
        $"최근 {windowDays}일 창{(since is { } s ? $"(마지막 격상 {s.UtcDateTime:yyyy-MM-dd HH:mm}Z 뒤)" : "")}");

    /// <summary>VLM 이 더 맞힌 물건이 우연으로 보기 어려울 만큼 많은가 — 갈린 물건만 세는 한쪽 2.5% 부호 검정(판을 되돌릴 때와 같은 규칙).</summary>
    public static bool LosesToVlm(MetricsSummary summary) =>
        summary.Classification?.MlVsVlm is { } c && RollbackJudge.ClearlyMore(c.VlmBetter, c.MlBetter);

    /// <returns>격하 목표 단계(현재의 1단계 아래) 또는 null(유지).</returns>
    public static AuthorityStage? Evaluate(
        AuthorityStage stage, MetricsSummary summary, AuthorityOptions options)
    {
        // ML 이 운영 판정에 영향을 주는 단계만 대상(advisory/shadow 는 이미 VLM 기준선).
        if (stage != AuthorityStage.CoPrimary && stage != AuthorityStage.MlPrimary)
            return null;
        if (summary.MlChecked < options.MinWindow) // ML 을 물은 건만 — ① 단계 행(vlm_only)은 ML 신뢰의 표본이 아니다
            return null;
        // 선별은 클래스로도 견준다 — 놓치면 안 되는 클래스가 없으면 불량 재현율이 성립하지 않아 이것이 유일한 근거다.
        if (LosesToVlm(summary))
            return (AuthorityStage)((int)stage - 1);
        if (summary.MlNgRecall is not { } ml || summary.VlmNgRecall is not { } vlm)
            return null; // 측정 불가 → 함부로 내리지 않음(정직)

        var unsafe_ = ml < vlm || ml < options.RecallFloor;
        return unsafe_ ? (AuthorityStage)((int)stage - 1) : null;
    }
}
