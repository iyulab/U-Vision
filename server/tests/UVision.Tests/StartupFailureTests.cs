using System.Diagnostics;
using System.Text;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 설정이 잘못된 엔진은 스택 트레이스와 함께 abort(컨테이너에서 종료 코드 139)하지 않고, 사유 한 줄과 종료 코드 2 로 끝난다.
/// 실제 호스트 프로세스를 띄워 확인한다 — 인-프로세스 팩토리로는 종료 코드를 볼 수 없다.
/// </summary>
public sealed class StartupFailureTests : IDisposable
{
    private readonly string _data = Path.Combine(Path.GetTempPath(), "uvision-startfail-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_data)) Directory.Delete(_data, recursive: true);
    }

    private async Task<(int ExitCode, string Stderr)> RunEngineAsync(params (string Key, string Value)[] env) =>
        await RunEngineInAsync(null, [], env);

    private async Task<(int ExitCode, string Stderr)> RunEngineInAsync(string? workingDirectory, string[] args, params (string Key, string Value)[] env)
    {
        var dll = typeof(Program).Assembly.Location;
        var psi = new ProcessStartInfo("dotnet", [dll, .. args])
        {
            RedirectStandardError = true,
            RedirectStandardOutput = true,
            StandardErrorEncoding = Encoding.UTF8,
            StandardOutputEncoding = Encoding.UTF8,
            UseShellExecute = false,
            WorkingDirectory = workingDirectory ?? "",
        };
        psi.Environment["Storage__DataPath"] = _data;
        psi.Environment["ASPNETCORE_URLS"] = "http://127.0.0.1:0"; // 혹시 떠도 고정 포트를 잡지 않는다
        psi.Environment["ASPNETCORE_ENVIRONMENT"] = "Production";
        psi.Environment.Remove("VLM_PROVIDER"); // 다른 시험이 이 프로세스에 올린 값을 물려받지 않는다
        foreach (var (key, value) in env) psi.Environment[key] = value;

        using var process = Process.Start(psi)!;
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        try { await process.WaitForExitAsync(timeout.Token); }
        catch (OperationCanceledException)
        {
            process.Kill(entireProcessTree: true);
            Assert.Fail("엔진이 설정 오류에서 끝나지 않고 계속 떠 있다");
        }
        await stdout;
        return (process.ExitCode, await stderr);
    }

    [Fact]
    public async Task UnknownVlmProvider_ExitsWithCode2_AndAOneLineReason_NotAStackTrace()
    {
        var (code, stderr) = await RunEngineAsync(("VLM_PROVIDER", "nonsense"));

        Assert.Equal(2, code);
        Assert.Contains("설정이 잘못되어 시작하지 않습니다", stderr);
        Assert.Contains("알 수 없는 VLM provider: 'nonsense'", stderr);
        Assert.DoesNotContain("   at UVision", stderr);   // 스택 프레임이 아니다
        Assert.DoesNotContain("Unhandled exception", stderr);
    }

    [Fact]
    public async Task EnvFile_TheLastLineOfARepeatedNameWins_AndARealEnvironmentVariableWinsOverBoth()
    {
        // 견본의 mock 줄을 남긴 채 아래에 새 값을 적은 설정 — 앞줄이 이기면 엔진이 아무 말 없이 mock 으로 뜬다.
        Directory.CreateDirectory(_data);
        await File.WriteAllTextAsync(Path.Combine(_data, ".env"), "VLM_PROVIDER=mock\nVLM_PROVIDER=from-the-last-line\n");

        var (code, stderr) = await RunEngineInAsync(_data, []);
        Assert.Equal(2, code);
        Assert.Contains("'from-the-last-line'", stderr);

        (code, stderr) = await RunEngineInAsync(_data, [], ("VLM_PROVIDER", "from-the-environment"));
        Assert.Equal(2, code);
        Assert.Contains("'from-the-environment'", stderr);
    }

    [Fact]
    public async Task EnvFileArgument_IsReadInsteadOfTheWorkingFolders_AndAMissingOneStopsTheStart()
    {
        // Windows 서비스는 system32 에서 시작한다 — 찾아 올라갈 수 없어 경로로 받는다.
        Directory.CreateDirectory(_data);
        await File.WriteAllTextAsync(Path.Combine(_data, ".env"), "VLM_PROVIDER=from-the-working-folder\n");
        var given = Path.Combine(_data, "given file.env");
        await File.WriteAllTextAsync(given, "VLM_PROVIDER=from-the-argument\n");

        var (code, stderr) = await RunEngineInAsync(_data, ["--env-file", given]);
        Assert.Equal(2, code);
        Assert.Contains("'from-the-argument'", stderr);

        var missing = Path.Combine(_data, "missing.env");
        (code, stderr) = await RunEngineInAsync(_data, ["--env-file", missing]);
        Assert.Equal(2, code);
        Assert.Contains(missing, stderr);
    }

    [Fact]
    public async Task WebhookSecretThatIsNotBase64_ExitsWithCode2_TooEvenThoughItIsAFormatException()
    {
        // 받는 곳 검증은 base64 형식 오류를 FormatException 으로 던진다 — ArgumentException 만 잡으면 이 경로는 여전히 abort 다.
        var (code, stderr) = await RunEngineAsync(
            ("UVision__Events__Webhooks__0__Name", "erp"),
            ("UVision__Events__Webhooks__0__Url", "http://127.0.0.1:9/hook"),
            ("UVision__Events__Webhooks__0__Secret", "whsec_this is not base64!!"));

        Assert.Equal(2, code);
        Assert.Contains("설정이 잘못되어 시작하지 않습니다", stderr);
        Assert.DoesNotContain("Unhandled exception", stderr);
    }
}
