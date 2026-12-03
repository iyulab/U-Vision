using System.Security.Cryptography;
using System.Text;
using UVision.Api.Storage;

namespace UVision.Api.Auth;

/// <summary>최초 설정(<c>POST /admin/setup</c>) 결과 — 호출 엔드포인트가 HTTP 상태로 매핑한다.</summary>
public enum AdminSetupOutcome
{
    /// <summary>성공 — PIN 해시 기록·토큰 삭제 완료.</summary>
    Ok,
    /// <summary>명시적 config PIN 설정됨 → 부트스트랩 비활성(410).</summary>
    BootstrapDisabled,
    /// <summary>이미 PIN 이 설정됨(admin-pin.json 존재) → 재설정 불가(409).</summary>
    AlreadyConfigured,
    /// <summary>진행 중인 최초 설정 없음(토큰 파일 부재) → 서버 재시작 필요(409).</summary>
    NoPendingSetup,
    /// <summary>setup-token 불일치(401).</summary>
    InvalidToken,
    /// <summary>새 PIN 형식 위반(400).</summary>
    InvalidPin,
}

/// <summary>관리자 PIN 상태(클라이언트가 최초 설정 화면 노출 여부 · PIN 변경 가능 여부를 결정).</summary>
public sealed record AdminPinStatus(bool PinConfigured, bool SetupRequired, bool Changeable);

/// <summary>PIN 확인 결과 — 맞음 · 틀림 · 잠김(틀림이 이어져 확인 자체를 잠시 받지 않음).</summary>
public enum AdminPinCheck { Ok, Wrong, LockedOut }

/// <summary>PIN 변경(<c>PUT /admin/pin</c>) 결과 — 호출 엔드포인트가 HTTP 상태로 매핑한다.</summary>
public enum AdminPinChangeOutcome
{
    /// <summary>성공 — 새 해시를 원자 기록하고 곧바로 쓴다.</summary>
    Ok,
    /// <summary>PIN 이 설정되지 않음(503 — 최초 설정이 먼저).</summary>
    NotConfigured,
    /// <summary>설치 설정(<c>ADMIN_PIN</c>)의 PIN — 화면에서 바꾸지 않는다(409).</summary>
    ConfigPin,
    /// <summary>현재 PIN 불일치(401).</summary>
    WrongPin,
    /// <summary>틀림이 이어져 잠김(429).</summary>
    LockedOut,
    /// <summary>새 PIN 형식 위반(400).</summary>
    InvalidPin,
}

/// <summary>
/// 관리자 PIN 의 단일 진실원 — 검증·상태·최초 설정(부트스트랩)을 관장한다.
///
/// <para><b>우선순위</b>: 명시적 config PIN(<c>UVision:AdminPin</c>/<c>ADMIN_PIN</c>) &gt;
/// 파일 해시(<c>{DataPath}/admin-pin.json</c>). config PIN 이 있으면 부트스트랩은 완전 비활성
/// (토큰 미생성·setup 410·파일 미조회) — 기존 동작과 byte-identical 한 opt-in additive 변경.</para>
///
/// <para><b>부트스트랩</b>: config·파일 어디에도 PIN 이 없으면 부팅 시 일회용 setup-token 을
/// <c>{DataPath}/admin-setup-token.txt</c> 에 생성한다(파일시스템 접근 = 신뢰 루트, 네트워크상
/// 선점 탈취 방지). 관리 콘솔이 토큰과 새 PIN 을 제출하면 PBKDF2 해시를 원자적 기록하고 토큰을 삭제한다.</para>
///
/// <para>read→write 원자성은 <see cref="SemaphoreSlim"/> 직렬화(단일 호스트 단일 프로세스 전제 —
/// <see cref="Storage.FileAuthorityStore"/> 와 동일). 세터업 성공 시 in-memory 해시를 즉시 갱신하므로
/// <b>재시작 없이</b> 곧바로 관리 기능을 쓸 수 있다.</para>
/// </summary>
public sealed class AdminPinService
{
    private readonly AdminPinOptions _options;
    private readonly StoragePaths _paths;
    private readonly ILogger<AdminPinService> _logger;
    private readonly SemaphoreSlim _lock = new(1, 1);

    private readonly TimeProvider _clock;
    private readonly object _throttleLock = new();

