using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Label;

namespace UVision.Api.Services.Metrics;

/// <summary>
/// 메트릭 row + 사람 라벨을 시나리오·날짜 집계로 환원하는 순수 함수(B3 read).
/// 병렬 호출·저장소 I/O 는 엔드포인트가 소유하고, 여기서는 카운팅/비율 산출만 한다
/// (<see cref="Services.DualCheck.DualCheckEvaluator"/> 와 동일한 순수-로직 분리 규율 — 결정론·테스트 용이).
/// </summary>
public static class MetricsAggregator
{
    private const string NgLabel = "NG";

    /// <summary>메트릭 행 <c>match</c> 의 기권 값.</summary>
    public const string MatchAbstained = "abstained";

    /// <param name="rows">해당 시나리오·날짜의 메트릭 row(예측 신호).</param>
    /// <param name="labels">같은 날짜 버킷의 사람 라벨(정답) — image_id 로 조인.</param>
    /// <param name="options">권한 이양 레버(A1) — 격상 자격 임계.</param>
    /// <param name="isNg">
    /// 라벨(사람 · ML)이 NG 쪽인가 — 불량 유형을 나누는 시나리오는 모든 유형이 NG 다(<see cref="Scenarios.EffectiveScenario.VerdictOf"/>).
    /// 생략하면 이분 판정(<c>NG</c>, 대소문자 무시). recall 은 «불량을 불량으로 잡았나»라 유형이 달라도 맞힌 것으로 센다.
    /// </param>
    /// <param name="isDeclared">
    /// 사람 라벨이 시나리오가 지금 선언한 값인가(<see cref="Scenarios.EffectiveScenario.Declares(string)"/>) — 아니면(지운 클래스) 정답으로
    /// 쓰지 않고 <see cref="MetricsSummary.LabeledUndeclared"/> 로 센다. 생략하면 모든 라벨을 받는다(시나리오가 없는 지난 메트릭).
    /// </param>
    /// <param name="hasDefectClass">불량으로 세는 클래스가 있는가 — 없으면 채울 수 없는 불량 기준을 격상 신호의 목록에서 뺀다.</param>
    public static MetricsSummary Summarize(
        string scenarioId, string date,
        IReadOnlyList<MetricsRow> rows, IReadOnlyList<StoredLabel> labels,
        AuthorityOptions options, Func<string, bool>? isNg = null, int? windowDays = null,
        Func<string, bool>? isDeclared = null, bool hasDefectClass = true)
    {
        isNg ??= IsBinaryNg;
        // 라벨 일관성 집계(C1) — audit 상태별 카운팅. NG recall 루프와 독립.
        // 오라클↔사람 비교(④-B) — operative·oracle 둘 다 있는 건만(순수 파생, 항상 최신). 같은 패스에서 집계.
        int audited = 0, labelConsistent = 0, labelConflictsOpen = 0;
        int oracleEvaluated = 0, oracleConflicts = 0;
        // 감사의 양성/음성별 일치(2x2) — 처음 매긴 라벨(행) × 블라인드 재라벨(열), 불량(NG 쪽) 여부로.
        int auditNgNg = 0, auditNgOk = 0, auditOkNg = 0, auditOkOk = 0;
        // 학습용 출제(능동 선택)로 모은 라벨은 어려운 사례가 농축된 표본이라 측정(재현율 · 격상 신호 · 일관성)이 읽지 않는다 —
        // 읽으면 재현율이 어려운 쪽으로 치우친다.
        var measured = labels.Where(l => !l.IsLearnStream).ToList();
        // 빼되 몇 장인지는 말한다 — 말하지 않으면 화면이 사람이 고친 사진을 «라벨 없음» 으로 센다.
        var learningImages = labels.Where(l => l.IsLearnStream && l.OperativeLabel is not null).Select(l => l.ImageId).ToHashSet(StringComparer.Ordinal);
        foreach (var l in measured)
        {
            switch (l.Audit?.Status ?? LabelAuditStatus.Unaudited)
            {
                case LabelAuditStatus.Consistent: audited++; labelConsistent++; break;
                case LabelAuditStatus.Conflicted: audited++; labelConflictsOpen++; break;
                case LabelAuditStatus.Resolved: audited++; break;
                // unaudited → 집계 제외
            }

            if (FirstAuditPair(l) is var (first, reLabeled))
            {
                var firstNg = isNg(first);
                var reNg = isNg(reLabeled);
                if (firstNg) { if (reNg) auditNgNg++; else auditNgOk++; }
                else { if (reNg) auditOkNg++; else auditOkOk++; }
            }

            if (l.OperativeLabel is { } op && l.LatestOracleOpinion is { } oracle)
            {
                oracleEvaluated++;
                if (!string.Equals(op, oracle, StringComparison.OrdinalIgnoreCase))
                    oracleConflicts++;
            }
        }

        // image_id → 사람 라벨(정답). operative 라벨만(oracle-only 제외 — GT 없음).
        // 마지막 값 우선(라벨은 last-write-wins 사이드카).
        var labelOf = new Dictionary<string, string>(StringComparer.Ordinal);
        var undeclaredImages = new HashSet<string>(StringComparer.Ordinal); // 지운 클래스의 라벨 — 정답에서 빼고 수만 드러낸다.
        int labeledUndeclared = 0, labeledLearning = 0;
        var oracledImages = new HashSet<string>(StringComparer.Ordinal); // 오라클 소견이 기록된 image_id(커버리지 조인).
        foreach (var l in measured)
        {
            if (l.OperativeLabel is { } op)
            {
                if (isDeclared is null || isDeclared(op))
                {
                    labelOf[l.ImageId] = op;
                    undeclaredImages.Remove(l.ImageId);
                }
                else
                {
                    labelOf.Remove(l.ImageId);
                    undeclaredImages.Add(l.ImageId);
                }
            }
            if (l.LatestOracleOpinion is not null)
                oracledImages.Add(l.ImageId);
        }

        int failClosed = 0;
        // 판정하지 못했다가 나중에 판정된 캡처는 행이 둘이다 — 시도(분모)는 하나로 센다.
        var failedIds = rows.Where(r => r.Posture == MetricsRow.PostureFailClosed).Select(r => r.ImageId).ToHashSet(StringComparer.Ordinal);
        int recoveredJudged = 0, recoveredAbstained = 0;
        int abstained = 0;    // 판정원 기권 — 레코드는 있으나 판정이 아니다
        int inspections = 0;  // 비-fail-closed (rows.Count 대신)
        int mlChecked = 0;    // 그 가운데 ML 을 물은 건 — ML 비율의 분모
        int matchMismatches = 0, matchAbstained = 0, contested = 0, datasetInspections = 0;
        int degraded = 0, agreements = 0, reviews = 0, oraclePending = 0;
        int labeled = 0, labeledNg = 0, vlmNgHits = 0, mlNgScored = 0, mlNgHits = 0;
        int vlmNgAnswered = 0, vlmOkAnswered = 0; // VLM 이 답한 건만 — 모델이 정한 판정에서 VLM 이 답하지 못한 건은 VLM 의 놓침이 아니다
        int labeledOk = 0, vlmFalseAlarms = 0, mlOkScored = 0, mlFalseAlarms = 0;
        // 순위 지표의 입력 — ML 불량 점수가 있고 사람 라벨이 붙은 건의 점수. 문턱 · 작동점에 기대지 않는다.
        var rankedNormal = new List<double>();
        var rankedDefect = new List<double>();

        // 격상 신호의 ML 쪽 항은 창 전체가 아니라 «가장 최근에 답한 모델 판» 의 행으로만 잰다 — 창(기본 30 일)에 여러 판의 점수가 섞여 있으면
        // 좋아진 새 판이 옛 약한 판에 눌려 «적격» 이 늦고(재생에서 관찰), 거꾸로 옛 좋은 판의 점수가 나빠진 새 판을 가려 «적격» 으로 읽힌다
        // (시험이 재현). 행이 모델 신원(ml_model)을 하나도 싣지 않으면(옛 행 · 신원을 보고하지 않는 서버 · mock) 기준 판이 없어 창 전체로 잰다 —
        // 이전과 같은 판정이다. 아래 b* 는 기준 판의 몫이고, 기준 판이 없으면 창 전체와 값이 같다. 다른 지표(ml_ng_recall · ml_auroc …)는 창 전체 그대로다.
        var basisModel = rows.LastOrDefault(r => r.MlModel is not null)?.MlModel;
        bool InBasis(MetricsRow r) => basisModel is null || string.Equals(r.MlModel, basisModel, StringComparison.Ordinal);
        int bChecked = 0, bNonDegraded = 0, bAgreements = 0, bNgScored = 0, bNgHits = 0, bOkScored = 0, bFalseAlarms = 0;
        var bRankedNormal = new List<double>();
        var bRankedDefect = new List<double>();
        // 같은 물건을 여러 장 찍은 불량은 서로 무관한 증거가 아니다 — 신뢰 하한은 묶음마다 하나로 세고, 묶음의 점수는 가장 낮은 것이다
        // (한 장이라도 놓치면 그 물건은 놓친 것). 묶음 열쇠가 없는 사진은 저마다 하나라 예전과 값이 같다.
        var bDefectParts = new Dictionary<string, double>(StringComparer.Ordinal);

        // 계수 판정(검출기) 줄은 VLM · ML 집계와 뜻이 달라 맨 앞에서 갈라 따로 센다 — 검사 수 · 재현율 · 오경보 · 격상 신호에 들지 않는다.
        // 사람 라벨 조인도 하지 않는다: 검출기의 정확도는 정수 정답이 있는 개수 오차 측정이 잰다.
        var counting = new CountingTally();
        var classification = new ClassificationTally();

        foreach (var r in rows)
        {
            if (r.Count is { } count)
            {
                counting.Add(r, count);
                continue;
            }
            if (r.Posture == MetricsRow.PostureFailClosed)
            {
                failClosed++;
                continue;  // verdict 없는 행 — 기존 집계 제외
            }
            if (r.Abstained)
            {
                abstained++;
                if (failedIds.Contains(r.ImageId)) recoveredAbstained++;
                // 대조 단의 답(장치가 읽은 코드)은 VLM 의 기권과 독립인 신호라 그대로 센다 — «코드 불일치 + VLM 모름» 이 불일치 건수에서 빠지지 않게.
                if (r.Match == ScenarioVocabulary.Mismatch) matchMismatches++;
                else if (r.Match == MatchAbstained) matchAbstained++;
                continue;  // verdict 는 fail-closed 보기일 뿐 — 판정 집계 · 라벨 조인 제외(사람 라벨이 붙어도 재현율에 들지 않는다)
            }
            inspections++;
            if (failedIds.Contains(r.ImageId)) recoveredJudged++;
            classification.AddDecision(r.Class);
            if (r.Match == ScenarioVocabulary.Mismatch) matchMismatches++;
            else if (r.Match == MatchAbstained) matchAbstained++;
            if (r.Contested) contested++;
            if (r.Origin == CaptureOrigin.Dataset) datasetInspections++;

            if (r.VlmOnly)
            {
                // ML 을 묻지 않은 판정 — ML 비율에는 들지 않고, VLM recall 만 센다.
            }
            else if (r.MlDegraded)
            {
                mlChecked++;
                degraded++; // 답하지 못한 건은 격상 근거의 «전용 모델이 답한 판정» 에 들지 않는다
            }
            else
            {
                mlChecked++;
                if (r.Agreement == true) agreements++;
                if (InBasis(r))
                {
                    bChecked++;
                    bNonDegraded++;
                    if (r.Agreement == true) bAgreements++;
                }
                if (r.RequiresReview == true)
                {
                    reviews++;
                    if (!oracledImages.Contains(r.ImageId)) oraclePending++; // 검토 대상인데 오라클 미처리 = 백로그.
                }
            }

            if (!labelOf.TryGetValue(r.ImageId, out var truth))
            {
                // labeled 와 같은 기준(판정 행과 조인된 라벨)으로 센다 — 행이 없는 라벨까지 세면 두 수를 나란히 읽을 수 없다.
                if (undeclaredImages.Contains(r.ImageId)) labeledUndeclared++;
                else if (learningImages.Contains(r.ImageId)) labeledLearning++;
                continue;
            }
            labeled++;
            classification.AddLabeled(r.Class, truth);
            if (InBasis(r)) classification.Compare(r, truth);
            // 모델이 정한 행의 verdict 는 모델의 답이다 — VLM 의 재현율 · 오경보는 따로 남긴 VLM 의 답으로 센다(답하지 못했으면 세지 않는다).
            bool? vlmSaysNg = r.MlJudged ? (r.VlmLabel is { } vlmLabel ? isNg(vlmLabel) : null) : r.Verdict == Verdict.NG;

            // NG recall: 정답이 NG 인 건만(ground-truth 양성) 분모에 든다. 정답이 OK 인 건은 오경보율의 분모다.
            if (!isNg(truth))
            {
                labeledOk++;
                if (vlmSaysNg is not null) vlmOkAnswered++;
                if (vlmSaysNg == true)
                    vlmFalseAlarms++;
                if (r.MlLabel is not null)
                {
                    mlOkScored++;
                    if (isNg(r.MlLabel))
                        mlFalseAlarms++;
                    if (r.MlNgScore is { } okScore) rankedNormal.Add(okScore);
                    if (InBasis(r))
                    {
                        bOkScored++;
                        if (isNg(r.MlLabel)) bFalseAlarms++;
                        if (r.MlNgScore is { } bOkScore) bRankedNormal.Add(bOkScore);
                    }
                }
                continue;
            }
            labeledNg++;

            if (vlmSaysNg is not null) vlmNgAnswered++;
            if (vlmSaysNg == true)
                vlmNgHits++;

            // ML 은 degrade 시 라벨이 null → recall 분모에서 제외(못 본 건 ≠ 틀린 건).
            if (r.MlLabel is not null)
            {
                mlNgScored++;
                if (isNg(r.MlLabel))
                    mlNgHits++;
                if (r.MlNgScore is { } ngScore) rankedDefect.Add(ngScore);
                if (InBasis(r))
                {
                    bNgScored++;
                    if (isNg(r.MlLabel)) bNgHits++;
                    if (r.MlNgScore is { } bNgScore)
                    {
                        bRankedDefect.Add(bNgScore);
                        var part = r.GroupId is { } g ? $"g:{g}" : $"i:{r.ImageId}";
                        bDefectParts[part] = bDefectParts.TryGetValue(part, out var lowest) ? Math.Min(lowest, bNgScore) : bNgScore;
                    }
                }
            }
        }

        int nonDegraded = mlChecked - degraded;
        var vlmRecall = Rate(vlmNgHits, vlmNgAnswered);
        var mlRecall = Rate(mlNgHits, mlNgScored);
        var agreementRate = Rate(agreements, nonDegraded);

        // 격상 자격 신호(A1, 이행기): 표본 충분 + 조건 전부 충족 → true; 표본 충분·계산 가능·조건 미달 → false; 데이터 불충분 → null.
        // «표본 충분» 에는 검사 건수(MinWindow)뿐 아니라 재현율 분모의 NG 건수(MinNgSamples)도 든다 — 라벨된 NG 1건으로
        // 재현율 1.0 이 되어 true 가 나오는 점추정을 막는다.
        // 재현율 항은 한 작동점(argmax)의 값이 아니라 «정상 오경보를 FalseAlarmCeiling 으로 묶었을 때 잡은 불량의 비율» 이다 —
        // 같은 모델의 argmax 재현율은 문턱 하나로 크게 갈리므로(재생 12 대상에서 8/40 ~ 38/40) 그 위에 쌓은 신호는 문턱 의존이다. 이 값은
        // ML 불량 점수(ml_ng_score)가 있는 행으로만 재므로, 점수 표본도 같은 하한(MinNgSamples · MinOkSamples)을 채워야 «표본 충분» 이다 —
        // 점수 필드가 생기기 전의 옛 행만 있는 창은 null(위장 금지)이고, 새 행이 하한만큼 쌓이면 신호가 다시 난다.
        var mlAuroc = rankedDefect.Count > 0 && rankedNormal.Count > 0 ? RankScoring.Auroc(rankedNormal, rankedDefect) : (double?)null;
        var mlRecallAtFar = RankScoring.RecallAtFalseAlarm(rankedNormal, rankedDefect, options.FalseAlarmCeiling);
        // 신호의 ML 쪽 입력은 기준 판의 몫(b*)이다 — 창 전체 값(mlRecallAtFar 등)은 응답의 다른 지표로만 나간다.
        var signalRecallAtFar = RankScoring.RecallAtFalseAlarm(bRankedNormal, bRankedDefect, options.FalseAlarmCeiling);
        var signalAgreementRate = Rate(bAgreements, bNonDegraded);
        // 재현율만으로는 모든 사진을 불량으로 모는 모델도 통과한다 — ML 의 정상 오경보율 상한(FalseAlarmCeiling)도 조건이다
        // (실제로 라벨을 정하는 argmax 의 오경보율이다 — 격상 뒤의 운영 작동점).
        var mlFalseAlarmRate = Rate(mlFalseAlarms, mlOkScored);
        var signalFalseAlarmRate = Rate(bFalseAlarms, bOkScored);
        // 순위만으로는 문턱이 어긋난 모델도 통과한다 — 점수 순서는 완벽한데 실제 답은 불량을 절반 넘게 «정상» 이라 하는 모델이 있고, 맡긴 뒤의
        // 판정은 그 실제 답이다. 그래서 실제로 답한 라벨의 재현율도 같은 두 선을 넘어야 한다(더 엄해지기만 한다 — 순위 기준은 그대로다).
        var signalAnsweredRecall = Rate(bNgHits, bNgScored);
        // 신호는 이 기준들에서만 나온다 — 화면이 보이는 «무엇이 모자란가» 와 신호가 갈라질 수 없게. 표본 셋은 점수 표본 하나로 센다
        // (점수 표본 ⊆ 그 판이 답한 라벨 ⊆ 사람 라벨이라 가장 좁은 것이 하한을 채우면 나머지도 채운다).
        PromotionCheck[] samples =
        [
            AtLeast("judged", bChecked, options.MinWindow),
            AtLeast("defect_samples", bRankedDefect.Count, options.MinNgSamples),
            AtLeast("ok_samples", bRankedNormal.Count, options.MinOkSamples),
        ];
        PromotionCheck[] quality =
        [
            AtLeast("recall", signalRecallAtFar, options.RecallFloor),
            AtLeast("recall_vs_vlm", signalRecallAtFar, vlmRecall),
            AtLeast("recall_answered", signalAnsweredRecall, options.RecallFloor),
            AtLeast("recall_answered_vs_vlm", signalAnsweredRecall, vlmRecall),
            AtMost("false_alarm", signalFalseAlarmRate, options.FalseAlarmCeiling),
            AtLeast("agreement", signalAgreementRate, options.AgreementFloor),
        ];
        // 관측 재현율이 바닥을 넘어도 표본이 작으면 우연일 수 있다(59건 중 2건 놓침 = 96.6 % 지만 하한은 0.90). 그래서 같은 재현율의
        // 단측 95 % 정확 이항 하한도 바닥을 넘어야 «적격» 이다. 하한만 모자라면 미달이 아니라 «아직 모름» — 라벨이 더 쌓이면 갈린다.
        var recallConfident = AtLeast(
            "recall_confident",
            RecallLowerBound(RankScoring.RecallAtFalseAlarm(bRankedNormal, [.. bDefectParts.Values], options.FalseAlarmCeiling), bDefectParts.Count),
            options.RecallFloor);
        // 표본 미달이거나 잴 수 없는 기준이 있으면 null(위장 금지), 다 잴 수 있으면 전부 충족인지가 곧 신호다.
        bool? eligible = samples.All(c => c.Met == true) && quality.All(c => c.Met is not null)
            ? quality.All(c => c.Met == true) ? (recallConfident.Met == true ? true : null) : false
            : null;

        return new MetricsSummary
        {
            ScenarioId = scenarioId,
            Date = date,
            Inspections = inspections,
            MlChecked = mlChecked,
            MatchMismatches = matchMismatches,
            MatchAbstained = matchAbstained,
            Contested = contested,
            DatasetInspections = datasetInspections,
            MlDegraded = degraded,
            Agreements = agreements,
            ReviewsRequired = reviews,
            Audited = audited,
            LabelConsistent = labelConsistent,
            LabelConflictsOpen = labelConflictsOpen,
            AuditNgNg = auditNgNg,
            AuditNgOk = auditNgOk,
            AuditOkNg = auditOkNg,
            AuditOkOk = auditOkOk,
            OracleEvaluated = oracleEvaluated,
            OracleConflicts = oracleConflicts,
            OraclePending = oraclePending,
            Labeled = labeled,
            LabeledNg = labeledNg,
            LabeledOk = labeledOk,
            LabeledUndeclared = labeledUndeclared > 0 ? labeledUndeclared : null,
            LabeledLearning = labeledLearning > 0 ? labeledLearning : null,
            VlmFalseAlarms = vlmFalseAlarms,
            MlOkScored = mlOkScored,
            MlFalseAlarms = mlFalseAlarms,
            VlmNgHits = vlmNgHits,
            MlNgScored = mlNgScored,
            MlNgHits = mlNgHits,
            FailClosed = failClosed,
            FailClosedRate = Rate(failClosed, inspections + failClosed - recoveredJudged),
            FailClosedRecovered = recoveredJudged + recoveredAbstained > 0 ? recoveredJudged + recoveredAbstained : null,
            Abstained = abstained,
            AbstainRate = abstained > 0 ? Rate(abstained, inspections + failClosed + abstained - recoveredJudged - recoveredAbstained) : null,
            AgreementRate = agreementRate,
            ReviewRate = Rate(reviews, nonDegraded),
            DegradeRate = Rate(degraded, mlChecked),
            VlmNgRecall = vlmRecall,
            MlNgRecall = mlRecall,
            VlmFalseAlarmRate = Rate(vlmFalseAlarms, vlmOkAnswered),
            MlFalseAlarmRate = mlFalseAlarmRate,
            MlRankedNg = rankedDefect.Count + rankedNormal.Count > 0 ? rankedDefect.Count : null,
            MlRankedOk = rankedDefect.Count + rankedNormal.Count > 0 ? rankedNormal.Count : null,
            MlAuroc = mlAuroc,
            MlRecallAtFar = mlRecallAtFar,
            LabelConsistencyRate = Rate(labelConsistent, audited),
            AuditPositiveAgreement = SpecificAgreement(auditNgNg, auditNgOk + auditOkNg),
            AuditNegativeAgreement = SpecificAgreement(auditOkOk, auditNgOk + auditOkNg),
            OracleConsistencyRate = Rate(oracleEvaluated - oracleConflicts, oracleEvaluated),
            OracleCoverageRate = Rate(reviews - oraclePending, reviews),
            PromotionEligible = eligible,
            PromotionBasis = basisModel is null ? null : new PromotionBasis { Model = basisModel, NgScored = bNgScored, OkScored = bOkScored },
            PromotionChecks = mlChecked == 0 ? null
                : hasDefectClass ? [.. samples, .. quality, recallConfident]
                : [.. samples.Where(c => c.Rule == "judged"), .. quality.Where(c => c.Rule == "agreement")],
            WindowDays = windowDays,
            Counting = counting.ToMetrics(),
            Classification = classification.ToMetrics(),
            Latency = LatencyOf(rows),
        };
    }

