using System.Diagnostics;
using System.Globalization;
using UVision.Api.Configuration;
using UVision.Api.Imaging;
using UVision.Api.Models;
using UVision.Api.Services.Authority;
using UVision.Api.Services.Confidence;
using UVision.Api.Services.Counting;
using UVision.Api.Services.DualCheck;
using UVision.Api.Services.Memory;
using UVision.Api.Services.Metrics;
using UVision.Api.Services.Ml;
using UVision.Api.Services.Posture;
using UVision.Api.Services.Scenarios;
using UVision.Api.Services.Training;
using UVision.Api.Services.Vlm;
using UVision.Api.Storage;

namespace UVision.Api.Services.Inspection;

/// <summary>
/// 판정 파이프라인 — 캡처 한 장을 판정원에 묻고, 판정을 정하고, 기록한다. HTTP 를 모른다:
/// 엔드포인트는 업로드 검증·바이트 읽기와 <see cref="InspectionOutcome"/> → 상태 코드 매핑만 맡는다.
/// <para>
/// 단계는 셋으로 나뉜다. ① <see cref="GatherAsync"/> 판정원 실행 — VLM 과 ML 을 병렬로 부르고 실패를
/// 신호로 흡수한다. ② <see cref="DecideAsync"/> 판정 결정 — 2중체크와 권한 단계로 어느 답을 쓸지 정한다.
/// ③ 기록 — 레코드(must-succeed)·결정 장부·메트릭·자동격하(degrade). 판정원 실행과 결정을 나눠 두는 이유는
/// 결정 규칙을 바꿀 때(예: 계층 라우터) 판정원 호출의 병렬성을 잃지 않기 위해서다.
/// </para>
/// <para>실패 등급: 기준이미지 로드·ML·메트릭·자동격하는 degrade, VLM 은 fail-closed(503), 레코드 저장은
/// must-succeed(500 — 200 위장 금지).</para>
/// </summary>
public sealed partial class InspectionPipeline(
    IVlmProvider provider,
    IMlClassifier classifier,
    IObjectDetector detector,
    CaseMemory memory,
    IConfidenceCalibrator calibrator,
    IScenarioStore scenarioStore,
    IInspectionStore inspectionStore,
    IAnomalyMapStore anomalyMaps,
    IReferenceStore referenceStore,
    IMetricsStore metricsStore,
    IAuthorityStore authorityStore,
    ILabelStore labelStore,
    DecisionLedger ledger,
    Events.DecisionEventPublisher events,
    VlmOptions vlmOptions,
    MlOptions mlOptions,
    DetectionOptions detectionOptions,
    AuthorityOptions authorityOptions,
    ILogger<InspectionPipeline> logger,
    Health.JudgeHealthTracker? health = null)
{
    /// <summary>
    /// 시나리오를 찾는다. 형식 위반 id 는 <see cref="ArgumentException"/>(호출부가 400 으로),
    /// 없으면 null(404).
    /// </summary>
    public Task<Scenario?> FindScenarioAsync(string scenarioId, CancellationToken cancellationToken) =>
        scenarioStore.GetAsync(scenarioId, cancellationToken);

    /// <summary>
    /// 캡처 한 장을 판정하고 기록한다. <paramref name="waiting"/> 은 앞서 판정하지 못하고 남겨 둔 레코드 — 있으면 새 레코드를 만들지 않고
    /// 그 레코드를 채운다(부르는 쪽은 <see cref="HeldCaptures"/>: 한 레코드를 두 번 채우지 않게 줄을 세운다).
    /// </summary>
    public async Task<InspectionOutcome> RunAsync(
        Scenario scenario, InspectionCapture capture, CancellationToken cancellationToken, StoredResult? waiting = null)
    {
        Interlocked.Increment(ref _judging);
        try { return await JudgeAsync(scenario, capture, waiting, cancellationToken); }
        finally { Interlocked.Decrement(ref _judging); }
    }

    private int _judging;

    /// <summary>지금 판정하고 있는 캡처 수 — 급하지 않은 물음(기준 글 시험)이 라인에 자리를 내준다.</summary>
    internal int Judging => Volatile.Read(ref _judging);

    /// <summary>
    /// 이 판정을 적을 자리 — 새 캡처면 새 id 와 받은 시각(판정이 끝난 때가 아니다 — 느린 판정원이면 수십 초 다르다), 기다리던 캡처면 그 레코드의 id 와 받은 시각(같은 날짜 폴더 · 장부 · 메트릭에 놓인다)에
    /// 판정한 시각을 더한다.
    /// </summary>
    private static (string ImageId, string Timestamp, string? JudgedAt) SlotFor(InspectionCapture capture, StoredResult? waiting) =>
        waiting is null
            ? ($"img_{Guid.NewGuid():N}", Iso(capture.ReceivedAt), null)
            : (waiting.ImageId, waiting.Timestamp, Iso(DateTime.UtcNow));

    private static string Iso(DateTime utc) => utc.ToString("o", CultureInfo.InvariantCulture);

    /// <summary>
    /// 판정하지 못한 캡처를 남긴다 — 판정원이 돌아오면 이 레코드에 판정을 채운다. 저장까지 실패하면 false(500): 어디에도 남지 않은 사진을
    /// «판정 불가» 로 답하면 보낸 장치가 다시 보내지 않아 사진을 잃는다. 이미 기다리던 캡처는 레코드가 있으므로 아무것도 하지 않는다.
    /// </summary>
    private async Task<bool> HoldAsync(
        Scenario scenario, InspectionCapture capture, string imageId, string timestamp, string reason,
        StoredResult? waiting, CancellationToken cancellationToken)
    {
        if (waiting is not null)
            return true;
        var ext = ImageFiles.ExtensionFor(capture.ContentType);
        try
        {
            await inspectionStore.SaveAsync(capture.Image, ext, new StoredResult
            {
                ScenarioId = scenario.ScenarioId,
                ImageId = imageId,
                Verdict = Verdict.NG,
                Findings = "",
                Confidence = 0,
                Timestamp = timestamp,
                ImageFile = imageId + ext,
                DeviceId = capture.DeviceId ?? "",
                DeviceLabel = capture.DeviceLabel ?? "",
                RequiresReview = true,
                Posture = "review_block",
                ExpectedPart = capture.Context?.ExpectedPart,
                ObservedCode = capture.Context?.ObservedCode,
                CapturedAt = capture.CapturedAt,
                Origin = capture.Origin?.Kind,
                OriginRef = capture.Origin?.Ref,
                GroupId = capture.GroupId,
                Unjudged = reason,
            }, cancellationToken);
            return true;
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            logger.LogError(ex, "판정하지 못한 캡처 영속화 실패 (scenario={ScenarioId}, image={ImageId})", scenario.ScenarioId, imageId);
            return false;
        }
    }

    private async Task<InspectionOutcome> JudgeAsync(
        Scenario scenario, InspectionCapture capture, StoredResult? waiting, CancellationToken cancellationToken)
    {
        var effective = EffectiveScenario.Resolve(scenario, classifier.IsEnabled, memory.IsEnabled);
        if (effective.IsCounting)
            return await RunCountingAsync(scenario, effective, capture, waiting, cancellationToken);
        // 전용 ML 은 시나리오의 단에 있을 때만 부른다 — 기본 파생([ml, vlm])이면 지금과 같고, 오투입 확인처럼
        // ML 이 뜻 없는 시나리오는 부르지 않는다.
        // 아직 쓰는 판이 없는 시나리오도 묻지 않는다 — 없는 모델을 부르면 판정마다 «분류 실패» 로 남아 고장으로 읽힌다.
        var mlActive = classifier.IsEnabled && effective.Tiers.Contains(ScenarioVocabulary.MlTier)
            && await classifier.HasModelAsync(scenario.ScenarioId, cancellationToken);
        // 확정 사례 기억도 같다 — 시나리오의 단에 있을 때만(검사에만 있을 수 있다). Shadow 라 판정을 정하지 않고 장부에만 남는다.
        var memoryActive = memory.IsEnabled && effective.Tiers.Contains(ScenarioVocabulary.MemoryTier);
        var evidence = await GatherAsync(scenario, effective, capture, mlActive, memoryActive, cancellationToken);
        var (stage, decision, dual) = await DecideAsync(scenario, effective, evidence, cancellationToken);
        var result = evidence.Vlm;
        var ml = evidence.Ml?.Result;

        // 기권: VLM 이 답했지만 «모름»(또는 선언 밖 답)이고 그 VLM 이 주 판정원이었다 — 판정은 없으나 사진 · 레코드를 남겨
        // 사람 확인으로 넘긴다. 판정원이 아무것도 내지 못한 실패(아래 fail-closed)와 달리 기록이 남는다. ml-primary 에서
        // VLM 만 기권하면 교차검증이 빠진 것이라 ML 단독으로 진행한다(ladder 가 이미 그렇게 정했다 — 여기 오지 않는다).
        if (decision.Posture == InspectionPosture.FailClosed
            && decision.VerdictSource == VerdictSource.Vlm && evidence.VlmAbstain is { } abstainReason)
            return await RecordAbstainedAsync(
                scenario, effective, capture, evidence, stage, decision, abstainReason, mlActive, waiting, cancellationToken);

        // fail-closed: 자동 판정 없음 → 503. 사진과 요청은 «판정 못함» 레코드로 남아 판정원이 돌아온 뒤 판정된다.
        // posture == FailClosed 로 분기: ml-primary 에서 ML-down 도 포함하는 일반 게이트.
        if (decision.Posture == InspectionPosture.FailClosed)
        {
            logger.LogWarning(
                "판정 불가(fail-closed) (scenario={ScenarioId}, reason={Reason})",
                scenario.ScenarioId, decision.Reason);

            var (heldId, failedAt, _) = SlotFor(capture, waiting);
            if (!await HoldAsync(scenario, capture, heldId, failedAt, decision.Reason!, waiting, cancellationToken))
                return new InspectionOutcome.RecordFailed();
            cancellationToken = CancellationToken.None; // 레코드가 써졌다 — 아래 성공 경로와 같은 까닭
            // 기다리던 캡처의 실패는 처음 한 번만 센다 — 복구를 기다리며 다시 눌러 본 횟수가 판정 불가율을 올리지 않게.
            if (waiting is null)
                await WriteFailClosedMetricSafelyAsync(
                    scenario.ScenarioId, heldId, ml, failedAt, vlmOnly: !mlActive || evidence.Ml?.StoodDown is not null, MatchOf(effective, capture.Context), capture.Origin?.Kind,
                    cancellationToken, mlNgScore: ml?.NgScore(effective.NgLabelRule), timings: evidence.Timings);
            var failedSubject = new LedgerSubject(
                $"dec_{Guid.NewGuid():N}", effective, failedAt, result, evidence.Ml, capture.Context, evidence.Memory, capture.Origin,
                evidence.TeacherEdition);
            var failedRoute = await ledger.DecideAsync(failedSubject, cancellationToken);
            if (waiting is null)
                await ledger.RecordAsync(
                    failedSubject, failedRoute,
                    new OperativeDecision(null, SourceName(decision), AuthorityStageJsonConverter.ToWire(stage), MetricsRow.PostureFailClosed),
                    cancellationToken);

            var mlHint = decision.VerdictSource == VerdictSource.Ml
                ? (result is null ? null : new MlResult { Label = result.Verdict.ToString(), Confidence = result.Confidence })
                : (ml is null ? null : new MlResult { Label = ml.Label, Confidence = ml.Confidence });
            return new InspectionOutcome.Unavailable(
                new DetectionUnavailableResponse { Reason = decision.Reason!, MlHint = mlHint, ImageId = heldId },
                new InspectResultV2
                {
                    DecisionId = heldId,
                    ScenarioId = scenario.ScenarioId,
                    Timestamp = failedAt,
                    Path = PathStepV2.From(failedRoute),
                    DetectionUnavailable = true,
                    Reason = decision.Reason,
                    MlHint = mlHint,
                    DeviceId = NullIfEmpty(capture.DeviceId),
                    DeviceLabel = NullIfEmpty(capture.DeviceLabel),
                    CapturedAt = capture.CapturedAt,
                    Origin = capture.Origin?.Kind,
                    OriginRef = capture.Origin?.Ref,
                    GroupId = capture.GroupId,
                });
        }

        // verdict 출처 — ml-primary 만 ML, 그 외 VLM. fail-closed 통과 후이므로 출처 측은 non-null.
        var useMl = decision.VerdictSource == VerdictSource.Ml;
        // 클래스가 판정이고 OK/NG 는 그 v1 보기다. 두 판정원의 답은 GatherAsync 가 선언한 클래스로 걸러 두었다.
        var decidedClass = useMl ? effective.ClassFor(ml!.Label)! : effective.ClassOf(result!)!;
        var verdict = effective.VerdictOf(decidedClass);
        var findings = useMl ? "" : result!.Findings;
        var confidence = useMl ? ml!.Confidence : result!.Confidence;

        var (imageId, timestamp, judgedAt) = SlotFor(capture, waiting);
        var ext = ImageFiles.ExtensionFor(capture.ContentType);

        // SurfaceMl=false(shadow)면 ml/agreement/review 생략 → 응답 byte-identical.
        var mlResult = decision.SurfaceMl && dual is not null
            ? new MlResult { Label = dual.MlLabel, Confidence = dual.MlConfidence, ModelVersion = ml?.ModelVersion }
            : null;
        var agreement = decision.SurfaceMl ? dual?.Agreement : null;
        var requiresReview = decision.SurfaceMl ? dual?.RequiresReview : null;
        var posture = decision.Posture == InspectionPosture.ReviewBlock ? "review_block" : null;
        // must-catch 충돌 — 아래 단이 잡은 값을 위 단이 뒤집었으면 확정하지 않고 사람에게 막아 세운다.
        var contests = MustCatchGuard.Contests(effective, capture.Context, decidedClass);
        // 판정된 클래스의 반응 — 판정 시점의 값을 결과 · 레코드 · 사건에 함께 남긴다(정하지 않았으면 칸이 없다 — byte 보존).
        var alert = ScenarioClass.AlertOf(effective.Classes, decidedClass);
        if (contests.Count > 0)
        {
            requiresReview = true;
            posture = "review_block";
        }
        // 기준에 없는 이상 — 판정은 기준대로 OK 로 두고 표시만 남겨 검토로 올린다(막아 세우지 않는다).
        var unlisted = verdict == Verdict.OK ? result?.UnlistedAnomaly : null;
        if (unlisted is not null) requiresReview = true;
        // 전용 모델이 판정하면 이유가 없다 — VLM 의 답을 버리지 않고 곁에 남겨 사람이 견줄 수 있게 한다.
        var vlmOpinion = !useMl ? null
            : result is not null
                ? new VlmOpinion
                {
                    Class = effective.ClassOf(result), Confidence = result.Confidence, Findings = NullIfEmpty(result.Findings),
                }
                : evidence.VlmAbstain is not null
                    ? new VlmOpinion { Abstained = true, Findings = NullIfEmpty(evidence.VlmAbstainFindings) }
                    : null;
        // 함께 물은 판정원이 답하지 못했다 — 판정은 서지만 교차 확인이 빠졌다는 것을 말해야 한다. shadow 의 전용 모델은 침묵 수집이라 말하지 않는다.
        var unanswered = useMl
            ? (result is null && vlmOpinion is null ? "vlm" : null)
            : (decision.SurfaceMl && evidence.Ml?.Failed == true ? "ml" : null);

        var stored = new StoredResult
        {
            ScenarioId = scenario.ScenarioId,
            ImageId = imageId,
            Verdict = verdict,
            Findings = findings,
            Confidence = confidence,
            Timestamp = timestamp,
            ImageFile = imageId + ext,
            DeviceId = capture.DeviceId ?? "",
            DeviceLabel = capture.DeviceLabel ?? "",
            Ml = mlResult,
            Agreement = agreement,
            RequiresReview = requiresReview,
            Posture = posture,
            ExpectedPart = capture.Context?.ExpectedPart,
            ObservedCode = capture.Context?.ObservedCode,
            CapturedAt = capture.CapturedAt,
            Origin = capture.Origin?.Kind,
            OriginRef = capture.Origin?.Ref,
            GroupId = capture.GroupId,
            // 불량 유형을 나누는 시나리오만 — 이분 판정 · 오투입 확인의 레코드는 verdict 가 곧 클래스(byte 보존).
            Class = effective.IsMultiClass ? decidedClass : null,
            Alert = alert,
            UnlistedAnomaly = unlisted,
            Vlm = vlmOpinion,
            Unanswered = unanswered,
            JudgedAt = judgedAt,
        };

        // must-succeed: system-of-record 이므로 영속화 실패 시 200 위장 금지(→500).
        try
        {
            await inspectionStore.SaveAsync(capture.Image, ext, stored, cancellationToken);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "검사 결과 영속화 실패 (scenario={ScenarioId}, image={ImageId})",
                scenario.ScenarioId, imageId);
            return new InspectionOutcome.RecordFailed();
        }

        // 레코드가 써졌다 — 이제부터 이 요청의 취소(장치가 연결을 끊음 · 시간 초과)에 따르지 않는다. 뒤 기록(장부 · 메트릭 · 사건)과 재전송
        // 응답 저장이 끊긴 채 남으면 같은 멱등 키의 재시도가 중복 레코드를 만든다. 레코드 앞(판정원 호출)은 계속 취소를 따른다.
        cancellationToken = CancellationToken.None;

        // 이상 지도(열지도 근거) — 패치 점수를 쌓는 중일 때만, 관찰 자료라 실패해도 판정을 막지 않는다.
        if (evidence.Memory?.Scores?.Map is { } anomalyMap)
        {
            try
            {
                await anomalyMaps.WriteAsync(
                    scenario.ScenarioId, StoragePaths.DateBucketOf(timestamp), imageId, anomalyMap, cancellationToken);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "이상 지도 기록 실패 — 관측만 누락 (scenario={ScenarioId}, image={ImageId})",
                    scenario.ScenarioId, imageId);
            }
        }

        // 결정 장부(관찰 전용) — 레코드가 생긴 뒤에 적어 장부가 없는 레코드를 가리키지 않게 한다.
        var subject = new LedgerSubject(
            imageId, effective, timestamp, result, evidence.Ml, capture.Context, evidence.Memory, capture.Origin,
            evidence.TeacherEdition, GroupId: capture.GroupId);
        var route = await ledger.DecideAsync(subject, cancellationToken);
        await ledger.RecordAsync(
            subject, route,
            new OperativeDecision(verdict, SourceName(decision), AuthorityStageJsonConverter.ToWire(stage), posture,
                effective.IsMultiClass ? decidedClass : null),
            cancellationToken);

        // B3 관측성: 판정마다 메트릭 행 하나 — ML 이 없는 ① 단계도 쌓여야 ①→② 전환 근거가 ① 에서 모인다. ML 을 묻지
        // 않은 행은 vlm_only 로 표시해 ML 비율에서 빠진다. 응답 · 레코드는 이 기록과 무관하다(wire 불변).
        // 영속화(must-succeed) 후 기록 — 메트릭은 관측이지 system-of-record 아니므로 실패는 degrade.
        await WriteMetricsSafelyAsync(
            scenario.ScenarioId, imageId, timestamp, verdict, confidence, evidence.Ml, dual,
            posture, vlmOnly: !mlActive || evidence.Ml?.StoodDown is not null, MatchOf(effective, capture.Context), contested: contests.Count > 0,
            capture.Origin?.Kind, cancellationToken, decidedClass: effective.IsClassification ? decidedClass : null,
            mlNgScore: dual is null ? null : evidence.Ml?.Result?.NgScore(effective.NgLabelRule),
            timings: evidence.Timings, groupId: capture.GroupId,
            mlJudged: useMl, vlmLabel: useMl && result is not null ? effective.ClassOf(result) : null, vlmConfidence: result?.Confidence);

        if (mlActive
            && (stage == AuthorityStage.CoPrimary || stage == AuthorityStage.MlPrimary))
            await CheckAutoDemoteSafelyAsync(effective, stage, timestamp, cancellationToken);

        // v1 응답은 v2 결과의 OK/NG 보기다 — 같은 판정 · 신뢰도 · 시각 · id 에 v1 에만 있는 2중체크 세부를 더한다.
        var v2 = new InspectResultV2
        {
            DecisionId = imageId,
            ScenarioId = scenario.ScenarioId,
            Timestamp = timestamp,
            Class = decidedClass,
            Alert = alert,
            // 선별은 클래스 이름으로 선악을 가릴 수 없으니 OK/NG 보기를 서버가 싣는다(받는 쪽이 되풀이하지 않게). 다른 유형은 생략 — 응답 byte 불변.
            Verdict = effective.IsClassification ? verdict : null,
            SettledBy = new SettledBy { Tier = SourceName(decision), Kind = SourceName(decision) },
            Confidence = confidence,
            Findings = useMl ? null : findings,
            RequiresReview = requiresReview,
            Ml = mlResult,
            Agreement = agreement,
            Posture = posture,
            UnlistedAnomaly = unlisted,
            Vlm = vlmOpinion,
            Unanswered = unanswered,
            ContestedBy = contests.Count > 0 ? contests : null,
            Path = PathStepV2.From(route),
            DeviceId = NullIfEmpty(capture.DeviceId),
            DeviceLabel = NullIfEmpty(capture.DeviceLabel),
            CapturedAt = capture.CapturedAt,
            Origin = capture.Origin?.Kind,
            OriginRef = capture.Origin?.Ref,
            GroupId = capture.GroupId,
            JudgedAt = judgedAt,
        };

        // 판정 사건(P4) — outbox 에 남기기만 한다(보내기는 따로). 관측 · 통합 경로라 실패는 degrade.
        try
        {
            await events.PublishAsync(v2, cancellationToken);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "판정 사건 기록 실패 — 판정은 그대로 (scenario={ScenarioId}, image={ImageId})",
                scenario.ScenarioId, imageId);
        }

        return new InspectionOutcome.Completed(
            new InspectResponse
            {
                Verdict = verdict,
                Findings = findings,
                Confidence = confidence,
                Timestamp = v2.Timestamp,
                ImageId = v2.DecisionId,
                Ml = mlResult,
                Agreement = agreement,
                RequiresReview = requiresReview,
                Posture = posture,
            },
            v2);
    }

    /// <summary>
    /// 기권의 기록 — 판정원(VLM)이 «모름» 으로 답했거나 선언하지 않은 답을 냈다. 판정은 없다: 레코드의 <c>verdict</c> 는 fail-closed
    /// 보기(<c>NG</c>)이고 <c>abstained</c> · <c>requires_review</c> · <c>review_block</c> 으로 사람 확인을 기다린다(운영 화면은 OK 로
    /// 보이지 않게 막는다). 실패 등급은 판정과 같다 — 레코드는 must-succeed(실패면 500), 장부 · 메트릭 · 사건은 degrade.
    /// 장부의 실제 결정은 «없음»(<c>operative:verdict = none</c> + <c>operative:abstained</c>)이라 재생 · 곡선이 이 행을 교사 답으로 읽지
    /// 않고, 메트릭 행은 <c>abstained</c> 로 남아 재현율 · 오경보에 들지 않는다. v1 은 판정이 없어 503 그대로(레코드 id 만 더한다).
    /// </summary>
    private async Task<InspectionOutcome> RecordAbstainedAsync(
        Scenario scenario, EffectiveScenario effective, InspectionCapture capture, JudgeEvidence evidence,
        AuthorityStage stage, AuthorityDecision decision, string reason, bool mlActive, StoredResult? waiting,
        CancellationToken cancellationToken)
    {
        logger.LogWarning(
            "판정원 기권 — 기록만 남기고 사람 확인으로 (scenario={ScenarioId}, reason={Reason})", scenario.ScenarioId, reason);

        var ml = evidence.Ml?.Result;
        var mlResult = decision.SurfaceMl && ml is not null
            ? new MlResult { Label = ml.Label, Confidence = ml.Confidence, ModelVersion = ml.ModelVersion }
            : null;
        var (imageId, timestamp, judgedAt) = SlotFor(capture, waiting);
        var ext = ImageFiles.ExtensionFor(capture.ContentType);
        var findings = evidence.VlmAbstainFindings ?? "";
        const string Posture = "review_block";

        var stored = new StoredResult
        {
            ScenarioId = scenario.ScenarioId,
            ImageId = imageId,
            Verdict = Verdict.NG,
            Findings = findings,
            Confidence = 0,
            Timestamp = timestamp,
            ImageFile = imageId + ext,
            DeviceId = capture.DeviceId ?? "",
            DeviceLabel = capture.DeviceLabel ?? "",
            Ml = mlResult,
            RequiresReview = true,
            Posture = Posture,
            ExpectedPart = capture.Context?.ExpectedPart,
            ObservedCode = capture.Context?.ObservedCode,
            CapturedAt = capture.CapturedAt,
            Origin = capture.Origin?.Kind,
            OriginRef = capture.Origin?.Ref,
            GroupId = capture.GroupId,
            Abstained = true,
            JudgedAt = judgedAt,
        };
        try
        {
            await inspectionStore.SaveAsync(capture.Image, ext, stored, cancellationToken);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "기권 레코드 영속화 실패 (scenario={ScenarioId}, image={ImageId})", scenario.ScenarioId, imageId);
            return new InspectionOutcome.RecordFailed();
        }

        // 레코드가 써졌다 — 이제부터 이 요청의 취소(장치가 연결을 끊음 · 시간 초과)에 따르지 않는다. 뒤 기록(장부 · 메트릭 · 사건)과 재전송
        // 응답 저장이 끊긴 채 남으면 같은 멱등 키의 재시도가 중복 레코드를 만든다. 레코드 앞(판정원 호출)은 계속 취소를 따른다.
        cancellationToken = CancellationToken.None;

        var subject = new LedgerSubject(
            imageId, effective, timestamp, null, evidence.Ml, capture.Context, evidence.Memory, capture.Origin,
            evidence.TeacherEdition, VlmAbstain: reason, GroupId: capture.GroupId);
        var route = await ledger.DecideAsync(subject, cancellationToken);
        await ledger.RecordAsync(
            subject, route,
            new OperativeDecision(null, SourceName(decision), AuthorityStageJsonConverter.ToWire(stage), Posture, Abstained: true),
            cancellationToken);

        var row = new MetricsRow
        {
            ImageId = imageId,
            Timestamp = timestamp,
            Verdict = Verdict.NG,
            MlLabel = ml?.Label,
            MlConfidence = ml?.Confidence,
            MlNgScore = ml?.NgScore(effective.NgLabelRule),
            MlModel = MlModelOf(ml),
            MlVersion = ml?.ModelVersion,
            MlDegraded = evidence.Ml?.Failed ?? false,
            Posture = Posture,
            VlmOnly = !mlActive || evidence.Ml?.StoodDown is not null,
            MlUntaught = evidence.Ml?.StoodDown is not null,
            Match = MatchOf(effective, capture.Context),
            Origin = capture.Origin?.Kind,
            Abstained = true,
            VlmMs = evidence.Timings?.VlmMs, MlMs = evidence.Timings?.MlMs, MemoryMs = evidence.Timings?.MemoryMs,
        };
        try { await metricsStore.AppendAsync(scenario.ScenarioId, row, cancellationToken); }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "기권 메트릭 기록 실패 — 관측만 누락 (scenario={ScenarioId}, image={ImageId})", scenario.ScenarioId, imageId);
        }

        var v2 = new InspectResultV2
        {
            DecisionId = imageId,
            ScenarioId = scenario.ScenarioId,
            Timestamp = timestamp,
            Verdict = Verdict.NG,
            Findings = string.IsNullOrEmpty(findings) ? null : findings,
            RequiresReview = true,
            Ml = mlResult,
            Posture = Posture,
            Path = PathStepV2.From(route),
            Abstained = true,
            Reason = AbstainedReason,
            DeviceId = NullIfEmpty(capture.DeviceId),
            DeviceLabel = NullIfEmpty(capture.DeviceLabel),
            CapturedAt = capture.CapturedAt,
            Origin = capture.Origin?.Kind,
            OriginRef = capture.Origin?.Ref,
            GroupId = capture.GroupId,
            JudgedAt = judgedAt,
        };
        try
        {
            await events.PublishAsync(v2, cancellationToken);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "판정 사건 기록 실패 — 기권 기록은 그대로 (scenario={ScenarioId}, image={ImageId})",
                scenario.ScenarioId, imageId);
        }

        return new InspectionOutcome.Abstained(
            new DetectionUnavailableResponse { Reason = AbstainedReason, MlHint = mlResult, ImageId = imageId }, v2);
    }

    /// <summary>기권의 사유 코드(v1 503 본문 · v2 <c>reason</c>) — 판정원 호출 실패의 <c>vlm_unavailable</c> 와 나란한 값.</summary>
    internal const string AbstainedReason = "vlm_abstained";

    /// <summary>검출기에 요청하는 점수 하한의 바닥 — 문턱이 낮아도 이 아래의 잡음 상자는 요청하지 않는다.</summary>
    private const double MinScoreFloor = 0.05;

    /// <summary>
    /// 계수 시나리오의 판정 — VLM 이 아니라 검출기가 상자를 내고, 순수 함수(<see cref="CountEvaluator"/>)가 신뢰도 문턱으로 걸러
    /// 센 수를 기대 개수 ± 허용 오차와 견줘 OK/NG 를 낸다. 단은 검출기 하나라 그것이 확정한다.
    /// <para>
    /// 실패 등급은 검사와 같다: 검출기가 꺼졌거나 답하지 못하면 개수를 모르므로 판정 불가(503, «판정 못함» 레코드 — 개수를 모르는 채
    /// OK 를 내지 않는다), 레코드 저장은 must-succeed, 장부 · 사건은 degrade. 문턱 근처 상자가 결론을 바꾸는 사진은 NG 로 두고
    /// 사람 확인(<c>review_block</c>)을 요구한다.
    /// </para>
    /// 메트릭 행은 쓰되(degrade — 관측만 누락) <c>count</c> 표지를 달아 집계가 VLM · ML 집계와 갈라 센다 — 검출기 점수나 개수를
    /// 싣지 않고 정답 없이 읽는 신호(불능 · 흔들림 · 구성의 어긋난 종류)만 싣는다. 계수의 개수 오차 분포는 장부의 <c>count:*</c>
    /// 주석과 레코드의 <c>count</c> 로 읽는다.
    /// </summary>
    private async Task<InspectionOutcome> RunCountingAsync(
        Scenario scenario, EffectiveScenario effective, InspectionCapture capture, StoredResult? waiting,
        CancellationToken cancellationToken)
    {
        string? unavailable = null;
        DetectionSet? detected = null;
        var minConfidence = effective.MinConfidence ?? detectionOptions.MinConfidence;
        if (effective.ExpectedCount is null && effective.ExpectedByClass is null)
            unavailable = "계수 시나리오에 기대가 없다 — expected_count 또는 expected_by_class(scenario.json 을 고쳐야 한다)";
        else if (!detector.IsEnabled)
            unavailable = "검출기가 꺼져 있다(UVision:Detection:Provider)";
        else
        {
            try
            {
                // 문턱 아래 «띠»(문턱 근처라 개수를 바꿀 상자)까지 보려면 검출기가 그 아래 점수를 내야 한다 — 문턱 − 띠 폭(하한 0.05).
                var scoreFloor = Math.Max(MinScoreFloor, minConfidence - CountEvaluator.DefaultUncertainBand);
                detected = await detector.DetectAsync(capture.Image, scoreFloor, cancellationToken);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex,
                    "검출 실패 — 개수를 알 수 없어 fail-closed(판정 불가) (provider={Provider}, scenario={ScenarioId})",
                    detector.Name, scenario.ScenarioId);
                unavailable = "검출기가 답하지 못했다 — 개수를 알 수 없다";
            }
        }

        var stage = AuthorityStageJsonConverter.ToWire(AuthorityStage.Advisory);
        if (detected is null)
        {
            var (heldId, failedAt, _) = SlotFor(capture, waiting);
            if (!await HoldAsync(scenario, capture, heldId, failedAt, unavailable!, waiting, cancellationToken))
                return new InspectionOutcome.RecordFailed();
            cancellationToken = CancellationToken.None;
            var failedSubject = new LedgerSubject(
                $"dec_{Guid.NewGuid():N}", effective, failedAt, null, null, capture.Context, null, capture.Origin, null);
            var failedRoute = await ledger.DecideAsync(failedSubject, cancellationToken);
            if (waiting is null)
            {
                await ledger.RecordAsync(
                    failedSubject, failedRoute,
                    new OperativeDecision(null, ScenarioVocabulary.DetectorTier, stage, MetricsRow.PostureFailClosed),
                    cancellationToken);
                // 검출기 불능은 «VLM 판정 불가» 가 아니다 — 행은 쓰되 fail_closed 로 세지 않고 계수 집계의 불능으로 센다.
                await WriteCountingMetricSafelyAsync(
                    scenario.ScenarioId, failedAt, null, new MetricsCount { Unavailable = true }, capture.Origin?.Kind, cancellationToken);
            }
            return new InspectionOutcome.Unavailable(
                new DetectionUnavailableResponse { Reason = unavailable!, ImageId = heldId },
                new InspectResultV2
                {
                    DecisionId = heldId,
                    ScenarioId = scenario.ScenarioId,
                    Timestamp = failedAt,
                    Path = PathStepV2.From(failedRoute),
                    DetectionUnavailable = true,
                    Reason = unavailable,
                    DeviceId = NullIfEmpty(capture.DeviceId),
                    DeviceLabel = NullIfEmpty(capture.DeviceLabel),
                    CapturedAt = capture.CapturedAt,
                    Origin = capture.Origin?.Kind,
                    OriginRef = capture.Origin?.Ref,
                    GroupId = capture.GroupId,
                });
        }

        // 종류별 기대(구성 확인)와 총 개수 기대는 같은 검출기 단 · 같은 OK/NG 를 쓰고, 기대를 견주는 순수 함수만 다르다.
        var counted = effective.IsComposition
            ? CompositionEvaluator.Evaluate(
                detected.Boxes, minConfidence, effective.CountClasses, effective.ExpectedByClass!, effective.ExtraPolicy!)
            : CountEvaluator.Count(
                detected.Boxes, minConfidence, effective.CountClasses, effective.ExpectedCount, effective.CountTolerance);
        var decidedClass = counted.WithinRange == true && !counted.Uncertain ? ScenarioVocabulary.Ok : ScenarioVocabulary.Ng;
        var verdict = effective.VerdictOf(decidedClass);
        var confidence = counted.Boxes.Count > 0 ? counted.Boxes.Min(b => b.Confidence) : 1.0;
        var findings = FindingsOf(counted, minConfidence, effective.ExtraPolicy);
        var decision = new CountDecision(counted, decidedClass, confidence, findings, minConfidence, detected.ModelSha256);
        var info = new CountInfo
        {
            Total = counted.Total,
            ByClass = counted.ByClass,
            Expected = counted.Expected!.Value,
            Tolerance = counted.Tolerance!.Value,
            MinConfidence = minConfidence,
            Uncertain = counted.Uncertain,
            Boxes = [.. counted.Boxes.Select(BoxOf)],
            NearBoxes = counted.NearBoxes.Count == 0 ? null : [.. counted.NearBoxes.Select(BoxOf)],
            ModelSha256 = detected.ModelSha256,
            Items = counted.Items is null
                ? null
                : [.. counted.Items.Select(i => new CountItemInfo { Class = i.Class, Expected = i.Expected, Found = i.Found, Status = i.Status })],
            ExtraPolicy = counted.Items is null ? null : effective.ExtraPolicy,
        };
        // 흔들리는 사진은 NG 로 두고 확인 전까지 다음 캡처를 막는다 — 개수를 못 믿는 채 흘려보내지 않는다.
        bool? requiresReview = counted.Uncertain ? true : null;
        var posture = counted.Uncertain ? "review_block" : null;

        var (imageId, timestamp, judgedAt) = SlotFor(capture, waiting);
        var ext = ImageFiles.ExtensionFor(capture.ContentType);
        var stored = new StoredResult
        {
            ScenarioId = scenario.ScenarioId,
            ImageId = imageId,
            Verdict = verdict,
            Findings = findings,
            Confidence = confidence,
            Timestamp = timestamp,
            ImageFile = imageId + ext,
            DeviceId = capture.DeviceId ?? "",
            DeviceLabel = capture.DeviceLabel ?? "",
            RequiresReview = requiresReview,
            Posture = posture,
            CapturedAt = capture.CapturedAt,
            Origin = capture.Origin?.Kind,
            OriginRef = capture.Origin?.Ref,
            GroupId = capture.GroupId,
            Count = info,
            Alert = ScenarioClass.AlertOf(effective.Classes, decidedClass),
            JudgedAt = judgedAt,
        };
        try
        {
            await inspectionStore.SaveAsync(capture.Image, ext, stored, cancellationToken);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "검사 결과 영속화 실패 (scenario={ScenarioId}, image={ImageId})", scenario.ScenarioId, imageId);
            return new InspectionOutcome.RecordFailed();
        }

        // 레코드가 써졌다 — 이제부터 이 요청의 취소(장치가 연결을 끊음 · 시간 초과)에 따르지 않는다. 뒤 기록(장부 · 메트릭 · 사건)과 재전송
        // 응답 저장이 끊긴 채 남으면 같은 멱등 키의 재시도가 중복 레코드를 만든다. 레코드 앞(판정원 호출)은 계속 취소를 따른다.
        cancellationToken = CancellationToken.None;

        var subject = new LedgerSubject(
            imageId, effective, timestamp, null, null, capture.Context, null, capture.Origin, null, decision);
        var route = await ledger.DecideAsync(subject, cancellationToken);
        await ledger.RecordAsync(
            subject, route, new OperativeDecision(verdict, ScenarioVocabulary.DetectorTier, stage, posture), cancellationToken);
        await WriteCountingMetricSafelyAsync(
            scenario.ScenarioId, timestamp, verdict, CountMetricOf(counted), capture.Origin?.Kind, cancellationToken, imageId);

        var v2 = new InspectResultV2
        {
            DecisionId = imageId,
            ScenarioId = scenario.ScenarioId,
            Timestamp = timestamp,
            Class = decidedClass,
            Alert = ScenarioClass.AlertOf(effective.Classes, decidedClass),
            SettledBy = new SettledBy { Tier = ScenarioVocabulary.DetectorTier, Kind = "ml" },
            Confidence = confidence,
            Findings = findings,
            RequiresReview = requiresReview,
            Posture = posture,
            Count = info,
            Path = PathStepV2.From(route),
            DeviceId = NullIfEmpty(capture.DeviceId),
            DeviceLabel = NullIfEmpty(capture.DeviceLabel),
            CapturedAt = capture.CapturedAt,
            Origin = capture.Origin?.Kind,
            OriginRef = capture.Origin?.Ref,
            GroupId = capture.GroupId,
            JudgedAt = judgedAt,
        };
        try
        {
            await events.PublishAsync(v2, cancellationToken);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "판정 사건 기록 실패 — 판정은 그대로 (scenario={ScenarioId}, image={ImageId})",
                scenario.ScenarioId, imageId);
        }

        return new InspectionOutcome.Completed(
            new InspectResponse
            {
                Verdict = verdict,
                Findings = findings,
                Confidence = confidence,
                Timestamp = timestamp,
                ImageId = imageId,
                RequiresReview = requiresReview,
                Posture = posture,
            },
            v2);
    }

    private static CountBox BoxOf(Detection b) =>
        new() { Class = b.Class, X = b.X, Y = b.Y, W = b.W, H = b.H, Confidence = b.Confidence };

    /// <summary>센 결과의 한 줄 소견 — 센 수, 기대와 허용, 문턱, 그리고 왜 NG 인지. 구성 확인이면 모자란 종류와 많은 종류를 짚는다.</summary>
    private static string FindingsOf(CountResult counted, double minConfidence, string? extraPolicy)
    {
        if (counted.Items is { } items)
        {
            var composed = string.Create(CultureInfo.InvariantCulture,
                $"구성 확인 — 센 개수 {counted.Total} (기대 합계 {counted.Expected}, 신뢰도 {minConfidence:0.##} 이상)");
            var missing = items.Where(i => i.Status == ItemStatus.Missing).ToList();
            var extra = items.Where(i => i.Status == ItemStatus.Extra).ToList();
            if (missing.Count > 0)
                composed += " — 누락: " + string.Join(", ", missing.Select(i => $"{i.Class} {i.Expected - i.Found}개 부족"));
            if (extra.Count > 0)
                composed += " — 과잉: " + string.Join(", ", extra.Select(i => $"{i.Class} {i.Found - i.Expected}개 초과"))
                    + (extraPolicy == ExtraPolicies.Ng ? "" : " (판정에는 반영하지 않음)");
            if (counted.Uncertain)
                composed += " — 문턱 근처 상자가 결과를 바꿀 수 있어 사람 확인이 필요하다";
            return composed;
        }

        var text = string.Create(CultureInfo.InvariantCulture,
            $"센 개수 {counted.Total} (기대 {counted.Expected} ± {counted.Tolerance}, 신뢰도 {minConfidence:0.##} 이상)");
        if (counted.WithinRange != true)
            text += " — 허용 범위 밖";
        if (counted.Uncertain)
            text += " — 문턱 근처 상자가 결과를 바꿀 수 있어 사람 확인이 필요하다";
        return text;
    }

    /// <summary>
    /// ① 판정원 실행 — 기준이미지를 싣고 VLM(주 판정) · 전용 ML(교차검증) · 확정 사례 기억(Shadow)을 병렬로 부른다.
    /// VLM 실패는 null(fail-closed 신호), ML 비활성은 null, ML 실패는 <see cref="MlOutcome.Failed"/>, 기억 비활성은 null
    /// (기억의 실패는 기권으로 담긴다).
    /// </summary>
    private async Task<JudgeEvidence> GatherAsync(
        Scenario scenario, EffectiveScenario effective, InspectionCapture capture, bool mlActive, bool memoryActive,
        CancellationToken cancellationToken)
    {
        var image = capture.Image;
        var (vlmImage, context, loadedReferences) = await PrepareVlmInputAsync(scenario, effective, image, capture.Context, cancellationToken);

        // ML 은 원본으로 분류한다(MLoop 자체 전처리; VLM 다운스케일 사본 아님).
        // 판정원마다 호출이 걸린 시간을 잰다 — 실패 · 시간 한도 초과도 «실패까지 걸린 시간» 으로 남는다(안전 래퍼 바깥에서 잰다).
        var vlmTask = TimedAsync(() => InspectSafelyAsync(vlmImage, context, cancellationToken));
        Task<Timed<MlOutcome>>? classifyTask = mlActive
            ? TimedAsync(() => ClassifySafelyAsync(image, scenario.ScenarioId, cancellationToken))
            : null;
        // 기억도 원본으로 — 기억에 든 확정 사례도 원본에서 임베딩했다.
        Task<Timed<MemoryOutcome>>? recallTask = memoryActive
            ? TimedAsync(() => memory.RecallAsync(effective, image, cancellationToken))
            : null;
        await Task.WhenAll(
            [vlmTask, .. (classifyTask is not null ? [classifyTask] : Array.Empty<Task>()),
                .. (recallTask is not null ? [recallTask] : Array.Empty<Task>())]);

        var vlmTimed = await vlmTask;
        var mlTimed = classifyTask is not null ? await classifyTask : (Timed<MlOutcome>?)null;
        var memoryTimed = recallTask is not null ? await recallTask : (Timed<MemoryOutcome>?)null;
        var vlm = AcceptVlm(vlmTimed.Value, effective);
        return new JudgeEvidence(
            vlm.Answer,
            mlTimed is { } ml ? StandDownIfUntaught(AcceptMl(ml.Value, effective), vlm.Answer, effective) : null,
            memoryTimed?.Value,
            TeacherEdition.Of(
                $"{provider.Name}:{vlmOptions.Model}", vlmOptions, context, scenario.MaxImageDimension, loadedReferences),
            vlm.Abstain, vlm.AbstainFindings,
            new JudgeTimings(vlmTimed.Ms, mlTimed?.Ms, memoryTimed?.Ms));
    }

    /// <summary>한 판정원 호출의 결과와 걸린 시간(밀리초).</summary>
    private readonly record struct Timed<T>(T Value, long Ms);

    /// <summary>호출을 단조 시계로 잰다 — 호출이 던지지 않는 안전 래퍼를 감싸므로 실패 · 시간 초과의 소요도 같이 잰다.</summary>
    private static async Task<Timed<T>> TimedAsync<T>(Func<Task<T>> call)
    {
        var started = Stopwatch.GetTimestamp();
        var value = await call();
        return new Timed<T>(value, (long)Stopwatch.GetElapsedTime(started).TotalMilliseconds);
    }

    /// <summary>이 판정에서 판정원 호출이 걸린 시간 — 묻지 않은 판정원은 null(메트릭 행에서 생략).</summary>
    private sealed record JudgeTimings(long? VlmMs, long? MlMs, long? MemoryMs);

    /// <summary>
    /// VLM 에 보낼 입력을 만든다 — few-shot 기준 이미지 로드(실패는 zero-shot 으로 degrade) · 다운스케일 레버 · 시나리오 맥락.
    /// 판정(<see cref="GatherAsync"/>)과 재판정(<see cref="AskTierAsync"/>)이 같은 방식으로 묻도록 한 곳에 둔다.
    /// <c>LoadedReferences</c> 는 교사 판을 세는 디스크의 기준 이미지 내용(다운스케일 사본이 아니다).
    /// </summary>
    private async Task<(ReadOnlyMemory<byte> VlmImage, ScenarioContext Context, IReadOnlyList<ReferenceImage> LoadedReferences)> PrepareVlmInputAsync(
        Scenario scenario, EffectiveScenario effective, ReadOnlyMemory<byte> image, InspectionContext? inspectionContext,
        CancellationToken cancellationToken)
    {
        // few-shot 기준 이미지 로드 — 실패는 판정을 막지 않는다(degrade: zero-shot 으로 진행).
        // 라벨당 장수는 시나리오 ReferenceCap(레버, 0=zero-shot). 음수 방어 clamp(잘못된 scenario.json).
        IReadOnlyList<ReferenceImage> references = [];
        try
        {
            // 선별은 클래스 폴더(references/{class})에서 클래스마다, 그 밖은 ok/ng 에서 — 장수 상한(ReferenceCap)은 둘 다 «묶음당»이다.
            references = effective.IsClassification
                ? await referenceStore.LoadClassImagesAsync(
                    scenario.ScenarioId, effective.Classes, Math.Max(0, scenario.ReferenceCap), cancellationToken)
                : await referenceStore.LoadImagesAsync(
                    scenario.ScenarioId, scenario.NgLabels, Math.Max(0, scenario.ReferenceCap), cancellationToken);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "기준이미지 로드 실패 — few-shot 없이 진행 (scenario={ScenarioId})",
                scenario.ScenarioId);
        }

        // 교사 판은 디스크의 기준 이미지 내용으로 센다 — 다운스케일 사본이 아니라(그 레버는 판 문자열의 설정 쪽에 든다).
        var loadedReferences = references;

        // 다운스케일 레버(scenario.MaxImageDimension) — VLM 전송 사본에만 적용한다.
        // 원본은 그대로 영속화(audit 충실도·재평가 여지). query+refs 대칭(refs 는 JPEG 로 정규화).
        // maxDim=0(기본)이면 원본을 그대로 보내 불필요한 복사·재인코딩을 피한다(핫패스).
        var vlmImage = image;
        if (scenario.MaxImageDimension > 0)
        {
            vlmImage = ImageDownscaler.Downscale(image, scenario.MaxImageDimension);
            references = references
                .Select(r => r with
                {
                    Data = ImageDownscaler.Downscale(r.Data, scenario.MaxImageDimension),
                    IsPng = false,
                })
                .ToList();
        }

        var context = new ScenarioContext
        {
            ScenarioId = scenario.ScenarioId,
            Name = scenario.Name,
            Criteria = scenario.Criteria,
            References = references,
            ExpectedPart = inspectionContext?.ExpectedPart,
            DefectClasses = effective.IsMultiClass ? effective.DefectTypes : null,
            Classes = effective.PickableClasses,
            DescribedClasses = effective.DescribedInspectionClasses,
            ReportUnlisted = vlmOptions.ReportUnlisted && !effective.IsClassification && inspectionContext?.ExpectedPart is null,
        };

        return (vlmImage, context, loadedReferences);
    }

    /// <summary>
    /// VLM 답을 셋으로 가른다 — 답 · 기권 · 실패(<see cref="VlmAccepted"/>). «모름» 으로 답했거나 선언하지 않은 클래스 · 불량 유형으로
    /// 답했으면 기권이다(답이 아니지만 판정원은 응답했다 — 기록되는 검토 대기). 호출 실패(null)는 실패다(다시 판정할 «판정 못함» 레코드).
    /// 받은 답은 클래스 · 유형 id 를 선언한 철자로 맞춘다.
    /// </summary>
    private VlmAccepted AcceptVlm(InspectionResult? result, EffectiveScenario effective)
    {
        if (result is null) return VlmAccepted.Failed;
        if (result.Abstained)
            return VlmAccepted.Abstained("vlm abstained", NullIfEmpty(result.Findings));
        if (!effective.IsMultiClass) return VlmAccepted.Of(result);
        if (effective.IsClassification)
        {
            // 선별 — 클래스를 선언한 철자로 맞추고 OK/NG 보기를 같은 규칙으로 다시 정한다. 선언 밖 클래스는 답이 아니다.
            if (effective.ClassOf(result) is not { } picked)
            {
                logger.LogWarning(
                    "VLM 이 선언하지 않은 클래스로 답함 — 기권으로 (scenario={ScenarioId}, class={Class})",
                    effective.ScenarioId, result.Class);
                return VlmAccepted.Abstained(
                    "vlm answered an undeclared class", $"선언하지 않은 클래스로 답함: {result.Class}");
            }
            return VlmAccepted.Of(result with { Class = picked, Verdict = effective.VerdictOf(picked), DefectClass = null });
        }
        if (effective.ClassOf(result) is not { } cls)
        {
            logger.LogWarning(
                "VLM 이 선언하지 않은 불량 유형으로 답함 — 기권으로 (scenario={ScenarioId}, defect_class={DefectClass})",
                effective.ScenarioId, result.DefectClass);
            return VlmAccepted.Abstained(
                "vlm answered an undeclared defect class", $"선언하지 않은 불량 유형으로 답함: {result.DefectClass}");
        }
        return VlmAccepted.Of(result with { DefectClass = result.Verdict == Verdict.NG ? cls : null });
    }

    /// <summary>VLM 답을 거른 결과 — 답(<see cref="Answer"/>) · 기권(<see cref="Abstain"/> 사유와 소견) · 실패(둘 다 null).</summary>
    private sealed record VlmAccepted(InspectionResult? Answer, string? Abstain, string? AbstainFindings)
    {
        public static readonly VlmAccepted Failed = new(null, null, null);
        public static VlmAccepted Of(InspectionResult answer) => new(answer, null, null);
        public static VlmAccepted Abstained(string reason, string? findings) => new(null, reason, findings);
    }

    /// <summary>
    /// ML 라벨을 시나리오의 클래스로 거른다 — 선언에 없는 라벨(모델과 시나리오가 다른 클래스를 배움)은 판정에 쓰지 않고
    /// 분류 실패와 같이 다룬다(degrade — VLM 단독).
    /// </summary>
    private MlOutcome AcceptMl(MlOutcome outcome, EffectiveScenario effective)
    {
        if (outcome.Result is not { } c || effective.ClassFor(c.Label) is not null) return outcome;
        logger.LogWarning(
            "ML 이 시나리오에 없는 클래스로 답함 — VLM 단독 진행(degrade) (scenario={ScenarioId}, label={Label})",
            effective.ScenarioId, c.Label);
        return MlOutcome.Failure($"시나리오에 없는 클래스: {c.Label}");
    }

    /// <summary>
    /// 모델이 배우지 않은 클래스가 시나리오에 남아 있으면, VLM 이 그 클래스로 답했거나 답하지 못한 사진에서 모델의 답을 쓰지 않는다 — 모델은 모르는
    /// 클래스의 사진에도 아는 클래스 하나로 자신 있게 답하므로, 그 답과 견주면 엇갈림이 아닌 것이 엇갈림이 된다. VLM 이 아는 클래스로 답했을 때만 둘을 견준다.
    /// 배운 클래스를 모르는 판(<see cref="MlClassification.TaughtClasses"/> 없음)은 그대로 쓴다.
    /// </summary>
    private static MlOutcome StandDownIfUntaught(MlOutcome outcome, InspectionResult? vlm, EffectiveScenario effective)
    {
        if (outcome.Result is not { TaughtClasses: { } taught } ml || effective.Labels.All(l => ModelClasses.Knows(taught, l)))
            return outcome;
        var seen = vlm is null ? null : effective.ClassOf(vlm);
        return seen is not null && ModelClasses.Knows(taught, seen) ? outcome : MlOutcome.StandDown(UntaughtReason, ml.ModelVersion);
    }

    /// <summary>모델이 물러난 사유(장부 · v2 <c>path</c> 의 기권 사유).</summary>
    internal const string UntaughtReason = "class not taught to the model";

    /// <summary>
    /// ② 판정 결정 — 2중체크(둘 다 답했을 때)와 시나리오의 권한 단계로 판정 자세·출처를 정한다.
    /// 권한 단계 읽기 실패는 Advisory(현재 동작)로 폴백한다.
    /// </summary>
    private async Task<(AuthorityStage Stage, AuthorityDecision Decision, DualCheckResult? Dual)> DecideAsync(
        Scenario scenario, EffectiveScenario effective, JudgeEvidence evidence, CancellationToken cancellationToken)
    {
        var result = evidence.Vlm;
        var ml = evidence.Ml?.Result;
        var dual = (result is not null && ml is not null)
            ? DualCheckEvaluator.Evaluate(
                result, effective.ClassOf(result)!, ml, mlOptions.ReviewConfidenceThreshold, calibrator)
            : null;

        AuthorityState? authorityState = null;
        try { authorityState = await authorityStore.ReadAsync(scenario.ScenarioId, cancellationToken); }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "권한 단계 읽기 실패 — Advisory 폴백 (scenario={ScenarioId})", scenario.ScenarioId);
        }
        var stage = AuthorityResolver.Resolve(authorityState);

        // 모델이 주 판정원인 단계라도 모델이 물러난 사진은 VLM 이 맡는다 — 모델이 고장 난 것(판정 불가)과 다르다.
        var judging = stage == AuthorityStage.MlPrimary && evidence.Ml?.StoodDown is not null ? AuthorityStage.Advisory : stage;
        var decision = AuthorityLadder.Evaluate(
            judging, vlmSucceeded: result is not null, mlSucceeded: ml is not null, dual, mayStop: effective.HasDefectClass);
        return (stage, decision, dual);
    }

    /// <summary>
    /// VLM 판정을 호출하되 실패를 삼킨다 — ML 과 대칭. 실패 시 경고 로그 + null 반환(fail-closed 신호).
    /// VLM 은 must-succeed 검출원이나, 예외가 unhandled 500 로 새지 않도록 여기서 잡아 자세 사다리가
    /// 정의된 503(판정 불가)으로 매핑하게 한다(③.5 E2). 시간 한도(<see cref="VlmOptions.TimeoutSeconds"/>)는
    /// provider 설정이 아니라 여기서 건다 — provider 와 무관한 판정 한 건의 총 예산이고, SDK 재시도도 그 안에 든다.
    /// </summary>
    private async Task<InspectionResult?> InspectSafelyAsync(
        ReadOnlyMemory<byte> image, ScenarioContext context, CancellationToken cancellationToken)
    {
        using var limit = vlmOptions.TimeoutSeconds > 0 ? CancellationTokenSource.CreateLinkedTokenSource(cancellationToken) : null;
        limit?.CancelAfter(TimeSpan.FromSeconds(vlmOptions.TimeoutSeconds));
        var started = Stopwatch.GetTimestamp();
        try
        {
            var inspected = await provider.InspectAsync(image, context, limit?.Token ?? cancellationToken);
            health?.Succeeded(Health.JudgeRoles.Vlm, Stopwatch.GetElapsedTime(started));
            return inspected;
        }
        catch (OperationCanceledException) when (limit is { IsCancellationRequested: true } && !cancellationToken.IsCancellationRequested)
        {
            logger.LogWarning(
                "VLM 판정 시간 한도 {TimeoutSeconds}초 초과 — fail-closed(판정 불가) (provider={Provider}, scenario={ScenarioId})",
                vlmOptions.TimeoutSeconds, provider.Name, context.ScenarioId);
            health?.Failed(Health.JudgeRoles.Vlm, $"판정 시간 한도 {vlmOptions.TimeoutSeconds}초 초과");
            return null;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // 호출자가 끊었다(태블릿이 닫힘 · 요청 취소) — VLM 이 못 답한 것이 아니라 요청이 없어진 것이다. 실패로 세지 않고
            // 접는다: 판정 불가 경고 · 연결 상태의 연속 실패 · fail-closed 지표에 오르지 않는다(검출기 경로와 같은 구분).
            throw;
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex,
                "VLM 판정 실패 — fail-closed(판정 불가) (provider={Provider}, scenario={ScenarioId})",
                provider.Name, context.ScenarioId);
            health?.Failed(Health.JudgeRoles.Vlm, ex.Message);
            return null;
        }
    }

    /// <summary>
    /// 계수 메트릭 행을 기록하되 실패를 삼킨다(관측 — degrade-safe). 판정이 없는 행(검출기 불능)은 verdict · 이미지가 없어
    /// 새 id 를 쓴다. 계수는 ML 을 묻지 않으므로 <c>vlm_only</c> 로 남겨 표지를 모르는 읽는 쪽이 ML 비율에 세지 않게 한다.
    /// </summary>
    private async Task WriteCountingMetricSafelyAsync(
        string scenarioId, string timestamp, Verdict? verdict, MetricsCount count, string? origin,
        CancellationToken cancellationToken, string? imageId = null)
    {
        var row = new MetricsRow
        {
            ImageId = imageId ?? $"img_{Guid.NewGuid():N}",
            Timestamp = timestamp,
            Verdict = verdict,
            MlDegraded = false,
            VlmOnly = true,
            Origin = origin,
            Count = count,
        };
        try { await metricsStore.AppendAsync(scenarioId, row, cancellationToken); }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "계수 메트릭 기록 실패 — 관측만 누락 (scenario={ScenarioId})", scenarioId);
        }
    }

    /// <summary>
    /// 계수 결과에서 정답 없이 읽는 신호만 뽑는다. 구성 확인(<c>Items</c> 가 있을 때)이면 어긋난 종류 배열을 싣는다 —
    /// 과잉은 정책이 <c>ignore</c> 면 항목 상태가 이미 ok 라 자연히 빠지고, <c>warn</c> 이면 판정은 막지 않아도 빈도에는 센다.
    /// </summary>
    private static MetricsCount CountMetricOf(CountResult counted) => new()
    {
        Uncertain = counted.Uncertain,
        Missing = counted.Items is null ? null : [.. counted.Items.Where(i => i.Status == ItemStatus.Missing).Select(i => i.Class)],
        Extra = counted.Items is null ? null : [.. counted.Items.Where(i => i.Status == ItemStatus.Extra).Select(i => i.Class)],
    };

    /// <summary>
    /// ML 분류를 호출하되 실패를 삼킨다(degrade) — references 로드와 동일 규율: ML 오류가 판정을
    /// 막지 않는다. 실패 시 경고 로그 + <see cref="MlOutcome.Failed"/> 반환(비활성과 구분).
    /// </summary>
    private async Task<MlOutcome> ClassifySafelyAsync(
        ReadOnlyMemory<byte> image, string scenarioId, CancellationToken cancellationToken)
    {
        var started = Stopwatch.GetTimestamp();
        try
        {
            var c = await classifier.ClassifyAsync(image, scenarioId, cancellationToken);
            health?.Succeeded(Health.JudgeRoles.Ml, Stopwatch.GetElapsedTime(started));
            return MlOutcome.Success(c);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw; // 호출자가 끊었다 — ML 이 못 답한 것이 아니다(VLM · 검출기 · 기억 경로와 같은 구분)
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex,
                "ML 분류 실패 — 2중체크 없이 VLM 단독 진행(degrade) (provider={Provider}, scenario={ScenarioId})",
                classifier.Name, scenarioId);
            health?.Failed(Health.JudgeRoles.Ml, ex.Message);
            return MlOutcome.Failure(ex.Message);
        }
    }

    /// <summary>
    /// fail-closed 메트릭 행을 기록하되 실패를 삼킨다(관측 — degrade-safe). verdict 없는 행이라
    /// <c>posture="fail_closed"</c>·verdict/vlm_confidence=null. ML 을 묻지 않았으면 vlm_only.
    /// </summary>
    private async Task WriteFailClosedMetricSafelyAsync(
        string scenarioId, string imageId, MlClassification? ml, string timestamp, bool vlmOnly, string? match, string? origin,
        CancellationToken cancellationToken, double? mlNgScore = null, JudgeTimings? timings = null)
    {
        var row = new MetricsRow
        {
            VlmMs = timings?.VlmMs, MlMs = timings?.MlMs, MemoryMs = timings?.MemoryMs,
            ImageId = imageId, // 남은 레코드의 id — 나중에 판정된 행과 이어져 한 캡처를 두 번 세지 않는다
            Timestamp = timestamp,
            Verdict = null,
            VlmConfidence = null,
            MlLabel = ml?.Label,
            MlConfidence = ml?.Confidence,
            MlNgScore = mlNgScore,
            MlModel = MlModelOf(ml),
            MlVersion = ml?.ModelVersion,
            Posture = MetricsRow.PostureFailClosed,
            MlDegraded = false,
            VlmOnly = vlmOnly,
            Match = match,
            Origin = origin,
        };
        try
        {
            await metricsStore.AppendAsync(scenarioId, row, cancellationToken);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex,
                "fail-closed 메트릭 기록 실패 — 관측만 누락 (scenario={ScenarioId})", scenarioId);
        }
    }

    /// <summary>
    /// B3 메트릭 row 를 기록하되 실패를 삼킨다(degrade) — 영속화(must-succeed)와 달리 메트릭은 관측이라
    /// 쓰기 실패가 판정·응답(이미 확정·영속됨)을 막지 않는다. 실패 시 경고 로그만 남긴다.
    /// <para>
    /// row 는 <paramref name="outcome"/> 에서 구성한다: 분류 성공(<c>outcome.Result</c>)이면 dual 의
    /// ml/agreement/review 를 채우고, degrade(<c>outcome.Failed</c>)면 ml_* 를 null·<c>ml_degraded=true</c>.
    /// ML 을 묻지 않은 판정(<paramref name="vlmOnly"/>)은 outcome · dual 이 null 이라 ml_* 가 비고 vlm_only 로 남는다.
    /// </para>
    /// <para>
    /// Shadow 단계(<c>SurfaceMl=false</c>)에서는 응답에서 <c>dual?.MlLabel</c>·<c>Agreement</c>·
    /// <c>RequiresReview</c> 가 생략되지만, 메트릭에는 그대로 기록된다 — 침묵 플라이휠 데이터 수집.
    /// </para>
    /// </summary>
    private async Task WriteMetricsSafelyAsync(
        string scenarioId, string imageId, string timestamp,
        Verdict verdict, double confidence, MlOutcome? outcome, DualCheckResult? dual,
        string? posture, bool vlmOnly, string? match, bool contested, string? origin, CancellationToken cancellationToken,
        string? decidedClass = null, double? mlNgScore = null, JudgeTimings? timings = null, string? groupId = null,
        bool mlJudged = false, string? vlmLabel = null, double? vlmConfidence = null)
    {
        var degraded = outcome?.Failed ?? false;
        var row = new MetricsRow
        {
            VlmMs = timings?.VlmMs, MlMs = timings?.MlMs, MemoryMs = timings?.MemoryMs,
            ImageId = imageId,
            GroupId = groupId,
            Timestamp = timestamp,
            Verdict = verdict,
            MlJudged = mlJudged,
            VlmLabel = mlJudged ? vlmLabel : null,
            VlmConfidence = mlJudged ? vlmConfidence : confidence,
            MlLabel = dual?.MlLabel,
            MlConfidence = dual?.MlConfidence,
            MlNgScore = mlNgScore,
            MlModel = MlModelOf(outcome?.Result),
            MlVersion = outcome?.Result?.ModelVersion,
            Agreement = dual?.Agreement,
            RequiresReview = dual?.RequiresReview,
            MlDegraded = degraded,
            MlUntaught = outcome?.StoodDown is not null,
            Posture = posture, // review_block 관측(B3) — null 이면 생략, 집계는 비-fail_closed 로 카운트
            VlmOnly = vlmOnly,
            Match = match,
            Contested = contested,
            Origin = origin,
            Class = decidedClass,
        };
        try { await metricsStore.AppendAsync(scenarioId, row, cancellationToken); }
        catch (Exception ex)
        {
            logger.LogWarning(ex,
                "메트릭 기록 실패 — 관측만 누락 (scenario={ScenarioId}, image={ImageId})", scenarioId, imageId);
        }
    }

    /// <summary>
    /// 메트릭 행에 남길 ML 모델 신원 — 서빙 쪽이 보고한 파일 해시(실제로 답한 모델), 없으면 엔진 레지스트리의 판. 둘 다 없으면(mock · 신원을
    /// 보고하지 않는 서버 · degrade) null — 격상 신호는 신원이 없는 행만 있는 창을 창 전체로 읽는다.
    /// </summary>
    private static string? MlModelOf(MlClassification? ml) =>
        ml is null ? null : (ml.ModelSha256 ?? ml.ModelVersion);

    /// <summary>대조 단의 답(메트릭용) — 시나리오에 대조 단이 없으면 null, 읽은 코드가 없으면 기권.</summary>
    private static string? MatchOf(EffectiveScenario effective, InspectionContext? context) =>
        effective.Tiers.Contains(ScenarioVocabulary.MatchTier)
            ? MatchJudge.Answer(context) ?? Services.Metrics.MetricsAggregator.MatchAbstained
            : null;

    /// <summary>
    /// A1 자동격하: ML 영향 단계(co-primary/ml-primary)에서 N건마다 재집계 → 열화 시 안전쪽 1단계 하향. 재집계는 격상 신호와 같은
    /// 근거 창(<see cref="MetricsWindow.EvidenceDays"/>)을 읽는다 — 그날 라벨이 없어도 창 안에 쌓인 증거로 격하한다.
    /// degrade-safe — 실패는 관측만 누락, 판정·응답 무차단. 격상은 사람(PIN)이라 여기서 안 함.
    /// </summary>
    private async Task CheckAutoDemoteSafelyAsync(
        EffectiveScenario effective, AuthorityStage stage, string timestamp, CancellationToken cancellationToken)
    {
        var scenarioId = effective.ScenarioId;
        try
        {
            var dateBucket = StoragePaths.DateBucketOf(timestamp);
            var rows = await metricsStore.ReadAsync(scenarioId, dateBucket, cancellationToken);
            if (!ShouldCheckAutoDemote(rows.Count, authorityOptions.AutoDemoteCheckEvery))
                return;

            var days = MetricsWindow.EvidenceDays(authorityOptions);
            var since = AutoDemoteEvaluator.LastPromotedAt(await authorityStore.ReadAsync(scenarioId, cancellationToken));
            var summary = await MetricsWindow.SummarizeAsync(
                scenarioId, dateBucket, days, metricsStore, labelStore, scenarioStore, authorityOptions, cancellationToken,
                rows => AutoDemoteEvaluator.WindowRows(rows, since));
            if (AutoDemoteEvaluator.Evaluate(stage, summary, authorityOptions) is { } target)
            {
                await authorityStore.SetStageAsync(
                    scenarioId, target, "system", "demote-auto",
                    AutoDemoteEvaluator.Reason(summary, authorityOptions, days, since), cancellationToken, onlyFrom: stage);
                logger.LogWarning(
                    "자동격하 — ML 열화 감지 (scenario={ScenarioId}, {From}→{To})", scenarioId, stage, target);
            }
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "자동격하 체크 실패 — 관측만 누락 (scenario={ScenarioId})", scenarioId);
        }
    }

    /// <summary>자동격하 안전체크를 이번 inspect 에서 수행할지(암종화 — N건마다 1회). 0건/비배수는 skip.</summary>
    public static bool ShouldCheckAutoDemote(int todayRowCount, int checkEvery) =>
        todayRowCount > 0 && checkEvery > 0 && todayRowCount % checkEvery == 0;

    private static string SourceName(AuthorityDecision decision) =>
        decision.VerdictSource == VerdictSource.Ml ? "ml" : "vlm";

    private static string? NullIfEmpty(string? value) => string.IsNullOrEmpty(value) ? null : value;

    /// <summary>
    /// 판정원 실행 결과 — VLM(null=답 없음) · ML(null=비활성) · 기억(null=비활성) · 이 판정을 낸 교사 판. VLM 이 답하지 않았을 때
    /// <see cref="VlmAbstain"/> 가 있으면 기권(판정원은 응답했다), 없으면 실패다.
    /// </summary>
    private sealed record JudgeEvidence(
        InspectionResult? Vlm, MlOutcome? Ml, MemoryOutcome? Memory, string TeacherEdition,
        string? VlmAbstain = null, string? VlmAbstainFindings = null, JudgeTimings? Timings = null);
}

