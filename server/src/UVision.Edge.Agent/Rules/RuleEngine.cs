using System.Text.Json;

namespace UVision.Edge.Agent.Rules;

/// <summary>워커가 알리는 카메라 상태 — <c>ok</c> · <c>no_signal</c>(영상이 끊김) · <c>degraded</c>(보이지만 품질이 나쁨).</summary>
/// <param name="Reason"><c>ok</c> 가 아닌 까닭 — <see cref="SourceStates.Reasons"/> 의 값이거나 null(워커가 말하지 않음).</param>
public sealed record SourceStateMessage(string CameraRef, string State, DateTimeOffset Time, string? Reason = null);

public static class SourceStates
{
    public const string Ok = "ok";
    public const string NoSignal = "no_signal";
    public const string Degraded = "degraded";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal) { Ok, NoSignal, Degraded };

    /// <summary>영상이 너무 어두워 볼 수 없다.</summary>
    public const string Dark = "dark";

    public static readonly IReadOnlySet<string> Reasons = new HashSet<string>(StringComparer.Ordinal) { Dark };
}

/// <summary>
/// 규칙 평가기 — 엔진이 준 구성(<see cref="EdgeScenarioConfig"/>)의 스트림 감시 시나리오를 읽어 규칙마다 상태 기계를 세우고,
/// 워커의 프레임을 먹여 <b>사건</b>을 낸다. 순수하다: 시계도 파일도 소켓도 모른다 — 시간은 프레임의 시각이고 입력은 호출자가 넣는다
/// (파일 재생 가짜 워커 · 시험이 하드웨어 없이 같은 코드를 돌린다). 호출은 직렬이라고 가정한다.
/// <para>
/// <b>카메라 별칭이 열쇠다</b>: 프레임과 소스 상태는 노드 로컬 카메라 별칭(<c>camera_ref</c>)으로 오고, 같은 별칭을 쓰는 모든 시나리오의 소스에
/// 간다. <b>소스 소실은 침묵이 아니라 사건이다</b>(W-2 · W-6): 워커가 <c>no_signal</c> 을 알리거나 연결이 끊기면(<see cref="OnWorkerLost"/>)
/// 그 카메라를 쓰는 시나리오마다 <c>source_state</c> 사건이 나가고, 프레임이 다시 오면 <c>ok</c> 로 돌아온다. 처음 상태는 <c>ok</c> 로 보되, 첫 프레임이 오면 <c>ok</c> 기준선 사건을 한 번 낸다(<see cref="AnnounceFirstContact"/>).
/// </para>
/// <para>
/// 구성을 믿되 깨지 않는다: 엔진 경계가 검증한 값이지만 에이전트는 구성 사본을 디스크에서 다시 읽으므로, 가리키는 소스 · 구역 · 선이
/// 없는 규칙은 던지지 않고 <see cref="Skipped"/> 에 사유를 남기고 건너뛴다(상태 보고로 알릴 수 있게).
/// </para>
/// </summary>
public sealed class RuleEngine
{
    private readonly List<IRuleState> _states = [];
    private readonly Dictionary<string, List<OutputFilter>?> _outputs = new(StringComparer.Ordinal);
    private readonly List<string> _skipped = [];
    private readonly Dictionary<string, List<(string ScenarioId, string SourceId)>> _cameras = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string> _cameraState = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string> _cameraReason = new(StringComparer.Ordinal);   // ok 가 아닌 까닭 — 워커가 말한 카메라만
    private readonly Dictionary<string, string> _scenarioKeys = new(StringComparer.Ordinal);
    private readonly HashSet<string> _fresh = new(StringComparer.Ordinal);   // 이 구성에서 새로 서거나 바뀌어 처음부터 시작한 시나리오
    private readonly HashSet<(string ScenarioId, string Camera)> _sourceAnnounced = [];   // 소스 상태 사건을 한 번이라도 받은 (시나리오, 카메라) — 첫 프레임의 ok 기준선은 여기 없을 때만

    private sealed record OutputFilter(string Event, string? Rule);