    private static double? RecallLowerBound(double? recall, int defects) =>
        recall is { } r ? HoneAI.Trust.TeacherLedger.ClopperPearsonLower((int)Math.Round(r * defects), defects, 0.05) : null;

    private static PromotionCheck AtLeast(string rule, double? value, double? limit) =>
        new() { Rule = rule, Value = value, Limit = limit, Met = value is { } v && limit is { } l ? v >= l : null };

    private static PromotionCheck AtMost(string rule, double? value, double? limit) =>
        new() { Rule = rule, Value = value, Limit = limit, Met = value is { } v && limit is { } l ? v <= l : null };

    /// <summary>
    /// 판정원 호출 소요 시간의 분포 — 실패 · 기권한 호출도 행에 시간이 있으면 센다(fail-closed 행도 건너뛰지 않는다: 그 시간이 현장에서
    /// 가장 쓸모 있는 값이다). 어느 판정원도 시간을 싣지 않은 날(옛 행뿐)은 null — 응답에서 생략되어 byte 가 그대로다.
    /// </summary>
    private static MetricsLatency? LatencyOf(IReadOnlyList<MetricsRow> rows)
    {
        var vlm = JudgeLatencySummary.Of(rows.Where(r => r.VlmMs.HasValue).Select(r => r.VlmMs!.Value).ToList());
        var ml = JudgeLatencySummary.Of(rows.Where(r => r.MlMs.HasValue).Select(r => r.MlMs!.Value).ToList());
        var memory = JudgeLatencySummary.Of(rows.Where(r => r.MemoryMs.HasValue).Select(r => r.MemoryMs!.Value).ToList());
        return vlm is null && ml is null && memory is null ? null : new MetricsLatency { Vlm = vlm, Ml = ml, Memory = memory };
    }

