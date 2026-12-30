using System.Globalization;
using System.Text.Json;
using UVision.Api.Models;

namespace UVision.Api.Storage;

/// <summary>
/// <c>{DataPath}/{scenarioId}/{yyyy-MM-dd}/{image_id}.(jpg|png|json)</c> 파일시스템 저장소.
/// 날짜는 결과 timestamp(UTC)에서 도출한다 — 캡처와 레코드가 같은 날짜 디렉토리에 모인다.
/// </summary>
public sealed class FileInspectionStore : IInspectionStore
{
    /// <summary>한 날의 레코드를 함께 여는 수 — 파일마다 여는 값이 커서(백신 검사 · 느린 디스크) 하나씩 열면 하루 수천 건이 분 단위가 된다.</summary>
    private const int ReadParallelism = 16;

    private readonly StoragePaths _paths;

    public FileInspectionStore(StoragePaths paths) => _paths = paths;

    public async Task SaveAsync(
        ReadOnlyMemory<byte> image,
        string ext,
        StoredResult result,
        CancellationToken cancellationToken = default)
    {
        var date = StoragePaths.DateBucketOf(result.Timestamp);
        var imagePath = _paths.ImageFile(result.ScenarioId, date, result.ImageId, ext);
        var resultPath = _paths.ResultFile(result.ScenarioId, date, result.ImageId);

        // 표지를 레코드보다 먼저 — 사이에서 멈추면 짝 없는 표지가 남을 뿐이고(읽을 때 치운다), 거꾸로면 아무도 찾지 못하는 «판정 못함» 이 남는다.
        var marker = _paths.UnjudgedMarker(result.ScenarioId, date, result.ImageId);
        if (result.Unjudged is not null)
            await StoragePaths.AtomicWriteAsync(marker, ReadOnlyMemory<byte>.Empty, cancellationToken);

        // 이미지 먼저, json 으로 커밋 — json 존재 = 완결 레코드.
        await StoragePaths.AtomicWriteAsync(imagePath, image, cancellationToken);
        await StoragePaths.AtomicWriteJsonAsync(resultPath, result, cancellationToken);

        if (result.JudgedAt is not null)
            DropMarker(marker);
    }

    /// <summary>레코드를 쓰는 중일 수 있는 표지는 이 시간 동안 치우지 않는다.</summary>
    private static readonly TimeSpan MarkerGrace = TimeSpan.FromMinutes(10);

    public async Task<IReadOnlyList<(string Date, StoredResult Result)>> ListUnjudgedAsync(
        string scenarioId, CancellationToken cancellationToken = default)
    {
        var dir = _paths.UnjudgedDir(scenarioId); // 형식 위반이면 ArgumentException(→400)
        var found = new List<(string Date, StoredResult Result)>();
        if (!Directory.Exists(dir))
            return found;
        foreach (var marker in new DirectoryInfo(dir).EnumerateFiles("*" + StoragePaths.UnjudgedExtension))
        {
            var (date, imageId) = StoragePaths.ParseUnjudgedMarker(marker.Name);
            var record = await ReadResultAsync(scenarioId, date, imageId, cancellationToken);
            if (record?.Unjudged is not null)
                found.Add((date, record));
            else if (record is not null || DateTime.UtcNow - marker.LastWriteTimeUtc > MarkerGrace)
                DropMarker(marker.FullName);
        }
        found.Sort((a, b) => NewestFirst(b.Result, a.Result));
        return found;
    }