    /// <param name="scenarios">엔진이 준 구성의 시나리오들 — 스트림 감시(<c>monitoring</c>)만 쓴다.</param>
    /// <param name="carryOver">이전 평가기 — 구성이 바뀌어 다시 지을 때, <b>소스와 규칙이 그대로인 시나리오</b>의 규칙 상태(올라간 경보 ·
    /// 안정 구간 · 통과 합계)와 카메라 상태를 이어받는다. 바뀐 시나리오는 처음부터 시작한다(기준선 사건을 다시 낸다). 이어받지 않으면
    /// 구성이 바뀔 때마다 올라간 경보가 잊혀 «올림» 이 두 번 나간다.</param>
    public RuleEngine(IEnumerable<EdgeScenarioConfig> scenarios, RuleEngine? carryOver = null)
    {
        foreach (var scenario in scenarios)
        {
            if (scenario.Type != "monitoring") continue;
            var key = JsonSerializer.Serialize(new { scenario.Sources, scenario.Rules });
            _scenarioKeys[scenario.ScenarioId] = key;
            _outputs[scenario.ScenarioId] = scenario.Outputs is null
                ? null
                : [.. scenario.Outputs.Select(o => new OutputFilter(o.Event, o.Rule))];
            foreach (var source in scenario.Sources ?? [])
            {
                if (!_cameras.TryGetValue(source.CameraRef, out var list))
                    _cameras[source.CameraRef] = list = [];
                list.Add((scenario.ScenarioId, source.Id));
            }
            if (carryOver is not null && carryOver._scenarioKeys.TryGetValue(scenario.ScenarioId, out var previousKey) && previousKey == key)
            {
                _states.AddRange(carryOver._states.Where(s => s.ScenarioId == scenario.ScenarioId));
                _skipped.AddRange(carryOver._skipped.Where(s => s.StartsWith(scenario.ScenarioId + "/", StringComparison.Ordinal)));
                _sourceAnnounced.UnionWith(carryOver._sourceAnnounced.Where(a => a.ScenarioId == scenario.ScenarioId));
                continue;
            }
            _fresh.Add(scenario.ScenarioId);
            foreach (var rule in scenario.Rules ?? [])
                if (Build(scenario, rule) is { } state)
                    _states.Add(state);
        }

        if (carryOver is not null)
            foreach (var (camera, state) in carryOver._cameraState)
                if (_cameras.ContainsKey(camera))
                {
                    _cameraState[camera] = state;
                    if (carryOver._cameraReason.TryGetValue(camera, out var reason)) _cameraReason[camera] = reason;
                }
    }

    /// <summary>건너뛴 규칙과 사유 — 비어 있어야 정상이다.</summary>
    public IReadOnlyList<string> Skipped => _skipped;

    /// <summary>이 평가기가 돌리는 규칙 수.</summary>
    public int RuleCount => _states.Count;

    /// <summary>시나리오가 보는 카메라 별칭들 — 워커가 열어야 할 카메라 목록이다.</summary>
    public IReadOnlyCollection<string> CameraRefs => _cameras.Keys;

    private IRuleState? Build(EdgeScenarioConfig scenario, StreamRule rule)
    {
        var source = scenario.Sources?.FirstOrDefault(s => s.Id == rule.Source);
        if (source is null)
            return Skip(scenario, rule, $"소스 {rule.Source} 가 없다");

        StreamZone? zone = null;
        if (rule.Zone is not null)
        {
            zone = source.Zones?.FirstOrDefault(z => z.Id == rule.Zone);
            if (zone is not { Polygon.Count: >= 3 } || zone.Polygon.Any(p => p.Count != 2))
                return Skip(scenario, rule, $"구역 {rule.Zone} 이 없거나 꼭짓점이 3개 미만이다");
        }

        switch (rule.Kind)
        {
            case "count" when rule.Line is not null:
                return source.Lines?.FirstOrDefault(l => l.Id == rule.Line) is { A.Count: 2, B.Count: 2 } line
                    ? new CountLineState(scenario.ScenarioId, rule, source.CameraRef, line)
                    : Skip(scenario, rule, $"선 {rule.Line} 이 없거나 끝점이 둘이 아니다");
            case "count":
                return new CountZoneState(scenario.ScenarioId, rule, source.CameraRef, zone);
            case "alarm" when rule.ForSeconds is > 0 && (rule.MinCount is null) != (rule.MaxCount is null):
                return new AlarmState(scenario.ScenarioId, rule, source.CameraRef, zone);
            case "alarm":
                return Skip(scenario, rule, "alarm 은 for_seconds 와 min_count/max_count 중 하나가 필요하다");
            default:
                return Skip(scenario, rule, $"모르는 규칙 종류 {rule.Kind}");
        }
    }

