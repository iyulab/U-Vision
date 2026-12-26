using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace UVision.Tests;

/// <summary>다른 출처의 웹 페이지는 기본으로 엔진의 답을 읽지 못하고, 설정에 적은 출처만 읽는다.</summary>
public sealed class CrossOriginTests : IDisposable
{
    private readonly string _data = Path.Combine(Path.GetTempPath(), "uvision-cors-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_data)) Directory.Delete(_data, recursive: true);
    }

    private async Task<string?> AllowedOriginAsync(string? setting, string origin, bool preflight = false)
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("UVision:Storage:DataPath", _data);
            if (setting is not null) b.UseSetting("UVision:Cors:AllowedOrigins", setting);
        });
        using var request = new HttpRequestMessage(preflight ? HttpMethod.Options : HttpMethod.Get, "/api/u-vision/scenarios");
        request.Headers.Add("Origin", origin);
        if (preflight)
        {
            request.Headers.Add("Access-Control-Request-Method", "POST");
            request.Headers.Add("Access-Control-Request-Headers", "x-admin-pin");
        }
        using var response = await factory.CreateClient().SendAsync(request, TestContext.Current.CancellationToken);
        return response.Headers.TryGetValues("Access-Control-Allow-Origin", out var values) ? values.Single() : null;
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task OtherOrigins_AreRefusedByDefault(bool preflight) =>
        Assert.Null(await AllowedOriginAsync(null, "https://evil.example", preflight));

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task OnlyTheListedOrigins_AreAllowed(bool preflight)
    {
        const string setting = "https://mes.example.com, http://10.0.0.5:8080";
        Assert.Equal("http://10.0.0.5:8080", await AllowedOriginAsync(setting, "http://10.0.0.5:8080", preflight));
        Assert.Null(await AllowedOriginAsync(setting, "https://evil.example", preflight));
    }

    [Fact]
    public async Task Star_AllowsEveryOrigin() => Assert.Equal("*", await AllowedOriginAsync("*", "https://any.example"));

    [Theory]
    [InlineData("https://mes.example.com/")]
    [InlineData("https://mes.example.com/app")]
    [InlineData("mes.example.com")]
    [InlineData("ftp://mes.example.com")]
    [InlineData("https://mes.example.com,*")]
    public void ValuesThatCouldNeverMatch_StopTheStart(string setting) =>
        Assert.Throws<ArgumentException>(() => UVision.Api.CrossOrigin.Parse(setting));

    [Theory]
    [InlineData("https://mes.example.com:443")]
    [InlineData("https://MES.example.com")]
    [InlineData("http://[::1]:8080")]
    public void OriginsWithAPortOrCapitals_AreAccepted(string setting) =>
        Assert.Equal([setting], UVision.Api.CrossOrigin.Parse(setting));
}
