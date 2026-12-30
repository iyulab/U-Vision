using UVision.Api.Models;
using UVision.Api.Services.Scenarios;
using UVision.Api.Storage;

namespace UVision.Api.Services.Inspection;

/// <summary>
/// 판정하지 못하고 사진만 남은 캡처(<see cref="StoredResult.Unjudged"/>)를 찾고, 판정원이 돌아온 뒤 그 레코드에 판정을 채운다.
/// 새 레코드를 만들지 않고 원 판정을 바꾸지도 않는다 — 미뤄진 첫 판정을 지금 하는 것이라, 장부 · 메트릭 · 판정 사건도 여느 판정처럼 한 번 남는다.
/// </summary>
public sealed class HeldCaptures(InspectionPipeline pipeline, IInspectionStore inspections, ILabelStore labels)
{
    /// <summary>한 번에 싣는 항목 수 — 전체 수는 따로 알린다.</summary>
    internal const int MaxListed = 500;

    // 같은 레코드를 두 요청이 함께 판정하지 않게 줄을 세운다(두 번째는 이미 채워진 레코드를 받는다). 프로세스 안 전제.
    private readonly SemaphoreSlim[] _gates = [.. Enumerable.Range(0, 64).Select(_ => new SemaphoreSlim(1, 1))];

    /// <summary>기다리는 캡처를 먼저 받은 것부터 — 사람이 이미 정한 것(라벨)은 뺀다.</summary>
    public async Task<UnjudgedCaptures> ListAsync(IEnumerable<string> scenarioIds, CancellationToken cancellationToken)
    {
        var waiting = new List<(string Date, StoredResult Result)>();
        foreach (var scenarioId in scenarioIds)
            foreach (var item in await inspections.ListUnjudgedAsync(scenarioId, cancellationToken))
                if ((await labels.ReadAsync(scenarioId, item.Date, item.Result.ImageId, cancellationToken))?.OperativeLabel is null)
                    waiting.Add(item);
        return new UnjudgedCaptures
        {
            Total = waiting.Count,
            Items = [.. waiting.OrderBy(w => w.Result.Timestamp, StringComparer.Ordinal).Take(MaxListed).Select(w => new UnjudgedCapture
            {
                ScenarioId = w.Result.ScenarioId, Date = w.Date, ImageId = w.Result.ImageId, Reason = w.Result.Unjudged!,
                TakenAt = w.Result.CapturedAt ?? w.Result.Timestamp,
            })],
        };
    }

    /// <summary>
    /// 레코드 하나를 지금의 시나리오로 판정한다. 이미 판정된 레코드면 판정원을 부르지 않고 그 결과를, 레코드나 사진이 없으면 null.
    /// </summary>
    /// <exception cref="ArgumentException">date · image_id 형식 위반.</exception>
    /// <exception cref="HeldCaptureMismatchException">그 사이 시나리오가 바뀌어 이 사진으로는 판정할 수 없다.</exception>
    public async Task<InspectionOutcome?> JudgeAsync(
        Scenario scenario, string date, string imageId, CancellationToken cancellationToken)
    {
        var gate = _gates[(uint)StringComparer.OrdinalIgnoreCase.GetHashCode(scenario.ScenarioId + "/" + imageId) % (uint)_gates.Length];
        await gate.WaitAsync(cancellationToken);
        try
        {
            var record = await inspections.ReadResultAsync(scenario.ScenarioId, date, imageId, cancellationToken);
            if (record is null)
                return null;
            if (record.Unjudged is null)
                return OutcomeOf(record, EffectiveScenario.Resolve(scenario, mlEnabled: false).IsClassification);
            if (!ScenarioTypes.Of(scenario.Type).TakesPhotos)
                throw new HeldCaptureMismatchException("이 시나리오는 이제 사진을 판정하지 않는다");
            if (ScenarioTypes.Of(scenario.Type).NeedsExpectedPart && string.IsNullOrWhiteSpace(record.ExpectedPart))
                throw new HeldCaptureMismatchException("이 시나리오는 이제 기대 품번이 필요한데 이 사진에는 없다");
            if (await inspections.ReadImageAsync(scenario.ScenarioId, date, imageId, cancellationToken) is not { } image)
                return null;

            var context = record.ExpectedPart is null && record.ObservedCode is null
                ? null
                : new InspectionContext { ExpectedPart = record.ExpectedPart, ObservedCode = record.ObservedCode };
            var origin = record.Origin is null ? null : new CaptureOrigin { Kind = record.Origin, Ref = record.OriginRef };
            return await pipeline.RunAsync(
                scenario,
                new InspectionCapture(
                    image.Data, image.ContentType, record.DeviceId, record.DeviceLabel, context, record.CapturedAt, origin, record.GroupId),
                cancellationToken, record);
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>이미 판정된 레코드의 결과 — 라우터 경로 · 확정자는 레코드에 없어 싣지 않는다(장부에 있다).</summary>
    private static InspectionOutcome OutcomeOf(StoredResult r, bool classification)
    {
        var abstained = r.Abstained == true;
        var v2 = new InspectResultV2
        {
            DecisionId = r.ImageId,
            ScenarioId = r.ScenarioId,
            Timestamp = r.Timestamp,
            Class = abstained ? null : r.Class ?? r.Verdict.ToString(),
            Alert = r.Alert,
            Verdict = abstained || classification ? r.Verdict : null,
            Confidence = abstained ? null : r.Confidence,
            Findings = string.IsNullOrEmpty(r.Findings) ? null : r.Findings,
            RequiresReview = r.RequiresReview,
            Ml = r.Ml,
            Agreement = r.Agreement,
            Posture = r.Posture,
            Count = r.Count,
            Abstained = r.Abstained,
            Reason = abstained ? InspectionPipeline.AbstainedReason : null,
            DeviceId = string.IsNullOrEmpty(r.DeviceId) ? null : r.DeviceId,
            DeviceLabel = string.IsNullOrEmpty(r.DeviceLabel) ? null : r.DeviceLabel,
            CapturedAt = r.CapturedAt,
            Origin = r.Origin,
            OriginRef = r.OriginRef,
            GroupId = r.GroupId,
            UnlistedAnomaly = r.UnlistedAnomaly,
            Vlm = r.Vlm,
            Unanswered = r.Unanswered,
            JudgedAt = r.JudgedAt,
        };
        if (abstained)
            return new InspectionOutcome.Abstained(
                new DetectionUnavailableResponse { Reason = InspectionPipeline.AbstainedReason, MlHint = r.Ml, ImageId = r.ImageId }, v2);
        return new InspectionOutcome.Completed(
            new InspectResponse
            {
                Verdict = r.Verdict, Findings = r.Findings, Confidence = r.Confidence, Timestamp = r.Timestamp, ImageId = r.ImageId,
                Ml = r.Ml, Agreement = r.Agreement, RequiresReview = r.RequiresReview, Posture = r.Posture,
            },
            v2);
    }
}

/// <summary>남겨 둔 사진과 지금의 시나리오가 맞지 않아 판정할 수 없다 — 사람이 보고 정해야 한다.</summary>
public sealed class HeldCaptureMismatchException(string message) : Exception(message);
