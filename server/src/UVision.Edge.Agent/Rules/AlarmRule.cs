namespace UVision.Edge.Agent.Rules;

/// <summary>구역(또는 프레임 전체) 안 한 종류의 개수 — <c>count</c> 와 <c>alarm</c> 이 같은 정의를 쓴다.</summary>
internal static class ZoneCounter
{
    public static int CountInside(TrackFrame frame, string cls, IReadOnlyList<IReadOnlyList<double>>? polygon)
    {
        var count = 0;
        foreach (var t in frame.Tracks)
            if (t.Class == cls && (polygon is null || Geometry.PointInPolygon(t.GroundX, t.GroundY, polygon)))
                count++;
        return count;
    }
}

/// <summary>
/// <c>alarm</c> — 구역(또는 프레임 전체) 안 개수가 조건(<c>min_count</c> 이상 또는 <c>max_count</c> 이하)을 <c>for_seconds</c> 이상
/// 계속 만족하면 <c>alarm_raised</c> 를 한 번 낸다. 올라간 뒤 조건이 깨진 상태가 <c>clear_seconds</c>(기본 <c>for_seconds</c>) 이상
/// 이어지면 <c>alarm_cleared</c> 를 한 번 낸다 — 올리는 쪽과 내리는 쪽이 각자 지속 시간을 채워야 하므로(히스테리시스) 경계에서 깜빡이는
/// 검출이 경보를 껐다 켰다 하지 않는다. <c>stable_frames</c> · <c>stable_seconds</c> 를 주면 조건을 프레임마다의 개수가 아니라
/// <b>안정된 개수</b>(<c>count</c> 와 같은 정의)로 판정한다 — 올리기 전의 지속 시간이 한두 프레임 순간 튀는 검출(손이 물건을 옮기는 순간)에
/// 처음부터 다시 세어지지 않는다(안정된 구간은 시작 시각부터 지속 시간에 센다). 주지 않으면 프레임마다 판정한다(이전과 같다). 시간은 프레임 시각뿐이다: <b>프레임이 오지 않으면 평가도 없다</b> — 소스가 사라졌을 때
/// «부재 경보» 가 저절로 올라가지 않고 그 사실은 <c>source_state</c> 사건이 알린다.
/// </summary>
internal sealed class AlarmState : IRuleState
{
    private readonly string _scenarioId;
    private readonly StreamRule _rule;
    private readonly string? _zoneId;
    private readonly IReadOnlyList<IReadOnlyList<double>>? _polygon;
    private readonly TimeSpan _raiseAfter;
    private readonly TimeSpan _clearAfter;

    private readonly bool _debounced;

    // 안정화(주어졌을 때만): 같은 개수가 이어진 후보와 마지막으로 안정이 된 개수 — CountZoneState 와 같은 정의.
    private int? _candidate;
    private DateTimeOffset _candidateSince;
    private int _candidateFrames;
    private int? _stableCount;
    private DateTimeOffset _stableSince;

    private bool _raised;
    private DateTimeOffset? _holdSince;     // 올라가기 전: 조건이 연속으로 참이 된 시각 · 올라간 뒤: 조건이 연속으로 거짓이 된 시각
    private DateTimeOffset _raisedAt;

    // 소스가 돌아온 뒤의 재확인(IRuleState.OnSourceRecovered): 알린 적이 있어야 확인할 것이 있다.
    private bool _announced;
    private bool _confirmPending;
    private bool _evaluated;                // 이 프레임이 조건 판정까지 갔다(안정화 중이면 아직 아니다)
    private int _evaluatedCount;
    private DateTimeOffset _evaluatedSince;

    public AlarmState(string scenarioId, StreamRule rule, string cameraRef, StreamZone? zone)
    {
        _scenarioId = scenarioId;
        _rule = rule;
        CameraRef = cameraRef;
        _zoneId = zone?.Id;
        _polygon = zone?.Polygon;
        _raiseAfter = TimeSpan.FromSeconds(rule.ForSeconds ?? 0);
        _clearAfter = TimeSpan.FromSeconds(rule.ClearSeconds ?? rule.ForSeconds ?? 0);
        _debounced = rule.StableFrames is not null || rule.StableSeconds is not null;
    }

