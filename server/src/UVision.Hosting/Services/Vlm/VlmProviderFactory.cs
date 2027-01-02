using IronHive.Abstractions;
using IronHive.Abstractions.Messages;
using IronHive.Core;
using IronHive.Providers.GoogleAI;
using IronHive.Providers.OpenAI;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Configuration;

namespace UVision.Api.Services.Vlm;

/// <summary>
/// 설정의 Provider 값으로 구체 provider 를 선택한다.
/// 앱 코드는 <see cref="IVlmProvider"/> 만 알고 구현체를 모른다.
/// (원본: server/app/services/vlm/__init__.py get_provider)
/// </summary>
public static class VlmProviderFactory
{
    public static IVlmProvider Create(VlmOptions options)
    {
        if (options.TimeoutSeconds is < 0 or > 600)
            throw new ArgumentException("UVision:Vlm:TimeoutSeconds 는 0(한도 없음) 또는 1~600 이어야 합니다");
        if (options.MaxOutputTokens is < 256 or > 131072)
            throw new ArgumentException("UVision:Vlm:MaxOutputTokens 는 256~131072 이어야 합니다");
        var effort = ParseEffort(options.ThinkingEffort);
        // 키는 HTTP 헤더로 나간다 — 설정 파일의 주석이 키로 딸려 오면 모든 판정이 실패하므로 기동에서 말한다. 값은 적지 않는다.
        if (options.ApiKey is { } key && key.Trim().Any(c => c is <= ' ' or > '~'))
            throw new ArgumentException("UVision:Vlm:ApiKey(VLM_API_KEY) 에 쓸 수 없는 글자(빈칸 · 한글 등)가 있습니다 — 설정 파일의 그 줄 끝에 주석이 붙었는지 보세요");

        switch (options.Provider.ToLowerInvariant())
        {
            case "mock":
                return new MockVlmProvider();

            case "openai":
                // UNVERIFIED: 실호출 미검증(API 키 없음) — 구조화 출력 응답 형태 · 지연. IronHiveVlmProvider 머리 주석.
                return new IronHiveVlmProvider(
                    IronHiveBuilders.BuildMessageService(b => b.AddOpenAIProviders(
                        "openai",
                        new OpenAIConfig { ApiKey = options.ApiKey },
                        OpenAIServiceType.Messages)),
                    "openai",
                    options.Model,
                    options.MaxOutputTokens,
                    effort);

            case "google":
                // UNVERIFIED: 실호출 미검증(API 키 없음) — 구조화 출력 응답 형태 · 지연. IronHiveVlmProvider 머리 주석.
                return new IronHiveVlmProvider(
                    IronHiveBuilders.BuildMessageService(b => b.AddGoogleAIProviders(
                        "google",
                        new GoogleAIConfig { ApiKey = options.ApiKey })),
                    "google",
                    options.Model,
                    options.MaxOutputTokens,
                    effort);

            case ProviderNames.OpenAICompatible:
                // 셀프호스트 서버 — Endpoint 는 서버 주소(예: http://host:8080), ironhive 가 /v1 을 붙인다.
                if (string.IsNullOrWhiteSpace(options.Endpoint))
                    throw new ArgumentException("VLM provider openai-compatible 은 Endpoint(서버 주소)가 필요하다");
                return new IronHiveVlmProvider(
                    IronHiveBuilders.OpenAICompatible(options.Endpoint, options.ApiKey),
                    ProviderNames.OpenAICompatible,
                    options.Model,
                    options.MaxOutputTokens,
                    effort);

            default:
                throw new ArgumentException(ProviderNames.Unknown("VLM", options.Provider, ProviderNames.Vlm));
        }
    }

    /// <summary>추론 강도 설정 값 — 비면 null(보내지 않음), 지어진 값 밖은 받는 값을 알려 주며 거부.</summary>
    internal static MessageThinkingEffort? ParseEffort(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim().ToLowerInvariant() switch
        {
            "none" => MessageThinkingEffort.None,
            "minimal" => MessageThinkingEffort.Minimal,
            "low" => MessageThinkingEffort.Low,
            "medium" => MessageThinkingEffort.Medium,
            "high" => MessageThinkingEffort.High,
            "xhigh" => MessageThinkingEffort.XHigh,
            _ => throw new ArgumentException(
                $"UVision:Vlm:ThinkingEffort '{value}' — 받는 값: none · minimal · low · medium · high · xhigh (비우면 보내지 않음)"),
        };
}
