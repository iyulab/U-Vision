using HoneAI;
using HoneAI.Routing;
using Microsoft.Extensions.Logging.Abstractions;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Services.Authority;
using UVision.Api.Services.Confidence;
using UVision.Api.Services.Counting;
using UVision.Api.Services.DualCheck;
using UVision.Api.Services.Inspection;
using UVision.Api.Services.Ml;
using UVision.Api.Services.Posture;
using UVision.Api.Services.Scenarios;
using UVision.Api.Services.Vlm;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 골든 동치 — 권한 사다리(<see cref="AuthorityLadder"/>)가 정하는 «누가 확정하는가» 를, 같은 단계를 정책 스냅숏으로 옮겨 HoneAI
/// 라우터에 물었을 때와 견준다(원장 D-136 ② ③ · D-143 Q2). 사다리를 스냅숏 경로로 걷기 전에 «어디서 같고 어디서 다른가» 를
/// 고정하는 시험이다 — 걷는 일은 다른 곳이 확인된 뒤에만 한다.
/// <para>
/// 같은 곳: <c>shadow</c> · <c>advisory</c> · <c>co_primary</c>(ML 은 Shadow 라 VLM 이 확정)와, <c>ml_primary</c> 에서 ML 이
/// 확정해도 되는 값(OK)을 낸 경우. 다른 곳은 아래 <see cref="Divergences"/> 로 이름 붙여 고정한다 — 다르다는 것을 모르고 걷지 않게.
/// </para>
/// </summary>
public class AuthoritySnapshotEquivalenceTests
{
    private enum Reply { Ok, Ng, Down }

    private static readonly AuthorityStage[] Stages =
        [AuthorityStage.Shadow, AuthorityStage.Advisory, AuthorityStage.CoPrimary, AuthorityStage.MlPrimary];

    private static EffectiveScenario Scenario() =>
        EffectiveScenario.Resolve(new Scenario { ScenarioId = "demo", Name = "x" }, mlEnabled: true);

    private static InspectionResult? Vlm(Reply r) => r == Reply.Down
        ? null
        : new InspectionResult { Verdict = r == Reply.Ok ? Verdict.OK : Verdict.NG, Confidence = 0.95 };

    private static MlOutcome Ml(Reply r) => r == Reply.Down
        ? MlOutcome.Failure("down")
        : MlOutcome.Success(new MlClassification { Label = r == Reply.Ok ? "ok" : "ng", Confidence = 0.95 });

    private static DecisionLedger Ledger() => new(
        new StoragePaths(new StorageOptions { DataPath = Path.Combine(Path.GetTempPath(), "uvision-snap-" + Guid.NewGuid().ToString("N")) }, AppContext.BaseDirectory),
        new MockVlmProvider(), new NoopClassifier(), ObjectDetectorFactory.Create(new DetectionOptions()), new VlmOptions(),
        NullLogger<DecisionLedger>.Instance);

    private sealed class NoopClassifier : IMlClassifier
    {
        public string Name => "mloop";
        public bool IsEnabled => true;
        public Task<MlClassification> ClassifyAsync(
            ReadOnlyMemory<byte> image, string scenarioId, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();
    }

    /// <summary>사다리가 확정하는 쪽 — 판정원이 아무도 못 확정하면(fail-closed) null.</summary>
    private static string? LadderSettles(AuthorityStage stage, Reply vlm, Reply ml)
    {
        var dual = vlm != Reply.Down && ml != Reply.Down
            ? DualCheckEvaluator.Evaluate(Vlm(vlm)!, vlm == Reply.Ok ? "OK" : "NG", Ml(ml).Result!, 0.7, new StaticConfidenceCalibrator())
            : null;
        var d = AuthorityLadder.Evaluate(stage, vlm != Reply.Down, ml != Reply.Down, dual);
        return d.Posture == InspectionPosture.FailClosed ? null : d.VerdictSource == VerdictSource.Ml ? ScenarioVocabulary.MlTier : ScenarioVocabulary.VlmTier;
    }

