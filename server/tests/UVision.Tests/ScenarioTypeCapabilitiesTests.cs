using UVision.Api.Models;
using UVision.Api.Services.Scenarios;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 유형 능력 선언(AR-12)을 유형마다 고정한다 — 호출처 · 콘솔이 읽는 정본이고, 새 유형을 들일 때 «선언을 빠뜨리면 실패» 하게 하는
/// 가드다. 오투입 확인의 학습 칸은 처음 옮길 때의 동작(학습함)에서 바뀌었다(D-166 — 물을 ML 단이 없다).
/// </summary>
public class ScenarioTypeCapabilitiesTests
{
    [Fact]
    public void EveryVocabularyType_HasExactlyOneDeclaration()
    {
        var declared = ScenarioTypes.All.Select(c => c.Type).ToList();
        Assert.Equal(ScenarioVocabulary.Types.Order(StringComparer.Ordinal), declared.Order(StringComparer.Ordinal));
        Assert.Equal(declared.Count, declared.Distinct().Count());
        foreach (var type in ScenarioVocabulary.Types)
            Assert.Equal(type, ScenarioTypes.Of(type).Type);
    }

    [Fact]
    public void UnknownOrEmptyType_ReadsAsInspection()
    {
        Assert.Equal(ScenarioVocabulary.Inspection, ScenarioTypes.Of(null).Type);
        Assert.Equal(ScenarioVocabulary.Inspection, ScenarioTypes.Of("nonsense").Type);
    }

    // 유형 → (사진 · 학습 · 꼭대기 · 이미지로 정해지는 클래스 · 클래스 설명 · 기대 품번 · v2 전용 · 검출기 판정)
    [Theory]
    [InlineData(ScenarioVocabulary.Inspection, true, true, ScenarioVocabulary.VlmTier, true, true, false, false, false)]
    [InlineData(ScenarioVocabulary.Classification, true, true, ScenarioVocabulary.VlmTier, true, true, false, true, false)]
    [InlineData(ScenarioVocabulary.Verification, true, false, ScenarioVocabulary.VlmTier, false, false, true, false, false)]
    [InlineData(ScenarioVocabulary.Counting, true, false, ScenarioVocabulary.DetectorTier, false, false, false, false, true)]
    [InlineData(ScenarioVocabulary.Monitoring, false, false, null, false, false, false, false, false)]
    public void Declaration_PerType(
        string type, bool takesPhotos, bool trainable, string? topTier, bool imageDecided, bool describes,
        bool needsExpectedPart, bool v2Only, bool detector)
    {
        var c = ScenarioTypes.Of(type);
        Assert.Equal(takesPhotos, c.TakesPhotos);
        Assert.Equal(trainable, c.Trainable);
        Assert.Equal(topTier, c.TopTier);
        Assert.Equal(imageDecided, c.ImageDecidedClasses);
        Assert.Equal(describes, c.DescribesClasses);
        Assert.Equal(needsExpectedPart, c.NeedsExpectedPart);
        Assert.Equal(v2Only, c.V2Only);
        Assert.Equal(detector, c.JudgedByDetector);
    }

    [Fact]
    public void A_Type_Trains_Only_When_The_Ml_Tier_Can_Judge_It_And_Says_Why_Otherwise()
    {
        // 학습한 모델을 물을 단이 없으면 학습은 쓰이지 않는 모델을 만든다(오투입 확인이 그랬다 — D-166).
        foreach (var c in ScenarioTypes.All)
        {
            if (c.Trainable) Assert.True(c.MlCanJudge, c.Type);
            else Assert.False(string.IsNullOrWhiteSpace(c.NotTrainableBecause), c.Type);
        }
    }

    [Fact]
    public void TopTier_IsTheLastAllowedTierWhereTheTypeRoutesJudges()
    {
        // 꼭대기는 그 유형이 쓸 수 있는 단에 든다 — 선언과 어휘가 어긋나면 «꼭대기가 아닌 단을 요구» 하는 검증이 된다.
        foreach (var c in ScenarioTypes.All)
            if (c.TopTier is { } top)
                Assert.Contains(top, c.Tiers);
            else
                Assert.Empty(c.Tiers);
    }
}
