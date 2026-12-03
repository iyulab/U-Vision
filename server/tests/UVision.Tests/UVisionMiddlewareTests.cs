using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using UVision.Api;
using UVision.Api.Endpoints;
using Xunit;

namespace UVision.Tests;

public class UVisionMiddlewareTests
{
    private static IHost BuildHost() =>
        new HostBuilder().ConfigureWebHost(web =>
        {
            web.UseTestServer();
            web.ConfigureServices(s =>
            {
                s.AddLogging();
                s.AddRouting();
                var config = new ConfigurationBuilder().AddInMemoryCollection(
                    new Dictionary<string, string?> { ["UVision:Vlm:Provider"] = "mock" }).Build();
                s.AddUVision(config, contentRoot: Path.GetTempPath());
            });
            web.Configure(app =>
            {
                app.UseUVision();
                app.UseRouting();
                app.UseEndpoints(e =>
                {
                    e.MapUVisionEndpoints("/api/u-vision");
                    // 호스트의 비-U-Vision 엔드포인트(camelCase 기본) — 오염 검증용.
                    e.MapGet("/host/probe", () => Results.Ok(new HostProbe("v")));
                    // basePath(/u-vision) prefix 를 공유하지만 별개인 호스트 경로 — 오삼킴 방지 검증용.
                    e.MapGet("/u-visionary", () => Results.Ok("host-route"));
                });
            });
        }).Build();

    private sealed record HostProbe(string HostValue);

    [Fact]
    public async Task Health_Endpoint_Responds_Under_ApiBasePath()
    {
        using var host = BuildHost();
        await host.StartAsync();
        var client = host.GetTestServer().CreateClient();

        var res = await client.GetAsync("/api/u-vision/health");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
    }

    [Fact]
    public async Task AddUVision_Does_Not_Pollute_Host_Json_Casing()
    {
        // AddUVision 은 전역 JsonOptions 를 건드리지 않는다 → 호스트 엔드포인트는 camelCase 유지.
        // U-Vision wire 는 DTO [JsonPropertyName] 으로 snake_case 자기서술(전역 정책 불필요).
        using var host = BuildHost();
        await host.StartAsync();
        var client = host.GetTestServer().CreateClient();

        var hostJson = await (await client.GetAsync("/host/probe")).Content.ReadAsStringAsync();
        Assert.Contains("\"hostValue\":\"v\"", hostJson); // camelCase 보존(오염 없음)
    }

    [Fact]
    public async Task Spa_Fallback_Returns_Index_With_Config_Injected()
    {
        using var host = BuildHost();
        await host.StartAsync();
        var client = host.GetTestServer().CreateClient();

        var res = await client.GetAsync("/u-vision/");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var html = await res.Content.ReadAsStringAsync();
        Assert.Contains("window.__UVISION_CONFIG__", html);
        Assert.Contains("\"apiBase\":\"/api/u-vision\"", html);
    }

    // The browser fetches the web app manifest without cookies unless the link asks for credentials, so behind a login
    // proxy it would receive the sign-in page instead of the manifest.
    [Fact]
    public async Task Index_Requests_The_Manifest_With_Credentials()
    {
        using var host = BuildHost();
        await host.StartAsync();
        var client = host.GetTestServer().CreateClient();

        var html = await client.GetStringAsync("/u-vision/");
        var link = System.Text.RegularExpressions.Regex.Match(html, """<link rel="manifest"[^>]*>""");
        Assert.True(link.Success, "index.html has no manifest link");
        Assert.Contains("crossorigin=\"use-credentials\"", link.Value);
    }

    [Fact]
    public async Task Sibling_Prefix_Path_Is_Not_Swallowed_By_BasePath()
    {
        using var host = BuildHost();
        await host.StartAsync();
        var client = host.GetTestServer().CreateClient();

        var res = await client.GetAsync("/u-visionary");   // shares /u-vision prefix but is a distinct host route
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);   // falls through to host endpoint, not SPA-swallowed
    }

    [Fact]
    public async Task Spa_Index_Is_Served_No_Cache()
    {
        using var host = BuildHost();
        await host.StartAsync();
        var client = host.GetTestServer().CreateClient();

        var res = await client.GetAsync("/u-vision/");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.True(
            res.Headers.TryGetValues("Cache-Control", out var values)
            && values.Any(v => v.Contains("no-cache", StringComparison.OrdinalIgnoreCase)),
            "index.html must be served with Cache-Control: no-cache");
    }

    [Fact]
    public async Task Embedded_Assets_Are_Served_With_ContentType()
    {
        using var host = BuildHost();
        await host.StartAsync();
        var client = host.GetTestServer().CreateClient();

        var precache = await PrecacheAsync(client);
        foreach (var (extension, mediaType) in new[] { (".js", "text/javascript"), (".css", "text/css"), (".wasm", "application/wasm") })
        {
            var path = precache.First(e => e.Url.StartsWith("assets/", StringComparison.Ordinal) && e.Url.EndsWith(extension, StringComparison.Ordinal)).Url;
            var res = await client.GetAsync("/u-vision/" + path);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal(mediaType, res.Content.Headers.ContentType?.MediaType);
            Assert.True((await res.Content.ReadAsByteArrayAsync()).Length > 0);
        }
    }

    // 선캐시는 판(revision)이 없는 항목을 «주소가 곧 판» 으로 보고 다시 받지 않는다 — 그런 항목의 이름에 내용 해시가
    // 없으면, 이미 화면을 받은 브라우저는 판을 올려도 이전 판의 파일을 계속 쓴다.
    [Fact]
    public async Task Precached_Entries_Without_A_Revision_Have_A_Content_Hash_In_Their_Name()
    {
        using var host = BuildHost();
        await host.StartAsync();

        var unversioned = (await PrecacheAsync(host.GetTestServer().CreateClient())).Where(e => e.Revision is null).ToList();

        Assert.NotEmpty(unversioned);
        Assert.All(unversioned, e => Assert.Matches(@"-[A-Za-z0-9_-]{8}\.[a-z0-9]+$", e.Url));
    }

    private static async Task<List<(string Url, string? Revision)>> PrecacheAsync(HttpClient client)
    {
        var worker = await client.GetStringAsync("/u-vision/sw.js");
        return System.Text.RegularExpressions.Regex.Matches(worker, """\{url:"([^"]+)",revision:(null|"[0-9a-f]+")\}""")
            .Select(m => (m.Groups[1].Value, m.Groups[2].Value == "null" ? null : (string?)m.Groups[2].Value))
            .ToList();
    }
}
