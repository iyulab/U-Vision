using HoneAI.Trust;
using UVision.Api.Configuration;
using UVision.Api.Models;

namespace UVision.Api.Services.Metrics;

/// <summary>
/// 쌓인 불량 점수(<c>ml_ng_score</c>)를 여러 선으로 다시 센다 — 순수 함수. 어느 선에서 약속이 지켜지는지는 제품마다 달라 하나로 정해 둘 수 없다.
/// 증거는 물건으로 센다: 같은 물건의 사진들은 서로 무관한 증거가 아니다.
/// </summary>
public static class StrictnessReplay
{
    /// <summary>16주 — 물건으로 세면 불량이 드물게 쌓여, 권한 근거의 창으로는 표본이 차지 않는다.</summary>
    public const int WindowDays = 112;

    public static readonly double[] Thresholds = [0.01, 0.05, 0.10, 0.25, 0.50];

    public const string Held = "held";
    public const string Broken = "broken";
    public const string Unknown = "unknown";

    private const double Alpha = 0.05;

    public static StrictnessReport Replay(
        string scenarioId, string date, IReadOnlyList<MetricsRow> rows, IReadOnlyList<StoredLabel> labels,
        AuthorityOptions options, Func<string, bool>? isNg = null, Func<string, bool>? isDeclared = null)
    {
        isNg ??= MetricsAggregator.IsBinaryNg;
        // 어려운 사진만 골라 물은 라벨(학습용 출제)은 재는 데 쓰지 않는다 — 메트릭 집계와 같은 규칙이다.
        var truths = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var label in labels)
        {
            if (label.IsLearnStream || label.OperativeLabel is not { } truth) continue;
            if (isDeclared is null || isDeclared(truth)) truths[label.ImageId] = truth;
            else truths.Remove(label.ImageId);
        }

        var model = rows.LastOrDefault(r => r.MlModel is not null)?.MlModel;
        var defects = new Dictionary<string, double>(StringComparer.Ordinal); // 물건 → 불량 사진의 가장 낮은 점수
        var normals = new Dictionary<string, double>(StringComparer.Ordinal); // 물건 → 가장 높은 점수
        foreach (var r in rows)
        {
            if (r.Count is not null || r.Posture == MetricsRow.PostureFailClosed || r.Abstained) continue;
            if (model is not null && !string.Equals(r.MlModel, model, StringComparison.Ordinal)) continue;
            if (r.MlNgScore is not { } score || !truths.TryGetValue(r.ImageId, out var truth)) continue;
            if (isNg(truth)) defects[r.ObjectKey] = defects.TryGetValue(r.ObjectKey, out var low) ? Math.Min(low, score) : score;
            else normals[r.ObjectKey] = normals.TryGetValue(r.ObjectKey, out var high) ? Math.Max(high, score) : score;
        }
        // 한 면이라도 불량인 물건은 불량이다 — 멀쩡한 면의 사진으로 정상에 또 세지 않는다.
        foreach (var part in defects.Keys) normals.Remove(part);

        var limit = 1 - options.RecallFloor;
        return new StrictnessReport
        {
            ScenarioId = scenarioId,
            Date = date,
            WindowDays = WindowDays,
            MissLimit = Math.Round(limit, 10),
            Model = model,
            Defects = defects.Count,
            Normals = normals.Count,
            DefectsNeeded = limit is > 0 and < 1 ? (int)Math.Ceiling(Math.Log(Alpha) / Math.Log(1 - limit) - 1e-9) : 0,
            Lines = [.. Thresholds.Select(t => Line(t, defects.Values, normals.Values, options.RecallFloor))],
        };
    }

    private static StrictnessLine Line(double threshold, IReadOnlyCollection<double> defects, IReadOnlyCollection<double> normals, double floor)
    {
        var caught = defects.Count(s => s >= threshold);
        double? lower = defects.Count == 0 ? null : TeacherLedger.ClopperPearsonLower(caught, defects.Count, Alpha);
        return new StrictnessLine
        {
            Threshold = threshold,
            Missed = defects.Count - caught,
            Passed = normals.Count(s => s < threshold),
            MissUpper95 = 1 - lower,
            State = lower is null ? Unknown : lower >= floor ? Held : (double)caught / defects.Count < floor ? Broken : Unknown,
        };
    }
}