    private IRuleState? Skip(EdgeScenarioConfig scenario, StreamRule rule, string reason)
    {
        _skipped.Add($"{scenario.ScenarioId}/{rule.Id}: {reason}");
        return null;
    }

    /// <summary>프레임 하나를 먹이고, 그 프레임에서 난 사건(출력 필터를 통과한 것만)을 돌려준다.</summary>
    public IReadOnlyList<RuleEvent> Process(TrackFrame frame)
    {
        // 프레임이 왔다 = 영상이 돌아왔다. 워커가 따로 ok 를 알리지 않아도 소실 상태가 풀린다(degraded 는 워커가 알릴 때까지 유지).
        var events = _cameraState.TryGetValue(frame.CameraRef, out var state) && state == SourceStates.NoSignal
            ? [.. OnSourceState(new SourceStateMessage(frame.CameraRef, SourceStates.Ok, frame.Time))]
            : new List<RuleEvent>();

        events.AddRange(AnnounceFirstContact(frame));

        foreach (var rule in _states)
        {
            if (rule.CameraRef != frame.CameraRef) continue;
            foreach (var e in rule.OnFrame(frame))
                if (Allowed(e, rule.RuleId))
                    events.Add(e);
        }
        return events;
    }

    /// <summary>
    /// 카메라의 첫 프레임이 왔다 — 아직 소스 상태 사건을 낸 적 없는 시나리오마다 <c>source_state ok</c>(<c>previous: null</c>)를 한 번 낸다.
    /// «처음 상태는 ok 로 본다» 만으로는 정상 재생 중 소스가 장부에도 화면에도 나타나지 않아 «소스가 ok 로 보인다» 를 말없이 가정하게 된다 —
    /// 실제 프레임 도착이 근거인 기준선이다(개수의 처음 안정 값이 <c>previous: null</c> 로 오는 것과 같은 모양). 이미 소스 상태가 알려진
    /// (소실 · 검출 이상 · 되살림) 시나리오와 구성 교체로 이어받은 시나리오에는 다시 내지 않는다.
    /// </summary>
    private List<RuleEvent> AnnounceFirstContact(TrackFrame frame)
    {
        var events = new List<RuleEvent>();
        if (!_cameras.TryGetValue(frame.CameraRef, out var users)) return events;
        var state = _cameraState.GetValueOrDefault(frame.CameraRef, SourceStates.Ok);
        foreach (var (scenarioId, sourceId) in users)
        {
            if (!_sourceAnnounced.Add((scenarioId, frame.CameraRef)) || state != SourceStates.Ok) continue;
            var e = new RuleEvent(scenarioId, "source_state", frame.Time, RuleData.Of(new Dictionary<string, object?>
            {
                ["source"] = sourceId,
                ["camera"] = frame.CameraRef,
                ["state"] = SourceStates.Ok,
                ["previous"] = null,
            }));
            if (Allowed(e, ruleId: "")) events.Add(e);
        }
        return events;
    }

    /// <summary>
    /// 워커가 카메라 상태를 알렸다 — 바뀐 경우에만(처음 상태는 <c>ok</c> 로 보고, 첫 프레임의 기준선은 <see cref="AnnounceFirstContact"/>) 그 카메라를 쓰는 시나리오마다 <c>source_state</c> 사건 하나.
    /// 모르는 카메라 · 모르는 상태 · 같은 상태의 반복은 사건이 없다.
    /// </summary>
    public IReadOnlyList<RuleEvent> OnSourceState(SourceStateMessage message)
    {
        if (!SourceStates.All.Contains(message.State) || !_cameras.TryGetValue(message.CameraRef, out var users))
            return [];
        var previous = _cameraState.GetValueOrDefault(message.CameraRef, SourceStates.Ok);
        if (previous == message.State)
            return [];
        _cameraState[message.CameraRef] = message.State;
        if (message.Reason is { } why) _cameraReason[message.CameraRef] = why;
        else _cameraReason.Remove(message.CameraRef);

        // ok 가 아니었다가 돌아왔다 — 끊긴 동안은 관찰이 아니다(규칙이 지속 시간을 다시 세고 알린 값을 다시 확인한다).
        // 프레임이 오지 않는 사이 평가가 없다는 것은 규칙의 약속이고, 그 사이를 «이어진 시간» 으로 세는 것은 보지 않은 시간을 근거로 삼는 것이다.
        if (message.State == SourceStates.Ok)
            foreach (var rule in _states)
                if (rule.CameraRef == message.CameraRef)
                    rule.OnSourceRecovered();

        var events = new List<RuleEvent>();
        foreach (var (scenarioId, sourceId) in users)
        {
            _sourceAnnounced.Add((scenarioId, message.CameraRef));
            var e = new RuleEvent(scenarioId, "source_state", message.Time, RuleData.Of(WithReason(message.CameraRef, new Dictionary<string, object?>
            {
                ["source"] = sourceId,
                ["camera"] = message.CameraRef,
                ["state"] = message.State,
                ["previous"] = previous,
            })));
            if (Allowed(e, ruleId: ""))
                events.Add(e);
        }
        return events;
    }

