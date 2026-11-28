using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>
/// 판정 한 건의 판정원별 답 — 결과 표의 판정원별 열(원장 D-129 · D-135)이 읽는 보기(<c>GET /results/sources</c>).
/// 그 날의 결정 장부 한 파일에서만 만든다 — 판정원을 다시 부르지 않고 레코드도 고치지 않는다. 장부 줄이 없는 판정(옛 기록 ·
/// 장부 쓰기 실패)은 목록에 없다 — 받는 쪽이 «기록 없음» 으로 보인다(지어내지 않는다).
/// </summary>
public sealed record JudgeSources
{
    [JsonPropertyName("image_id")] public required string ImageId { get; init; }

    /// <summary>
    /// 실제로 답을 쓴 판정원(<c>vlm</c> · <c>ml</c>) — 결과 v2 의 <c>settled_by</c> 와 같은 값. 판정 불가(fail-closed) · 기권이거나
    /// 장부 줄에 실제 결정이 적히지 않았으면 생략.
    /// </summary>
    [JsonPropertyName("operative")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Operative { get; init; }

    /// <summary>판정원마다 한 칸 — 단 순서(아래 단 먼저).</summary>
    [JsonPropertyName("judges")] public required IReadOnlyList<JudgeAnswer> Judges { get; init; }
}

/// <summary>판정원 한 단의 답.</summary>
public sealed record JudgeAnswer
{
    /// <summary>단 이름(시나리오 judges 의 이름 — <c>memory</c> · <c>match</c> · <c>ml</c> · <c>vlm</c> …).</summary>
    [JsonPropertyName("tier")] public required string Tier { get; init; }

    /// <summary>판정자 종류 — <c>system1</c> · <c>ml</c> · <c>vlm</c>.</summary>
    [JsonPropertyName("kind")] public required string Kind { get; init; }

    /// <summary>
    /// 관찰 전용 라우터가 이 단에 적은 결과(<c>settled</c> · <c>shadowed</c> · <c>escalated</c> · <c>abstained</c>). 정책 스냅숏이
    /// 없으면 꼭대기 단이 늘 <c>settled</c> 다 — «실제로 쓴 답» 은 <see cref="JudgeSources.Operative"/> 가 말한다.
    /// </summary>
    [JsonPropertyName("outcome")] public required string Outcome { get; init; }

    /// <summary>이 단이 낸 클래스 — 기권했거나 장부에 답이 적히지 않았으면 생략.</summary>
    [JsonPropertyName("class")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Class { get; init; }

    /// <summary>이 단의 수치 — 뜻은 <see cref="ScoreKind"/> 가 말한다. 없으면 생략.</summary>
    [JsonPropertyName("score")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? Score { get; init; }

    /// <summary>
    /// 수치의 뜻 — <c>self_report</c>(VLM 이 스스로 말한 확신, 보정되지 않은 값) · <c>probability</c>(전용 모델의 확률) ·
    /// <c>distance</c>(기억 단의 최근접 코사인 거리 — 작을수록 닮음). 수치가 없으면 생략.
    /// </summary>
    [JsonPropertyName("score_kind")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ScoreKind { get; init; }

    /// <summary>단이 남긴 사유(기권 이유 등) — 없으면 생략.</summary>
    [JsonPropertyName("detail")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Detail { get; init; }
}
