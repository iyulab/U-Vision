using System.Net;
using System.Text.Json;
using UVision.Api.Auth;
using UVision.Api.Models;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 콘솔이 유형 이름 대신 읽는 유형 선언(<c>GET /scenario-types</c>)과, 학습한 모델을 물을 단이 없는 오투입 확인의 학습 거절.
/// </summary>
public class ScenarioTypesEndpointTests : IClassFixture<PinFactory>
{
    private readonly PinFactory _factory;

    public ScenarioTypesEndpointTests(PinFactory factory)
    {
        _factory = factory;
        factory.CreateClient();
        factory.SeedScenario(new Scenario { ScenarioId = "verify1", Name = "오투입", Type = "verification" });
    }

    [Fact]
    public async Task Lists_Every_Type_With_What_The_Console_Needs()
    {
        var types = JsonDocument.Parse(await _factory.CreateClient().GetStringAsync("/api/u-vision/scenario-types"))
            .RootElement.EnumerateArray().ToDictionary(t => t.GetProperty("type").GetString()!);

        Assert.Equal(["classification", "counting", "inspection", "monitoring", "verification"], types.Keys.Order());
        Assert.True(types["inspection"].GetProperty("trainable").GetBoolean());
        Assert.True(types["inspection"].GetProperty("ml_can_judge").GetBoolean());
        Assert.False(types["inspection"].TryGetProperty("not_trainable_because", out _));
        Assert.False(types["verification"].GetProperty("trainable").GetBoolean());
        Assert.False(types["verification"].GetProperty("ml_can_judge").GetBoolean());
        Assert.Contains("오투입", types["verification"].GetProperty("not_trainable_because").GetString());
        Assert.Equal(["match", "vlm"], types["verification"].GetProperty("tiers").EnumerateArray().Select(t => t.GetString()));
        Assert.False(types["monitoring"].GetProperty("takes_photos").GetBoolean());
    }

    [Fact]
    public async Task Verification_Scenarios_Neither_Export_Nor_Report_Readiness()
    {
        var admin = _factory.CreateClient();
        admin.DefaultRequestHeaders.Add(AdminPinFilter.HeaderName, PinFactory.Pin);

        var export = await admin.PostAsync("/api/u-vision/datasets/export?scenario_id=verify1", null);
        Assert.Equal(HttpStatusCode.Conflict, export.StatusCode);
        Assert.Contains("기대 품번", await export.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.Conflict,
            (await _factory.CreateClient().GetAsync("/api/u-vision/datasets/readiness?scenario_id=verify1")).StatusCode);
    }
}
