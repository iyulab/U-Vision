using UVision.Api.Models;

namespace UVision.Api.Services.Training;

/// <summary>
/// 모델이 배운 클래스 — 순수 함수. 모델은 배우지 않은 클래스의 사진에도 아는 클래스 하나로 자신 있게 답하고, 사진만 보고 «모르는 클래스» 라고 말하지
/// 못한다. 그래서 무엇을 배웠는지는 답이 아니라 학습 데이터에서 읽어 판에 적어 두고, 판정과 겨루기가 이것으로 가른다.
/// </summary>
public static class ModelClasses
{
    /// <summary>데이터셋이 가르치는 클래스 — 사람 라벨의 철자 그대로, 대소문자만 다른 것은 하나로.</summary>
    public static IReadOnlyList<string> Of(DatasetExportManifest dataset) =>
        [.. dataset.Items.Select(i => i.Label).Distinct(StringComparer.OrdinalIgnoreCase).Order(StringComparer.Ordinal)];

    /// <summary>배운 클래스를 모르면(<paramref name="taught"/> 가 null — 데이터셋 없이 등록한 판) 모두 배운 것으로 본다.</summary>
    public static bool Knows(IReadOnlyList<string>? taught, string label) =>
        taught is null || taught.Contains(label, StringComparer.OrdinalIgnoreCase);
}
