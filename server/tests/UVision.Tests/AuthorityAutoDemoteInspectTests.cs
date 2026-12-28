using System.Globalization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api;
using UVision.Api.Models;
using UVision.Api.Services.Ml;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// A1 인밴드 자동격하 핸들러 <b>통합</b> 테스트 — AutoDemoteEvaluator 단위·ShouldCheckAutoDemote 게이트
/// 단위에 더해, inspect 가 실제로 재집계→격하→authority 쓰기까지 배선됨을 end-to-end 로 검증한다.
/// (이 경로는 그간 단위만 있고 통합 미검증 — A1 후속 Minor.)
/// </summary>
public sealed class AuthorityAutoDemoteInspectTests : IClassFixture<AuthorityAutoDemoteInspectTests.Factory>
{
    private readonly Factory _factory;
    public AuthorityAutoDemoteInspectTests(Factory factory) => _factory = factory;

    /// <summary>ML=mock + 자동격하 즉시 발동(MinWindow=2·CheckEvery=1) 레버로 결정론 검증.</summary>
    public sealed class Factory : UVisionApiFactory
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            base.ConfigureWebHost(builder);
            builder.UseSetting($"{UVisionOptions.SectionName}:Ml:Provider", "mock");
            builder.UseSetting($"{UVisionOptions.SectionName}:Authority:MinWindow", "2");
            builder.UseSetting($"{UVisionOptions.SectionName}:Authority:AutoDemoteCheckEvery", "1");
        }
    }

    [Fact]
    public async Task CoPrimary_MlUnderperforms_InspectAutoDemotesToAdvisory()
    {
        var scenarioId = $"demote_{Guid.NewGuid():N}"[..12];
        _factory.SeedScenario(new Scenario { ScenarioId = scenarioId, Name = "d", Criteria = "c" });

        var authority = (IAuthorityStore)_factory.Services.GetRequiredService<IAuthorityStore>();
        await authority.SetStageAsync(scenarioId, AuthorityStage.CoPrimary, "test", "promote", null, default);

        // ML 열화 근거를 시드: 정답 NG 2건에서 VLM=NG 적중·ML=OK 놓침 → ml_ng_recall 0 < vlm 1.
        var metrics = _factory.Services.GetRequiredService<IMetricsStore>();
        var labels = _factory.Services.GetRequiredService<ILabelStore>();
        var today = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        foreach (var id in new[] { "n1", "n2" })
        {
            await metrics.AppendAsync(scenarioId, new MetricsRow
            {
                ImageId = id, Timestamp = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture),
                Verdict = Verdict.NG, VlmConfidence = 0.9, MlLabel = "OK", MlConfidence = 0.9,
                Agreement = false, RequiresReview = true, MlDegraded = false,
            });
            await labels.AppendLabelAsync(scenarioId, today, id, "NG", "test");
        }

        // inspect 1회 → 메트릭 row 추가(rows=3, CheckEvery=1 배수) → 인밴드 자동격하 발동.
        var resp = await _factory.CreateClient().PostAsync("/api/u-vision/inspect", InspectForm(scenarioId));
        resp.EnsureSuccessStatusCode();

        var state = await authority.ReadAsync(scenarioId, default);
        Assert.Equal(AuthorityStage.Advisory, state!.Stage); // co-primary → 안전쪽 1단계 격하
        Assert.Contains(state.History, t => t.Mode == "demote-auto");
    }

    /// <summary><paramref name="daysAgo"/> 일 전에 co_primary 로 격상된 권한 파일을 쓴다 — 창 안의 지난 날짜가 «격상 뒤» 가 되게.</summary>
    private void PromotedDaysAgo(string scenarioId, int daysAgo)
    {
        var at = DateTime.UtcNow.AddDays(-daysAgo).ToString("o", CultureInfo.InvariantCulture);
        var state = new AuthorityState
        {
            Stage = AuthorityStage.CoPrimary, PreviousStage = AuthorityStage.Advisory, UpdatedAt = at, UpdatedBy = "test",
            History = [new AuthorityTransition { From = "advisory", To = "co_primary", At = at, By = "test", Mode = "promote" }],
        };
        var paths = _factory.Services.GetRequiredService<StoragePaths>();
        File.WriteAllText(paths.AuthorityFile(scenarioId), System.Text.Json.JsonSerializer.Serialize(state, StoragePaths.Json));
    }

    /// <summary>불량으로 라벨된 판정 하나 — <paramref name="daysAgo"/> 일 전, 모델 판 <paramref name="model"/>.</summary>
    private async Task SeedNgAsync(string scenarioId, string id, int daysAgo, string? model, Verdict vlm, string mlLabel)
    {
        var when = DateTime.UtcNow.AddDays(-daysAgo);
        await _factory.Services.GetRequiredService<IMetricsStore>().AppendAsync(scenarioId, new MetricsRow
        {
            ImageId = id, Timestamp = when.ToString("o", CultureInfo.InvariantCulture),
            Verdict = vlm, VlmConfidence = 0.9, MlLabel = mlLabel, MlConfidence = 0.9, MlModel = model,
            Agreement = vlm.ToString() == mlLabel, RequiresReview = vlm.ToString() != mlLabel, MlDegraded = false,
        });
        await _factory.Services.GetRequiredService<ILabelStore>()
            .AppendLabelAsync(scenarioId, when.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), id, "NG", "test");
    }

    private async Task<AuthorityState> InspectOnceAsync(string scenarioId)
    {
        (await _factory.CreateClient().PostAsync("/api/u-vision/inspect", InspectForm(scenarioId))).EnsureSuccessStatusCode();
        return (await _factory.Services.GetRequiredService<IAuthorityStore>().ReadAsync(scenarioId, default))!;
    }

    private sealed class AlwaysB : IMlClassifier
    {
        public string Name => "always-b";
        public bool IsEnabled => true;

        public Task<MlClassification> ClassifyAsync(ReadOnlyMemory<byte> image, string scenarioId, CancellationToken cancellationToken = default) =>
            Task.FromResult(new MlClassification { Label = "B", Confidence = 0.9, Scores = new Dictionary<string, double> { ["B"] = 0.9 } });
    }

    [Theory]
    [InlineData(6, 0, AuthorityStage.CoPrimary)]   // 여섯이 모두 VLM 쪽으로 갈리면 분명하다
    [InlineData(5, 0, AuthorityStage.MlPrimary)]   // 다섯은 아직 우연일 수 있다
    [InlineData(6, 3, AuthorityStage.MlPrimary)]   // 모델만 맞힌 것도 있으면 더 필요하다
    public async Task ASortingScenarioWithNothingToCatch_StepsDownWhenTheVlmIsClearlyRightMoreOften(int vlmOnly, int mlOnly, AuthorityStage expected)
    {
        var scenarioId = $"demcls_{Guid.NewGuid():N}"[..14];
        _factory.SeedScenario(new Scenario
        {
            ScenarioId = scenarioId, Name = "d", Criteria = "c", Type = "classification",
            Classes = [new ScenarioClass { Id = "A" }, new ScenarioClass { Id = "B" }],
        });
        await _factory.Services.GetRequiredService<IAuthorityStore>()
            .SetStageAsync(scenarioId, AuthorityStage.MlPrimary, "test", "promote", null, default);
        var metrics = _factory.Services.GetRequiredService<IMetricsStore>();
        var labels = _factory.Services.GetRequiredService<ILabelStore>();
        var today = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        for (var i = 0; i < vlmOnly + mlOnly; i++)
        {
            await metrics.AppendAsync(scenarioId, new MetricsRow
            {
                ImageId = $"s{i}", Timestamp = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture),
                Verdict = Verdict.OK, Class = "B", MlJudged = true, MlLabel = "B", VlmLabel = "A",
                Agreement = false, RequiresReview = true, MlDegraded = false,
            });
            await labels.AppendLabelAsync(scenarioId, today, $"s{i}", i < vlmOnly ? "A" : "B", "test");
        }

        // 선별은 v2 로만 판정한다. 모의 판정원은 품번을 모르니 늘 B 라고 답하는 모델을 끼운다.
        using var host = _factory.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton<IMlClassifier>(new AlwaysB())));
        (await host.CreateClient().PostAsync("/api/u-vision/v2/inspect", InspectForm(scenarioId))).EnsureSuccessStatusCode();
        var state = (await _factory.Services.GetRequiredService<IAuthorityStore>().ReadAsync(scenarioId, default))!;

        Assert.Equal(expected, state.Stage);
        if (expected == AuthorityStage.CoPrimary)
            Assert.Contains($"VLM 만 맞힌 것 {vlmOnly}", Assert.Single(state.History, t => t.Mode == "demote-auto").Reason);
        // 판정이 남긴 행에도 두 답이 함께 있다 — 모델이 정한 판정에서 VLM 의 답이 사라지지 않는다.
        var written = (await metrics.ReadAsync(scenarioId, today, default))[^1];
        Assert.True(written.MlJudged);
        Assert.NotNull(written.VlmLabel);
    }

    [Fact]
    public async Task EvidenceFromEarlierDaysInTheWindow_DemotesEvenWithNoLabelsToday()
    {
        var scenarioId = $"demwin_{Guid.NewGuid():N}"[..12];
        _factory.SeedScenario(new Scenario { ScenarioId = scenarioId, Name = "d", Criteria = "c" });
        PromotedDaysAgo(scenarioId, 5);

        // 사흘 전(이 단계에 들어온 뒤)에 라벨된 불량 2건 — ML 이 놓치고 VLM 이 잡았다. 오늘은 라벨이 하나도 없다.
        foreach (var id in new[] { "w1", "w2" }) await SeedNgAsync(scenarioId, id, 3, null, Verdict.NG, "OK");

        var state = await InspectOnceAsync(scenarioId);

        Assert.Equal(AuthorityStage.Advisory, state.Stage);
        var demotion = Assert.Single(state.History, t => t.Mode == "demote-auto");
        Assert.Contains("최근 30일 창", demotion.Reason);
    }

    [Fact]
    public async Task EvidenceFromBeforeThePromotion_DoesNotUndoIt()
    {
        var scenarioId = $"dempre_{Guid.NewGuid():N}"[..12];
        _factory.SeedScenario(new Scenario { ScenarioId = scenarioId, Name = "d", Criteria = "c" });

        // 나쁜 근거가 쌓인 뒤 사람이 (알고) 격상했다 — 그 근거로 곧바로 되돌리지 않는다.
        foreach (var id in new[] { "p1", "p2" }) await SeedNgAsync(scenarioId, id, 3, null, Verdict.NG, "OK");
        await _factory.Services.GetRequiredService<IAuthorityStore>()
            .SetStageAsync(scenarioId, AuthorityStage.CoPrimary, "test", "promote", null, default, ["signal_unmet"]);

        Assert.Equal(AuthorityStage.CoPrimary, (await InspectOnceAsync(scenarioId)).Stage);

        // 격상 뒤에 같은 놓침이 쌓이면 내린다.
        foreach (var id in new[] { "a1", "a2" }) await SeedNgAsync(scenarioId, id, 0, null, Verdict.NG, "OK");
        Assert.Equal(AuthorityStage.Advisory, (await InspectOnceAsync(scenarioId)).Stage);
    }

    [Fact]
    public async Task AnAutomaticDowngrade_DoesNotMoveTheFloor_SoTheSameEvidenceTakesTheNextStepToo()
    {
        var scenarioId = $"demcas_{Guid.NewGuid():N}"[..12];
        _factory.SeedScenario(new Scenario { ScenarioId = scenarioId, Name = "d", Criteria = "c" });
        var at = DateTime.UtcNow.AddDays(-5).ToString("o", CultureInfo.InvariantCulture);
        var paths = _factory.Services.GetRequiredService<StoragePaths>();
        File.WriteAllText(paths.AuthorityFile(scenarioId), System.Text.Json.JsonSerializer.Serialize(new AuthorityState
        {
            Stage = AuthorityStage.MlPrimary, PreviousStage = AuthorityStage.CoPrimary, UpdatedAt = at, UpdatedBy = "test",
            History =
            [
                new AuthorityTransition { From = "advisory", To = "co_primary", At = at, By = "test", Mode = "promote" },
                new AuthorityTransition { From = "co_primary", To = "ml_primary", At = at, By = "test", Mode = "promote" },
            ],
        }, StoragePaths.Json));
        foreach (var id in new[] { "c1", "c2" }) await SeedNgAsync(scenarioId, id, 3, null, Verdict.NG, "OK");

        Assert.Equal(AuthorityStage.CoPrimary, (await InspectOnceAsync(scenarioId)).Stage);
        // 자동 격하로 co_primary 에 «들어왔지만» 바닥은 마지막 격상 그대로 — 같은 근거가 다음 점검에서 한 단계 더 내린다.
        var state = await InspectOnceAsync(scenarioId);
        Assert.Equal(AuthorityStage.Advisory, state.Stage);
        Assert.Equal(2, state.History.Count(t => t.Mode == "demote-auto"));
    }

    [Fact]
    public void TheFloorAndTheRowsUseTheTimestampsTheEngineWrites()
    {
        // 엔진은 권한 이력 · 메트릭 행 모두 UTC «o» 형식(끝이 Z)으로 쓴다 — 기계의 지역 시간대로 밀려 읽히지 않는다.
        var promoted = new DateTime(2026, 12, 3, 12, 0, 0, DateTimeKind.Utc);
        var state = new AuthorityState
        {
            Stage = AuthorityStage.CoPrimary, UpdatedAt = "x", UpdatedBy = "t",
            History = [new AuthorityTransition { From = "advisory", To = "co_primary", At = promoted.ToString("o", CultureInfo.InvariantCulture), By = "t", Mode = "promote" }],
        };
        var floor = UVision.Api.Services.Authority.AutoDemoteEvaluator.LastPromotedAt(state);
        Assert.Equal(new DateTimeOffset(promoted), floor);

        MetricsRow Row(string id, DateTime when) => new()
        {
            ImageId = id, Timestamp = when.ToString("o", CultureInfo.InvariantCulture), Verdict = Verdict.NG, VlmConfidence = 0.9,
            MlLabel = "OK", MlConfidence = 0.9, Agreement = false, RequiresReview = true, MlDegraded = false,
        };
        var kept = UVision.Api.Services.Authority.AutoDemoteEvaluator.WindowRows(
            [Row("before", promoted.AddSeconds(-1)), Row("after", promoted.AddSeconds(1))], floor);
        Assert.Equal(["after"], kept.Select(r => r.ImageId));
    }

    [Fact]
    public async Task AcrossDays_ABadNewModelDemotes_AndAGoodNewModelHolds()
    {
        // 사흘 전 옛 판은 잘했고 오늘 새 판이 놓친다 → 내린다.
        var bad = $"demnb_{Guid.NewGuid():N}"[..12];
        _factory.SeedScenario(new Scenario { ScenarioId = bad, Name = "d", Criteria = "c" });
        PromotedDaysAgo(bad, 5);
        for (var i = 0; i < 20; i++) await SeedNgAsync(bad, $"o{i}", 3, "sha-old", Verdict.OK, "NG");
        foreach (var id in new[] { "n1", "n2" }) await SeedNgAsync(bad, id, 0, "sha-new", Verdict.NG, "OK");
        Assert.Equal(AuthorityStage.Advisory, (await InspectOnceAsync(bad)).Stage);

        // 사흘 전 옛 판은 놓쳤고 오늘 새 판이 잡는다 → 그대로 둔다.
        var good = $"demng_{Guid.NewGuid():N}"[..12];
        _factory.SeedScenario(new Scenario { ScenarioId = good, Name = "d", Criteria = "c" });
        PromotedDaysAgo(good, 5);
        for (var i = 0; i < 20; i++) await SeedNgAsync(good, $"o{i}", 3, "sha-old", Verdict.NG, "OK");
        foreach (var id in new[] { "n1", "n2" }) await SeedNgAsync(good, id, 0, "sha-new", Verdict.NG, "NG");
        Assert.Equal(AuthorityStage.CoPrimary, (await InspectOnceAsync(good)).Stage);
    }

    [Fact]
    public async Task GetAuthority_CarriesTheWindowAndCriteriaFromTheSettings_ButTheFileDoesNot()
    {
        var scenarioId = $"demcrit_{Guid.NewGuid():N}"[..12];
        _factory.SeedScenario(new Scenario { ScenarioId = scenarioId, Name = "d", Criteria = "c" });

        var body = await _factory.CreateClient().GetStringAsync($"/api/u-vision/scenarios/{scenarioId}/authority");
        var evidence = System.Text.Json.JsonDocument.Parse(body).RootElement.GetProperty("evidence");
        Assert.Equal(30, evidence.GetProperty("window_days").GetInt32());
        Assert.Equal(2, evidence.GetProperty("min_window").GetInt32()); // 이 시험 공장의 설정값
        Assert.Equal(0.95, evidence.GetProperty("recall_floor").GetDouble());

        var authority = _factory.Services.GetRequiredService<IAuthorityStore>();
        await authority.SetStageAsync(scenarioId, AuthorityStage.CoPrimary, "test", "promote", null, default);
        var paths = _factory.Services.GetRequiredService<StoragePaths>();
        Assert.DoesNotContain("evidence", await File.ReadAllTextAsync(paths.AuthorityFile(scenarioId)));
    }

    [Fact]
    public async Task ABadNewModelIsNotHiddenByTheGoodOldModelsRowsOfTheSameDay()
    {
        var scenarioId = $"demmix_{Guid.NewGuid():N}"[..12];
        _factory.SeedScenario(new Scenario { ScenarioId = scenarioId, Name = "d", Criteria = "c" });

        var authority = _factory.Services.GetRequiredService<IAuthorityStore>();
        await authority.SetStageAsync(scenarioId, AuthorityStage.CoPrimary, "test", "promote", null, default);

        var metrics = _factory.Services.GetRequiredService<IMetricsStore>();
        var labels = _factory.Services.GetRequiredService<ILabelStore>();
        var today = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        async Task Seed(string id, string model, Verdict vlm, string mlLabel)
        {
            await metrics.AppendAsync(scenarioId, new MetricsRow
            {
                ImageId = id, Timestamp = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture),
                Verdict = vlm, VlmConfidence = 0.9, MlLabel = mlLabel, MlConfidence = 0.9, MlModel = model,
                Agreement = vlm.ToString() == mlLabel, RequiresReview = false, MlDegraded = false,
            });
            await labels.AppendLabelAsync(scenarioId, today, id, "NG", "test");
        }

        // 옛 좋은 판: ML 이 불량 60건을 모두 잡았고 VLM 은 놓쳤다. 같은 날 새 판: ML 이 2건을 놓쳤고 VLM 은 잡았다.
        // 창 전체로 재면 ML 재현율 60/62 = 0.968 ≥ floor 이고 VLM 2/62 보다 높아 격하하지 않는다(결함) — 새 판만으로 재면 0 < 1 이라 격하.
        for (int i = 0; i < 60; i++) await Seed($"old{i}", "sha-old", Verdict.OK, "NG");
        foreach (var id in new[] { "new1", "new2" }) await Seed(id, "sha-new", Verdict.NG, "OK");

        var resp = await _factory.CreateClient().PostAsync("/api/u-vision/inspect", InspectForm(scenarioId));
        resp.EnsureSuccessStatusCode();

        var state = await authority.ReadAsync(scenarioId, default);
        Assert.Equal(AuthorityStage.Advisory, state!.Stage);
        Assert.Contains(state.History, t => t.Mode == "demote-auto");
    }

    private static MultipartFormDataContent InspectForm(string scenarioId)
    {
        var bytes = new byte[] { 0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01 };
        var content = new MultipartFormDataContent();
        var img = new ByteArrayContent(bytes);
        img.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/jpeg");
        content.Add(img, "image", "capture.jpg");
        content.Add(new StringContent(scenarioId), "scenario_id");
        return content;
    }
}
