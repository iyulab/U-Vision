using HoneAI;
using UVision.Api.Models;
using UVision.Api.Services.Scenarios;

namespace UVision.Api.Services.Authority;

/// <summary>
/// 권한 단계(<see cref="AuthorityStage"/>)를 HoneAI 정책 스냅숏 한 장으로 옮긴다 — 순수 함수. 스냅숏이 «어느 단이 어느 조각에서
/// 확정하는가» 의 정본이 되는 길(원장 D-136 ②)의 첫 조각이고, 아직 판정을 정하지 않는다: 판정은 여전히
/// <c>AuthorityLadder</c> 가 정하고, 이 변환이 같은 판정을 내는 곳과 다른 곳은 시험이 고정한다
/// (<c>AuthoritySnapshotEquivalenceTests</c>).
/// <para>
/// 옮겨지는 것은 ML 단의 상태 하나뿐이다. 스냅숏은 단 × 조각마다 <see cref="TrustState"/>(Shadow · Active · Stable)를 갖는데,
/// 사다리의 네 단계 가운데 ML 이 확정하는 것은 <c>ml_primary</c> 뿐이라 <c>ml_primary</c> → <see cref="TrustState.Active"/>,
/// 나머지 셋(<c>shadow</c> · <c>advisory</c> · <c>co_primary</c>) → <see cref="TrustState.Shadow"/> 다. 뒤 둘이 Shadow 인 채로
/// ML 을 보이거나(advisory) 불일치를 막는(co_primary) 것은 스냅숏이 아니라 소비자(UVision)의 자세 규칙이라 여기 담기지 않는다.
/// 다른 단(기억 · 대조 · 검출기)은 항목이 없다 = Shadow — 지금과 같다. <see cref="TrustState.Stable"/> 은 재확인 추첨이 생길 때
/// (<c>RecheckDraw</c> 부재)까지 쓰지 않는다.
/// </para>
/// </summary>
public static class AuthoritySnapshot
{
    /// <summary>스냅숏이 없던 때의 만료 — 이 변환이 만드는 스냅숏은 단계 저장소가 정본이라 만료가 없다.</summary>
    private static readonly DateTimeOffset Forever = DateTimeOffset.MaxValue;

    /// <summary>
    /// 단계 → 스냅숏. <paramref name="sliceKey"/> 는 조각 키(유효 시나리오의 <c>trust.slice_key</c> 로 정한 값 — 지금은 시나리오 id).
    /// <paramref name="sliceKeyVersion"/> 은 조각 키 정의의 판.
    /// </summary>
    public static PolicySnapshot For(
        AuthorityStage stage, string sliceKey, string sliceKeyVersion, DateTimeOffset issuedAt,
        string version = "1") => new()
        {
            Version = version,
            IssuedAt = issuedAt,
            SoftExpiresAt = Forever,
            HardExpiresAt = Forever,
            SliceKeyVersion = sliceKeyVersion,
            Entries =
            [
                new PolicyEntry
                {
                    TierId = ScenarioVocabulary.MlTier,
                    SliceKey = sliceKey,
                    State = stage == AuthorityStage.MlPrimary ? TrustState.Active : TrustState.Shadow,
                },
            ],
        };
}
