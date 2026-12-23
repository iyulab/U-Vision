using System.Runtime.CompilerServices;

namespace UVision.Tests;

/// <summary>
/// 한 번의 시험 실행이 만드는 임시 파일을 한 폴더에 모으고 실행이 끝나면 통째로 지운다. 시험마다 스스로 지우는지에 기대지 않는다 —
/// 하나라도 빠뜨리면 실행할 때마다 공용 임시 폴더에 쌓인다. 폴더 이름이 짧은 것은 유닉스 소켓 경로의 길이 한도 때문이다.
/// </summary>
internal static class RunTempFolder
{
    [ModuleInitializer]
    internal static void Redirect()
    {
        var folder = Path.Combine(Path.GetTempPath(), $"uvt-{Environment.ProcessId}");
        Directory.CreateDirectory(folder);
        // Windows 는 TMP · TEMP, 그 밖은 TMPDIR 을 읽는다.
        foreach (var name in new[] { "TMP", "TEMP", "TMPDIR" }) Environment.SetEnvironmentVariable(name, folder);
        AppDomain.CurrentDomain.ProcessExit += (_, _) =>
        {
            try { Directory.Delete(folder, recursive: true); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { } // 아직 열린 파일이 있으면 남긴다
        };
    }
}