    private AdminPinHash? _fileHash;
    private bool _fileLoaded;

    // 틀림 제한 — 엔진 전체에 하나다. 로그인 관문 뒤에서는 모든 기기가 한 원격 주소로 보이고 엔진은 전달 헤더를 읽지 않아
    // 기기별로 셀 수단이 없다. 잠긴 동안에는 맞는 PIN 도 받지 않는다(받으면 맞혀 보기를 늦추지 못한다) — 대신 같은 망의 누군가가
    // 틀린 PIN 을 계속 보내면 관리 기능이 잠긴 채로 남는다. 판정 · 작업자 화면은 PIN 을 쓰지 않아 영향이 없다(원장 D-164).
    private int _consecutiveFailures;
    private int _lockouts;
    private DateTimeOffset _lockedUntil = DateTimeOffset.MinValue;

    /// <summary>이만큼 연달아 틀리면 잠근다.</summary>
    public const int FailuresBeforeLockout = 3;
    private static readonly TimeSpan FirstLockout = TimeSpan.FromMinutes(1);
    private static readonly TimeSpan MaxLockout = TimeSpan.FromMinutes(15);

    public AdminPinService(AdminPinOptions options, StoragePaths paths, ILogger<AdminPinService> logger, TimeProvider? clock = null)
    {
        _options = options;
        _paths = paths;
        _logger = logger;
        _clock = clock ?? TimeProvider.System;
    }

    /// <summary>명시적 config PIN 이 설정됨 → 부트스트랩 비활성(기존 동작 보존).</summary>
    public bool HasConfigPin => !string.IsNullOrEmpty(_options.Pin);

    /// <summary>
    /// 제공 PIN 을 확인한다(config 평문 또는 파일 해시). <see cref="FailuresBeforeLockout"/> 번 연달아 틀리면 1분 잠그고, 잠김이
    /// 거듭될 때마다 두 배(15분 상한)로 늘린다. 잠긴 동안은 확인하지 않고 <see cref="AdminPinCheck.LockedOut"/>. 맞으면 셈을 지운다.
    /// 빈 PIN 은 틀림으로 답하되 세지 않는다.
    /// </summary>
    public async ValueTask<AdminPinCheck> CheckAsync(string providedPin, CancellationToken ct = default)
    {
        // PIN 을 주지 않은 요청은 추측이 아니다(PIN 이 필요한지 보는 화면 · 헤더를 잊은 호출) — 세지 않는다.
        if (string.IsNullOrEmpty(providedPin)) return AdminPinCheck.Wrong;
        if (RetryAfter() is not null) return AdminPinCheck.LockedOut;

        bool ok;
        if (HasConfigPin)
            ok = FixedTimeEquals(providedPin, _options.Pin!);
        else
        {
            var hash = await LoadFileHashAsync(ct);
            ok = hash is not null && AdminPinHashing.Verify(providedPin, hash);
        }
        return Record(ok);
    }

    /// <summary>잠겨 있으면 풀리기까지 남은 시간, 아니면 null.</summary>
    public TimeSpan? RetryAfter()
    {
        lock (_throttleLock)
        {
            var left = _lockedUntil - _clock.GetUtcNow();
            return left > TimeSpan.Zero ? left : null;
        }
    }

    private AdminPinCheck Record(bool ok)
    {
        lock (_throttleLock)
        {
            // 확인 중에 다른 요청이 잠갔으면 이 결과도 받지 않는다 — 동시에 보낸 여러 추측이 잠금을 건너뛰지 못하게.
            if (_lockedUntil > _clock.GetUtcNow()) return AdminPinCheck.LockedOut;
            if (ok)
            {
                _consecutiveFailures = 0;
                _lockouts = 0;
                return AdminPinCheck.Ok;
            }
            if (++_consecutiveFailures >= FailuresBeforeLockout)
            {
                var span = TimeSpan.FromTicks(Math.Min(FirstLockout.Ticks << Math.Min(_lockouts, 10), MaxLockout.Ticks));
                _lockedUntil = _clock.GetUtcNow() + span;
                _lockouts++;
                _consecutiveFailures = 0;
                _logger.LogWarning("관리자 PIN 이 {Count}번 연달아 틀려 {Seconds}초 동안 PIN 확인을 받지 않습니다.",
                    FailuresBeforeLockout, (int)span.TotalSeconds);
            }
            return AdminPinCheck.Wrong;
        }
    }

