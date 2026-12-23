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
    public async Task Version_IsThePackageVersion_WithoutTheCommitMark()
    {
        using var factory = new Factory();
        var version = (await HealthAsync(factory)).GetProperty("version").GetString();
        Assert.Equal(typeof(UVisionOptions).Assembly.GetName().Version!.ToString(3), version!.Split('-')[0]);
        Assert.DoesNotContain('+', version);
    }

    /// <summary>라이선스와 제3자 고지는 엔진이 스스로 내준다 — 인터넷이 없는 현장에서도 열린다.</summary>
    [Theory]
    [InlineData("license.txt", "GNU AFFERO GENERAL PUBLIC LICENSE")]
    [InlineData("third-party-notices.txt", "SkiaSharp")]
    public async Task Notices_AreServedByTheEngine(string file, string expected)
    {
        using var factory = new Factory();
        var response = await factory.CreateClient().GetAsync($"/u-vision/{file}");
        Assert.Equal("text/plain", response.Content.Headers.ContentType?.MediaType);
        Assert.Contains(expected, await response.Content.ReadAsStringAsync());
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
