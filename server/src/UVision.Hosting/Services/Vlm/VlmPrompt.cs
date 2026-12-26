using UVision.Api.Models;

namespace UVision.Api.Services.Vlm;

/// <summary>
/// VLM 프롬프트 — provider 간 공유. 판정 일관성을 위해 한 곳에서 정의한다.
/// (원본: server/app/services/vlm/prompt.py)
/// </summary>
public static class VlmPrompt
{
    private const string System =
        "당신은 제조 현장의 비전 검사 판정기다. " +
        "주어진 제품 이미지를 시나리오의 판정 기준에 따라 OK 또는 NG 로 판정한다. " +
        "NG 이면 불량 소견(findings)을 한국어로 구체적으로 기술한다. " +
        "confidence 는 0.0~1.0 사이 소수다(백분율·100 척도 금지 — 예: 95% 는 0.95). 경계 사례일수록 낮춘다. " +
        Unsure;

    // «모름» — 판단할 수 없는 사진을 OK · NG 로 짐작하지 않게 한다. 경계 사례(판단은 되지만 확신이 낮음)와 다르다:
    // 그때는 답하고 confidence 를 낮춘다. 판정 칸의 null 은 출력 스키마가 받는다.
    private const string Unsure =
        "이미지에서 판정 기준으로 판단할 수 없으면(검사 대상이 보이지 않음 · 가려지거나 흐림 · 기준이 다루지 않는 대상) OK 나 NG 로 짐작하지 말고 " +
        "verdict 를 null 로 답하고 findings 에 판단할 수 없는 이유를 쓴다.";

    // 기준에 없는 이상 — 판정과 **다른 물음**이다. 판정 물음에 칸으로 끼우면 모델이 기준에 있는 불량까지 이 칸으로 옮기고 OK 를 준다
    // (같은 사진 300장에서 놓친 불량이 늘었다). 따로 물으면 판정 물음의 글자가 바뀌지 않아 판정이 그대로다.
    private const string UnlistedSystem =
        "당신은 제조 현장의 비전 검사 보조다. OK/NG 판정은 다른 검사가 한다. " +
        "아래 판정 기준이 다루지 않지만 부품 빠짐 · 파손 · 이물처럼 정상이 아닌 것이 보이면 unlisted_anomaly 에 한국어 한 문장으로 쓴다. 없으면 null 이다. " +
        "조명 · 각도 · 배경의 차이나 기준이 허용한 자국, 확실하지 않은 것은 쓰지 않는다.";

    /// <summary>«기준에 없는 이상» 을 묻는 시스템 프롬프트 — 판정 프롬프트(<see cref="BuildSystemPrompt"/>)와 따로다.</summary>
    public static string BuildUnlistedPrompt(ScenarioContext scenario) =>
        $"{UnlistedSystem}\n\n[판정 기준]\n{(string.IsNullOrEmpty(scenario.Criteria) ? "(기준 미지정)" : scenario.Criteria)}" +
        (scenario.DescribedClasses is { Count: > 0 } described
            ? "\n\n[클래스 설명]\n" + string.Join("\n", described.Select(c => $"- {Describe(c)}: {c.Description}"))
            : "");

    // 출력 *형식*(verdict/findings/confidence JSON 의 필드명·타입·enum)은 ironhive 구조화 출력
    // (Output=typeof)의 json_schema 가 grammar 로 강제한다 — 프롬프트로 JSON shape 를 지시하지 않는다
    // (ironhive 0.7.4 에서 셀프호스트 호환 정규화 확인). 단 스키마는 타입만 강제하고 *값 범위/스케일*은
    // 강제하지 못하므로, confidence 의 0~1 스케일 같은 **필드 의미론**은 위 System 프롬프트가 소유한다.
    private const string ClassificationSystem =
        "당신은 제조 현장의 비전 선별 판정기다. " +
        "주어진 이미지가 시나리오가 정한 클래스 중 어느 것인지 하나를 고른다. 좋고 나쁨(OK/NG)을 판정하지 않는다. " +
        "findings 에는 그 클래스를 고른 근거를 한국어로 간단히 쓴다. " +
        "confidence 는 0.0~1.0 사이 소수다(백분율·100 척도 금지 — 예: 95% 는 0.95). 경계 사례일수록 낮춘다. " +
        "이미지가 어느 클래스에도 해당하지 않거나 판단할 수 없으면(대상이 보이지 않음 · 가려지거나 흐림) 짐작하지 말고 class 를 null 로 답하고 " +
        "findings 에 이유를 쓴다.";

