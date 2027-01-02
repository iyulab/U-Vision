using System.Text.Json;
using UVision.Edge.Agent;
using UVision.Edge.Agent.Rules;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 소스가 <c>ok</c> 로 돌아온 뒤 규칙이 하는 일 — 끊긴 동안은 관찰이 아니므로 안정 구간 · 지속 시간을 처음부터 다시 세고,
/// 이미 알린 값이 있는 규칙은 새 프레임으로 다시 확인한 상태를 <c>state_confirmed</c> 로 한 번 알린다(값이 그대로여도 — 규칙은 변화에만 사건을 내므로
/// 이 사건이 없으면 받는 쪽은 «끊기기 전의 값» 과 «다시 확인한 값» 을 가릴 수 없다).
/// </summary>
public class RuleEngineRecoveryTests
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 13, 9, 0, 0, TimeSpan.Zero);

    private static List<List<double>> Shelf() => [[0.1, 0.1], [0.5, 0.1], [0.5, 0.9], [0.1, 0.9]];

    private static EdgeScenarioConfig Scenario(IEnumerable<StreamRule> rules, List<StreamOutput>? outputs = null) => new()
    {
        ScenarioId = "wh",
        Type = "monitoring",
        Sources = [new StreamSource
        {
            Id = "cam1", CameraRef = "dock-1", Zones = [new StreamZone { Id = "shelf", Polygon = Shelf() }],
            Lines = [new StreamLine { Id = "door", A = [0.5, 0.0], B = [0.5, 1.0] }],
        }],
        Rules = [.. rules],
        Outputs = outputs,
    };

    private static StreamRule Stock(double seconds = 1) => new()
    {
        Id = "stock", Kind = "count", Source = "cam1", Zone = "shelf", Class = "box", StableSeconds = seconds,
    };

    private static StreamRule Traffic() => new() { Id = "traffic", Kind = "count", Source = "cam1", Line = "door", Class = "box" };

    private static StreamRule Presence(double forSeconds = 10, double? clearSeconds = null) => new()
    {
        Id = "intruder", Kind = "alarm", Source = "cam1", Zone = "shelf", Class = "person", MinCount = 1, ForSeconds = forSeconds, ClearSeconds = clearSeconds,
    };

    private static TrackSample Box(string id, double gx = 0.3, double gy = 0.5) => new(id, "box", 0.9, gx - 0.05, gy - 0.1, 0.1, 0.1);

    private static TrackSample Person(double gx = 0.3, double gy = 0.5) => new("p", "person", 0.9, gx - 0.05, gy - 0.2, 0.1, 0.2);

    private static TrackFrame Frame(double seconds, params TrackSample[] tracks) => new("dock-1", (long)seconds, T0.AddSeconds(seconds), tracks);

    private static T Get<T>(RuleEvent e, string key) => e.Data.GetProperty(key).Deserialize<T>()!;

    /// <summary>프레임을 먹이고 규칙이 낸 사건(소스 상태 제외)을 모은다.</summary>
    private static List<RuleEvent> Run(RuleEngine engine, IEnumerable<TrackFrame> frames) => [.. frames.SelectMany(engine.ProcessRules)];

    private static void Lose(RuleEngine engine, double seconds, string state = "no_signal") =>
        engine.OnSourceState(new SourceStateMessage("dock-1", state, T0.AddSeconds(seconds)));

    private static IEnumerable<TrackFrame> Steady(double from, double to, params TrackSample[] tracks) =>
        Enumerable.Range((int)from, (int)(to - from) + 1).Select(s => Frame(s, tracks));

    [Fact]
    public void TheReasonOfASourceState_IsCarried_AlsoToANewScenario_AndGoneWhenItIsOkAgain()
    {
        var engine = new RuleEngine([Scenario([Stock()])]);
        var dark = engine.OnSourceState(new SourceStateMessage("dock-1", "degraded", T0, "dark"));
        Assert.Equal("dark", Get<string>(Assert.Single(dark), "reason"));

        var rebuilt = new RuleEngine([Scenario([Stock(2)])], engine);   // 구성이 바뀌었다 — 새로 선 시나리오도 까닭을 듣는다
        Assert.Equal("dark", Get<string>(Assert.Single(rebuilt.AnnounceInheritedSourceStates(T0.AddSeconds(1))), "reason"));

        var ok = rebuilt.OnSourceState(new SourceStateMessage("dock-1", "ok", T0.AddSeconds(2)));
        Assert.False(Assert.Single(ok).Data.TryGetProperty("reason", out _));
    }

    // --- count ---

    [Fact]
    public void Count_AnUnchangedValueIsConfirmedOnce_ByFramesSeenAfterTheRecovery()
    {
        var engine = new RuleEngine([Scenario([Stock()])]);
        var before = Run(engine, Steady(0, 5, Box("a"), Box("b")));
        Assert.Equal("count_changed", Assert.Single(before).Kind);                 // 처음 안정된 2 — 기준선
        Lose(engine, 6);

        // 돌아온 첫 프레임은 아직 확인이 아니다 — 끊긴 시간(6 → 30)이 «같은 개수가 이어진 시간» 에 들어가면 안 된다.
        Assert.Empty(Run(engine, [Frame(30, Box("a"), Box("b"))]));
        var confirmed = Assert.Single(Run(engine, [Frame(31, Box("a"), Box("b"))]));

        Assert.Equal("state_confirmed", confirmed.Kind);
        Assert.Equal(("stock", "cam1", "shelf", "box", 2), (Get<string>(confirmed, "rule"), Get<string>(confirmed, "source"), Get<string>(confirmed, "zone"), Get<string>(confirmed, "class"), Get<int>(confirmed, "count")));
        Assert.Equal(T0.AddSeconds(31), confirmed.Time);
        Assert.Empty(Run(engine, Steady(32, 40, Box("a"), Box("b"))));              // 한 번만
    }

    [Fact]
    public void Count_AValueThatChangedDuringTheGapIsTheCountChange_NotAConfirmation()
    {
        var engine = new RuleEngine([Scenario([Stock()])]);
        Run(engine, Steady(0, 5, Box("a"), Box("b")));
        Lose(engine, 6);

        var events = Run(engine, Steady(30, 33, Box("a"), Box("b"), Box("c")));

        var changed = Assert.Single(events);                                         // count_changed 가 그 자체로 새 확인이다
        Assert.Equal("count_changed", changed.Kind);
        Assert.Equal((2, 3), (Get<int>(changed, "previous"), Get<int>(changed, "count")));
    }

    [Fact]
    public void Count_ARuleThatNeverReportedHasNothingToConfirm_ItStillStartsWithTheBaseline()
    {
        var engine = new RuleEngine([Scenario([Stock()])]);
        Lose(engine, 0);

        var events = Run(engine, Steady(10, 13, Box("a")));

        var baseline = Assert.Single(events);
        Assert.Equal("count_changed", baseline.Kind);
        Assert.Equal(JsonValueKind.Null, baseline.Data.GetProperty("previous").ValueKind);
    }

    [Fact]
    public void Count_ADegradedSourceThatComesBackIsRecoveryToo()
    {
        var engine = new RuleEngine([Scenario([Stock()])]);
        Run(engine, Steady(0, 5, Box("a")));
        Lose(engine, 6, state: "degraded");
        engine.OnSourceState(new SourceStateMessage("dock-1", "ok", T0.AddSeconds(20)));   // 워커가 ok 를 알렸다

        Assert.Empty(Run(engine, [Frame(21, Box("a"))]));
        Assert.Equal("state_confirmed", Assert.Single(Run(engine, [Frame(22, Box("a"))])).Kind);
    }

    [Fact]
    public void Count_ALineCrossingRuleHasNoSingleValueToConfirm()
    {
        var engine = new RuleEngine([Scenario([Traffic()])]);
        Run(engine, [Frame(0, Box("t", 0.7, 0.5)), Frame(1, Box("t", 0.3, 0.5))]);          // 선을 한 번 넘었다
        Lose(engine, 2);

        Assert.Empty(Run(engine, Steady(30, 35, Box("t", 0.3, 0.5))));
    }

    // --- alarm ---

    [Fact]
    public void Alarm_ARaisedAlarmIsConfirmedAfterTheRecovery_WithoutRaisingAgain()
    {
        var engine = new RuleEngine([Scenario([Presence(forSeconds: 3)])]);
        var before = Run(engine, Steady(0, 4, Person()));
        Assert.Equal("alarm_raised", Assert.Single(before).Kind);
        Lose(engine, 5);

        var events = Run(engine, Steady(30, 36, Person()));

        var confirmed = Assert.Single(events);                                       // 두 번째 alarm_raised(이중 호출)가 아니다
        Assert.Equal("state_confirmed", confirmed.Kind);
        Assert.Equal(("intruder", "raised", 1), (Get<string>(confirmed, "rule"), Get<string>(confirmed, "state"), Get<int>(confirmed, "count")));
        Assert.Equal(T0.AddSeconds(30), confirmed.Time);                              // 비안정 경보는 돌아온 첫 평가에서 확인
    }

    [Fact]
    public void Alarm_AClearedAlarmIsConfirmedToo()
    {
        var engine = new RuleEngine([Scenario([Presence(forSeconds: 2, clearSeconds: 2)])]);
        var before = Run(engine, [.. Steady(0, 3, Person()), .. Steady(4, 8)]);
        Assert.Equal(["alarm_raised", "alarm_cleared"], before.Select(e => e.Kind));
        Lose(engine, 9);

        var confirmed = Assert.Single(Run(engine, Steady(30, 33)));

        Assert.Equal(("state_confirmed", "cleared"), (confirmed.Kind, Get<string>(confirmed, "state")));
    }

    [Fact]
    public void Alarm_TheGapDoesNotCountTowardsTheHoldTime()
    {
        var engine = new RuleEngine([Scenario([Presence(forSeconds: 10)])]);
        Assert.Empty(Run(engine, Steady(0, 5, Person())));                           // 5 초 지속 — 아직 올라가지 않았다
        Lose(engine, 6);

        // 끊기기 전 5 초 + 끊긴 24 초가 합쳐져 돌아오자마자 올라가면 안 된다 — 보지 않은 시간이다.
        Assert.Empty(Run(engine, Steady(30, 38, Person())));
        var raised = Assert.Single(Run(engine, [Frame(40, Person())]));
        Assert.Equal("alarm_raised", raised.Kind);
        Assert.Equal(T0.AddSeconds(30), Get<DateTimeOffset>(raised, "since"));
    }

    [Fact]
    public void Alarm_ARuleThatNeverAnnouncedAnythingHasNothingToConfirm()
    {
        var engine = new RuleEngine([Scenario([Presence(forSeconds: 100)])]);
        Run(engine, Steady(0, 3, Person()));
        Lose(engine, 4);

        Assert.Empty(Run(engine, Steady(30, 40, Person())));
    }

    [Fact]
    public void Alarm_AStableAlarmRestartsItsStabilityWindowAfterTheRecovery()
    {
        var rule = new StreamRule
        {
            Id = "empty", Kind = "alarm", Source = "cam1", Zone = "shelf", Class = "box", MaxCount = 0, ForSeconds = 2, StableSeconds = 1,
        };
        var engine = new RuleEngine([Scenario([rule])]);
        Assert.Equal("alarm_raised", Assert.Single(Run(engine, Steady(0, 6))).Kind);
        Lose(engine, 7);

        Assert.Empty(Run(engine, [Frame(30)]));                                       // 안정 구간이 다시 차기 전 — 판정 없음
        var confirmed = Assert.Single(Run(engine, [Frame(31)]));
        Assert.Equal(("state_confirmed", "raised"), (confirmed.Kind, Get<string>(confirmed, "state")));
    }

    // --- 출력 필터 ---

    [Fact]
    public void Outputs_AConfirmationRidesWithTheRulesOwnEvents()
    {
        List<StreamOutput> onlyCounts = [new() { Event = "count_changed", Rule = "stock" }];
        var engine = new RuleEngine([Scenario([Stock()], onlyCounts)]);
        Run(engine, Steady(0, 5, Box("a")));
        Lose(engine, 6);

        // 규칙의 사건을 받겠다고 했으면 «그 값을 다시 확인했다» 도 받는다 — 아니면 받는 쪽은 영영 낡은 값으로 읽는다.
        Run(engine, [Frame(30, Box("a"))]);
        Assert.Equal("state_confirmed", Assert.Single(Run(engine, [Frame(31, Box("a"))])).Kind);
    }

    [Fact]
    public void Outputs_NoConfirmationForARuleWhoseEventsAreNotRequested()
    {
        List<StreamOutput> onlySource = [new() { Event = "source_state" }];
        var engine = new RuleEngine([Scenario([Stock()], onlySource)]);
        Run(engine, Steady(0, 5, Box("a")));
        Lose(engine, 6);

        Assert.Empty(Run(engine, Steady(30, 35, Box("a"))));
    }
}
