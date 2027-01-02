using System.Globalization;
using Microsoft.AspNetCore.Mvc;
using UVision.Api.Configuration;
using UVision.Api.Auth;
using UVision.Api.Models;
using UVision.Api.Services.Scenarios;
using UVision.Api.Services.Counting;
using UVision.Api.Services.Health;
using UVision.Api.Services.Inspection;
using UVision.Api.Services.Memory;
using UVision.Api.Services.Ml;
using UVision.Api.Services.Training;
using UVision.Api.Services.Vlm;
using UVision.Api.Storage;

namespace UVision.Api.Endpoints;

/// <summary>
/// 검사 엔드포인트 — 업로드를 검증해 <see cref="InspectionPipeline"/> 에 넘기고 결과를 HTTP 로 옮긴다.
///
/// 시나리오는 <see cref="IScenarioStore"/>(파일시스템)에서 조회한다 — S-A 에서 하드코딩 <c>demo</c>
/// 카탈로그를 대체. <c>/api/inspect</c> 의 wire 계약(요청/응답 스키마)은 불변 — 영속화 부수효과를 더할 뿐.
/// </summary>
public static class InspectEndpoints
{
    public static void MapInspectEndpoints(this RouteGroupBuilder group)
    {
        group.MapGet("/health", (
                IVlmProvider provider, IMlClassifier classifier, IImageEmbedder embedder, IObjectDetector detector, IModelTrainer trainer,
                DataVolumeReader volume, JudgeHealthTracker health) =>
            {
                // 모의 구현으로 도는 판정원 — 키 없이 뜨는 기본 설정이 실제 검사처럼 보이지 않게 화면이 읽는다.
                string[] simulated =
                [
                    .. new (string Role, string Name)[]
                    {
                        ("vlm", provider.Name), ("ml", classifier.Name), ("memory", embedder.Name),
                        ("detector", detector.Name), ("training", trainer.Name),
                    }.Where(j => j.Name == "mock").Select(j => j.Role),
                ];
                JudgeCallStatus[] calls =
                [
                    .. new[] { JudgeRoles.Vlm, JudgeRoles.Ml }
                        .Select(role => (Role: role, Last: health.Read(role)))
                        .Where(j => j.Last.LastSuccessAt is not null || j.Last.LastErrorAt is not null)
                        .Select(j => new JudgeCallStatus
                        {
                            Role = j.Role, LastSuccessAt = j.Last.LastSuccessAt, LastErrorAt = j.Last.LastErrorAt,
                            ConsecutiveFailures = j.Last.ConsecutiveFailures, LastDurationMs = j.Last.LastDurationMs,
                            ReachableAt = j.Last.ReachableAt,
                        }),
                ];
                return Results.Ok(new HealthResponse
                {
                    Status = "ok", Provider = provider.Name, Version = EngineVersion.Current, DataVolume = volume.Read(),
                    Simulated = simulated.Length > 0 ? simulated : null,
                    JudgeCalls = calls.Length > 0 ? calls : null,
                });
            })
            .WithName("GetHealth")
            .Produces<HealthResponse>();

        group.MapGet("/judge-outages", ([FromQuery(Name = "from")] string from, [FromQuery(Name = "to")] string to, JudgeOutageLog outages) =>
                TryInstant(from, out var start) && TryInstant(to, out var end) && end > start
                    ? Results.Ok(outages.Between(start, end))
                    : Results.Problem(statusCode: 400, detail: "from · to 는 시간대가 붙은 ISO-8601 시각이고 from < to 다"))
            .WithName("ListJudgeOutages")
            .Produces<IReadOnlyList<JudgeOutage>>()
            .ProducesProblem(400);

        group.MapPost("/inspect", InspectAsync)
            .DisableAntiforgery() // multipart/form-data — API 는 antiforgery 토큰 미사용
            .WithName("Inspect")
            .Produces<InspectResponse>()
            .Produces<DetectionUnavailableResponse>(503)
            .ProducesUploadProblems()
            .ProducesProblem(404)
            .ProducesProblem(422) // Idempotency-Key 가 이미 다른 요청에 쓰였다
            .ProducesProblem(500);

        // 결과 v2 — 같은 요청, 시나리오 클래스 · 확정자 · 라우터 경로를 담은 응답. v1 은 그대로 둔다.
        group.MapPost("/v2/inspect", InspectV2Async)
            .DisableAntiforgery()
            .WithName("InspectV2")
            .Produces<InspectResultV2>()
            .Produces<InspectResultV2>(503)
            .ProducesUploadProblems()
            .ProducesProblem(404)
            .ProducesProblem(422) // Idempotency-Key 가 이미 다른 요청에 쓰였다
            .ProducesProblem(500);

        group.MapGet("/results", ListResultsAsync)
            .WithName("ListResults")
            .Produces<IReadOnlyList<StoredResult>>()
            .ProducesProblem(400);  // limit 를 주면 최신 먼저 한 쪽만, 더 있으면 응답 헤더 X-Next-Cursor(다음 호출의 cursor)
        group.MapGet("/results/dates", ListResultDatesAsync)
            .WithName("ListResultDates")
            .Produces<IReadOnlyList<string>>()
            .ProducesProblem(400);
        group.MapGet("/results/summary", GetResultsSummaryAsync)
            .WithName("GetResultsSummary")
            .Produces<ResultsSummary>()
            .ProducesProblem(400);
        group.MapGet("/results/anomaly-map", GetAnomalyMapAsync)
            .WithName("GetResultAnomalyMap")
            .Produces<AnomalyMap>()
            .ProducesProblem(400)
            .ProducesProblem(404);
        // 판정 근거 — 저장된 판정 한 건을 누가 · 어떤 경로로 냈는지(레코드 + 결정 장부). 읽기 전용, 판정원을 다시 부르지 않는다.
        group.MapGet("/results/decision", GetDecisionEvidenceAsync)
            .WithName("GetResultDecision")
            .Produces<DecisionEvidence>()
            .ProducesProblem(400)
            .ProducesProblem(404);
        // 판정원별 답 — 그 날 판정마다 각 판정원이 낸 클래스 · 수치(결과 표의 판정원별 열). 결정 장부 한 파일만 읽는다.
        group.MapGet("/results/sources", GetJudgeSourcesAsync)
            .WithName("GetResultSources")
            .Produces<IReadOnlyList<JudgeSources>>()
            .ProducesProblem(400);
        // 상위 단 재판정 — 저장된 판정에 고른 판정원(다시 · 더 센 2차 의견)을 지금 물어 원 판정과 나란히. 판정을 바꾸지 않는다.
        // 비용이 나가고 클라우드 송출이 걸릴 수 있어 관리자 PIN 이 필요하다.
        group.MapPost("/results/rejudge", RejudgeAsync)
            .RequireAdminPin()
            .WithName("RejudgeResult")
            .Produces<RejudgeResponse>()
            .ProducesProblem(400)
            .ProducesProblem(404);
        // 판정 못함 — 판정원을 부르지 못해 사진만 남은 캡처. 목록을 읽고 하나씩 판정한다. 미뤄 둔 그 검사를 마저 하는 것이라 /inspect 처럼 PIN 이 없다.
        group.MapGet("/results/unjudged", ListUnjudgedAsync)
            .WithName("ListUnjudgedResults")
            .Produces<UnjudgedCaptures>()
            .ProducesProblem(400);
        group.MapPost("/results/judge", JudgeHeldAsync)
            .WithName("JudgeHeldResult")
            .Produces<InspectResultV2>()
            .Produces<InspectResultV2>(503)
            .ProducesProblem(400)
            .ProducesProblem(404)
            .ProducesProblem(500);
        group.MapGet("/results/image", ServeResultImageAsync)
            .WithName("GetResultImage")
            .Produces(200, typeof(Stream), "image/jpeg", "image/png")
            .ProducesProblem(400)
            .ProducesProblem(404);
    }

