using System.Globalization;
using HoneAI;
using UVision.Api.Models;
using UVision.Api.Storage;

namespace UVision.Api.Services.Inspection;

/// <summary>
/// 판정원별 답 읽기 — 그 날의 결정 장부 한 파일에서 판정마다 <see cref="JudgeSources"/> 를 만든다(결과 표의 판정원별 열).
/// <b>읽기 전용</b>이고 레코드를 읽지 않는다: 단별 답은 장부의 annotation 에만 있다(<see cref="DecisionLedger.Annotations"/> ·
/// <c>memory:*</c>). 단별 답을 적기 전의 옛 줄은 실제로 쓴 단의 클래스만(<c>operative:class</c>) 채우고 수치는 비운다.
/// </summary>
public sealed class JudgeSourcesReader(StoragePaths paths)
{
    /// <exception cref="ArgumentException">scenario_id · date 형식 위반 — 엔드포인트에서 400.</exception>
    public async Task<IReadOnlyList<JudgeSources>> ReadAsync(
        string scenarioId, string date, CancellationToken cancellationToken)
    {
        var ledger = paths.LedgerJsonl(scenarioId, date); // 형식 위반 → ArgumentException
        if (!File.Exists(ledger))
            return [];
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var list = new List<JudgeSources>();
        await foreach (var line in new JsonlProvenanceSink(ledger).ReadAsync(cancellationToken: cancellationToken))
        {
            // 한 판정의 첫 줄만(근거 보기와 같은 규칙).
            if (!seen.Add(line.SubjectId))
                continue;
            list.Add(From(line.SubjectId, line.Provenance));
        }
        return list;
    }

    internal static JudgeSources From(string imageId, PredictionProvenance provenance)
    {
        var a = provenance.Annotations ?? new Dictionary<string, string>();
        // 기권한 판정은 실제로 쓴 판정원이 없다(operative:abstained) — 꼭대기가 기권했다.
        var operative = a.GetValueOrDefault("operative:source") is "vlm" or "ml" && !a.ContainsKey("operative:abstained")
            ? a["operative:source"]
            : null;
        // Shadow 단계의 전용 모델은 침묵 수집이다 — 응답 · 레코드가 그 답을 숨기므로(작업자가 보지 않는다) 이 보기도 숨긴다.
        var shadow = a.GetValueOrDefault("operative:stage") == "shadow";
        var judges = (provenance.Path ?? [])
            .Where(step => !(shadow && step.Kind == JudgeKind.Ml))
            .Select(step => Answer(step, a, operative))
            .ToList();
        return new JudgeSources { ImageId = imageId, Operative = operative, Judges = judges };
    }

    private static JudgeAnswer Answer(TierStep step, IReadOnlyDictionary<string, string> a, string? operative)
    {
        var kind = step.Kind.ToString().ToLowerInvariant();
        var answer = new JudgeAnswer
        {
            Tier = step.TierId,
            Kind = kind,
            Outcome = PathStepV2.OutcomeName(step.Outcome),
            Detail = string.IsNullOrEmpty(step.Detail) ? null : step.Detail,
        };
        if (step.Outcome == StepOutcome.Abstained)
            return answer;
        return kind switch
        {
            "vlm" => answer with
            {
                Class = a.GetValueOrDefault(DecisionLedger.Annotations.VlmClass) ?? OperativeClass(a, operative, "vlm"),
                Score = Number(a, DecisionLedger.Annotations.VlmConfidence),
                ScoreKind = a.ContainsKey(DecisionLedger.Annotations.VlmConfidence) ? "self_report" : null,
            },
            "ml" => answer with
            {
                Class = a.GetValueOrDefault(DecisionLedger.Annotations.MlLabel) ?? OperativeClass(a, operative, "ml"),
                Score = Number(a, DecisionLedger.Annotations.MlConfidence),
                ScoreKind = a.ContainsKey(DecisionLedger.Annotations.MlConfidence) ? "probability" : null,
            },
            _ when step.TierId == "match" => answer with { Class = a.GetValueOrDefault(DecisionLedger.Annotations.MatchClass) },
            _ when step.TierId == "memory" => answer with
            {
                Class = a.GetValueOrDefault("memory:agreed_class"),
                Score = Number(a, "memory:nearest_distance"),
                ScoreKind = a.ContainsKey("memory:nearest_distance") ? "distance" : null,
            },
            _ => answer,
        };
    }

    /// <summary>단별 답을 적기 전의 옛 줄 — 이 단이 실제로 쓴 단이면 그 클래스만 안다.</summary>
    private static string? OperativeClass(IReadOnlyDictionary<string, string> a, string? operative, string kind) =>
        operative == kind ? a.GetValueOrDefault("operative:class") : null;

    private static double? Number(IReadOnlyDictionary<string, string> a, string key) =>
        a.TryGetValue(key, out var v) && double.TryParse(v, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : null;
}
