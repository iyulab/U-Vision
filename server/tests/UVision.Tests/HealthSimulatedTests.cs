using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using UVision.Api;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// <c>GET /health</c> 의 <c>simulated</c> — 모의(mock) 구현으로 도는 판정원의 역할 이름. 화면이 «모의 판정 — 실제 검사 아님» 을
/// 띄우는 근거다: 키 없이 뜨는 기본 설정이 실제 검사처럼 보이지 않게 한다. 모의 판정원이 없으면 칸이 없다.
/// </summary>
public sealed class HealthSimulatedTests
{
    private sealed class Factory(params (string Key, string Value)[] settings) : UVisionApiFactory
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            base.ConfigureWebHost(builder);
            foreach (var (key, value) in settings)
                builder.UseSetting($"{UVisionOptions.SectionName}:{key}", value);
        }
    }

    private static async Task<JsonElement> HealthAsync(UVisionApiFactory factory) =>
        await factory.CreateClient().GetFromJsonAsync<JsonElement>("/api/u-vision/health");

    [Fact]
    public async Task DefaultEngine_ReportsTheMockVlm()
    {
        using var factory = new Factory();
        var health = await HealthAsync(factory);
        Assert.Equal("mock", health.GetProperty("provider").GetString());
        Assert.Equal(["vlm"], health.GetProperty("simulated").EnumerateArray().Select(e => e.GetString()).ToArray());
    }

    [Fact]
    public async Task EveryMockJudge_IsNamedByItsRole()
    {
        using var factory = new Factory(("Ml:Provider", "mock"), ("Memory:Provider", "mock"), ("Training:Provider", "mock"));
        var health = await HealthAsync(factory);
        Assert.Equal(
            ["vlm", "ml", "memory", "training"], health.GetProperty("simulated").EnumerateArray().Select(e => e.GetString()).ToArray());
    }
}
