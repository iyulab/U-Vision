using System.Globalization;
using UVision.Api.Models;
using UVision.Api.Services.Training;
using UVision.Api.Storage;

namespace UVision.Api.Services.Dataset;

/// <summary>
/// 파일시스템 데이터셋 export. 진실원천 = 사람 라벨 사이드카(<see cref="ILabelStore"/>).
/// 라벨된 image_id 마다 저장 이미지(<see cref="IInspectionStore"/>)를 클래스 폴더로 복사한다.
/// 결과 레코드·라벨 사이드카는 건드리지 않는다(읽기 전용 소비 + 파생 스냅샷).
/// </summary>
public sealed class FileDatasetExporter : IDatasetExporter
{
    private readonly StoragePaths _paths;
    private readonly IInspectionStore _inspections;
    private readonly ILabelStore _labels;

    public FileDatasetExporter(StoragePaths paths, IInspectionStore inspections, ILabelStore labels)
    {
        _paths = paths;
        _inspections = inspections;
        _labels = labels;
    }

    /// <param name="scope">선정 규칙(시나리오 <c>trust.training</c>)과 지금 선언된 라벨.</param>
    public async Task<DatasetExportManifest> ExportAsync(
        string scenarioId, string exportId, TrainingScope scope, CancellationToken cancellationToken = default)
    {
        // 경로 형식 위반(scenarioId/exportId)은 여기서 ArgumentException → 엔드포인트 400.
        var manifestPath = _paths.DatasetManifest(scenarioId, exportId);
        var rules = scope.Rules;

        var candidates = await new TrainingCandidateSource(_inspections, _labels).LoadAsync(scenarioId, cancellationToken);
        var selection = TrainingSetSelector.Select(candidates.Items, scope);

        var items = new List<DatasetItem>();
        var counts = new Dictionary<string, int>(StringComparer.Ordinal);
        var missing = candidates.Orphans;

        foreach (var candidate in selection.Selected)
        {
            var image = await _inspections.ReadImageAsync(scenarioId, candidate.Date, candidate.ImageId, cancellationToken);
            if (image is null)
            {
                // 레코드는 있으나 짝 이미지가 없는 orphan — 스킵, 경고로 집계.
                missing++;
                continue;
            }

            var classDir = candidate.Label.ToLowerInvariant();
            var ext = ExtOf(image.ContentType);
            var dest = Path.Combine(
                _paths.DatasetClassDir(scenarioId, exportId, classDir), candidate.ImageId + ext);
            await StoragePaths.AtomicWriteAsync(dest, image.Data, cancellationToken);

            items.Add(new DatasetItem
            {
                ImageId = candidate.ImageId,
                Date = candidate.Date,
                Label = candidate.Label,
                ClassDir = classDir,
                ImageFile = $"images/{classDir}/{candidate.ImageId}{ext}",
                Stream = candidate.Stream,
            });
            counts[classDir] = counts.GetValueOrDefault(classDir) + 1;
        }

        // 결정론적 출력 — 날짜·image_id 순.
        items.Sort((a, b) =>
        {
            var d = string.CompareOrdinal(a.Date, b.Date);
            return d != 0 ? d : string.CompareOrdinal(a.ImageId, b.ImageId);
        });

        var classes = counts
            .OrderBy(kv => kv.Key, StringComparer.Ordinal)
            .Select(kv => new DatasetClassCount { ClassDir = kv.Key, Count = kv.Value })
            .ToList();

        var warnings = BuildWarnings(classes, missing, rules.MinPerClass);

        var manifest = new DatasetExportManifest
        {
            ExportId = exportId,
            ScenarioId = scenarioId,
            CreatedAt = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture),
            ImagesRoot = $"datasets/{exportId}/images",
            Total = items.Count,
            Classes = classes,
            Warnings = warnings,
            Items = items,
            Selection = new DatasetSelection
            {
                OkRatioCap = rules.OkRatioCap,
                HardNegatives = selection.Selected.Count(c => c.HardNegative),
                DroppedConflicted = selection.DroppedConflicted,
                DroppedOkOverCap = selection.DroppedOkOverCap,
                DroppedUndeclared = selection.DroppedUndeclared > 0 ? selection.DroppedUndeclared : null,
            },
        };

        await StoragePaths.AtomicWriteJsonAsync(manifestPath, manifest, cancellationToken);
        return manifest;
    }

    public Task<IReadOnlyList<string>> ListExportsAsync(
        string scenarioId, CancellationToken cancellationToken = default)
    {
        var dir = _paths.DatasetsDir(scenarioId); // 형식 위반 → ArgumentException(→400)
        if (!Directory.Exists(dir))
            return Task.FromResult<IReadOnlyList<string>>([]);

        // manifest.json 이 있는 export 만(완결된 것), 이름 역순(타임스탬프 id → 최신 먼저).
        var ids = Directory.EnumerateDirectories(dir)
            .Where(d => File.Exists(Path.Combine(d, "manifest.json")))
            .Select(Path.GetFileName)
            .Where(name => name is not null)
            .OrderByDescending(name => name, StringComparer.Ordinal)
            .ToList();
        return Task.FromResult<IReadOnlyList<string>>(ids!);
    }

    public async Task<DatasetExportManifest?> ReadManifestAsync(
        string scenarioId, string exportId, CancellationToken cancellationToken = default)
    {
        var path = _paths.DatasetManifest(scenarioId, exportId); // 형식 위반 → ArgumentException(→400)
        if (!File.Exists(path))
            return null;
        await using var stream = await StoragePaths.OpenReadResilientAsync(path, cancellationToken);
        return await System.Text.Json.JsonSerializer.DeserializeAsync<DatasetExportManifest>(
            stream, StoragePaths.Json, cancellationToken);
    }

    /// <param name="minPerClass">
    /// 클래스당 최소 표본 — 시나리오 <c>trust.training.min_per_class</c>. readiness(<c>build_ready</c>)와 같은 기준이라 관리자가
    /// export 경고와 «빌드 가능» 에서 서로 다른 숫자를 받지 않는다.
    /// </param>
    private static List<string> BuildWarnings(IReadOnlyList<DatasetClassCount> classes, int missing, int minPerClass)
    {
        var warnings = new List<string>();
        if (classes.Count == 0)
            warnings.Add("라벨된 이미지가 없습니다 — export 가 비어 있습니다.");
        else if (classes.Count < 2)
            warnings.Add($"클래스가 1개뿐입니다('{classes[0].ClassDir}') — 이진 분류 학습에는 최소 2개 클래스가 필요합니다.");

        foreach (var c in classes.Where(c => c.Count < minPerClass))
            warnings.Add($"클래스 '{c.ClassDir}' 표본 {c.Count}장 — 학습 기준(시나리오 trust.training.min_per_class) {minPerClass}장 미만(학습 품질 저하 가능).");

        if (missing > 0)
            warnings.Add($"라벨 {missing}건에 대응하는 이미지가 없어 제외했습니다.");

        return warnings;
    }

    private static string ExtOf(string contentType) =>
        contentType.Equals("image/png", StringComparison.OrdinalIgnoreCase) ? ".png" : ".jpg";
}
