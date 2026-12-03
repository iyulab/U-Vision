using UVision.Api.Services.Questions;
using Xunit;

namespace UVision.Tests;

public class QuestionSelectorTests
{
    private static QuestionCandidate C(string id, double? uncertainty) => new(id, "2026-10-31", uncertainty);

    private static Dictionary<string, string> Ann(string? distance, string? agreed)
    {
        var a = new Dictionary<string, string>();
        if (distance is not null) a["memory:nearest_distance"] = distance;
        if (agreed is not null) a["memory:agreed_class"] = agreed;
        return a;
    }

    [Fact]
    public void NoCandidates_PicksNothing() =>
        Assert.Null(QuestionSelector.Pick([], new QuestionPolicy(0.0), new Random(1)));

    [Fact]
    public void PicksTheMostUncertain_AndRecordsTheScoreAsTheReason()
    {
        var pick = QuestionSelector.Pick([C("a", 0.02), C("b", 1.04), C("c", 0.30)], new QuestionPolicy(0.0), new Random(1))!;

        Assert.Equal("b", pick.Candidate.ImageId);
        Assert.Equal(QuestionReason.Uncertain, pick.Reason);
        Assert.Equal(1.04, pick.Score);
    }

    [Fact]
    public void Ties_GoToTheFirstCandidate_SoTheSameInputGivesTheSameAnswer()
    {
        var pick = QuestionSelector.Pick([C("first", 0.5), C("second", 0.5)], new QuestionPolicy(0.0), new Random(7))!;
        Assert.Equal("first", pick.Candidate.ImageId);
    }

    [Fact]
    public void WithoutAnyMemorySignal_StartsAtRandom_WithNoScore()
    {
        var pick = QuestionSelector.Pick([C("a", null), C("b", null), C("c", null)], new QuestionPolicy(0.0), new Random(3))!;

        Assert.Equal(QuestionReason.ColdStart, pick.Reason);
        Assert.Null(pick.Score);
    }

    [Fact]
    public void RandomFloorOfOne_AlwaysPicksAtRandom_AndOfZero_NeverDoes()
    {
        var pool = new[] { C("a", 0.9), C("b", 0.1), C("c", 0.2), C("d", null) };

        var always = Enumerable.Range(0, 50).Select(i => QuestionSelector.Pick(pool, new QuestionPolicy(1.0), new Random(i))!).ToList();
        var never = Enumerable.Range(0, 50).Select(i => QuestionSelector.Pick(pool, new QuestionPolicy(0.0), new Random(i))!).ToList();

        Assert.All(always, p => { Assert.Equal(QuestionReason.RandomFloor, p.Reason); Assert.Null(p.Score); });
        Assert.All(never, p => Assert.Equal("a", p.Candidate.ImageId));
        Assert.True(always.Select(p => p.Candidate.ImageId).Distinct().Count() > 1); // 한 사진에 몰리지 않는다
    }

    [Fact]
    public void EveryPick_RecordsThePoolSizeAndTheFloorItWasMadeUnder()
    {
        var pool = new[] { C("a", 0.9), C("b", 0.1), C("c", 0.2), C("d", null) };

        var uncertain = QuestionSelector.Pick(pool, new QuestionPolicy(0.0), new Random(1))!;
        var floor = QuestionSelector.Pick(pool, new QuestionPolicy(1.0), new Random(1))!;
        var cold = QuestionSelector.Pick([C("x", null), C("y", null)], new QuestionPolicy(0.25), new Random(1))!;

        Assert.Equal((QuestionReason.Uncertain, 4, 0.0), (uncertain.Reason, uncertain.PoolSize, uncertain.RandomFloor));
        Assert.Equal((QuestionReason.RandomFloor, 4, 1.0), (floor.Reason, floor.PoolSize, floor.RandomFloor));
        Assert.Equal((QuestionReason.ColdStart, 2, 0.25), (cold.Reason, cold.PoolSize, cold.RandomFloor));
    }

    [Fact]
    public void RandomFloor_MixesInAboutThatShareOfRandomPicks()
    {
        var pool = new[] { C("a", 0.9), C("b", 0.1), C("c", 0.2) };
        var rng = new Random(11);
        var picks = Enumerable.Range(0, 2000).Select(_ => QuestionSelector.Pick(pool, new QuestionPolicy(0.25), rng)!).ToList();

        var share = picks.Count(p => p.Reason == QuestionReason.RandomFloor) / 2000.0;
        Assert.InRange(share, 0.20, 0.30);
    }

