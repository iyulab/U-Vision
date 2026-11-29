using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api;
using UVision.Api.Auth;

namespace UVision.Tests;

/// <summary>
/// 관리자 PIN 과 <c>mock</c> ML 판정원을 함께 켠 테스트 팩토리 — ML 이 판정 권한을 받는 단계로의 격상은 그 단을 맡을 판정원이
/// 있어야 하므로, 격상 흐름의 테스트는 ML 이 켜진 엔진에서 돈다.
/// </summary>
public sealed class MlPinFactory : UVisionApiFactory
{
    public const string Pin = PinFactory.Pin;

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.UseSetting($"{UVisionOptions.SectionName}:Ml:Provider", "mock");
        builder.ConfigureTestServices(s => s.AddSingleton(new AdminPinOptions { Pin = Pin }));
    }
}
