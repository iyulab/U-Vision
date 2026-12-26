namespace UVision.Api;

/// <summary>
/// 다른 출처(scheme + host + port)의 웹 앱이 브라우저에서 이 엔진의 답을 읽게 할지 — 기본은 막는다. 판정 · 결과 · 사진 읽기가 무인증이라,
/// 모든 출처를 허용하면 엔진에 닿는 PC 에서 연 아무 웹 페이지나 검사 사진을 읽을 수 있다.
/// </summary>
/// <remarks>
/// 브라우저에만 걸리는 규칙이고 인증이 아니다: 같은 출처의 화면 · 서버끼리의 호출 · 엣지 에이전트는 영향이 없고, 답을 읽지 않는 단순 전송은 막지
/// 못한다.
/// </remarks>
internal static class CrossOrigin
{
    public const string Key = "UVision:Cors:AllowedOrigins";

    /// <summary>쉼표로 나눈 출처 목록(<c>https://mes.example.com</c>) 또는 <c>*</c>(모두). 비면 다른 출처를 허용하지 않는다.</summary>
    public static IServiceCollection AddCrossOrigin(this IServiceCollection services, IConfiguration configuration)
    {
        var origins = Parse(configuration[Key]);
        return services.AddCors(o => o.AddDefaultPolicy(p =>
        {
            if (origins.Length == 0) return;
            if (origins is ["*"]) p.AllowAnyOrigin(); else p.WithOrigins(origins);
            p.AllowAnyMethod().AllowAnyHeader();
        }));
    }

    internal static string[] Parse(string? value)
    {
        var origins = (value ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (origins.Contains("*") && origins.Length > 1)
            throw new ArgumentException($"{Key}: '*' 는 다른 출처와 함께 적을 수 없습니다.");
        foreach (var origin in origins)
            if (origin != "*" && !IsOrigin(origin))
                throw new ArgumentException($"{Key}: 출처가 아닙니다 — '{origin}'. scheme · host · port 만 적습니다(예: https://mes.example.com).");
        return origins;
    }

    /// <summary>경로 · 끝 슬래시가 붙은 값은 브라우저가 보내는 출처와 절대 같아지지 않아 조용히 막힌다 — 받지 않는다.</summary>
    private static bool IsOrigin(string value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
        && string.Equals(uri.GetLeftPart(UriPartial.Authority), value.Replace(uri.IsDefaultPort ? $":{uri.Port}" : "\0", ""), StringComparison.OrdinalIgnoreCase)
        && uri.UserInfo.Length == 0;
}