    private static Task<IResult> InspectAsync(
        IFormFile image,
        [FromForm(Name = "scenario_id")] string scenarioId,
        [FromForm(Name = "device_id")] string? deviceId,
        [FromForm(Name = "device_label")] string? deviceLabel,
        [FromForm(Name = "captured_at")] string? capturedAt,
        [FromHeader(Name = InspectionReplays.KeyHeader)] string? idempotencyKey,
        InspectionPipeline pipeline,
        InspectionReplays replays,
        HeldCaptures held,
        VlmOptions options,
        CancellationToken cancellationToken) =>
        RunAsync(
            "inspect", image, scenarioId, deviceId, deviceLabel, capturedAt, context: null, origin: null, idempotencyKey,
            outcome => outcome switch
            {
                InspectionOutcome.Completed c => (Results.Ok(c.Response), c.Response),
                InspectionOutcome.Unavailable u => (Results.Json(u.Response, statusCode: StatusCodes.Status503ServiceUnavailable), null),
                // 기권 — v1 에는 판정이 없어 503 그대로(레코드 id 를 더해 사람 확인으로 이을 수 있다). 재전송 본문으로 남기지 않는다(v1 동결).
                InspectionOutcome.Abstained a => (Results.Json(a.Response, statusCode: StatusCodes.Status503ServiceUnavailable), null),
                InspectionOutcome.RecordFailed => (Results.Problem(statusCode: 500, detail: "검사 결과 저장 실패"), null),
                _ => throw new InvalidOperationException($"처리하지 않은 판정 결과: {outcome.GetType().Name}"),
            },
            pipeline, replays, held, options, cancellationToken);

