using System.Collections.Concurrent;

namespace UVision.Api.Services.Health;

/// <summary>판정원 역할 이름 — 상태 조회와 기록이 같은 말을 쓴다(<c>GET /health</c> 의 <c>simulated</c> 와 같은 어휘).</summary>
public static class JudgeRoles
{
    public const string Vlm = "vlm";
    public const string Ml = "ml";
    public const string Memory = "memory";
    public const string Training = "training";

    public static readonly IReadOnlyList<string> All = [Vlm, Ml, Memory, Training];
}

/// <summary>한 판정원의 마지막 호출 결과 — 성공과 실패를 따로 기억한다(한쪽이 다른 쪽을 지우지 않는다).</summary>
public sealed record JudgeHealthSnapshot(
    DateTimeOffset? LastSuccessAt, DateTimeOffset? LastErrorAt, string? LastError, int ConsecutiveFailures,
    long? LastDurationMs = null, DateTimeOffset? ReachableAt = null);

/// <summary>
/// 판정원(VLM · ML · 기억 · 학습기) 호출의 마지막 성공 · 마지막 오류 · 연속 실패 수. 콘솔의 «연결 상태» 가 «왜 안 되는가» 를 보이는 근거다 —
/// 판정원 실패는 판정을 막지 않고(degrade) 로그로만 남아 설치자가 알 길이 없었다. 프로세스 안 메모리뿐이고(재시작하면 «아직 호출 없음»),
/// 판정 · 기록의 경로는 이 추적기의 실패와 무관하다(기록은 예외를 던지지 않는다). 재시작을 넘어 남는 것은 <see cref="JudgeOutageLog"/> 의 고장 구간이다.
/// </summary>
public sealed class JudgeHealthTracker(TimeProvider clock, JudgeOutageLog? outages = null)
{
    /// <summary>오류 문구의 길이 상한 — 응답 본문 전체가 실려 화면과 응답을 부풀리지 않게.</summary>
    public const int MaxMessageLength = 300;

    private sealed class Cell
    {
        public readonly object Gate = new();
        public DateTimeOffset? LastSuccessAt, LastErrorAt;
        public string? LastError;
        public int ConsecutiveFailures;
        public long? LastDurationMs;
        public DateTimeOffset? ReachableAt;
        public bool SeenDown;
    }

    private readonly ConcurrentDictionary<string, Cell> _cells = new(StringComparer.Ordinal);

    /// <param name="role">판정원 역할.</param>
    /// <param name="took">답하는 데 걸린 시간 — 닿기는 하지만 느린 판정원을 «연결됨» 과 가른다. 재지 않는 역할은 생략.</param>
    public void Succeeded(string role, TimeSpan? took = null)
    {
        var cell = _cells.GetOrAdd(role, _ => new Cell());
        lock (cell.Gate)
        {
            var now = clock.GetUtcNow();
            cell.LastSuccessAt = now;
            cell.LastDurationMs = took is { } t ? (long)t.TotalMilliseconds : null;
            cell.ConsecutiveFailures = 0;
            (cell.ReachableAt, cell.SeenDown) = (null, false);
            outages?.Succeeded(role, now);
        }
    }

    public void Failed(string role, string? message)
    {
        var cell = _cells.GetOrAdd(role, _ => new Cell());
        var text = string.IsNullOrWhiteSpace(message) ? "알 수 없는 오류" : Truncate(message.Trim());
        lock (cell.Gate)
        {
            var now = clock.GetUtcNow();
            cell.LastErrorAt = now;
            cell.LastError = text;
            cell.ConsecutiveFailures++;
            (cell.ReachableAt, cell.SeenDown) = (null, false);
            outages?.Failed(role, now);
        }
    }

    /// <summary>
    /// 호출이 실패한 뒤 서버에 닿는지 물은 결과 — 닿지 않는 것을 본 다음에 닿아야 «다시 닿는다» 로 적는다. 판정이 되는지는 다음 호출이 정하고,
    /// 그 호출의 결과가 이 표시를 지운다.
    /// </summary>
    public void Reached(string role, bool answers)
    {
        if (!_cells.TryGetValue(role, out var cell)) return;
        lock (cell.Gate)
        {
            if (cell.ConsecutiveFailures == 0) return;
            if (!answers) cell.SeenDown = true;
            else if (cell.SeenDown && cell.ReachableAt is null)
            {
                var now = clock.GetUtcNow();
                cell.ReachableAt = now;
                outages?.Reached(role, now);
            }
        }
    }

    public JudgeHealthSnapshot Read(string role)
    {
        if (!_cells.TryGetValue(role, out var cell)) return new(null, null, null, 0);
        lock (cell.Gate)
            return new(cell.LastSuccessAt, cell.LastErrorAt, cell.LastError, cell.ConsecutiveFailures, cell.LastDurationMs, cell.ReachableAt);
    }

    internal static string Truncate(string message) =>
        message.Length <= MaxMessageLength ? message : message[..MaxMessageLength] + "…";
}