    /// <summary>
    /// 선별 줄의 클래스별 집계 — 클래스가 없는 줄(검사 · 오투입 확인)은 건너뛰므로 선별이 없으면 <c>null</c>(응답에서 생략).
    /// 사람 라벨이 붙은 건만 혼동 행렬에 든다.
    /// </summary>
    private sealed class ClassificationTally
    {
        private int _checked, _labeled, _agreed;
        // 물건 → (모델이 맞힌 장수 − VLM 이 맞힌 장수). 같은 물건의 사진은 표 하나다.
        private readonly Dictionary<string, int> _votes = new(StringComparer.Ordinal);
        private readonly SortedDictionary<string, int> _predicted = new(StringComparer.Ordinal);
        private readonly SortedDictionary<string, SortedDictionary<string, int>> _confusion = new(StringComparer.Ordinal);

        public void AddDecision(string? predicted)
        {
            if (predicted is null) return;
            _checked++;
            _predicted[predicted] = _predicted.GetValueOrDefault(predicted) + 1;
        }

        public void AddLabeled(string? predicted, string truth)
        {
            if (predicted is null) return;
            _labeled++;
            if (string.Equals(predicted, truth, StringComparison.OrdinalIgnoreCase)) _agreed++;
            if (!_confusion.TryGetValue(truth, out var row))
                _confusion[truth] = row = new SortedDictionary<string, int>(StringComparer.Ordinal);
            row[predicted] = row.GetValueOrDefault(predicted) + 1;
        }