    private static async Task<IResult> InspectV2Async(
        IFormFile image,
        [FromForm(Name = "scenario_id")] string scenarioId,
        [FromForm(Name = "device_id")] string? deviceId,
        [FromForm(Name = "device_label")] string? deviceLabel,
        [FromForm(Name = "expected_part")] string? expectedPart,
        [FromForm(Name = "observed_code")] string? observedCode,
        [FromForm(Name = "captured_at")] string? capturedAt,
        [FromForm(Name = "origin")] string? origin,
        [FromForm(Name = "origin_ref")] string? originRef,
        [FromForm(Name = "group_id")] string? groupId,
        [FromHeader(Name = InspectionReplays.KeyHeader)] string? idempotencyKey,
        InspectionPipeline pipeline,
        InspectionReplays replays,
        HeldCaptures held,
        VlmOptions options,
        CancellationToken cancellationToken)
    {
        var invalidContext = InspectionContext.Validate(expectedPart, "expected_part")
            ?? InspectionContext.Validate(observedCode, "observed_code")
            ?? InspectionContext.Validate(groupId, "group_id")
            ?? CaptureOrigin.Validate(origin, originRef);
        if (invalidContext is not null)
            return Results.Problem(statusCode: 400, detail: invalidContext);
        var context = expectedPart is null && observedCode is null
            ? null
            : new InspectionContext { ExpectedPart = expectedPart, ObservedCode = observedCode };

        var captureOrigin = origin is null ? null : new CaptureOrigin { Kind = origin, Ref = originRef };

        return await RunAsync(
            "v2/inspect", image, scenarioId, deviceId, deviceLabel, capturedAt, context, captureOrigin, idempotencyKey,
            outcome => outcome switch
            {
                InspectionOutcome.Completed c => (Results.Ok(c.V2), c.V2),
                // 기권 — 기록이 남은 결과다(200, abstained). 다시 보내도 같은 레코드를 돌려준다(두 번 기록하지 않는다).
                InspectionOutcome.Abstained a => (Results.Ok(a.V2), a.V2),
                InspectionOutcome.Unavailable u => (Results.Json(u.V2, statusCode: StatusCodes.Status503ServiceUnavailable), null),
                InspectionOutcome.RecordFailed => (Results.Problem(statusCode: 500, detail: "검사 결과 저장 실패"), null),
                _ => throw new InvalidOperationException($"처리하지 않은 판정 결과: {outcome.GetType().Name}"),
            },
            pipeline, replays, held, options, cancellationToken, string.IsNullOrWhiteSpace(groupId) ? null : groupId);
    }