/// <summary>판정할 캡처 한 장 — 업로드 검증을 통과한 바이트와 그 출처.</summary>
/// <param name="Image">원본 바이트(영속화·ML 은 이것을, VLM 은 레버에 따라 다운스케일 사본을 쓴다).</param>
/// <param name="ContentType">검증된 형식(<c>image/jpeg</c>·<c>image/png</c>) — 저장 확장자를 정한다.</param>
/// <param name="DeviceId">촬영 장치 식별자(선택).</param>
/// <param name="DeviceLabel">촬영 장치 표시 이름(선택).</param>
/// <param name="Context">요청 맥락 — 오투입 확인의 기대 품번 · 읽은 코드(선택).</param>
/// <param name="CapturedAt">장치가 캡처한 시각, 정규화된 UTC ISO 8601(선택 — <see cref="CaptureTime"/>).</param>
/// <param name="Origin">캡처 출처 — 시험 데이터셋 주입이면(선택, 없으면 현장 촬영 — <see cref="CaptureOrigin"/>).</param>
/// <param name="GroupId">같은 물건을 찍은 사진들의 묶음 열쇠(선택) — 시험지를 묶음 단위로 뗀다.</param>
public sealed record InspectionCapture(
    ReadOnlyMemory<byte> Image, string ContentType, string? DeviceId, string? DeviceLabel,
    InspectionContext? Context = null, string? CapturedAt = null, CaptureOrigin? Origin = null, string? GroupId = null)
{
    /// <summary>서버가 이 캡처를 받은 시각(UTC) — 레코드의 <c>timestamp</c>.</summary>
    public DateTime ReceivedAt { get; init; } = DateTime.UtcNow;
}

