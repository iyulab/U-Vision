using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using UVision.Api.Models;
using UVision.Api.Storage;

namespace UVision.Api.Services.Inspection;

/// <summary>
/// 촬영 기기마다 마지막 알림 하나를 둔다(<c>{DataPath}/edge/tablets/{device_id}.json</c>) — 엔진이 다시 서도 «언제부터 소식이 없는가» 가 남게.
/// 알림은 무인증이라(작업자의 기기) 기기 수를 <see cref="MaxTablets"/> 로 막는다: 넘으면 가장 오래 조용한 것을 버린다.
/// </summary>
public sealed class TabletReports(StoragePaths paths, TimeProvider clock)
{
    public const int MaxTablets = 200;
    public const int MaxDeviceIdLength = 64;
    public const int MaxLabelLength = 80;

    /// <summary>이보다 오래 조용한 기기는 목록에서 뺀다 — 치운 태블릿이 영원히 남지 않게.</summary>
    public static readonly TimeSpan ForgetAfter = TimeSpan.FromDays(30);

    private readonly SemaphoreSlim _gate = new(1, 1);

    private sealed record ReportFile
    {
        [JsonPropertyName("device_id")] public required string DeviceId { get; init; }
        [JsonPropertyName("device_label")] public string? DeviceLabel { get; init; }
        [JsonPropertyName("waiting")] public required int Waiting { get; init; }
        [JsonPropertyName("oldest_captured_at")] public string? OldestCapturedAt { get; init; }
        [JsonPropertyName("reported_at")] public required DateTimeOffset ReportedAt { get; init; }
    }

    /// <exception cref="ArgumentException">기기 id · 이름 · 수 · 시각이 형식을 벗어남.</exception>
    public async Task RecordAsync(TabletReport report, CancellationToken ct)
    {
        if (report.DeviceId.Length > MaxDeviceIdLength)
            throw new ArgumentException($"device_id 는 {MaxDeviceIdLength}자 이하");
        var path = paths.TabletFile(report.DeviceId);
        var label = report.DeviceLabel?.Trim();
        if (label is { Length: > MaxLabelLength } || label?.Any(char.IsControl) == true)
            throw new ArgumentException($"device_label 은 제어 문자 없는 {MaxLabelLength}자 이하");
        if (report.Waiting < 0)
            throw new ArgumentException("waiting 은 0 이상");
        if (report.OldestCapturedAt is { } at && !CaptureTime.TryNormalize(at, out _))
            throw new ArgumentException("oldest_captured_at 은 시간대가 있는 ISO 8601 시각이어야 한다");

        await _gate.WaitAsync(ct);
        try
        {
            if (!File.Exists(path))
            {
                Directory.CreateDirectory(paths.TabletsDir());
                foreach (var old in new DirectoryInfo(paths.TabletsDir()).GetFiles("*.json")
                             .OrderByDescending(f => f.LastWriteTimeUtc).Skip(MaxTablets - 1))
                    old.Delete();
            }
            await StoragePaths.AtomicWriteJsonAsync(path, new ReportFile
            {
                DeviceId = report.DeviceId, DeviceLabel = string.IsNullOrEmpty(label) ? null : label, Waiting = report.Waiting,
                OldestCapturedAt = report.Waiting > 0 ? report.OldestCapturedAt : null, ReportedAt = clock.GetUtcNow(),
            }, ct);
        }
        finally { _gate.Release(); }
    }

    /// <summary>알려진 기기 — 남은 캡처가 많은 것, 오래 조용한 것부터.</summary>
    public async Task<IReadOnlyList<TabletState>> ListAsync(CancellationToken ct)
    {
        if (!Directory.Exists(paths.TabletsDir()))
            return [];
        var now = clock.GetUtcNow();
        var found = new List<TabletState>();
        foreach (var path in Directory.EnumerateFiles(paths.TabletsDir(), "*.json"))
        {
            if (await ReadAsync(path, ct) is not { } r || now - r.ReportedAt > ForgetAfter)
                continue;
            found.Add(new TabletState
            {
                DeviceId = r.DeviceId, DeviceLabel = r.DeviceLabel, Waiting = r.Waiting, OldestCapturedAt = r.OldestCapturedAt,
                ReportedAt = r.ReportedAt.ToString("o", CultureInfo.InvariantCulture),
                SecondsSince = Math.Max(0, (long)(now - r.ReportedAt).TotalSeconds),
            });
        }
        return [.. found.OrderByDescending(t => t.Waiting).ThenByDescending(t => t.SecondsSince).ThenBy(t => t.DeviceId, StringComparer.Ordinal)];
    }

    private static async Task<ReportFile?> ReadAsync(string path, CancellationToken ct)
    {
        try
        {
            await using var stream = await StoragePaths.OpenReadResilientAsync(path, ct);
            return await JsonSerializer.DeserializeAsync<ReportFile>(stream, StoragePaths.Json, ct);
        }
        catch (Exception e) when (e is JsonException or FileNotFoundException) { return null; }
    }
}