        public void Compare(MetricsRow r, string truth)
        {
            if (r.ClassVote(truth) is { } vote)
                _votes[r.ObjectKey] = _votes.GetValueOrDefault(r.ObjectKey) + vote;
        }

        public ClassificationMetrics? ToMetrics() =>
            _checked == 0
                ? null
                : new ClassificationMetrics
                {
                    Checked = _checked,
                    Predicted = _predicted,
                    Labeled = _labeled,
                    Agreed = _agreed,
                    Confusion = _confusion.ToDictionary(e => e.Key, e => (IReadOnlyDictionary<string, int>)e.Value, StringComparer.Ordinal),
                    AgreementRate = Rate(_agreed, _labeled),
                    MlVsVlm = _votes.Count == 0 ? null : new JudgeComparison
                    {
                        Compared = _votes.Count,
                        MlBetter = _votes.Values.Count(v => v > 0),
                        VlmBetter = _votes.Values.Count(v => v < 0),
                    },
                };
    }

    /// <summary>계수 줄의 집계 — 원시 카운트를 모으고 비율은 끝에서 한 번에 낸다. 계수 줄이 없으면 <c>null</c>(응답에서 생략).</summary>
    private sealed class CountingTally
    {
        private int _checked, _unavailable, _ng, _uncertain, _dataset, _composition, _withMissing, _withExtra;
        private readonly SortedDictionary<string, int> _missingByKind = new(StringComparer.Ordinal);
        private readonly SortedDictionary<string, int> _extraByKind = new(StringComparer.Ordinal);

