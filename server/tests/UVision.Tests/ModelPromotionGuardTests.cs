using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using UVision.Api.Models;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// ML 이 판정 권한을 가진 단계에서 모델 판을 바꾸면 이 단계의 근거로 확인하지 않은 판이 곧바로 판정한다 — 단계 격상과 같은 명시 확인을 요구하고
/// 확인한 사실을 포인터에 남긴다. 권한이 없는 단계(advisory · shadow)에서는 판을 바꿔도 판정이 바뀌지 않으므로 묻지 않는다.
/// </summary>
public sealed class ModelPromotionGuardTests(MlPinFactory factory) : IClassFixture<MlPinFactory>
{
    private HttpClient PinClient()
    {
        var c = factory.CreateClient();
        c.DefaultRequestHeaders.Add("X-Admin-Pin", MlPinFactory.Pin);
        return c;
    }

    private async Task<string> SeedWithTwoVersionsAsync(string? stage)
    {
        var sid = $"mp_{Guid.NewGuid():N}"[..12];
        factory.SeedScenario(new Scenario { ScenarioId = sid, Name = "a", Criteria = "c" });
        var models = $"/api/u-vision/scenarios/{sid}/models";
        await PinClient().PostAsJsonAsync(models, new { model_name = "m-a" }); // v1
        await PinClient().PostAsJsonAsync(models, new { model_name = "m-b" }); // v2
        Assert.Equal(HttpStatusCode.OK, (await PinClient().PostAsync($"{models}/v1/promote", null)).StatusCode); // advisory — 묻지 않는다
        if (stage is not null)
            Assert.Equal(HttpStatusCode.OK, (await PinClient().PostAsJsonAsync(
                $"/api/u-vision/scenarios/{sid}/authority/promote", new { stage, acknowledge_unverified = true })).StatusCode);
        return sid;
    }

    private async Task<JsonElement> PointerAsync(string sid) =>
        JsonDocument.Parse(await factory.CreateClient().GetStringAsync($"/api/u-vision/scenarios/{sid}/models")).RootElement;

    [Fact]
    public async Task Promote_WhileTheMlHoldsNoAuthority_NeedsNoConfirmation()
    {
        var sid = await SeedWithTwoVersionsAsync(stage: null);
        var resp = await PinClient().PostAsync($"/api/u-vision/scenarios/{sid}/models/v2/promote", null);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        Assert.DoesNotContain("acknowledged_unverified", (await PointerAsync(sid)).GetRawText());
    }

    [Theory]
    [InlineData("co_primary")]
    [InlineData("ml_primary")]
    public async Task Promote_WhileTheMlHoldsAuthority_409_AndTheActiveVersionStays(string stage)
    {
        var sid = await SeedWithTwoVersionsAsync(stage);
        var resp = await PinClient().PostAsync($"/api/u-vision/scenarios/{sid}/models/v2/promote", null);
        Assert.Equal(HttpStatusCode.Conflict, resp.StatusCode);
        var detail = JsonDocument.Parse(await resp.Content.ReadAsStringAsync()).RootElement.GetProperty("detail").GetString();
        Assert.Contains("판정 권한", detail);
        Assert.Contains("acknowledge_unverified", detail);
        Assert.Contains("\"v1\"", (await PointerAsync(sid)).GetRawText());
        Assert.Equal("v1", (await PointerAsync(sid)).GetProperty("active_version").GetString());
    }

    [Fact]
    public async Task Promote_WithAcknowledgement_Succeeds_AndThePointerRecordsIt()
    {
        var sid = await SeedWithTwoVersionsAsync("co_primary");
        var resp = await PinClient().PostAsync($"/api/u-vision/scenarios/{sid}/models/v2/promote?acknowledge_unverified=true", null);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        var pointer = await PointerAsync(sid);
        Assert.Equal("v2", pointer.GetProperty("active_version").GetString());
        Assert.True(pointer.GetProperty("acknowledged_unverified").GetBoolean());
    }

    [Fact]
    public async Task Promote_OfTheVersionAlreadyActive_NeedsNoConfirmation_BecauseNothingChanges()
    {
        var sid = await SeedWithTwoVersionsAsync("co_primary");
        var resp = await PinClient().PostAsync($"/api/u-vision/scenarios/{sid}/models/v1/promote", null);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
    }
}