    /// <summary>
    /// 두 판(v1 · v2)이 같은 요청 검증 · 시나리오 조회 · 판정을 지난다 — 다른 것은 판정 결과를 응답으로 옮기는
    /// <paramref name="respond"/> 뿐이다(그 둘째 값이 재전송 때 돌려줄 성공 본문). 멱등 키가 있으면 판정을
    /// <see cref="InspectionReplays"/> 로 감싼다 — 키가 없으면 지금과 같은 경로다.
    /// </summary>
    private static async Task<IResult> RunAsync(
        string operation, IFormFile image, string scenarioId, string? deviceId, string? deviceLabel, string? capturedAt,
        InspectionContext? context, CaptureOrigin? origin, string? idempotencyKey,
        Func<InspectionOutcome, (IResult Result, object? Replayable)> respond,
        InspectionPipeline pipeline, InspectionReplays replays, HeldCaptures heldCaptures, VlmOptions options, CancellationToken cancellationToken, string? groupId = null)
    {
        if (idempotencyKey is not null && !InspectionReplays.IsValidKey(idempotencyKey))
            return Results.Problem(statusCode: 400,
                detail: $"{InspectionReplays.KeyHeader} 는 영문 · 숫자 · '.' '_' '-' 로 된 128자 이하여야 한다");
        var invalid = ImageUpload.Validate(image, options.MaxUploadSizeMb);
        if (invalid is not null)
            return invalid;
        if (!CaptureTime.TryNormalize(capturedAt, out var capturedAtUtc))
            return Results.Problem(statusCode: 400, detail: "captured_at 은 시간대가 있는 ISO 8601 시각이어야 한다");

        Scenario? scenario;
        try
        {
            scenario = await pipeline.FindScenarioAsync(scenarioId, cancellationToken);
        }
        catch (ArgumentException) // 형식 위반 id → 400(존재하지 않음 404 와 구분)
        {
            return Results.Problem(statusCode: 400, detail: $"유효하지 않은 scenario_id: {scenarioId}");
        }
        if (scenario is null)
            return Results.Problem(statusCode: 404, detail: $"시나리오 없음: {scenarioId}");

        // 스트림 감시는 사진 한 장을 판정하지 않는다 — 사건은 엣지 노드의 규칙이 낸다. 판정 레코드를 만들 길이 없다.
        if (!ScenarioTypes.Of(scenario.Type).TakesPhotos)
            return Results.Problem(statusCode: 400,
                detail: "monitoring 시나리오는 /inspect 로 판정하지 않는다 — 엣지 노드가 규칙으로 사건을 낸다");

        // 선별은 OK/NG 로 접히지 않는다(클래스에 선악이 없다) — 결과가 클래스인 v2 로만 부를 수 있다. v1 은 호출자의 OK/NG 기대를 속이지 않고 거절한다.
        if (ScenarioTypes.Of(scenario.Type).V2Only && operation == "inspect")
            return Results.Problem(statusCode: 400,
                detail: "classification 시나리오는 결과가 클래스라 POST /inspect(OK/NG)로 부를 수 없다 — POST /v2/inspect 를 쓴다");

        // 오투입 확인은 기대 품번 없이는 판정할 것이 없다 — v1 은 이 필드가 없으므로 v2 로만 부를 수 있다.
        if (ScenarioTypes.Of(scenario.Type).NeedsExpectedPart && string.IsNullOrWhiteSpace(context?.ExpectedPart))
            return Results.Problem(statusCode: 400,
                detail: "verification 시나리오는 expected_part 가 필요하다(POST /v2/inspect)");

        var data = await ImageUpload.ReadBytesAsync(image, cancellationToken);
        if (data is null)
            return Results.Problem(statusCode: 400, detail: "빈 이미지");

        var capture = new InspectionCapture(data, image.ContentType, deviceId, deviceLabel, context, capturedAtUtc, origin, groupId);
        if (idempotencyKey is null)
            return respond(await pipeline.RunAsync(scenario, capture, cancellationToken)).Result;

        // 묶음 열쇠는 보냈을 때만 지문에 든다 — 보내지 않는 요청의 지문이 앞 판과 같아야 이미 저장된 응답을 돌려준다.
        string?[] fields = [scenario.ScenarioId, image.ContentType, deviceId, deviceLabel, context?.ExpectedPart, context?.ObservedCode, capturedAtUtc];
        var fingerprint = InspectionReplays.Fingerprint(operation, data, groupId is null ? fields : [.. fields, groupId]);
        return await replays.RunAsync(
            scenario.ScenarioId, idempotencyKey, fingerprint,
            async held =>
            {
                var outcome = (held is null ? null : await heldCaptures.JudgeAsync(scenario, held.Date, held.ImageId, cancellationToken))
                    ?? await pipeline.RunAsync(scenario, capture, cancellationToken);
                var (result, replayable) = respond(outcome);
                return new ReplayRun(result, replayable, outcome is InspectionOutcome.Unavailable u
                    ? new HeldCapture(StoragePaths.DateBucketOf(u.V2.Timestamp), u.V2.DecisionId)
                    : null);
            },
            cancellationToken);
    }