/// <summary>판정 파이프라인의 결과 — 호출부(HTTP·다른 진입점)가 자기 표현으로 옮긴다.</summary>
public abstract record InspectionOutcome
{
    private InspectionOutcome() { }

    /// <summary>판정·기록 완료.</summary>
    /// <param name="Response">v1 응답(OK/NG 보기).</param>
    /// <param name="V2">결과 v2.</param>
    public sealed record Completed(InspectResponse Response, InspectResultV2 V2) : InspectionOutcome;

    /// <summary>
    /// 자동 판정 불가(fail-closed) — 사진과 요청이 «판정 못함» 레코드(<see cref="StoredResult.Unjudged"/>)로 남아 판정을 기다린다.
    /// <paramref name="V2"/> 의 <c>decision_id</c> 가 그 레코드 id 다.
    /// </summary>
    public sealed record Unavailable(DetectionUnavailableResponse Response, InspectResultV2 V2) : InspectionOutcome;

    /// <summary>
    /// 판정원이 기권했다 — 판정은 없고 레코드가 남아 사람 확인을 기다린다. v1 은 판정이 없어 503(<paramref name="Response"/>,
    /// 레코드 id 포함), v2 는 200(<paramref name="V2"/>, <c>abstained</c>).
    /// </summary>
    public sealed record Abstained(DetectionUnavailableResponse Response, InspectResultV2 V2) : InspectionOutcome;

    /// <summary>판정은 났으나 레코드 저장 실패 — 판정을 돌려주지 않는다(must-succeed).</summary>
    public sealed record RecordFailed : InspectionOutcome;
}