    [Fact]
    public void Signals_RankDisagreementAboveEveryDistance_AndFartherAboveNearer()
    {
        var disagree = QuestionSignals.UncertaintyFromAnnotations(Ann("0.04", agreed: null));   // 이웃이 갈림
        var far = QuestionSignals.UncertaintyFromAnnotations(Ann("0.40", agreed: "OK"));        // 문턱 밖이지만 한 클래스
        var near = QuestionSignals.UncertaintyFromAnnotations(Ann("0.01", agreed: "OK"));

        Assert.True(disagree > far);
        Assert.True(far > near);
        Assert.Equal(1.04, disagree);
    }

    [Fact]
    public void Signals_AreNullWhenTheMemoryLeftNoDistance()
    {
        Assert.Null(QuestionSignals.UncertaintyFromAnnotations(null));
        Assert.Null(QuestionSignals.UncertaintyFromAnnotations(Ann(null, agreed: null)));
        Assert.Null(QuestionSignals.UncertaintyFromAnnotations(new Dictionary<string, string> { ["memory:nearest_distance"] = "x" }));
    }

    [Fact]
    public void ClassMemoryUncertainty_NormalisesByThePredictedClassThreshold_AndASplitNeighbourhoodRanksAbove()
    {
        var thresholds = ClassMemoryUncertainty.Thresholds(
            Enumerable.Range(0, 10).Select(i => ("SCRATCH", 0.10 + i * 0.01)).Concat(Enumerable.Range(0, 9).Select(i => ("dent", 0.5))));

        Assert.True(thresholds.ContainsKey("scratch")); // 클래스 id 는 대소문자 무시
        Assert.False(thresholds.ContainsKey("DENT")); // 9장 — 문턱을 잡기에 모자란다
        var tau = thresholds["SCRATCH"];
        Assert.Equal(0.3 / tau, ClassMemoryUncertainty.Of(new("a", "d", null, PredictedClass: "SCRATCH", MemoryDistance: 0.3), thresholds)!.Value, 9);
        Assert.Equal(1 + 0.1 / tau, ClassMemoryUncertainty.Of(new("b", "d", null, PredictedClass: "SCRATCH", MemoryDistance: 0.1, MemorySplit: true), thresholds)!.Value, 9);
        Assert.Null(ClassMemoryUncertainty.Of(new("c", "d", null, PredictedClass: "DENT", MemoryDistance: 0.9), thresholds)); // 문턱 없는 클래스
        Assert.Null(ClassMemoryUncertainty.Of(new("e", "d", null, PredictedClass: "SCRATCH"), thresholds)); // 기억 거리 없음
    }

    [Fact]
    public void PickClassification_DrawsUnscoredCandidatesAtTheirPoolShare_AsColdStart_EvenWithoutARandomFloor()
    {
        // 긁힘은 문턱이 섰고(점수 있음) 찍힘은 아직 없다 — 찍힘 사진은 풀의 몫(1/4)만큼 대표 표본으로 나가야 언젠가 문턱을 갖는다.
        QuestionCandidate[] pool =
        [
            new("dent", "d", null, PredictedClass: "DENT"),
            new("s1", "d", 0.4, PredictedClass: "SCRATCH"), new("s2", "d", 0.9, PredictedClass: "SCRATCH"), new("s3", "d", 0.2, PredictedClass: "SCRATCH"),
        ];
        var rng = new Random(3);
        var picks = Enumerable.Range(0, 4000).Select(_ => QuestionSelector.PickClassification(pool, new QuestionPolicy(0), rng)).ToList();

        var dent = picks.Where(p => p.Candidate.ImageId == "dent").ToList();
        Assert.InRange(dent.Count / 4000.0, 0.22, 0.28);
        Assert.All(dent, p => Assert.Equal(QuestionReason.ColdStart, p.Reason));
        Assert.All(dent, p => Assert.Equal(4, p.PoolSize)); // 뽑힐 확률 1 / PoolSize 를 다시 만들 수 있게
        // 나머지는 불확실 순위 — 가장 헷갈린 s2 만
        Assert.All(picks.Except(dent), p => Assert.Equal(("s2", QuestionReason.Uncertain), (p.Candidate.ImageId, p.Reason)));
    }

    [Fact]
    public void PickClassification_AbstainedFirst_AndTheRandomRuleIsUniform()
    {
        QuestionCandidate[] pool = [new("a", "d", 0.9, PredictedClass: "X"), new("hard", "d", null, Abstained: true)];
        Assert.Equal(("hard", QuestionReason.Abstained), Tuple(QuestionSelector.PickClassification(pool, new QuestionPolicy(0), new Random(1))));
        Assert.Equal(QuestionReason.Random, QuestionSelector.PickClassification([pool[0]], null, new Random(1)).Reason);

        static (string, string) Tuple(QuestionPick p) => (p.Candidate.ImageId, p.Reason);
    }
}
