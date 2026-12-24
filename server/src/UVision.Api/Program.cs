using System.Text;
using Microsoft.Extensions.Logging.EventLog;
using UVision.Api;
using UVision.Api.Endpoints;

// 이 프로세스의 출력은 파일 리다이렉트 · 서비스 관리자 · 로그 수집기가 읽는다. 콘솔 코드 페이지(영어 Windows 의 437 등)로 두면
// 한글 진단 문구(설정 검증 예외 · 재시도 로그)가 전부 '?' 로 쓰여 사유를 읽을 수 없으므로 UTF-8 로 고정한다.
// 콘솔 핸들이 없거나 바꿀 수 없는 환경에서는 기본 인코딩을 그대로 둔다.
try { Console.OutputEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false); }
catch (IOException) { }

// `.env` 로딩(존재 시) — 이미 설정된 실제 환경변수가 우선한다.
try { StandaloneEnv.LoadFile(args); }
catch (Exception ex) when (IsConfigurationError(ex))
{
    ReportConfigurationError(ex);
    return 2;
}

var builder = WebApplication.CreateBuilder(args);

// Windows 서비스로 시작됐을 때만 서비스 관리자에 붙는다(시작 · 멈춤 신호). 그 밖에는 아무것도 바꾸지 않는다.
builder.Services.AddWindowsService();
// 이벤트 로그의 새 원본은 관리자만 만들 수 있다. 앱 이름을 원본으로 쓰면 서비스 계정의 기록이 버려지므로, .NET 이 이미 등록해 둔 원본을 쓴다.
if (OperatingSystem.IsWindows())
    builder.Services.Configure<EventLogSettings>(s => { if (OperatingSystem.IsWindows()) s.SourceName = ".NET Runtime"; });

// .env/환경변수 → UVision 섹션 매핑(standalone dev 의 평면 키 UX 보존).
builder.Configuration.AddInMemoryCollection(StandaloneEnv.ToConfig());

// 설정 검증은 서비스 등록에서 기동을 거부한다(모르는 provider · 잘못된 경로 · 겹치는 목적지 이름 …). 처리하지 않은 예외로 두면 .NET 이
// 프로세스를 abort 시켜 컨테이너의 종료 코드가 139 로 보이고 사유는 스택 트레이스 속에 묻힌다 — 사유 한 줄과 구별되는 종료 코드 2 로 끝낸다.
try
{
    builder.Services.AddUVision(builder.Configuration, builder.Environment.ContentRootPath);

    // OPC UA 서버(P4 사건 전송) — 기본 꺼짐. 서버 스택은 엔진 호스트에만 있다.
    builder.Services.AddUVisionOpcUa(builder.Configuration, builder.Environment.ContentRootPath);
}
catch (Exception ex) when (IsConfigurationError(ex))
{
    ReportConfigurationError(ex);
    return 2;
}

// 주의: 전역 ConfigureHttpJsonOptions 를 추가하지 않는다. wire snake_case 는 DTO [JsonPropertyName]
// 이 보유(Task 4B) — standalone/임베드 모두 동일하게 동작. 재추가 금지(임베드 시 호스트 오염원).

// 단일 조직 셀프호스트 — CORS 는 관대하게(배포 시 reverse proxy 에서 조인다).
builder.Services.AddCors(o => o.AddDefaultPolicy(p =>
    p.AllowAnyOrigin().AllowAnyMethod().AllowAnyHeader()));

// API 계약 문서 — `/openapi/v1.json`. 정본 사본은 `server/openapi/u-vision.json`(OpenApiContractTests 가 대조).
builder.Services.AddOpenApi(o => o.AddUVisionContract());

var app = builder.Build();

app.MapOpenApi();
app.UseCors();
app.UseUVision();
app.MapUVisionEndpoints(
    app.Services.GetRequiredService<UVisionOptions>().ApiBasePath);

// app.Run() 은 시작 + 종료 대기다. 시작에서 던지는 설정 오류(호스티드 서비스 · 옵션 검증)도 같은 방식으로 끝내려고 둘로 나눈다 —
// 실행 중에 던져진 예외는 설정 오류가 아니므로 그대로 둔다.
try { await app.StartAsync(); }
catch (Exception ex) when (IsConfigurationError(ex))
{
    ReportConfigurationError(ex);
    return 2;
}
await app.WaitForShutdownAsync();
await app.DisposeAsync();
return 0;

// 기동 검증이 던지는 종류: 모르는/겹치는/범위 밖 값(ArgumentException · InvalidOperationException — 설정 바인딩 실패 포함), 형식 오류(FormatException —
// 예: base64 가 아닌 웹훅 비밀).
static bool IsConfigurationError(Exception ex) => ex is ArgumentException or InvalidOperationException or FormatException;

static void ReportConfigurationError(Exception ex)
{
    var message = $"설정이 잘못되어 시작하지 않습니다: {ex.Message}";
    Console.Error.WriteLine(message);

    // Windows 에서 서비스 계정으로 돌면 콘솔을 보는 사람이 없다 — 다른 경고 · 오류가 가는 곳(이벤트 로그)에도 같은 문장을 남긴다.
    if (OperatingSystem.IsWindows() && !Environment.UserInteractive)
    {
        using var log = LoggerFactory.Create(l => { if (OperatingSystem.IsWindows()) l.AddEventLog(); });
        log.CreateLogger("UVision.Api").LogError("{Message}", message);
    }
}

// WebApplicationFactory(통합 테스트)용 진입점 노출.
public partial class Program;