        public void Add(MetricsRow row, MetricsCount count)
        {
            if (count.Unavailable)
            {
                _unavailable++;
                return;
            }
            _checked++;
            if (row.Verdict == Verdict.NG) _ng++;
            if (count.Uncertain) _uncertain++;
            if (row.Origin == CaptureOrigin.Dataset) _dataset++;
            if (count.Missing is null && count.Extra is null) return; // 총 개수 기대 — 종류별 신호가 없다

            _composition++;
            // 같은 종류가 한 줄에 두 번 들어 있어도 한 건으로 센다(손상 · 수동 편집에 강하게).
            var missing = count.Missing?.Distinct(StringComparer.Ordinal).ToList() ?? [];
            var extra = count.Extra?.Distinct(StringComparer.Ordinal).ToList() ?? [];
            if (missing.Count > 0) _withMissing++;
            if (extra.Count > 0) _withExtra++;
            foreach (var kind in missing) _missingByKind[kind] = _missingByKind.GetValueOrDefault(kind) + 1;
            foreach (var kind in extra) _extraByKind[kind] = _extraByKind.GetValueOrDefault(kind) + 1;
        }

        public CountingMetrics? ToMetrics() =>
            _checked + _unavailable == 0
                ? null
                : new CountingMetrics
                {
                    Checked = _checked,
                    Unavailable = _unavailable,
                    Ng = _ng,
                    Uncertain = _uncertain,
                    DatasetChecked = _dataset,
                    CompositionChecked = _composition,
                    WithMissing = _withMissing,
                    WithExtra = _withExtra,
                    MissingByKind = _missingByKind,
                    ExtraByKind = _extraByKind,
                    NgRate = Rate(_ng, _checked),
                    UncertainRate = Rate(_uncertain, _checked),
                    UnavailableRate = Rate(_unavailable, _checked + _unavailable),
                    MissingRate = Rate(_withMissing, _composition),
                    ExtraRate = Rate(_withExtra, _composition),
                };
    }

