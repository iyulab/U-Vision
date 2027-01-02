using System.Globalization;
using UVision.Api.Models;

namespace UVision.Api.Services.Inspection;

/// <summary>한 시나리오의 기록을 구간으로 자르고 세는 순수 함수 — 저장소는 부르는 쪽이 읽는다.</summary>
public static class ResultsSummarizer
{
    /// <summary>구간에 걸친 서버 날짜 폴더(기록 시각의 UTC 날짜).</summary>
    public static IEnumerable<string> Folders(DateTimeOffset from, DateTimeOffset to)
    {
        for (var day = from.UtcDateTime.Date; day < to.UtcDateTime; day = day.AddDays(1))
            yield return day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    }

    public static ScenarioResultsSummary Summarize(
        string scenarioId, IEnumerable<StoredResult> records, IReadOnlyDictionary<string, string> labels,
        DateTimeOffset from, DateTimeOffset to, Func<string, bool> isNg)
    {
        int total = 0, ok = 0, ng = 0, abstained = 0, unjudged = 0, labeled = 0, corrected = 0, toNg = 0, toOk = 0, pending = 0;
        var hours = new SortedDictionary<int, (int Total, int Ng, int Held, int Missed)>();
        var classes = new Dictionary<string, (int Total, int Ng)>(StringComparer.Ordinal);
        foreach (var r in records)
        {
            if (At(r.Timestamp) is not { } recorded || recorded < from || recorded >= to)
                continue;
            total++;
            var held = r.Undecided;
            var missed = false;
            var bad = !held && r.Verdict == Verdict.NG;
            if (r.Unjudged is not null)
                unjudged++;
            else if (held)
                abstained++;
            else if (bad)
                ng++;
            else
                ok++;
            if (!labels.TryGetValue(r.ImageId, out var label))
            {
                if (r.RequiresReview == true) pending++;
            }
            else if (!held)
            {
                labeled++;
                if (!string.Equals(label, r.Class ?? r.Verdict.ToString(), StringComparison.OrdinalIgnoreCase))
                {
                    corrected++;
                    if (isNg(label) != bad)
                    {
                        if (bad) toOk++;
                        else (toNg, missed) = (toNg + 1, true);
                    }
                }
            }
            var taken = At(r.CapturedAt) is { } c && c >= from && c < to ? c : recorded;
            var slot = (int)(taken - from).TotalHours;
            var hour = hours.GetValueOrDefault(slot);
            hours[slot] = (hour.Total + 1, hour.Ng + (bad ? 1 : 0), hour.Held + (held ? 1 : 0), hour.Missed + (missed ? 1 : 0));
            if (!held && r.Class is { } cls)
            {
                var count = classes.GetValueOrDefault(cls);
                classes[cls] = (count.Total + 1, count.Ng + (bad ? 1 : 0));
            }
        }
        return new ScenarioResultsSummary
        {
            ScenarioId = scenarioId, Total = total, Ok = ok, Ng = ng, Abstained = abstained, Unjudged = unjudged, Labeled = labeled, Corrected = corrected,
            CorrectedToNg = toNg, CorrectedToOk = toOk, Pending = pending,
            Hours = [.. hours.Select(h => new ResultsHour { Start = Iso(from.AddHours(h.Key)), Total = h.Value.Total, Ng = h.Value.Ng, Held = h.Value.Held, Missed = h.Value.Missed })],
            Classes = [.. classes.OrderByDescending(c => c.Value.Total).ThenBy(c => c.Key, StringComparer.Ordinal)
                .Select(c => new ResultsClassCount { Class = c.Key, Total = c.Value.Total, Ng = c.Value.Ng })],
        };
    }

    public static string Iso(DateTimeOffset at) => at.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);

    private static DateTimeOffset? At(string? iso) =>
        DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) ? at : null;
}
