using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api;
using UVision.Api.Auth;
using UVision.Api.Models;
using UVision.Api.Services.Authority;
using UVision.Api.Services.DualCheck;
using UVision.Api.Services.Label;
using UVision.Api.Services.Posture;
using UVision.Api.Services.Scenarios;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>스스로 올리고 내리기 — 켠 선별 시나리오에서 시험 사진 성적만으로 판정 권한이 한 단계씩 움직인다.</summary>
public sealed class AutoReleaseTests(AutoReleaseTests.Factory factory) : IClassFixture<AutoReleaseTests.Factory>
{
    public sealed class Factory : UVisionApiFactory
    {
        public const string Pin = "1234";

        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            base.ConfigureWebHost(builder);
            builder.UseSetting($"{UVisionOptions.SectionName}:Ml:Provider", "mock");
            builder.UseSetting($"{UVisionOptions.SectionName}:Authority:AutoReleaseMinObjects", "6");
            builder.ConfigureTestServices(s => s.AddSingleton(new AdminPinOptions { Pin = Pin }));
        }
    }

    private AutoRelease Release => factory.Services.GetRequiredService<AutoRelease>();
    private IAuthorityStore Authority => factory.Services.GetRequiredService<IAuthorityStore>();

    // --- 판단(순수) ---

    private static IEnumerable<ExamVote> Votes(int from, int count, int vote) => Enumerable.Range(from, count)
        .Select(i => new ExamVote($"o{i:000}", new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc).AddMinutes(i).ToString("o"), vote, false));

    [Fact]
    public void ItLooksOnlyWhenAStepIsFull()
    {
        Assert.Equal(0, AutoReleaseJudge.Read(Votes(0, 29, 1), 30).Verdict);
        var full = AutoReleaseJudge.Read(Votes(0, 30, 1), 30);
        Assert.Equal((1, 30, 60), (full.Verdict, full.JudgedObjects, full.NextLook));
        // 31번째 답은 다음 자리(60)까지 판단을 바꾸지 않는다
        Assert.Equal(30, AutoReleaseJudge.Read(Votes(0, 30, 1).Concat(Votes(30, 20, -1)), 30).JudgedObjects);
    }

    [Fact]
    public void EquallyGood_IsNotAReason_AndAnUndecidedSheetIsThrownAway()
    {
        Assert.Equal(0, AutoReleaseJudge.Read(Votes(0, 120, 0), 30).Verdict);
        // 첫 시험지(120)는 분명하지 않았다 — 그 다음 30개만으로 다시 본다
        var next = AutoReleaseJudge.Read(Votes(0, 120, 0).Concat(Votes(120, 30, -1)), 30);
        Assert.Equal((-1, 30, 30), (next.Verdict, next.JudgedObjects, next.Objects));
    }

    [Fact]
    public void PhotosOfOneObjectAreOneVote()
    {
        var one = Votes(0, 60, 1).Select(v => v with { Object = "same" });
        Assert.Equal(1, AutoReleaseJudge.Read(one, 30).Objects);
    }

    private static AuthorityTransition Move(string mode, int day, string from = "co_primary", string to = "advisory") => new()
    { From = from, To = to, Mode = mode, At = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddDays(day).ToString("o") };

    [Fact]
    public void TwoFallsWithinNinetyDaysStopIt_UntilAPersonReopens()
    {
        Assert.Null(AutoReleaseJudge.Stopped([Move("demote-auto", 0)]));
        Assert.Null(AutoReleaseJudge.Stopped([Move("demote-auto", 0), Move("promote-auto", 50), Move("demote-auto", 91)]));
        AuthorityTransition[] held = [Move("demote-auto", 0), Move("promote-auto", 50), Move("demote-auto", 90)];
        Assert.Equal("held", AutoReleaseJudge.Stopped(held));
        Assert.Null(AutoReleaseJudge.Stopped([.. held, Move("reopen", 95, "advisory", "advisory")]));
        Assert.Equal("person", AutoReleaseJudge.Stopped([Move("demote-manual", 0)]));
        Assert.Null(AutoReleaseJudge.Stopped([Move("demote-manual", 0), Move("promote", 1, "advisory", "co_primary")]));
    }

    [Theory]
    [InlineData(AuthorityStage.CoPrimary)]
    [InlineData(AuthorityStage.MlPrimary)]
    public void WithoutAMustCatchClass_ADisagreementGoesToReview_AndTheLineKeepsMoving(AuthorityStage stage)
    {
        var dual = new DualCheckResult { MlLabel = "A", MlConfidence = 0.9, Agreement = false, RequiresReview = true };
        Assert.Equal(InspectionPosture.ReviewHold, AuthorityLadder.Evaluate(stage, true, true, dual, mayStop: false).Posture);
        Assert.Equal(InspectionPosture.ReviewBlock, AuthorityLadder.Evaluate(stage, true, true, dual).Posture);
    }

    // --- 저장소를 지나는 한 바퀴 ---

    private string Seed(bool on = true, bool mustCatch = false)
    {
        var id = $"release_{Guid.NewGuid():N}"[..16];
        factory.SeedScenario(new Scenario
        {
            ScenarioId = id, Name = "r", Criteria = "c", Type = ScenarioVocabulary.Classification,
            Classes = [new() { Id = "A" }, new() { Id = "B", MustCatch = mustCatch }],
            Trust = new() { AutoRelease = on },
        });
        return id;
    }

    /// <summary>정답 A 인 시험 사진 — 전용 모델이 맞고 VLM 이 틀렸거나(<paramref name="mlRight"/>) 그 반대.</summary>
    private async Task AnswerAsync(string id, int count, bool mlRight, bool exam = true, bool mlJudged = false, string model = "sha-1")
    {
        var metrics = factory.Services.GetRequiredService<IMetricsStore>();
        var labels = factory.Services.GetRequiredService<ILabelStore>();
        for (var i = 0; i < count; i++)
        {
            var now = DateTime.UtcNow;
            var image = $"img_{Guid.NewGuid():N}";
            string ml = mlRight ? "A" : "B", vlm = mlRight ? "B" : "A";
            await metrics.AppendAsync(id, new MetricsRow
            {
                ImageId = image, Timestamp = now.ToString("o", CultureInfo.InvariantCulture), Verdict = Verdict.OK, VlmConfidence = 0.9,
                MlLabel = ml, MlConfidence = 0.9, MlModel = model, Agreement = false, RequiresReview = true, MlDegraded = false,
                MlJudged = mlJudged, Class = mlJudged ? ml : vlm, VlmLabel = mlJudged ? vlm : null,
            });
            await labels.AppendLabelAsync(id, now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), image, "A", "worker",
                stream: exam ? LabelStream.Measure : null);
        }
    }

    [Fact]
    public async Task ItClimbsOneStepPerFreshSheet_ThenComesDown_AndStopsAfterTheSecondFall()
    {
        var id = Seed();
        var ct = CancellationToken.None;

        await AnswerAsync(id, 5, mlRight: true);
        Assert.False(await Release.TickAsync(id, ct)); // 자리가 차지 않았다
        await AnswerAsync(id, 1, mlRight: true);
        Assert.True(await Release.TickAsync(id, ct));
        Assert.Equal(AuthorityStage.CoPrimary, (await Authority.ReadAsync(id, ct))!.Stage);

        Assert.False(await Release.TickAsync(id, ct)); // 앞 단계의 시험지로 또 오르지 않는다
        await AnswerAsync(id, 6, mlRight: true);
        Assert.True(await Release.TickAsync(id, ct));
        var top = (await Authority.ReadAsync(id, ct))!;
        Assert.Equal(AuthorityStage.MlPrimary, top.Stage);
        Assert.Equal("promote-auto", top.History[^1].Mode);
        Assert.Equal("top", (await Release.StatusAsync(id, ct))!.State);

        await AnswerAsync(id, 6, mlRight: false, mlJudged: true);
        Assert.True(await Release.TickAsync(id, ct));
        await AnswerAsync(id, 6, mlRight: false);
        Assert.True(await Release.TickAsync(id, ct));
        Assert.Equal(AuthorityStage.Advisory, (await Authority.ReadAsync(id, ct))!.Stage);
        Assert.Equal("held", (await Release.StatusAsync(id, ct))!.State);

        await AnswerAsync(id, 6, mlRight: true);
        Assert.False(await Release.TickAsync(id, ct)); // 멈춘 동안은 이겨도 오르지 않는다
        Assert.True(await Release.ReopenAsync(id, "조명을 고침", "kim", ct));
        Assert.True(await Release.TickAsync(id, ct));
        Assert.Equal(AuthorityStage.CoPrimary, (await Authority.ReadAsync(id, ct))!.Stage);
    }

    [Fact]
    public async Task OnlyExamPhotosAnsweredByTheServedVersionCount()
    {
        var id = Seed();
        await AnswerAsync(id, 6, mlRight: true, exam: false);
        Assert.Equal(0, (await Release.StatusAsync(id, default))!.Objects);
        await AnswerAsync(id, 6, mlRight: true, model: "sha-old");
        await AnswerAsync(id, 2, mlRight: true, model: "sha-new");
        Assert.Equal(2, (await Release.StatusAsync(id, default))!.Objects);
        Assert.False(await Release.TickAsync(id, default));
    }

    [Fact]
    public async Task WhereItIsOffOrADefectIsAtStake_NothingMoves()
    {
        foreach (var (id, state) in new[] { (Seed(on: false), "off"), (Seed(mustCatch: true), "must_catch") })
        {
            await AnswerAsync(id, 6, mlRight: true);
            Assert.False(await Release.TickAsync(id, default));
            Assert.Null(await Authority.ReadAsync(id, default));
            Assert.Equal(state, (await Release.StatusAsync(id, default))!.State);
        }
    }

    [Fact]
    public async Task AStageChangedMeanwhileIsNotOverwritten()
    {
        var id = Seed();
        await Authority.SetStageAsync(id, AuthorityStage.MlPrimary, "p", "promote", null);
        Assert.False(await Authority.SetStageAsync(id, AuthorityStage.CoPrimary, "system", "promote-auto", null, onlyFrom: AuthorityStage.Advisory));
        Assert.Equal(AuthorityStage.MlPrimary, (await Authority.ReadAsync(id))!.Stage);
    }

    [Fact]
    public async Task AStepTakenByAPersonWaitsForAPerson_AndReopeningNeedsANote()
    {
        var id = Seed();
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Admin-Pin", Factory.Pin);
        var url = $"/api/u-vision/scenarios/{id}/authority";
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync($"{url}/reopen", new { note = "x" })).StatusCode);

        await Authority.SetStageAsync(id, AuthorityStage.CoPrimary, "p", "promote", null);
        await Authority.SetStageAsync(id, AuthorityStage.Advisory, "p", "demote-manual", null);
        var state = await client.GetFromJsonAsync<AuthorityState>(url);
        Assert.Equal("person", state!.AutoRelease!.State);

        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"{url}/reopen", new { note = " " })).StatusCode);
        (await client.PostAsJsonAsync($"{url}/reopen", new { note = "확인함", by = "kim" })).EnsureSuccessStatusCode();
        state = await client.GetFromJsonAsync<AuthorityState>(url);
        Assert.Equal(("collecting", AuthorityStage.Advisory, AuthorityStage.CoPrimary), (state!.AutoRelease!.State, state.Stage, state.PreviousStage));
        Assert.Equal("reopen", state.History[^1].Mode);
    }

    // --- 경계 ---

    [Fact]
    public void ItCannotBeTurnedOnWhereADefectCanBeMissed_NorKeptOnWhenOneIsAdded()
    {
        List<ScenarioClass> plain = [new() { Id = "A" }, new() { Id = "B" }];
        List<ScenarioClass> withDefect = [new() { Id = "A" }, new() { Id = "B", MustCatch = true }];
        ScenarioTrust on = new() { AutoRelease = true };
        Assert.Null(EffectiveScenario.Validate(new() { Name = "n", Type = "classification", Classes = plain, Trust = on }));
        Assert.Contains("auto_release", EffectiveScenario.Validate(new() { Name = "n", Type = "classification", Classes = withDefect, Trust = on }));
        Assert.Contains("auto_release", EffectiveScenario.Validate(new() { Name = "n", Trust = on }));

        var saved = new Scenario { ScenarioId = "s", Name = "n", Type = "classification", Classes = plain, Trust = on };
        Assert.Contains("먼저 끈다", EffectiveScenario.Validate(new() { Name = "n", Classes = withDefect }, saved));
        Assert.Null(EffectiveScenario.Validate(new() { Name = "n", Classes = withDefect, Trust = new() { AutoRelease = false } }, saved));
    }
}