    /// <summary>스냅숏 경로의 라우터가 확정하는 단 — 아무도 못 확정하면 null.</summary>
    private static async Task<string?> RouterSettles(AuthorityStage stage, Reply vlm, Reply ml)
    {
        var scenario = Scenario();
        var subject = new LedgerSubject("dec_1", scenario, "2026-11-30T00:00:00.0000000Z", Vlm(vlm), Ml(ml));
        var slices = DecisionLedger.SlicesFor(scenario);
        var snapshot = AuthoritySnapshot.For(stage, slices.KeyOf(subject), slices.Version, DateTimeOffset.UnixEpoch);
        var router = new TieredRouter<LedgerSubject, string>(
            Ledger().Judges(subject), DecisionLedger.PolicyFor(scenario), slices, s => s.DecisionId, snapshot: () => snapshot);
        try
        {
            return (await router.DecideAsync(subject, CancellationToken.None)).Prediction.Provenance.TierId;
        }
        catch (DecisionNotSettledException)
        {
            return null;
        }
    }

    /// <summary>
    /// 다른 곳 — (단계, VLM, ML) → (사다리, 라우터). 사다리는 <c>ml_primary</c> 에서 ML 을 «꼭 답해야 하는 판정원» 으로 다루고
    /// (ML 이 죽으면 fail-closed) ML 이 낸 불량도 그대로 쓴다(VLM 과 어긋나면 검토 막음). 라우터는 아래 단이 못 답하면 위로 올리고,
    /// 꼭 잡을 값(must_catch)은 아래 단이 확정하지 않고 위로 보낸다.
    /// </summary>
    private static readonly Dictionary<(AuthorityStage, Reply, Reply), (string? Ladder, string? Router)> Divergences = new()
    {
        // ML 이 죽었다 — 사다리: fail-closed. 라우터: VLM 이 확정.
        [(AuthorityStage.MlPrimary, Reply.Ok, Reply.Down)] = (null, ScenarioVocabulary.VlmTier),
        [(AuthorityStage.MlPrimary, Reply.Ng, Reply.Down)] = (null, ScenarioVocabulary.VlmTier),
        // ML 이 불량(꼭 잡을 값)을 냈다 — 사다리: ML 이 쓴 판정(VLM 과 어긋나면 검토 막음). 라우터: 위(VLM)로 올려 VLM 이 확정.
        [(AuthorityStage.MlPrimary, Reply.Ok, Reply.Ng)] = (ScenarioVocabulary.MlTier, ScenarioVocabulary.VlmTier),
        [(AuthorityStage.MlPrimary, Reply.Ng, Reply.Ng)] = (ScenarioVocabulary.MlTier, ScenarioVocabulary.VlmTier),
        // ML 이 불량을 냈는데 VLM 이 죽었다 — 사다리: ML 단독 진행. 라우터: 올릴 곳이 없어 확정 못 함.
        [(AuthorityStage.MlPrimary, Reply.Down, Reply.Ng)] = (ScenarioVocabulary.MlTier, null),
    };

    [Fact]
    public async Task SnapshotPath_SettlesLikeTheLadder_EverywhereExceptTheNamedDivergences()
    {
        var replies = new[] { Reply.Ok, Reply.Ng, Reply.Down };
        foreach (var stage in Stages)
        foreach (var vlm in replies)
        foreach (var ml in replies)
        {
            var ladder = LadderSettles(stage, vlm, ml);
            var router = await RouterSettles(stage, vlm, ml);
            var key = (stage, vlm, ml);
            if (Divergences.TryGetValue(key, out var expected))
            {
                Assert.True((ladder, router) == expected,
                    $"{key}: 알려진 차이가 달라졌다 — 사다리 {ladder ?? "없음"} · 라우터 {router ?? "없음"} (기대 {expected.Ladder ?? "없음"} · {expected.Router ?? "없음"})");
            }
            else
            {
                Assert.True(ladder == router,
                    $"{key}: 사다리 {ladder ?? "없음"} 와 스냅숏 경로 {router ?? "없음"} 가 다르다 — 이름 붙인 차이에 없다");
            }
        }
    }
}