    /// <summary>표지는 파생 색인이라 지우지 못해도 저장은 성공이다 — 다음 읽기가 다시 치운다.</summary>
    private static void DropMarker(string path)
    {
        try { File.Delete(path); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    public async Task<IReadOnlyList<StoredResult>> ListAsync(
        string scenarioId, string date, CancellationToken cancellationToken = default)
    {
        var dir = _paths.DateDir(scenarioId, date); // 형식 위반이면 ArgumentException(→400)
        var results = new List<StoredResult>();
        if (!Directory.Exists(dir))
            return results;

        await Parallel.ForEachAsync(
            Directory.EnumerateFiles(dir, "*.json").Where(p => !p.EndsWith(".label.json", StringComparison.OrdinalIgnoreCase)),
            new ParallelOptions { MaxDegreeOfParallelism = ReadParallelism, CancellationToken = cancellationToken },
            async (jsonPath, ct) =>
            {
                await using var stream = await StoragePaths.OpenReadResilientAsync(jsonPath, ct);
                if (await JsonSerializer.DeserializeAsync<StoredResult>(stream, StoragePaths.Json, ct) is { } result)
                    lock (results) results.Add(result);
            });

        // image_id 는 시각을 담지 않는 무작위 id 라 파일 이름순은 시간순이 아니다 — 쪽 조회와 같은 «최신 먼저, 같은 시각이면 이름순».
        results.Sort(NewestFirst);
        return results;
    }

    private static readonly Comparison<StoredResult> NewestFirst = (a, b) =>
    {
        var byTime = TimeOf(b).CompareTo(TimeOf(a));
        return byTime != 0 ? byTime : string.CompareOrdinal(a.ImageId, b.ImageId);
    };

    private static DateTimeOffset TimeOf(StoredResult r) =>
        DateTimeOffset.TryParse(r.Timestamp, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var t)
            ? t
            : DateTimeOffset.MinValue;

    public async Task<ResultPage> ListPageAsync(
        string scenarioId, string date, int limit, string? cursor, CancellationToken cancellationToken = default)
    {
        if (limit < 1)
            throw new ArgumentOutOfRangeException(nameof(limit), limit, "limit 는 1 이상");
        var after = cursor is null ? ((long, string)?)null : ParseCursor(cursor);
        var dir = _paths.DateDir(scenarioId, date); // 형식 위반이면 ArgumentException(→400)
        if (!Directory.Exists(dir))
            return new ResultPage([], null);

        // 디렉터리 목록만 읽는다(이름 + 기록 시각) — 레코드 본문은 이 쪽 몫만 연다. 최신 먼저, 같은 시각이면 이름 순.
        var entries = new DirectoryInfo(dir).EnumerateFiles("*.json")
            .Where(f => !f.Name.EndsWith(".label.json", StringComparison.OrdinalIgnoreCase))
            .Select(f => (Ticks: f.LastWriteTimeUtc.Ticks, Stem: Path.GetFileNameWithoutExtension(f.Name), Path: f.FullName))
            .OrderByDescending(e => e.Ticks)
            .ThenBy(e => e.Stem, StringComparer.Ordinal)
            .ToList();

        var start = after is { } c
            ? entries.FindIndex(e => e.Ticks < c.Item1 || (e.Ticks == c.Item1 && string.CompareOrdinal(e.Stem, c.Item2) > 0))
            : 0;
        if (start < 0)
            return new ResultPage([], null);

        var items = new List<StoredResult>(limit);
        var last = start - 1;
        for (var i = start; i < entries.Count && items.Count < limit; i++)
        {
            last = i;
            await using var stream = await StoragePaths.OpenReadResilientAsync(entries[i].Path, cancellationToken);
            if (await JsonSerializer.DeserializeAsync<StoredResult>(stream, StoragePaths.Json, cancellationToken) is { } result)
                items.Add(result);
        }

        var more = last + 1 < entries.Count && last >= start;
        return new ResultPage(items, more ? FormatCursor(entries[last].Ticks, entries[last].Stem) : null);
    }

    private static string FormatCursor(long ticks, string stem) => ticks.ToString(CultureInfo.InvariantCulture) + "." + stem;

    // 커서는 서버가 낸 값 그대로여야 한다 — 모양이 다르면 거부(변형하지 않는다). 이름 부분은 id 화이트리스트를 통과해야 한다.
    private static (long, string) ParseCursor(string cursor)
    {
        var dot = cursor.IndexOf('.');
        if (dot < 1 || dot == cursor.Length - 1
            || !long.TryParse(cursor.AsSpan(0, dot), NumberStyles.None, CultureInfo.InvariantCulture, out var ticks))
            throw new ArgumentException("읽을 수 없는 cursor", nameof(cursor));
        return (ticks, StoragePaths.Id(cursor[(dot + 1)..]));
    }

    public async Task<StoredResult?> ReadResultAsync(
        string scenarioId, string date, string imageId,
        CancellationToken cancellationToken = default)
    {
        var path = _paths.ResultFile(scenarioId, date, imageId); // 형식 위반이면 ArgumentException(→400)
        if (!File.Exists(path))
            return null;
        await using var stream = await StoragePaths.OpenReadResilientAsync(path, cancellationToken);
        return await JsonSerializer.DeserializeAsync<StoredResult>(stream, StoragePaths.Json, cancellationToken);
    }

    public async Task<InspectionImage?> ReadImageAsync(
        string scenarioId, string date, string imageId,
        CancellationToken cancellationToken = default)
    {
        var dir = _paths.DateDir(scenarioId, date); // 형식 위반이면 ArgumentException(→400)
        if (!Directory.Exists(dir))
            return null;

        var safeId = StoragePaths.Id(imageId); // 형식 위반이면 ArgumentException(→400)
        // stem 매칭(ext 무관) — 단, 같은 stem 의 결과 json({image_id}.json)은 이미지가 아니므로 제외.
        var file = Directory.EnumerateFiles(dir).FirstOrDefault(f =>
            Path.GetFileNameWithoutExtension(f) == safeId
            && !Path.GetExtension(f).Equals(".json", StringComparison.OrdinalIgnoreCase));
        if (file is null)
            return null;

        var data = await StoragePaths.ReadAllBytesResilientAsync(file, cancellationToken);
        return new InspectionImage(data, ContentTypeOf(file));
    }

    public async Task<IReadOnlyList<(string Date, string ImageId)>> FindCopiesAsync(
        string scenarioId, ReadOnlyMemory<byte> image, CancellationToken cancellationToken = default)
    {
        var found = new List<(string, string)>();
        foreach (var date in await ListDatesAsync(scenarioId, cancellationToken))
            foreach (var file in new DirectoryInfo(_paths.DateDir(scenarioId, date)).EnumerateFiles())
            {
                if (file.Extension.ToLowerInvariant() is ".json" or ".tmp" || file.Length != image.Length)
                    continue;
                var data = await StoragePaths.ReadAllBytesResilientAsync(file.FullName, cancellationToken);
                if (image.Span.SequenceEqual(data))
                    found.Add((date, Path.GetFileNameWithoutExtension(file.Name)));
            }
        return found;
    }

    public Task<IReadOnlySet<string>> ListImageIdsAsync(
        string scenarioId, string date, CancellationToken cancellationToken = default)
    {
        var dir = _paths.DateDir(scenarioId, date); // 형식 위반이면 ArgumentException(→400)
        if (!Directory.Exists(dir))
            return Task.FromResult<IReadOnlySet<string>>(new HashSet<string>(StringComparer.Ordinal));
        // ReadImageAsync 와 같은 규칙 — stem 이 id, json(레코드 · 라벨 사이드카)은 사진이 아니다. 임시 파일(.tmp)도 사진이 아니다.
        var ids = Directory.EnumerateFiles(dir)
            .Where(f => !Path.GetExtension(f).Equals(".json", StringComparison.OrdinalIgnoreCase)
                && !Path.GetExtension(f).Equals(".tmp", StringComparison.OrdinalIgnoreCase))
            .Select(Path.GetFileNameWithoutExtension)
            .OfType<string>()
            .ToHashSet(StringComparer.Ordinal);
        return Task.FromResult<IReadOnlySet<string>>(ids);
    }

    public Task<int> CountAsync(string scenarioId, string date, CancellationToken cancellationToken = default)
    {
        var dir = _paths.DateDir(scenarioId, date); // 형식 위반이면 ArgumentException(→400)
        return Task.FromResult(!Directory.Exists(dir)
            ? 0
            : Directory.EnumerateFiles(dir, "*.json").Count(p => !p.EndsWith(".label.json", StringComparison.OrdinalIgnoreCase)));
    }

    public Task<IReadOnlyList<string>> ListDatesAsync(
        string scenarioId, CancellationToken cancellationToken = default)
    {
        var dir = _paths.ScenarioDir(scenarioId); // 형식 위반이면 ArgumentException(→400)
        if (!Directory.Exists(dir))
            return Task.FromResult<IReadOnlyList<string>>([]);

        // 서브디렉토리 중 yyyy-MM-dd 로 파싱되는 것만(references 등은 자동 제외), 최신 먼저.
        var dates = Directory.EnumerateDirectories(dir)
            .Select(Path.GetFileName)
            .Where(name => name is not null
                && DateOnly.TryParseExact(name, "yyyy-MM-dd", CultureInfo.InvariantCulture,
                    DateTimeStyles.None, out _))
            .OrderByDescending(name => name, StringComparer.Ordinal)
            .ToList();
        return Task.FromResult<IReadOnlyList<string>>(dates!);
    }

    private static string ContentTypeOf(string file) =>
        Path.GetExtension(file).Equals(".png", StringComparison.OrdinalIgnoreCase)
            ? "image/png"
            : "image/jpeg";
}
