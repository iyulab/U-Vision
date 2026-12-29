using UVision.Api.Configuration;
using UVision.Api.Storage;

namespace UVision.Api.Services.Questions;

/// <summary>
/// 기준 이미지로 올리려는 사진이 시험지의 것인가. 이미 시험지가 된 사진뿐 아니라 앞으로 시험지가 될 사진도 가린다 — 시험 몫은 묻기 전에
/// 해시로 정해져 있어, 기준 이미지로 먼저 올리고 나중에 답을 붙이는 차례로도 새지 않는다. 바이트가 같은 사본만 알아본다.
/// </summary>
public sealed class ExamReferenceGuard(IInspectionStore inspections, ILabelStore labels, QuestionsOptions questions)
{
    public async Task<(string Date, string ImageId)?> FindAsync(string scenarioId, ReadOnlyMemory<byte> image, CancellationToken ct)
    {
        foreach (var (date, imageId) in await inspections.FindCopiesAsync(scenarioId, image, ct))
        {
            var label = await labels.ReadAsync(scenarioId, date, imageId, ct);
            if (label?.IsExam == true)
                return (date, imageId);
            var group = (await inspections.ReadResultAsync(scenarioId, date, imageId, ct))?.GroupId;
            // 묶음 없는 사진은 문제 큐로만 시험지가 된다 — 이미 답이 붙었으면 다시 묻지 않으므로 시험지가 될 일이 없다.
            if ((group is not null || label?.OperativeLabel is null) && ExamPhotos.Holds(scenarioId, group ?? imageId, questions.ExamShare))
                return (date, imageId);
        }
        return null;
    }
}
