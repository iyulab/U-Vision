using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using UVision.Api.Models;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// ML 이 판정 권한을 받는 단계로는 그 단을 맡을 ML 판정원이 있을 때만 올릴 수 있다. 판정원 없이 올라가면 ML 주판정 단계의
/// 모든 판정이 «ML 없음» 으로 닫히기 때문이다 — 명시 확인(<c>acknowledge_unverified</c>)으로도 넘지 못한다.
/// </summary>
public sealed class AuthorityJudgePresenceTests
{
    private static string Url(string sid) => $"/api/u-vision/scenarios/{sid}/authority";

    private static HttpClient PinClient(UVisionApiFactory factory)
    {
        var c = factory.CreateClient();
        c.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        return c;
    }

    private static async Task AssertRefusedAndUnchangedAsync(UVisionApiFactory factory, string sid, string stage)
    {
        var resp = await PinClient(factory).PostAsJsonAsync($"{Url(sid)}/promote",
            new { stage, acknowledge_unverified = true });
        Assert.Equal(HttpStatusCode.Conflict, resp.StatusCode);
        var detail = JsonDocument.Parse(await resp.Content.ReadAsStringAsync()).RootElement.GetProperty("detail").GetString();
        Assert.Contains("ML 판정원", detail);

        var state = JsonDocument.Parse(await factory.CreateClient().GetStringAsync(Url(sid))).RootElement;
        Assert.Equal("advisory", state.GetProperty("stage").GetString());
        Assert.Equal(0, state.GetProperty("history").GetArrayLength());
        // 콘솔이 격상 단추를 감추는 근거 — 거절과 같은 판정 · 같은 문장(정본 하나).
        Assert.Equal(detail, state.GetProperty("ml_authority_blocked").GetString());
    }

    public sealed class WithoutMl(PinFactory factory) : IClassFixture<PinFactory>
    {
        [Theory]
        [InlineData("co_primary")]
        [InlineData("ml_primary")]
        public async Task Promote_ToAStageThatGivesTheMlAuthority_409_WhenNoMlJudgeIsConfigured(string stage)
        {
            var sid = $"nj_{Guid.NewGuid():N}"[..12];
            factory.SeedScenario(new Scenario { ScenarioId = sid, Name = "a", Criteria = "c" });
            await AssertRefusedAndUnchangedAsync(factory, sid, stage);
        }

        [Fact]
        public async Task Promote_ToAdvisory_StillWorks_WithoutAnMlJudge()
        {
            var sid = $"nj_{Guid.NewGuid():N}"[..12];
            factory.SeedScenario(new Scenario { ScenarioId = sid, Name = "a", Criteria = "c" });
            await PinClient(factory).PostAsJsonAsync($"{Url(sid)}/demote", new { }); // advisory → shadow
            var resp = await PinClient(factory).PostAsJsonAsync($"{Url(sid)}/promote", new { stage = "advisory" });
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        }
    }

    public sealed class WithMl(MlPinFactory factory) : IClassFixture<MlPinFactory>
    {
        [Theory]
        [InlineData("verification")] // 단 = 대조 → VLM
        [InlineData("counting")]     // 단 = 검출기
        public async Task Promote_409_WhenTheScenarioTypeHasNoMlTier_EvenIfTheEngineHasAnMlJudge(string type)
        {
            var sid = $"nj_{Guid.NewGuid():N}"[..12];
            factory.SeedScenario(new Scenario { ScenarioId = sid, Name = "a", Criteria = "c", Type = type });
            await AssertRefusedAndUnchangedAsync(factory, sid, "co_primary");
        }

        [Fact]
        public async Task Promote_Succeeds_WhenAnMlJudgeAnswersForTheScenario()
        {
            var sid = $"nj_{Guid.NewGuid():N}"[..12];
            factory.SeedScenario(new Scenario { ScenarioId = sid, Name = "a", Criteria = "c" });
            var before = JsonDocument.Parse(await factory.CreateClient().GetStringAsync(Url(sid))).RootElement;
            Assert.False(before.TryGetProperty("ml_authority_blocked", out _)); // 올릴 수 있으면 칸이 없다

            var resp = await PinClient(factory).PostAsJsonAsync($"{Url(sid)}/promote",
                new { stage = "co_primary", acknowledge_unverified = true });
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        }
    }
}
