using System.Net;
using UVision.Api.Configuration;
using UVision.Api.Services.Health;
using Xunit;

namespace UVision.Tests;

/// <summary>판정 호출이 실패하는 동안만, 판정이 아닌 물음으로 서버가 돌아왔는지 본다.</summary>
public class JudgeReachabilityTests
{
    private sealed class Server : HttpMessageHandler, IHttpClientFactory
    {
        public HttpStatusCode? Answer { get; set; }
        public List<HttpRequestMessage> Asked { get; } = [];

        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Asked.Add(request);
            return Answer is { } code ? Task.FromResult(new HttpResponseMessage(code)) : throw new HttpRequestException("refused");
        }
    }

    private readonly Server _server = new();
    private readonly JudgeHealthTracker _health = new(TimeProvider.System);

    private JudgeReachability Create(string endpoint = "http://judge.test") =>
        new(new VlmOptions { Provider = "openai-compatible", Endpoint = endpoint, ApiKey = "k" }, _health, _server, TimeProvider.System);

    private DateTimeOffset? ReachableAt => _health.Read(JudgeRoles.Vlm).ReachableAt;

    [Fact]
    public async Task WhileCallsSucceed_NothingIsAsked()
    {
        var check = Create();
        await check.CheckAsync(default);
        _health.Succeeded(JudgeRoles.Vlm);
        await check.CheckAsync(default);
        Assert.Empty(_server.Asked);
    }

    [Fact]
    public async Task ServerThatWasGoneAndAnswersAgain_IsReachable_UntilTheNextCallDecides()
    {
        var check = Create();
        _health.Failed(JudgeRoles.Vlm, "refused");
        await check.CheckAsync(default);
        Assert.Null(ReachableAt);

        _server.Answer = HttpStatusCode.OK;
        await check.CheckAsync(default);
        Assert.NotNull(ReachableAt);
        Assert.Equal(1, _health.Read(JudgeRoles.Vlm).ConsecutiveFailures); // 닿는다고 판정이 된 것은 아니다
        var request = _server.Asked[^1];
        Assert.Equal(("http://judge.test/v1/models", "Bearer k"), (request.RequestUri!.ToString(), request.Headers.Authorization!.ToString()));

        await check.CheckAsync(default);
        Assert.Equal(2, _server.Asked.Count); // 알았으면 더 묻지 않는다

        _health.Failed(JudgeRoles.Vlm, "still broken");
        Assert.Null(ReachableAt);
    }

    [Theory]
    [InlineData(HttpStatusCode.OK)]                 // 줄곧 닿는데 판정만 실패한다 — 돌아온 것이 아니다
    [InlineData(HttpStatusCode.ServiceUnavailable)]
    public async Task ServerThatWasNeverSeenGoneOrStillRefuses_IsNotReported(HttpStatusCode answer)
    {
        _server.Answer = answer;
        var check = Create();
        _health.Failed(JudgeRoles.Vlm, "x");
        await check.CheckAsync(default);
        await check.CheckAsync(default);
        Assert.Null(ReachableAt);
    }

    [Theory]
    [InlineData("http://h:8080", "http://h:8080/v1/models")]
    [InlineData("http://h:8080/v1/", "http://h:8080/v1/models")]
    public void ModelsUrl_HasOneV1(string endpoint, string url) => Assert.Equal(url, JudgeReachability.ModelsUrl(endpoint));
}