    /// <summary>
    /// 한 라벨의 첫 블라인드 재라벨과 그때 효력이 있던 라벨의 쌍 = history 에서 첫 <see cref="LabelMode.Audit"/> 이벤트와 그 앞의
    /// 마지막 <see cref="LabelMode.Label"/> 이벤트. 첫 재라벨만 읽는 이유 — 충돌이 해소된 뒤의 재감사는 이미 한 번 고쳐진 라벨과
    /// 견주므로 처음 라벨의 반복성을 재지 못한다. 재라벨이 없거나 앞선 라벨이 없으면 null.
    /// </summary>
    private static (string First, string ReLabeled)? FirstAuditPair(StoredLabel l)
    {
        if (l.History is not { } history) return null;
        string? prior = null;
        foreach (var e in history)
        {
            if (e.Mode == LabelMode.Label) prior = e.Label;
            else if (e.Mode == LabelMode.Retract) prior = null; // 거둔 라벨은 재라벨의 짝이 아니다
            else if (e.Mode == LabelMode.Audit)
                return prior is null ? null : (prior, e.Label);
        }
        return null;
    }

    /// <summary>
    /// 양성/음성별 일치(Cicchetti–Feinstein) = 2a / (2a + b + c) — a 는 둘 다 그 쪽으로 매긴 쌍, b+c 는 갈린 쌍. 한 쪽 클래스가 드물 때
    /// 전체 일치율이 그 쪽의 불일치를 가리는 것(κ 패러독스)을 클래스마다 따로 보여 준다. 분모 0 이면 null.
    /// </summary>
    private static double? SpecificAgreement(int both, int discordant) =>
        2 * both + discordant == 0 ? null : 2.0 * both / (2 * both + discordant);

    internal static bool IsBinaryNg(string label) =>
        string.Equals(label, NgLabel, StringComparison.OrdinalIgnoreCase);

    /// <summary>분모 0 이면 null(undefined 를 0.0 으로 위장하지 않음 — 정직성).</summary>
    private static double? Rate(int numerator, int denominator) =>
        denominator == 0 ? null : (double)numerator / denominator;
}