    public string RuleId => _rule.Id;

    public string ScenarioId => _scenarioId;

    public string CameraRef { get; }

    public IEnumerable<RuleEvent> OnFrame(TrackFrame frame)
    {
        _evaluated = false;
        var events = Step(frame).ToList();
        if (events.Count > 0)
        {
            _announced = true;
            _confirmPending = false;        // 올림 · 내림 사건이 곧 새 확인이다
        }
        else if (_confirmPending && _evaluated)
        {
            _confirmPending = false;
            events.Add(Event(RuleEventKinds.StateConfirmed, frame.Time, _evaluatedCount, _evaluatedSince, raisedAt: null, state: _raised ? "raised" : "cleared"));
        }
        return events;
    }

    public void OnSourceRecovered()
    {
        // 끊긴 동안은 관찰이 아니다 — 안정 구간 · 지속 시간을 처음부터 다시 센다(알린 상태 _raised 는 그대로: 아직 «마지막으로 알린 것» 이다).
        _candidate = null;
        _candidateFrames = 0;
        _stableCount = null;
        _holdSince = null;
        _confirmPending = _announced;
    }

    private IEnumerable<RuleEvent> Step(TrackFrame frame)
    {
        var count = ZoneCounter.CountInside(frame, _rule.Class, _polygon);
        var runStart = frame.Time;     // 조건이 참(또는 거짓)이 된 개수가 시작된 시각
        if (_debounced)
        {
            if (_candidate != count)
            {
                _candidate = count;
                _candidateSince = frame.Time;
                _candidateFrames = 1;
            }
            else
            {
                _candidateFrames++;
            }

            var stable = _rule.StableSeconds is { } seconds
                ? (frame.Time - _candidateSince).TotalSeconds >= seconds
                : _candidateFrames >= (_rule.StableFrames ?? CountZoneState.DefaultStableFrames);
            if (stable && _stableCount != count)
                (_stableCount, _stableSince) = (count, _candidateSince);

            // 첫 안정이 오기 전에는 판정하지 않는다 — 이 프레임의 개수는 아직 믿을 수 없다.
            if (_stableCount is not { } settled)
                yield break;
            count = settled;
            runStart = _stableSince;
        }

        (_evaluated, _evaluatedCount, _evaluatedSince) = (true, count, runStart);
        var met = _rule.MinCount is { } min ? count >= min : count <= (_rule.MaxCount ?? 0);

        // 올라가기 전에는 «참» 이 이어져야 하고, 올라간 뒤에는 «거짓» 이 이어져야 한다 — 방향만 다른 같은 상태 기계.
        var holding = _raised ? !met : met;
        if (!holding)
        {
            _holdSince = null;
            yield break;
        }

        _holdSince ??= runStart;
        var held = frame.Time - _holdSince.Value;
        if (held < (_raised ? _clearAfter : _raiseAfter))
            yield break;

        var since = _holdSince.Value;
        _holdSince = null;
        if (!_raised)
        {
            _raised = true;
            _raisedAt = frame.Time;
            yield return Event("alarm_raised", frame.Time, count, since, raisedAt: null);
        }
        else
        {
            _raised = false;
            yield return Event("alarm_cleared", frame.Time, count, since, _raisedAt);
        }
    }

    private RuleEvent Event(string kind, DateTimeOffset time, int count, DateTimeOffset since, DateTimeOffset? raisedAt, string? state = null)
    {
        var fields = new Dictionary<string, object?>
        {
            ["rule"] = _rule.Id,
            ["source"] = _rule.Source,
            ["zone"] = _zoneId,
            ["class"] = _rule.Class,
            ["count"] = count,
            ["min_count"] = _rule.MinCount,
            ["max_count"] = _rule.MaxCount,
            ["since"] = since, // 올림은 조건이 참이 되기 시작한 시각, 내림은 조건이 깨지기 시작한 시각
        };
        if (raisedAt is { } at) fields["raised_at"] = at;
        if (state is not null) fields["state"] = state;     // 재확인 사건만 — 올림 · 내림은 사건 종류가 상태다
        return new RuleEvent(_scenarioId, kind, time, RuleData.Of(fields));
    }
}
