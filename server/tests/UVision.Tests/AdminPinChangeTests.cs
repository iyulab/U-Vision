using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// PIN 변경(<c>PUT /admin/pin</c>)과 PIN 확인의 틀림 제한 — 바꾼 PIN 은 곧바로 · 재시작 뒤에도 통하고 옛 PIN 은 거절되며,
/// 연달아 틀리면 관리 경로 전체가 잠시 PIN 을 받지 않는다(맞는 PIN 포함).
/// </summary>
public sealed class AdminPinChangeTests
{
    private const string Api = "/api/u-vision";

    private sealed class ManualClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 12, 3, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private static async Task<HttpClient> SetUpAsync(WebApplicationFactory<Program> f, string pin = "1111")
    {
        var client = f.CreateClient();
        var token = (await File.ReadAllTextAsync(Path.Combine(((UVisionApiFactory)f).DataPath, "admin-setup-token.txt"))).Trim();
        var setup = await client.PostAsJsonAsync($"{Api}/admin/setup", new { setup_token = token, new_pin = pin });
        Assert.Equal(HttpStatusCode.NoContent, setup.StatusCode);
        return client;
    }

    /// <summary>PIN 이 걸린 가벼운 관리 경로 하나.</summary>
    private static Task<HttpResponseMessage> AdminCallAsync(HttpClient client, string pin)
    {
        var req = new HttpRequestMessage(HttpMethod.Get, $"{Api}/admin/judges");
        req.Headers.Add("X-Admin-Pin", pin);
        return client.SendAsync(req);
    }

    private static Task<HttpResponseMessage> ChangeAsync(HttpClient client, string current, string next) =>
        client.PutAsJsonAsync($"{Api}/admin/pin", new { current_pin = current, new_pin = next });

    [Fact]
    public async Task Changed_Pin_Works_At_Once_And_After_Restart_And_The_Old_One_Is_Refused()
    {
        using var f = UVisionApiFactory.Create();
        var client = await SetUpAsync(f);

        Assert.Equal(HttpStatusCode.NoContent, (await ChangeAsync(client, "1111", "2468")).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await AdminCallAsync(client, "2468")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await AdminCallAsync(client, "1111")).StatusCode);

        // 새 서비스 공급자(재시작)는 디스크의 해시를 읽는다.
        using var restarted = f.WithWebHostBuilder(_ => { });
        Assert.Equal(HttpStatusCode.OK, (await AdminCallAsync(restarted.CreateClient(), "2468")).StatusCode);
    }

    [Fact]
    public async Task Wrong_Current_Pin_Or_Malformed_New_Pin_Leaves_The_Pin_Unchanged()
    {
        using var f = UVisionApiFactory.Create();
        var client = await SetUpAsync(f);

        Assert.Equal(HttpStatusCode.Unauthorized, (await ChangeAsync(client, "0000", "2468")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await ChangeAsync(client, "1111", "12")).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await AdminCallAsync(client, "1111")).StatusCode);
    }

    [Fact]
    public async Task Config_Pin_Cannot_Be_Changed_From_The_Screen_And_Status_Says_So()
    {
        using var f = new PinFactory();
        var client = f.CreateClient();

        var change = await ChangeAsync(client, PinFactory.Pin, "2468");
        Assert.Equal(HttpStatusCode.Conflict, change.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await AdminCallAsync(client, PinFactory.Pin)).StatusCode);

        var status = JsonDocument.Parse(await client.GetStringAsync($"{Api}/admin/status")).RootElement;
        Assert.False(status.GetProperty("pin_changeable").GetBoolean());
    }

    [Fact]
    public async Task Status_Says_A_Pin_Set_On_The_Screen_Can_Be_Changed()
    {
        using var f = UVisionApiFactory.Create();
        var client = f.CreateClient();
        var before = JsonDocument.Parse(await client.GetStringAsync($"{Api}/admin/status")).RootElement;
        Assert.False(before.GetProperty("pin_changeable").GetBoolean()); // 아직 PIN 이 없다 — 최초 설정이 먼저

        await SetUpAsync(f);
        var after = JsonDocument.Parse(await client.GetStringAsync($"{Api}/admin/status")).RootElement;
        Assert.True(after.GetProperty("pin_changeable").GetBoolean());
    }

    [Fact]
    public async Task Three_Wrong_Pins_Lock_Every_Admin_Route_Even_For_The_Right_Pin_Until_The_Lock_Ends()
    {
        var clock = new ManualClock();
        using var f = UVisionApiFactory.Create();
        using var host = f.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton<TimeProvider>(clock)));
        var client = host.CreateClient(); // 호스트를 띄워야 setup-token 이 생긴다
        var token = (await File.ReadAllTextAsync(Path.Combine(f.DataPath, "admin-setup-token.txt"))).Trim();
        Assert.Equal(HttpStatusCode.NoContent,
            (await client.PostAsJsonAsync($"{Api}/admin/setup", new { setup_token = token, new_pin = "1111" })).StatusCode);

        for (var i = 0; i < 3; i++)
            Assert.Equal(HttpStatusCode.Unauthorized, (await AdminCallAsync(client, "0000")).StatusCode);

        var locked = await AdminCallAsync(client, "1111");
        Assert.Equal(HttpStatusCode.TooManyRequests, locked.StatusCode);
        Assert.Equal(TimeSpan.FromSeconds(60), locked.Headers.RetryAfter?.Delta);
        // PIN 변경도 같은 잠금 아래에 있다.
        Assert.Equal(HttpStatusCode.TooManyRequests, (await ChangeAsync(client, "1111", "2468")).StatusCode);

        clock.Now += TimeSpan.FromSeconds(61);
        Assert.Equal(HttpStatusCode.OK, (await AdminCallAsync(client, "1111")).StatusCode);

        // 맞으면 셈이 지워진다 — 다시 두 번 틀려도 잠기지 않는다.
        for (var i = 0; i < 2; i++)
            Assert.Equal(HttpStatusCode.Unauthorized, (await AdminCallAsync(client, "0000")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await AdminCallAsync(client, "1111")).StatusCode);
    }

    [Fact]
    public async Task Requests_Without_A_Pin_Are_Refused_But_Not_Counted()
    {
        using var f = UVisionApiFactory.Create();
        var client = await SetUpAsync(f);

        for (var i = 0; i < 5; i++)
            Assert.Equal(HttpStatusCode.Unauthorized,
                (await client.GetAsync($"{Api}/admin/judges")).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await AdminCallAsync(client, "1111")).StatusCode);
    }

    [Fact]
    public async Task Repeated_Lockouts_Grow_Longer()
    {
        var clock = new ManualClock();
        using var f = UVisionApiFactory.Create();
        using var host = f.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton<TimeProvider>(clock)));
        var client = host.CreateClient(); // 호스트를 띄워야 setup-token 이 생긴다
        var token = (await File.ReadAllTextAsync(Path.Combine(f.DataPath, "admin-setup-token.txt"))).Trim();
        await client.PostAsJsonAsync($"{Api}/admin/setup", new { setup_token = token, new_pin = "1111" });

        for (var i = 0; i < 3; i++) await AdminCallAsync(client, "0000");
        clock.Now += TimeSpan.FromSeconds(61);
        for (var i = 0; i < 3; i++) await AdminCallAsync(client, "0000");

        var second = await AdminCallAsync(client, "1111");
        Assert.Equal(HttpStatusCode.TooManyRequests, second.StatusCode);
        Assert.Equal(TimeSpan.FromSeconds(120), second.Headers.RetryAfter?.Delta);
    }
}