    /// <summary>PIN 이 어떤 경로로든 설정되었는지(미설정이면 관리 엔드포인트 503).</summary>
    public async ValueTask<bool> IsConfiguredAsync(CancellationToken ct = default) =>
        HasConfigPin || await LoadFileHashAsync(ct) is not null;

    /// <summary>클라이언트가 최초 설정 화면 노출 여부를 결정하기 위한 상태.</summary>
    public async ValueTask<AdminPinStatus> GetStatusAsync(CancellationToken ct = default)
    {
        var configured = await IsConfiguredAsync(ct);
        // 최초 설정 필요 = 부트스트랩 활성(config PIN 없음) && 아직 파일 PIN 없음.
        var setupRequired = !HasConfigPin && !configured;
        return new AdminPinStatus(configured, setupRequired, Changeable: configured && !HasConfigPin);
    }

    /// <summary>
    /// PIN 변경 — 현재 PIN 을 같은 틀림 제한 아래서 확인하고, 새 PIN 해시를 원자 기록한 뒤 곧바로 쓴다(재시작 없이).
    /// 설치 설정(<c>ADMIN_PIN</c>)의 PIN 은 설정 파일이 정본이라 바꾸지 않는다.
    /// </summary>
    public async Task<AdminPinChangeOutcome> ChangeAsync(string currentPin, string newPin, CancellationToken ct = default)
    {
        if (HasConfigPin) return AdminPinChangeOutcome.ConfigPin;
        if (await LoadFileHashAsync(ct) is null) return AdminPinChangeOutcome.NotConfigured;

        switch (await CheckAsync(currentPin, ct))
        {
            case AdminPinCheck.LockedOut: return AdminPinChangeOutcome.LockedOut;
            case AdminPinCheck.Wrong: return AdminPinChangeOutcome.WrongPin;
        }
        if (!IsValidPin(newPin)) return AdminPinChangeOutcome.InvalidPin;

        await _lock.WaitAsync(ct);
        try
        {
            var hash = AdminPinHashing.Create(newPin);
            await StoragePaths.AtomicWriteJsonAsync(_paths.AdminPinFile(), hash, ct);
            _fileHash = hash;
            _fileLoaded = true;
        }
        finally
        {
            _lock.Release();
        }
        _logger.LogInformation("관리자 PIN 을 바꿨습니다 — {Path}.", _paths.AdminPinFile());
        return AdminPinChangeOutcome.Ok;
    }

    /// <summary>
    /// 최초 설정: setup-token 검증 후 새 PIN 해시를 원자적 기록하고 토큰을 삭제한다.
    /// 성공 시 in-memory 해시를 갱신해 재시작 없이 즉시 인증 가능.
    /// </summary>
    public async Task<AdminSetupOutcome> CompleteSetupAsync(
        string setupToken, string newPin, CancellationToken ct = default)
    {
        if (HasConfigPin) return AdminSetupOutcome.BootstrapDisabled;

        await _lock.WaitAsync(ct);
        try
        {
            // lock 하에서 디스크 재확인(다른 요청이 방금 설정했을 수 있음).
            var existing = await ReadFileHashFromDiskAsync(ct);
            if (existing is not null)
            {
                _fileHash = existing;
                _fileLoaded = true;
                return AdminSetupOutcome.AlreadyConfigured;
            }

            var tokenPath = _paths.AdminSetupTokenFile();
            if (!File.Exists(tokenPath))
                return AdminSetupOutcome.NoPendingSetup;

            var expectedToken = (await StoragePaths.ReadAllTextResilientAsync(tokenPath, ct)).Trim();
            if (string.IsNullOrEmpty(expectedToken) || !FixedTimeEquals(setupToken.Trim(), expectedToken))
                return AdminSetupOutcome.InvalidToken;

            if (!IsValidPin(newPin))
                return AdminSetupOutcome.InvalidPin;

            var hash = AdminPinHashing.Create(newPin);
            await StoragePaths.AtomicWriteJsonAsync(_paths.AdminPinFile(), hash, ct);
            _fileHash = hash;
            _fileLoaded = true;

            TryDeleteFile(tokenPath);
            _logger.LogInformation("관리자 PIN 최초 설정 완료 — setup-token 폐기, {Path} 기록.",
                _paths.AdminPinFile());
            return AdminSetupOutcome.Ok;
        }
        finally
        {
            _lock.Release();
        }
    }

