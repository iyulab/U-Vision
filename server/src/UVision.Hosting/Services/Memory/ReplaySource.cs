using System.Runtime.CompilerServices;
using HoneAI;
using UVision.Api.Storage;

namespace UVision.Api.Services.Memory;

/// <summary>재생 · 곡선이 읽는 판정 한 건 — 판정 id(= 기록 id), 장부 annotation, 그 판정에 붙은 사람 라벨(없으면 null).</summary>
public sealed record LedgerEntry(string SubjectId, IReadOnlyDictionary<string, string>? Annotations, string? HumanLabel);

/// <summary>
/// 결정 장부를 날짜 순으로 읽어 사람 라벨과 잇는다 — 문턱 재생(<see cref="MemoryReplay"/>)과 플라이휠 곡선(<see cref="FlywheelCurve"/>)이
/// 같은 읽기를 쓴다. 라벨은 판정이 든 날의 기록에 붙는다. 장부가 없는 날은 건너뛴다. 읽기 전용이다.
/// </summary>
public static class ReplaySource
{
    /// <param name="window">읽을 날짜 폴더와 그 안에서 셀 시각 — 폴더의 순서대로 읽는다(오래된 날부터).</param>
    public static async IAsyncEnumerable<LedgerEntry> ReadAsync(
        string scenarioId, DayWindow window, ILabelStore labelStore, StoragePaths paths,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        foreach (var day in window.Folders)
        {
            // 재생 · 곡선은 측정이다 — 학습용 흐름의 라벨(문제 큐의 능동 선택 · 운영 화면 즉시 보정)은 어려운 사례로 치우쳐 있어
            // 정답으로 읽지 않는다(메트릭과 같은 규칙). 그 판정은 라벨 없는 판정으로 남는다.
            var labels = (await labelStore.ListAsync(scenarioId, day, cancellationToken))
                .Where(l => l.OperativeLabel is not null && !l.IsLearnStream)
                .ToDictionary(l => l.ImageId, l => l.OperativeLabel!, StringComparer.Ordinal);
            var ledger = paths.LedgerJsonl(scenarioId, day);
            if (!File.Exists(ledger))
                continue;
            await foreach (var record in new JsonlProvenanceSink(ledger).ReadAsync(cancellationToken: cancellationToken))
            {
                if (!window.Holds(record.RecordedAt))
                    continue;
                labels.TryGetValue(record.SubjectId, out var label);
                yield return new LedgerEntry(record.SubjectId, record.Provenance.Annotations, label);
            }
        }
    }
}
