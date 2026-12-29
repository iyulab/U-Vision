using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Label;
using UVision.Api.Services.Questions;
using UVision.Api.Services.Scenarios;
using UVision.Api.Services.Training;
using UVision.Api.Storage;

namespace UVision.Api.Endpoints;

/// <summary>
/// 사람 라벨 엔드포인트 — 검사 결과에 사후 라벨(시나리오의 클래스)을 붙인다(선택적 ground-truth 수집).
/// <para>
/// <b>무인증</b>: 라벨은 시나리오·기준이미지 같은 관리 설정이 아니라 inspect 와 같은 운영 데이터다.
/// 라벨 쓰기/삭제는 불변 VLM 레코드(<c>{image_id}.json</c>)를 건드리지 않는다 — 사이드카만 쓴다.
/// </para>
/// </summary>
public static class LabelEndpoints
{
    public static void MapLabelEndpoints(this RouteGroupBuilder group)
    {
        group.MapPut("/results/label", PutLabelAsync)
            .WithName("PutLabel")
            .Produces<LabelSaved>()
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);
        group.MapDelete("/results/label", DeleteLabelAsync)
            .WithName("DeleteLabel")
            .Produces(200)
            .ProducesProblem(400)
            .ProducesProblem(409);
        group.MapGet("/results/labels", ListLabelsAsync)
            .WithName("ListLabels")
            .Produces<IReadOnlyList<StoredLabel>>()
            .ProducesProblem(400);
        group.MapGet("/results/audit-sample", AuditSampleAsync)
            .WithName("GetAuditSample")
            .Produces<IReadOnlyList<string>>()
            .ProducesProblem(400);
        group.MapPost("/results/audit", PostAuditAsync)
            .WithName("PostAudit")
            .Produces<AuditResponse>()
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(409);
    }

    /// <summary>
    /// 이 시나리오가 받는 라벨. 형식 위반 id 는 여기서 거르지 않는다 — 저장소가 같은 위반을 400 으로 돌려준다.
    /// </summary>
    private static async Task<IReadOnlyList<string>> AllowedLabelsAsync(
        string scenarioId, IScenarioStore scenarioStore, CancellationToken cancellationToken)
    {
        Scenario? scenario = null;
        try { scenario = await scenarioStore.GetAsync(scenarioId, cancellationToken); }
        catch (ArgumentException) { }
        return scenario is null ? LabelSet.Default : EffectiveScenario.Resolve(scenario, mlEnabled: false).Labels;
    }

    /// <summary>판정 레코드가 없으면 404, 형식이 틀린 id 면 400, 있으면 null.</summary>
    private static async Task<IResult?> RecordMissingAsync(
        IInspectionStore inspections, string scenarioId, string date, string imageId, CancellationToken cancellationToken)
    {
        try
        {
            return await inspections.ReadResultAsync(scenarioId, date, imageId, cancellationToken) is null
                ? Results.Problem(statusCode: 404, detail: $"판정 레코드 없음: {scenarioId}/{date}/{imageId}")
                : null;
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id/date/image_id");
        }
    }

    /// <summary>보고 있던 라벨이 그 사이 바뀌었다 — 지금 라벨을 돌려줘 사람이 보고 정하게 한다.</summary>
    private static IResult Changed(LabelChangedException e) =>
        Results.Problem(statusCode: 409,
            detail: $"그 사이 라벨이 바뀌었습니다 — 지금 라벨: {e.CurrentLabel ?? "없음"}",
            extensions: new Dictionary<string, object?> { ["current_label"] = e.CurrentLabel ?? "", ["changed_at"] = e.ChangedAt });

    private static async Task<IResult> PutLabelAsync(
        LabelInput input, ILabelStore labelStore, IScenarioStore scenarioStore, IInspectionStore inspections,
        QuestionsOptions questions, CancellationToken cancellationToken)
    {
        if (await PhotoSurface.RejectMonitoringAsync(scenarioStore, input.ScenarioId, "사람 라벨", cancellationToken) is { } monitoring)
            return monitoring;
        // 문제 큐의 답은 문제 답 엔드포인트로 온다 — 여기서 받는 통로는 운영 화면 · 결과 조회뿐.
        if (input.Via is not (null or LabelVia.Operator or LabelVia.Results))
            return Results.Problem(statusCode: 400, detail: $"허용되지 않은 라벨 통로: '{input.Via}' (operator · results)");
        if (!LabelSet.IsValid(input.Label, await AllowedLabelsAsync(input.ScenarioId, scenarioStore, cancellationToken)))
            return Results.Problem(statusCode: 400, detail: $"허용되지 않은 라벨: '{input.Label}'");
        // 라벨은 판정 레코드에 매인 사실이다 — 없는 레코드(오타 난 image_id · 삭제된 시나리오)에 «성공» 하며 사이드카를 남기지 않는다.
        if (await RecordMissingAsync(inspections, input.ScenarioId, input.Date, input.ImageId, cancellationToken) is { } missing)
            return missing;

        try
        {
            // 시험 몫의 묶음에 온 답은 어느 통로로 왔든 시험지다 — 같은 물건의 사진이 학습과 시험에 갈리지 않는다. 묶음 열쇠가 없는 사진은 지금처럼 학습에 쓴다.
            var group = (await inspections.ReadResultAsync(input.ScenarioId, input.Date, input.ImageId, cancellationToken))?.GroupId;
            var exam = group is not null && ExamPhotos.Holds(input.ScenarioId, group, questions.ExamShare);
            // 운영 화면 즉시 보정은 작업자가 알아챈 것만 고치는 선택 편향이라 학습용 흐름 — 측정이 읽지 않는다.
            var saved = await labelStore.AppendLabelAsync(
                input.ScenarioId, input.Date, input.ImageId, input.Label, input.By ?? "", cancellationToken,
                stream: input.Via == LabelVia.Operator ? LabelStream.Learn : null, via: input.Via, seen: input.SeenLabel,
                exam: exam, sawPrediction: input.SawPrediction);
            return Results.Ok(new LabelSaved { Exam = saved.IsExam });
        }
        catch (LabelChangedException e) { return Changed(e); }
        catch (ArgumentException) // 형식 위반 scenario_id/date/image_id → 400
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id/date/image_id");
        }
    }

    private static async Task<IResult> DeleteLabelAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        [FromQuery(Name = "date")] string date,
        [FromQuery(Name = "image_id")] string imageId,
        ILabelStore labelStore,
        CancellationToken cancellationToken,
        [FromQuery(Name = "by")] string? by = null,
        [FromQuery(Name = "seen_label")] string? seenLabel = null)
    {
        try
        {
            // 라벨을 거둔다 — 사이드카는 남고 거둔 사실이 이력에 더해진다(앞선 라벨 · 감사 · 오라클 소견 보존).
            await labelStore.RetractAsync(scenarioId, date, imageId, by ?? "", cancellationToken, seenLabel);
        }
        catch (LabelChangedException e) { return Changed(e); }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id/date/image_id");
        }
        return Results.Ok();
    }

    private static async Task<IResult> ListLabelsAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        [FromQuery(Name = "date")] string date,
        ILabelStore labelStore,
        CancellationToken cancellationToken)
    {
        try
        {
            var labels = await labelStore.ListAsync(scenarioId, date, cancellationToken);
            return Results.Ok(labels);
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id 또는 date");
        }
    }

    private static async Task<IResult> AuditSampleAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        [FromQuery(Name = "date")] string date,
        ILabelStore labelStore,
        IOptions<LabelAuditOptions> options,
        CancellationToken cancellationToken)
    {
        try
        {
            var labels = await labelStore.ListAsync(scenarioId, date, cancellationToken);
            // 미감사(unaudited)만 표본 후보 — 결정론 해시 샘플링. 블라인드: image_id 만 반환.
            // 데이터셋 정답(주입 도구가 심은 라벨)은 사람 라벨이 아니라 감사하지 않는다. 학습용 출제의 라벨도 감사 표본에서 뺀다
            // — 일관성 지표가 측정용 라벨만 읽으므로(어려운 사례가 농축된 표본이라 일관성이 치우친다) 표본 예산을 거기에 쓴다.
            // 효력 있는 라벨만 — 거둔 라벨 · 오라클 소견만 있는 사이드카는 견줄 운영 라벨이 없어 감사를 제출할 수 없다.
            var sample = labels
                .Where(l => l.OperativeLabel is not null)
                .Where(l => (l.Audit?.Status ?? LabelAuditStatus.Unaudited) == LabelAuditStatus.Unaudited)
                .Where(l => !l.IsDatasetLabel)
                .Where(l => !l.IsLearnStream)
                .Where(l => LabelAuditEvaluator.IsSampled(l.ImageId, options.Value.SampleRatePercent))
                .Select(l => l.ImageId)
                .ToArray();
            return Results.Ok(sample);
        }
        catch (ArgumentException)
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id 또는 date");
        }
    }

    private static async Task<IResult> PostAuditAsync(
        AuditInput input, ILabelStore labelStore, IScenarioStore scenarioStore, IInspectionStore inspections, CancellationToken cancellationToken)
    {
        if (await PhotoSurface.RejectMonitoringAsync(scenarioStore, input.ScenarioId, "사람 라벨 감사", cancellationToken) is { } monitoring)
            return monitoring;
        if (!LabelSet.IsValid(input.Label, await AllowedLabelsAsync(input.ScenarioId, scenarioStore, cancellationToken)))
            return Results.Problem(statusCode: 400, detail: $"허용되지 않은 라벨: '{input.Label}'");
        // 라벨은 판정 레코드에 매인 사실이다 — 없는 레코드(오타 난 image_id · 삭제된 시나리오)에 «성공» 하며 사이드카를 남기지 않는다.
        if (await RecordMissingAsync(inspections, input.ScenarioId, input.Date, input.ImageId, cancellationToken) is { } missing)
            return missing;
        try
        {
            var outcome = await labelStore.AppendAuditAsync(
                input.ScenarioId, input.Date, input.ImageId, input.Label, input.By ?? "", cancellationToken);
            return Results.Ok(new AuditResponse { Status = outcome.Status, PriorLabel = outcome.PriorLabel });
        }
        catch (ArgumentException) // 형식 위반 → 400
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id/date/image_id");
        }
        catch (InvalidOperationException) // 미라벨 이미지 감사 시도 → 400
        {
            return Results.Problem(statusCode: 400, detail: "감사 대상 라벨이 없습니다.");
        }
    }
}