    /// <summary>
    /// 이 구성에서 새로 서거나 바뀐 시나리오에게, 이미 <c>ok</c> 가 아닌 카메라의 상태를 알린다 — 카메라가 소실된 동안 시나리오가 새로 배정되면 그 시나리오는
    /// 소실 순간을 겪지 않았으므로(평가기는 카메라 단위로 상태를 쥔다) 알려 주지 않으면 «소실은 침묵이 아니라 사건» 이라는 약속의 틈이 된다.
    /// 구성을 교체한 직후 한 번 부른다(<see cref="at"/> 은 호출자의 시계).
    /// </summary>
    public IReadOnlyList<RuleEvent> AnnounceInheritedSourceStates(DateTimeOffset at)
    {
        var events = new List<RuleEvent>();
        foreach (var (camera, users) in _cameras)
        {
            if (!_cameraState.TryGetValue(camera, out var state) || state == SourceStates.Ok) continue;
            foreach (var (scenarioId, sourceId) in users)
            {
                if (!_fresh.Contains(scenarioId)) continue;
                _sourceAnnounced.Add((scenarioId, camera));
                var e = new RuleEvent(scenarioId, "source_state", at, RuleData.Of(WithReason(camera, new Dictionary<string, object?>
                {
                    ["source"] = sourceId,
                    ["camera"] = camera,
                    ["state"] = state,
                    ["previous"] = SourceStates.Ok,
                })));
                if (Allowed(e, ruleId: "")) events.Add(e);
            }
        }
        return events;
    }

    /// <summary>까닭은 있을 때만 싣는다 — 없는 사건의 모양은 그대로다.</summary>
    private Dictionary<string, object?> WithReason(string camera, Dictionary<string, object?> data)
    {
        if (_cameraReason.TryGetValue(camera, out var reason)) data["reason"] = reason;
        return data;
    }

    /// <summary>워커와의 연결이 끊겼다 — 알려진 모든 카메라가 소실로 바뀐다(이미 소실인 것은 그대로). 연결이 돌아와 프레임이 오면 풀린다.</summary>
    public IReadOnlyList<RuleEvent> OnWorkerLost(DateTimeOffset time) =>
        [.. _cameras.Keys.SelectMany(camera => OnSourceState(new SourceStateMessage(camera, SourceStates.NoSignal, time)))];

    // outputs 생략 = 규칙이 낼 수 있는 모든 사건. 있으면 목록에 있는 것만(rule 을 적었으면 그 규칙의 것만; source_state 는 규칙이 없다).
    // state_confirmed 는 규칙의 사건을 받겠다는 사람에게 따라간다 — 규칙이 알린 값을 «다시 확인했다» 는 그 값과 한 묶음이라, 빠지면 받는 쪽은 영영 낡은 값으로 읽는다.
    private bool Allowed(RuleEvent e, string ruleId) =>
        !_outputs.TryGetValue(e.ScenarioId, out var filters) || filters is null
        || filters.Any(f => f.Event == e.Kind && (f.Rule is null || f.Rule == ruleId))
        || (e.Kind == RuleEventKinds.StateConfirmed
            && filters.Any(f => f.Event is "count_changed" or "alarm_raised" or "alarm_cleared" && (f.Rule is null || f.Rule == ruleId)));
}
