using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using UVision.Api.Auth;
using UVision.Api.Models;
using UVision.Api.Services.Training;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 학습 데이터 선정 · 학습 준비 신호 — 정답은 사람 확정 라벨(열린 감사 충돌 제외), NG 쪽 · 검토 건은 전량,
/// OK 는 NG 쪽의 배수까지. 신호는 근거가 없으면 null.
/// </summary>
public class TrainingSetTests : IClassFixture<PinFactory>
{
    private readonly PinFactory _factory;

    public TrainingSetTests(PinFactory factory) => _factory = factory;

    private static readonly ScenarioTraining Rules = new() { MinPerClass = 2, OkRatioCap = 2, RebuildMinNewLabels = 2 };
    private static readonly TrainingScope Scope = new(Rules, ["OK", "NG", "scratch", "dent"]);

    private static TrainingCandidate C(
        string id, string label, bool conflicted = false, bool hard = false, string at = "2026-10-20T00:00:00Z") =>
        new(id, "2026-10-20", label, at, conflicted, hard);

    private static readonly TrainingScope Binary = new(Rules, ["OK", "NG"]);

    private static TrainingReadinessResult Evaluate(IEnumerable<TrainingCandidate> labels, string? active, string? datasetAt) =>
        TrainingReadiness.Evaluate(Binary, TrainingSetSelector.Select(labels, Binary), active, datasetAt);

    [Fact]
    public void Select_DropsOpenAuditConflicts()
    {
        var s = TrainingSetSelector.Select([C("a", "NG"), C("b", "NG", conflicted: true)], Scope);

        Assert.Equal(["a"], s.Selected.Select(c => c.ImageId));
        Assert.Equal(1, s.DroppedConflicted);
    }

    [Fact]
    public void Select_DropsLabelsOfClassesTheScenarioNoLongerDeclares_BeforeTheOkCap()
    {
        // 지운 클래스(«removed») 라벨은 NG 쪽으로 세지 않는다 — 셌다면 OK 상한이 부풀어 OK 를 더 넣는다.
        var s = TrainingSetSelector.Select([C("n", "NG"), C("r1", "removed"), C("r2", "REMOVED"), C("o1", "OK"), C("o2", "OK"), C("o3", "OK")], Scope);

        Assert.Equal(2, s.DroppedUndeclared);
        Assert.DoesNotContain(s.Selected, c => c.Label.Equals("removed", StringComparison.OrdinalIgnoreCase));
        Assert.Equal(1, s.DroppedOkOverCap);   // NG 1 × 상한 2 = OK 2
    }

    [Fact]
    public void Select_HoldsExamLabelsOut_BeforeTheOkCap_AndReportsHowMany()
    {
        // 시험지의 불량을 NG 쪽으로 셌다면 OK 상한이 부풀어 OK 를 더 넣는다.
        var s = TrainingSetSelector.Select(
            [C("n", "NG"), C("e1", "NG") with { Exam = true }, C("e2", "OK") with { Exam = true }, C("o1", "OK"), C("o2", "OK"), C("o3", "OK")], Scope);

        Assert.DoesNotContain(s.Selected, c => c.ImageId is "e1" or "e2");
        Assert.Equal(1, s.DroppedOkOverCap);
        Assert.Equal(2, s.ToRecord(Rules).HeldForExam);
        Assert.Null(TrainingSetSelector.Select([C("n", "NG")], Scope).ToRecord(Rules).HeldForExam);
    }

    [Fact]
    public void Select_CapsOkAtRatioOfNgSide_ButKeepsHardNegatives()
    {
        // NG 쪽 2건(유형 둘) → OK 상한 4. 검토 건 OK(h)는 상한 밖에서 늘 넣는다.
        var oks = Enumerable.Range(0, 10).Select(i => C($"ok{i}", "OK")).ToList();
        var s = TrainingSetSelector.Select([.. oks, C("s", "scratch"), C("d", "dent"), C("h", "OK", hard: true)], Scope);

        Assert.Equal(4, s.Selected.Count(c => c.Label == "OK" && !c.HardNegative));
        Assert.Contains(s.Selected, c => c.ImageId == "h");
        Assert.Equal(6, s.DroppedOkOverCap);
    }

    [Fact]
    public void Select_OkSampleIsDeterministic()
    {
        var oks = Enumerable.Range(0, 10).Select(i => C($"ok{i}", "OK")).ToList();
        var first = TrainingSetSelector.Select([.. oks, C("n", "NG")], Scope).Selected.Select(c => c.ImageId);
        var again = TrainingSetSelector.Select([C("n", "NG"), .. Enumerable.Reverse(oks)], Scope).Selected.Select(c => c.ImageId);

        Assert.Equal(first, again);
    }

    [Fact]
    public void Select_NoNgSide_KeepsAllOk()
    {
        var s = TrainingSetSelector.Select([C("a", "OK"), C("b", "OK"), C("c", "OK")], Scope);
        Assert.Equal(3, s.Selected.Count);
    }

    [Fact]
    public void Readiness_ColdStart_BuildReadyWhenEveryClassReachesTheMinimum()
    {
        var notYet = Evaluate([C("a", "OK"), C("b", "OK"), C("c", "NG")], null, null);
        Assert.False(notYet.BuildReady);
        Assert.Equal([new TrainingClassCount("OK", 2), new TrainingClassCount("NG", 1)], notYet.Classes);
        Assert.Null(notYet.RebuildSuggested);

        var ready = Evaluate([C("a", "OK"), C("b", "OK"), C("c", "NG"), C("d", "ng")], null, null);
        Assert.True(ready.BuildReady);
    }

