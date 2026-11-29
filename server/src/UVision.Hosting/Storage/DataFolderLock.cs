using Microsoft.Extensions.Hosting;
using UVision.Api.Configuration;

namespace UVision.Api.Storage;

/// <summary>
/// 데이터 폴더를 한 프로세스만 쓰게 한다 — 저장소의 직렬화(잠금 · 증분 번호 · append)는 모두 프로세스 안 전제라, 같은 폴더를 두 엔진이
/// 열면 라벨 사이드카 · 시나리오 · 결정 장부가 조용히 어긋난다. 시작할 때 폴더의 잠금 파일을 독점으로 열어 프로세스가 끝날 때까지 쥔다.
/// <para>
/// 배포 전환(새 판이 뜨는 동안 옛 판이 아직 도는 경우)을 위해 <see cref="HandoverGrace"/> 동안은 기다린다. 그래도 못 얻으면 기동을
/// 멈춘다 — 둘째 엔진이 데이터를 쓰기 시작하는 것보다 안 뜨는 쪽이 안전하다(헌법: 데이터 무결 &gt; 가용성). 파일 시스템이 독점 열기를
/// 지원하지 않아 잠금 파일을 만들 수 없을 때(권한 · 읽기 전용)는 확인하지 못했다고 경고만 하고 계속한다.
/// </para>
/// </summary>
public sealed class DataFolderLock(StoragePaths paths, StorageOptions storage, ILogger<DataFolderLock> logger) : IHostedService, IDisposable
{
    public const string FileName = ".u-vision.lock";

    internal static readonly TimeSpan HandoverGrace = TimeSpan.FromSeconds(30);

    private FileStream? _held;

    public async Task StartAsync(CancellationToken cancellationToken)
    {
        if (storage.SingleProcessLock)
            _held = await TryAcquireAsync(paths.Root, HandoverGrace, logger, cancellationToken);
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        Dispose();
        return Task.CompletedTask;
    }

    public void Dispose()
    {
        _held?.Dispose();
        _held = null;
    }

    /// <summary>잠금을 얻어 돌려준다(쥐고 있는 동안 유지). 다른 프로세스가 쥐고 있으면 <paramref name="wait"/> 뒤 던진다.</summary>
    internal static async Task<FileStream?> TryAcquireAsync(
        string root, TimeSpan wait, ILogger logger, CancellationToken cancellationToken)
    {
        string path;
        try
        {
            Directory.CreateDirectory(root);
            path = Path.Combine(root, FileName);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            logger.LogWarning(ex, "데이터 폴더를 만들 수 없어 단일 프로세스 잠금을 확인하지 못했다 ({Root})", root);
            return null;
        }

        var deadline = DateTime.UtcNow + wait;
        for (var announced = false; ; announced = true)
        {
            try
            {
                return new FileStream(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None, bufferSize: 1);
            }
            catch (UnauthorizedAccessException ex)
            {
                logger.LogWarning(ex, "잠금 파일을 열 수 없어 단일 프로세스 잠금을 확인하지 못했다 ({Path})", path);
                return null;
            }
            catch (IOException) when (DateTime.UtcNow < deadline)
            {
                if (!announced)
                    logger.LogWarning("데이터 폴더를 다른 프로세스가 쓰고 있다 — 최대 {Seconds}초 기다린다 ({Root})", (int)wait.TotalSeconds, root);
                await Task.Delay(TimeSpan.FromMilliseconds(500), cancellationToken);
            }
            catch (IOException ex)
            {
                throw new InvalidOperationException(
                    $"데이터 폴더 '{root}' 를 다른 U-Vision 프로세스가 쓰고 있다. 한 데이터 폴더는 한 엔진만 연다 — 다른 엔진을 멈추거나 다른 폴더를 쓴다.", ex);
            }
        }
    }
}
