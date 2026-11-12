using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.Logging;
using UVision.Api.Configuration;
using UVision.Api.Services.Edge;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 데이터 루트의 예약 이름(<c>edge</c> — 엣지 노드 신원 저장소)과 시나리오 id 의 충돌: 새로 만드는 것은 거절하고(400),
/// 예약 이전에 그 이름으로 만든 옛 시나리오 폴더는 기동에서 이름을 대고 알린다.
/// </summary>
public class ReservedNameTests
{
    [Theory]
    [InlineData("edge")]
    [InlineData("Edge")]
    [InlineData("EDGE")] // Windows 폴더는 대소문자를 구분하지 않는다
    public async Task CreatingAScenarioNamedLikeTheReservedFolder_Is400(string id)
    {
        using var factory = new PinFactory();
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);

        var response = await client.PostAsJsonAsync("/api/u-vision/scenarios", new { scenario_id = id, name = "충돌", criteria = "x" });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    private sealed class ListLogger : ILogger<ReservedNameCheckService>
    {
        public List<(LogLevel Level, string Message)> Entries { get; } = [];
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Entries.Add((logLevel, formatter(state, exception)));
    }

    private static async Task<List<(LogLevel Level, string Message)>> RunStartupCheckAsync(Action<string> arrange)
    {
        var root = Directory.CreateTempSubdirectory("uv-reserved-");
        try
        {
            arrange(root.FullName);
            var logger = new ListLogger();
            await new ReservedNameCheckService(new StoragePaths(new StorageOptions { DataPath = root.FullName }, root.FullName), logger)
                .StartAsync(CancellationToken.None);
            return logger.Entries;
        }
        finally
        {
            root.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task Startup_WarnsByName_WhenAnOldScenarioSitsInTheReservedFolder()
    {
        var entries = await RunStartupCheckAsync(root =>
        {
            Directory.CreateDirectory(Path.Combine(root, "edge"));
            File.WriteAllText(Path.Combine(root, "edge", "scenario.json"), "{}");
        });

        var warning = Assert.Single(entries);
        Assert.Equal(LogLevel.Warning, warning.Level);
        Assert.Contains("'edge'", warning.Message);
        Assert.Contains("scenario.json", warning.Message);
    }

    [Fact]
    public async Task Startup_IsQuiet_ForTheNodeStoreAloneAndForAnEmptyRoot()
    {
        var nodeStoreOnly = await RunStartupCheckAsync(root =>
            Directory.CreateDirectory(Path.Combine(root, "edge", "nodes", "n1")));
        var empty = await RunStartupCheckAsync(_ => { });

        Assert.Empty(nodeStoreOnly);
        Assert.Empty(empty);
    }
}
