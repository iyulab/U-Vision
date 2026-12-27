using System.Globalization;

namespace UVision.Api.Services.Memory;

/// <summary>문턱 재생이 읽는 날짜 창 — 순수 함수. 마지막 날(<c>date</c>)부터 거슬러 올라간다.</summary>
public static class ReplayWindow
{
    /// <summary>한 번에 읽는 날의 상한 — 장부를 날마다 읽는 비용(네트워크 공유에서는 날마다 파일 열기)을 묶는다.</summary>
    public const int MaxDays = 90;

    /// <summary>
    /// 읽을 날짜 폴더와, 그 안에서 실제로 셀 시각. 폴더는 서버 수신 시각의 UTC 날짜라 현지 하루는 폴더 둘에 걸친다 —
    /// <paramref name="utcOffsetMinutes"/>(현지 시각 − UTC, 동쪽이 +)를 주면 현지 자정부터 자정까지만 세도록 앞뒤 폴더를 함께 읽고 시각으로 거른다.
    /// null 이면 날짜 폴더 그대로다(<see cref="DayWindow.From"/> 없음).
    /// </summary>
    /// <exception cref="ArgumentException">날짜 형식 위반, 또는 있을 수 없는 시차(±14시간 밖).</exception>
    public static DayWindow Of(string lastDate, int days, int? utcOffsetMinutes)
    {
        if (utcOffsetMinutes is not { } minutes)
            return new DayWindow(Dates(lastDate, days), null, null);
        if (Math.Abs(minutes) > 14 * 60)
            throw new ArgumentException("utc_offset 은 -840 이상 840 이하(분)여야 합니다", nameof(utcOffsetMinutes));
        var local = Dates(lastDate, days);
        var offset = TimeSpan.FromMinutes(minutes);
        var from = new DateTimeOffset(DateOnly.ParseExact(local[0], "yyyy-MM-dd", CultureInfo.InvariantCulture).ToDateTime(TimeOnly.MinValue), offset);
        var to = from.AddDays(days);
        var first = DateOnly.FromDateTime(from.UtcDateTime);
        var last = DateOnly.FromDateTime(to.UtcDateTime.AddTicks(-1));
        return new DayWindow(
            [.. Enumerable.Range(0, last.DayNumber - first.DayNumber + 1).Select(i => first.AddDays(i).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture))],
            from, to);
    }

    /// <summary>마지막 날부터 <paramref name="days"/> 일, 오래된 날부터 순서대로. 날짜 형식이 아니면 <see cref="ArgumentException"/>.</summary>
    public static IReadOnlyList<string> Dates(string lastDate, int days)
    {
        if (!DateOnly.TryParseExact(lastDate, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var last))
            throw new ArgumentException("날짜 형식은 yyyy-MM-dd 여야 합니다", nameof(lastDate));
        return [.. Enumerable.Range(0, days).Select(i => last.AddDays(i - (days - 1)).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture))];
    }
}

/// <summary>날짜 폴더들과 그 안에서 셀 시각의 구간(<see cref="From"/> 포함 · <see cref="To"/> 제외). 구간이 없으면 폴더의 모든 것을 센다.</summary>
public sealed record DayWindow(IReadOnlyList<string> Folders, DateTimeOffset? From, DateTimeOffset? To)
{
    public bool Holds(DateTimeOffset at) => From is null || (at >= From && at < To);

    /// <summary>ISO-8601 시각 문자열. 읽을 수 없으면 구간이 있을 때는 세지 않는다.</summary>
    public bool Holds(string timestamp) => From is null
        || (DateTimeOffset.TryParse(timestamp, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) && Holds(at));
}
