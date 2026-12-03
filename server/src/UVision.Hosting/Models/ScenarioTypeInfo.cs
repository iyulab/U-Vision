using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>
/// 한 시나리오 유형이 엔진에서 하는 일 — 콘솔이 유형 이름으로 분기하지 않고 이것을 읽어 쓸 수 없는 단추를 감춘다.
/// 정본은 서버의 유형 선언이다.
/// </summary>
public sealed record ScenarioTypeInfo
{
    [JsonPropertyName("type")] public required string Type { get; init; }

    /// <summary>사진 한 장을 판정하는가(기준 이미지 · 데이터셋 · 학습 · 권한 사다리 · 모델 판이 쌓이는 표면).</summary>
    [JsonPropertyName("takes_photos")] public required bool TakesPhotos { get; init; }

    /// <summary>사람 라벨로 분류 모델을 학습하는가.</summary>
    [JsonPropertyName("trainable")] public required bool Trainable { get; init; }

    /// <summary>학습하지 않으면 그 이유 — 데이터셋 · 학습 요청이 409 로 거절될 때의 문장과 같다.</summary>
    [JsonPropertyName("not_trainable_because")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? NotTrainableBecause { get; init; }

    /// <summary>전용 ML 이 판정 단에 들 수 있는가 — ML 이 판정 권한을 받는 격상의 전제.</summary>
    [JsonPropertyName("ml_can_judge")] public required bool MlCanJudge { get; init; }

    /// <summary>이 유형이 쓸 수 있는 판정 단.</summary>
    [JsonPropertyName("tiers")] public required IReadOnlyList<string> Tiers { get; init; }
}