    /// <summary>
    /// 부팅 시 부트스트랩 준비 — PIN 이 어디에도 없으면 일회용 setup-token 을 생성(이미 있으면 유지)하고
    /// 경로를 로그에 남긴다. config PIN 설정 또는 파일 PIN 존재 시 잔여 토큰을 청소한다.
    /// </summary>
    public async Task EnsureBootstrapAsync(CancellationToken ct = default)
    {
        var tokenPath = _paths.AdminSetupTokenFile();

        if (HasConfigPin)
        {
            TryDeleteFile(tokenPath); // config PIN 우선 — 잔여 토큰 제거(부트스트랩 비활성).
            return;
        }

        await _lock.WaitAsync(ct);
        try
        {
            var existing = await ReadFileHashFromDiskAsync(ct);
            if (existing is not null)
            {
                _fileHash = existing;
                _fileLoaded = true;
                TryDeleteFile(tokenPath); // 이미 설정됨 — 잔여 토큰 제거.
                return;
            }

            // 부트스트랩 대기 — 토큰 보장(재시작 간 idempotent).
            var token = File.Exists(tokenPath) ? (await StoragePaths.ReadAllTextResilientAsync(tokenPath, ct)).Trim() : "";
            if (token.Length == 0)
            {
                // 원자 쓰기 — 쓰다 끊겨도 빈 · 잘린 토큰 파일이 남지 않는다.
                token = GenerateToken();
                await StoragePaths.AtomicWriteAsync(tokenPath, Encoding.UTF8.GetBytes(token), ct);
            }

            _logger.LogWarning(
                "관리자 PIN 미설정 — 최초 설정 대기. 관리 콘솔에서 아래 파일 내용을 setup-token 으로 입력하고 새 PIN 을 지정하세요: {Path}",
                tokenPath);
        }
        finally
        {
            _lock.Release();
        }
    }

    // --- 내부 -------------------------------------------------------------

    /// <summary>파일 해시를 최초 1회 로드해 캐시(이후 setup 이 lock 하에 갱신).</summary>
    private async ValueTask<AdminPinHash?> LoadFileHashAsync(CancellationToken ct)
    {
        if (_fileLoaded) return _fileHash;

        await _lock.WaitAsync(ct);
        try
        {
            if (!_fileLoaded)
            {
                _fileHash = await ReadFileHashFromDiskAsync(ct);
                _fileLoaded = true;
            }
            return _fileHash;
        }
        finally
        {
            _lock.Release();
        }
    }

    private async ValueTask<AdminPinHash?> ReadFileHashFromDiskAsync(CancellationToken ct)
    {
        var path = _paths.AdminPinFile();
        if (!File.Exists(path)) return null;
        try
        {
            await using var stream = await StoragePaths.OpenReadResilientAsync(path, ct);
            return await System.Text.Json.JsonSerializer.DeserializeAsync<AdminPinHash>(
                stream, StoragePaths.Json, ct);
        }
        catch (System.Text.Json.JsonException)
        {
            _logger.LogError("손상된 관리자 PIN 파일 무시: {Path}", path);
            return null;
        }
    }

    /// <summary>URL-safe base64(padding 제거) — 복사·붙여넣기 가능한 일회용 토큰.</summary>
    private static string GenerateToken() =>
        Convert.ToBase64String(RandomNumberGenerator.GetBytes(24))
            .Replace('+', '-').Replace('/', '_').TrimEnd('=');

    /// <summary>PIN 최소 요건 — 공백 불가, 4자리 이상.</summary>
    private static bool IsValidPin(string pin) =>
        !string.IsNullOrWhiteSpace(pin) && pin.Trim().Length >= 4;

    private static bool FixedTimeEquals(string a, string b) =>
        CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));

    private static void TryDeleteFile(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); }
        catch (IOException) { /* best-effort 청소 — 실패해도 보안 불변식 무영향 */ }
    }
}