    private static async Task<IResult> ListUnjudgedAsync(
        HeldCaptures held, IScenarioStore scenarioStore, CancellationToken cancellationToken,
        [FromQuery(Name = "scenario_id")] string? scenarioId = null)
    {
        try
        {
            IEnumerable<string> ids = scenarioId is not null
                ? [scenarioId]
                : (await scenarioStore.ListAsync(cancellationToken)).Select(s => s.ScenarioId);
            return Results.Ok(await held.ListAsync(ids, cancellationToken));
        }
        catch (ArgumentException) // 형식 위반 scenario_id → 400
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id");
        }
    }

    private static async Task<IResult> JudgeHeldAsync(
        JudgeHeldRequest request, HeldCaptures held, InspectionPipeline pipeline, CancellationToken cancellationToken)
    {
        try
        {
            var scenario = await pipeline.FindScenarioAsync(request.ScenarioId, cancellationToken);
            if (scenario is null)
                return Results.Problem(statusCode: 404, detail: $"시나리오 없음: {request.ScenarioId}");
            return await held.JudgeAsync(scenario, request.Date, request.ImageId, cancellationToken) switch
            {
                null => Results.Problem(statusCode: 404, detail: "기록 또는 사진 없음"),
                InspectionOutcome.Completed c => Results.Ok(c.V2),
                InspectionOutcome.Abstained a => Results.Ok(a.V2),
                InspectionOutcome.Unavailable u => Results.Json(u.V2, statusCode: StatusCodes.Status503ServiceUnavailable),
                InspectionOutcome.RecordFailed => Results.Problem(statusCode: 500, detail: "검사 결과 저장 실패"),
                var other => throw new InvalidOperationException($"처리하지 않은 판정 결과: {other.GetType().Name}"),
            };
        }
        catch (HeldCaptureMismatchException ex)
        {
            return Results.Problem(statusCode: 400, detail: ex.Message);
        }
        catch (ArgumentException) // 형식 위반 scenario_id/date/image_id → 400
        {
            return Results.Problem(statusCode: 400, detail: "scenario_id · date · image_id 형식 위반");
        }
    }

    /// <summary>한 쪽에 받을 수 있는 최대 건수 — 쪽을 두는 이유가 «읽는 레코드 수에 상한» 이라 상한 없는 limit 는 의미가 없다.</summary>
    private const int MaxResultPageSize = 1000;

    private static async Task<IResult> ListResultsAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        IInspectionStore inspectionStore,
        HttpContext http,
        CancellationToken cancellationToken,
        [FromQuery(Name = "date")] string? date = null,
        [FromQuery(Name = "limit")] int? limit = null,
        [FromQuery(Name = "cursor")] string? cursor = null)
    {
        // date 생략 시 오늘(UTC) — 운영의 가장 흔한 질의("오늘 검사 이력").
        date ??= DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

        // limit 를 안 주면 지금과 같다(전부, 본문 · 순서 불변). 주면 최신 먼저 한 쪽 — cursor 는 limit 와 함께만.
        if (limit is null && cursor is not null)
            return Results.Problem(statusCode: 400, detail: "cursor 는 limit 와 함께 준다");
        if (limit is < 1 or > MaxResultPageSize)
            return Results.Problem(statusCode: 400, detail: $"limit 는 1~{MaxResultPageSize}");

        try
        {
            if (limit is { } pageSize)
            {
                var page = await inspectionStore.ListPageAsync(scenarioId, date, pageSize, cursor, cancellationToken);
                if (page.NextCursor is { } next)
                    http.Response.Headers["X-Next-Cursor"] = next;
                return Results.Ok(page.Items);
            }

            var results = await inspectionStore.ListAsync(scenarioId, date, cancellationToken);
            return Results.Ok(results);
        }
        catch (ArgumentException) // 형식 위반 scenario_id/date → 400
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id · date 또는 cursor");
        }
    }

    // 결과 조회 UI 지원(무인증 읽기 — 기존 /api/results 정책과 일치).

    /// <summary>한 번에 셀 수 있는 가장 긴 구간 — 구간 안의 레코드를 모두 읽으므로 끝을 둔다.</summary>
    private static readonly TimeSpan LongestSummary = TimeSpan.FromDays(31);

    /// <summary>모든 시나리오의 구간 집계 — 구간을 시각으로 받아, 부르는 쪽의 하루(현지 자정)를 서버의 UTC 폴더와 상관없이 센다.</summary>
    private static async Task<IResult> GetResultsSummaryAsync(
        [FromQuery(Name = "from")] string from,
        [FromQuery(Name = "to")] string to,
        IScenarioStore scenarioStore,
        IInspectionStore inspectionStore,
        ILabelStore labelStore,
        CancellationToken cancellationToken)
    {
        if (!TryInstant(from, out var start) || !TryInstant(to, out var end) || end <= start || end - start > LongestSummary)
            return Results.Problem(statusCode: 400, detail: "from · to 는 시간대가 붙은 ISO-8601 시각이고, from < to, 길어야 31일이다");
        var summaries = new List<ScenarioResultsSummary>();
        foreach (var scenario in await scenarioStore.ListAsync(cancellationToken))
        {
            var id = scenario.ScenarioId;
            var records = new List<StoredResult>();
            var labels = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var date in ResultsSummarizer.Folders(start, end))
            {
                var found = await inspectionStore.ListAsync(id, date, cancellationToken);
                if (found.Count == 0)
                    continue;
                records.AddRange(found);
                foreach (var label in await labelStore.ListAsync(id, date, cancellationToken))
                    if (label.OperativeLabel is { } value)
                        labels[label.ImageId] = value;
            }
            var effective = EffectiveScenario.Resolve(scenario, mlEnabled: false);
            summaries.Add(ResultsSummarizer.Summarize(id, records, labels, start, end, 
                label => !string.Equals(label, ScenarioVocabulary.Ok, StringComparison.OrdinalIgnoreCase) && effective.VerdictOf(label) == Verdict.NG));
        }
        return Results.Ok(new ResultsSummary { From = ResultsSummarizer.Iso(start), To = ResultsSummarizer.Iso(end), Scenarios = summaries });
    }

    /// <summary>시간대가 적힌 시각만 — 없으면 서버의 시간대로 읽혀 다른 하루를 센다.</summary>
    private static bool TryInstant(string text, out DateTimeOffset at) =>
        DateTimeOffset.TryParseExact(text, ["yyyy-MM-dd'T'HH:mm:ssK", "yyyy-MM-dd'T'HH:mm:ss.FFFFFFFK"], CultureInfo.InvariantCulture, DateTimeStyles.None, out at)
        && (text.EndsWith('Z') || text.LastIndexOfAny(['+', '-']) > 10);

    private static async Task<IResult> ListResultDatesAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        IInspectionStore inspectionStore,
        CancellationToken cancellationToken)
    {
        try
        {
            var dates = await inspectionStore.ListDatesAsync(scenarioId, cancellationToken);
            return Results.Ok(dates);
        }
        catch (ArgumentException) // 형식 위반 scenario_id → 400
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id");
        }
    }

    private static async Task<IResult> GetAnomalyMapAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        [FromQuery(Name = "date")] string date,
        [FromQuery(Name = "image_id")] string imageId,
        IAnomalyMapStore anomalyMaps,
        CancellationToken cancellationToken)
    {
        try
        {
            var map = await anomalyMaps.ReadAsync(scenarioId, date, imageId, cancellationToken);
            return map is null
                ? Results.Problem(statusCode: 404, detail: "이상 지도 없음")
                : Results.Ok(map);
        }
        catch (ArgumentException) // 형식 위반 scenario_id/date/image_id → 400
        {
            return Results.Problem(statusCode: 400, detail: "scenario_id · date · image_id 형식 위반");
        }
    }

    private static async Task<IResult> GetDecisionEvidenceAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        [FromQuery(Name = "date")] string date,
        [FromQuery(Name = "image_id")] string imageId,
        DecisionEvidenceReader reader,
        CancellationToken cancellationToken)
    {
        try
        {
            var evidence = await reader.ReadAsync(scenarioId, date, imageId, cancellationToken);
            return evidence is null
                ? Results.Problem(statusCode: 404, detail: "판정 기록 없음")
                : Results.Ok(evidence);
        }
        catch (ArgumentException) // 형식 위반 scenario_id/date/image_id → 400
        {
            return Results.Problem(statusCode: 400, detail: "scenario_id · date · image_id 형식 위반");
        }
    }

    private static async Task<IResult> GetJudgeSourcesAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        [FromQuery(Name = "date")] string date,
        JudgeSourcesReader reader,
        CancellationToken cancellationToken)
    {
        try
        {
            return Results.Ok(await reader.ReadAsync(scenarioId, date, cancellationToken));
        }
        catch (ArgumentException) // 형식 위반 scenario_id/date → 400
        {
            return Results.Problem(statusCode: 400, detail: "scenario_id · date 형식 위반");
        }
    }

    private static async Task<IResult> RejudgeAsync(
        RejudgeRequest request,
        RejudgeService service,
        CancellationToken cancellationToken)
    {
        try
        {
            return await service.RunAsync(request, cancellationToken) switch
            {
                RejudgeOutcome.Completed c => Results.Ok(c.Response),
                RejudgeOutcome.NotFound n => Results.Problem(statusCode: 404, detail: n.Reason),
                RejudgeOutcome.Rejected r => Results.Problem(statusCode: 400, detail: r.Reason),
                var other => throw new InvalidOperationException($"처리하지 않은 재판정 결과: {other.GetType().Name}"),
            };
        }
        catch (ArgumentException) // 형식 위반 scenario_id/date/image_id → 400
        {
            return Results.Problem(statusCode: 400, detail: "scenario_id · date · image_id 형식 위반");
        }
    }

    private static async Task<IResult> ServeResultImageAsync(
        [FromQuery(Name = "scenario_id")] string scenarioId,
        [FromQuery(Name = "date")] string date,
        [FromQuery(Name = "image_id")] string imageId,
        IInspectionStore inspectionStore,
        CancellationToken cancellationToken)
    {
        try
        {
            var image = await inspectionStore.ReadImageAsync(scenarioId, date, imageId, cancellationToken);
            return image is null
                ? Results.Problem(statusCode: 404, detail: "검사 이미지 없음")
                : Results.File(image.Data, image.ContentType); // inline — <img src> 직접 사용
        }
        catch (ArgumentException) // 형식 위반 scenario_id/date/image_id → 400
        {
            return Results.Problem(statusCode: 400, detail: "유효하지 않은 scenario_id/date/image_id");
        }
    }
}