    [Fact]
    public void Readiness_WithModel_CountsLabelsNewerThanItsDataset()
    {
        var selected = new[]
        {
            C("old", "NG", at: "2026-10-01T00:00:00Z"),
            C("n1", "NG", at: "2026-10-21T00:00:00Z"),
            C("n2", "OK", at: "2026-10-22T00:00:00Z"),
        };

        var r = Evaluate(selected, "v1", "2026-10-10T00:00:00Z");

        Assert.Null(r.BuildReady);
        Assert.Equal(2, r.NewLabelsSinceModel);
        Assert.True(r.RebuildSuggested);
    }

    [Fact]
    public void Readiness_ModelWithoutKnownDataset_IsUnknownNotFalse()
    {
        var r = Evaluate([C("a", "NG")], "v1", null);

        Assert.Null(r.NewLabelsSinceModel);
        Assert.Null(r.RebuildSuggested);
    }

    [Fact]
    public void ARareClass_DoesNotBlockTheOthers_AndIsReportedAsUntaught()
    {
        TrainingCandidate[] labels = [C("a", "OK"), C("b", "OK"), C("c", "scratch"), C("d", "scratch"), C("e", "dent")];

        var s = TrainingSetSelector.Select(labels, Scope);
        var r = TrainingReadiness.Evaluate(Scope, s, null, null);

        Assert.DoesNotContain(s.Selected, c => c.Label == "dent");
        Assert.Equal([new TrainingClassCount("NG", 0), new TrainingClassCount("dent", 1)], s.Untaught);
        Assert.Equal(["NG", "dent"], s.ToRecord(Rules).Untaught!.Select(c => c.Id));
        Assert.True(r.BuildReady);
        Assert.Contains(new TrainingClassCount("dent", 1), r.Classes); // 빠진 클래스의 진척도 보인다
    }

    [Fact]
    public void AnInspectionModel_NeedsOk_AClassificationModelNeedsAnyTwo()
    {
        TrainingCandidate[] labels = [C("a", "x"), C("b", "x"), C("c", "y"), C("d", "y"), C("e", "OK")];
        var inspection = new TrainingScope(Rules, ["OK", "x", "y"]);
        var sorting = new TrainingScope(Rules, ["z", "x", "y"], NeedsOk: false);

        var waits = TrainingSetSelector.Select(labels, inspection);
        var opens = TrainingSetSelector.Select(labels, sorting);

        Assert.False(TrainingReadiness.Evaluate(inspection, waits, null, null).BuildReady);
        Assert.Empty(waits.Untaught); // 아직 가르지 않는다 — 사람이 시작하면 모은 것을 모두 담는다
        Assert.True(TrainingReadiness.Evaluate(sorting, opens, null, null).BuildReady);
        Assert.Equal(["z"], opens.Untaught.Select(c => c.Id));
    }

    [Fact]
    public void AGroupWithOneExamPhoto_IsHeldOutWhole()
    {
        var s = TrainingSetSelector.Select(
            [C("a", "OK") with { GroupId = "g1", Exam = true }, C("b", "OK") with { GroupId = "g1" }, C("c", "OK") with { GroupId = "g2" }, C("d", "NG")], Scope);

        Assert.Equal(["c", "d"], s.Selected.Select(c => c.ImageId));
        Assert.Equal(2, s.HeldForExam);
    }

    [Fact]
    public async Task Endpoint_ReportsColdStartForANewScenario()
    {
        var admin = _factory.CreateClient();
        admin.DefaultRequestHeaders.Add(AdminPinFilter.HeaderName, PinFactory.Pin);
        var create = await admin.PostAsync("/api/u-vision/scenarios", JsonContent.Create(new
        {
            name = "training",
            trust = new { training = new { min_per_class = 5, ok_ratio_cap = 2.0, rebuild_min_new_labels = 10 } },
        }));
        var id = (await create.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("scenario_id").GetString();

        var body = await _factory.CreateClient()
            .GetFromJsonAsync<JsonElement>($"/api/u-vision/datasets/readiness?scenario_id={id}");

        Assert.Equal(5, body.GetProperty("min_per_class").GetInt32());
        Assert.False(body.GetProperty("build_ready").GetBoolean());
        Assert.Equal(["OK", "NG"], body.GetProperty("classes").EnumerateArray().Select(c => c.GetProperty("id").GetString()));
        Assert.False(body.TryGetProperty("rebuild_suggested", out _));
    }

    [Fact]
    public async Task Endpoint_UnknownScenario_Is404()
    {
        var resp = await _factory.CreateClient().GetAsync("/api/u-vision/datasets/readiness?scenario_id=nope");
        Assert.Equal(HttpStatusCode.NotFound, resp.StatusCode);
    }

    [Fact]
    public async Task Create_RejectsOutOfRangeTraining()
    {
        var admin = _factory.CreateClient();
        admin.DefaultRequestHeaders.Add(AdminPinFilter.HeaderName, PinFactory.Pin);
        var resp = await admin.PostAsync("/api/u-vision/scenarios", JsonContent.Create(new
        {
            name = "bad training",
            trust = new { training = new { min_per_class = 0, ok_ratio_cap = 2.0, rebuild_min_new_labels = 10 } },
        }));

        Assert.Equal(HttpStatusCode.BadRequest, resp.StatusCode);
        Assert.Contains("trust.training", await resp.Content.ReadAsStringAsync());
    }
}