    public static string BuildSystemPrompt(ScenarioContext scenario)
    {
        // 선별 — 클래스 목록(id · 표시 이름 · 설명)을 싣고 id 하나를 고르게 한다. 설명이 없는 클래스는 id/이름만으로 시작한다.
        if (scenario.Classes is { Count: > 0 } classes)
        {
            var goal = string.IsNullOrEmpty(scenario.Criteria)
                ? "(기준 미지정 — 클래스 설명에 따른다)"
                : scenario.Criteria;
            return $"{ClassificationSystem}\n\n[판정 기준]\n{goal}\n\n[클래스]\n" +
                   string.Join("\n", classes.Select(c => c.Description is { } d ? $"- {Describe(c)}: {d}" : $"- {Describe(c)}")) +
                   "\n\nclass 는 위 id 중 하나로 답한다. 두 클래스 사이에서 망설여지면 가장 가까운 클래스를 고르고 confidence 를 낮춘다.";
        }
        var criteria = string.IsNullOrEmpty(scenario.Criteria)
            ? "(기준 미지정 — 일반적 외관 결함 기준 적용)"
            : scenario.Criteria;
        var prompt = $"{System}\n\n[판정 기준]\n{criteria}";
        // 클래스 설명 — 검사 시나리오가 클래스(OK · 불량 유형)에 설명을 적었을 때만(없으면 프롬프트는 그대로). 설명은 경계 화이트리스트를
        // 지난 한 줄(제어문자 · 줄바꿈 없음, 400자 이하)이다.
        if (scenario.DescribedClasses is { Count: > 0 } described)
            prompt += "\n\n[클래스 설명]\n" + string.Join("\n", described.Select(c => $"- {Describe(c)}: {c.Description}"));
        // 불량 유형 — 시나리오가 선언했을 때만(이분 판정의 프롬프트는 그대로). id · 표시 이름은 경계 화이트리스트를
        // 지난 값이다. 표시 이름은 유형이 무엇인지 알리는 설명이고, 답은 id 로 한다(출력 enum 이 id 다).
        if (scenario.DefectClasses is { Count: > 0 } defects)
            prompt += "\n\n[불량 유형]\n" +
                      $"NG 이면 defect_class 를 다음 id 중 하나로 답한다: {string.Join(", ", defects.Select(Describe))}. " +
                      "OK 이면 defect_class 는 null 이다. 유형 사이에서 망설여지면 가장 가까운 유형을 고르고 confidence 를 낮춘다.";
        // 오투입 확인 — 기대 품번이 있을 때만 덧붙인다(검사 시나리오의 프롬프트는 그대로).
        // 확인할 수 없으면 «모름»: 불일치는 놓치면 안 되는 값이라 모호하면 짐작하지 않고 사람에게 올린다(기권은 NG 보기로 막아 세운다).
        return scenario.ExpectedPart is { } expected
            ? $"{prompt}\n\n[오투입 확인]\n기대 품번: {expected}\n" +
              "이미지의 부품이 기대 품번과 같으면 OK, 다르면 NG 로 판정한다. 품번을 확인할 수 없으면 verdict 를 null 로 답한다."
            : prompt;
    }

    /// <summary>
    /// few-shot 기준 이미지 앞에 붙이는 표지. NG 기준의 유형 설명이 시나리오가 선언한 유형(id 또는 표시 이름, 대소문자
    /// 무시)이면 [불량 유형] 목록과 같은 <c>id(이름)</c> 로 말해 — 모델이 기준 이미지와 답할 id 를 잇게 — 그 밖의
    /// 설명은 적힌 그대로 둔다.
    /// </summary>
    public static string ReferenceTag(ReferenceImage reference, IReadOnlyList<ScenarioClass>? defectClasses,
        IReadOnlyList<ScenarioClass>? classes = null)
    {
        // 선별의 기준 이미지는 클래스가 표지다 — OK/NG 로 부르지 않는다.
        if (reference.ClassId is { } classId)
        {
            var picked = classes?.FirstOrDefault(c => string.Equals(c.Id, classId, StringComparison.OrdinalIgnoreCase));
            return $"[{(picked is null ? classId : Describe(picked))} 기준]";
        }
        if (reference.Label == ReferenceLabel.Ok) return "[OK 기준]";
        if (string.IsNullOrEmpty(reference.NgLabel)) return "[NG 기준]";
        var declared = defectClasses?.FirstOrDefault(c =>
            string.Equals(c.Id, reference.NgLabel, StringComparison.OrdinalIgnoreCase)
            || string.Equals(c.Label, reference.NgLabel, StringComparison.OrdinalIgnoreCase));
        return $"[NG 기준 — {(declared is null ? reference.NgLabel : Describe(declared))}]";
    }

    private static string Describe(ScenarioClass c) => c.Label is { } label ? $"{c.Id}({label})" : c.Id;
}
