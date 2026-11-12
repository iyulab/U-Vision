using UVision.Edge.Agent.Rules;

namespace UVision.Tests;

internal static class RuleEngineTestExtensions
{
    /// <summary>규칙이 낸 사건만 — 카메라 첫 프레임의 <c>source_state ok</c> 기준선은 소스 상태 시험이 따로 본다.</summary>
    public static IReadOnlyList<RuleEvent> ProcessRules(this RuleEngine engine, TrackFrame frame) =>
        [.. engine.Process(frame).Where(e => e.Kind != "source_state")];
}
