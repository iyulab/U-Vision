using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Dataset;
using UVision.Api.Services.Training;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>데이터셋 목록(무인증 읽기)과 지우기(관리자 PIN) — 서빙 · 후보 판의 근거는 409.</summary>
public sealed class DatasetCatalogEndpointTests(PinFactory factory) : IClassFixture<PinFactory>
{
    private static readonly TrainingScope Scope = new(ScenarioTraining.Default, ["OK", "NG"]);
    private const string Base = "/api/u-vision/datasets";

    private async Task<string> SeedAsync(string scenario, params string[] exportIds)
    {
        var exporter = factory.Services.GetRequiredService<IDatasetExporter>();
        foreach (var id in exportIds)
            await exporter.ExportAsync(scenario, id, Scope);
        return scenario;
    }

    private HttpClient Admin()
    {
        var c = factory.CreateClient();
        c.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        return c;
    }

    [Fact]
    public async Task Summary_IsReadableWithoutPin_AndShowsUseAndDeletable()
    {
        var sc = await SeedAsync("dscat-a", "20260101-000001-aaaaaa", "20260101-000002-aaaaaa");
        var registry = factory.Services.GetRequiredService<IModelRegistry>();
        var v1 = await registry.RegisterAsync(sc, new ModelRegistration { ModelName = "m1", ExportId = "20260101-000001-aaaaaa" });
        await registry.PromoteAsync(sc, v1, "t");

        var body = await factory.CreateClient().GetStringAsync($"{Base}/summary?scenario_id={sc}");
        var list = JsonDocument.Parse(body).RootElement.GetProperty("datasets").EnumerateArray().ToList();

        Assert.Equal(["20260101-000002-aaaaaa", "20260101-000001-aaaaaa"], list.Select(d => d.GetProperty("export_id").GetString()).ToArray());
        Assert.True(list[0].GetProperty("deletable").GetBoolean());
        Assert.Empty(list[0].GetProperty("used_by").EnumerateArray());
        Assert.False(list[1].GetProperty("deletable").GetBoolean());
        var use = list[1].GetProperty("used_by")[0];
        Assert.Equal("v1", use.GetProperty("version").GetString());
        Assert.Equal("serving", use.GetProperty("role").GetString());
    }

    [Fact]
    public async Task Summary_ForAScenarioWithoutDatasets_IsAnEmptyList()
    {
        var body = await factory.CreateClient().GetStringAsync($"{Base}/summary?scenario_id=dscat-none");

        Assert.Equal(0, JsonDocument.Parse(body).RootElement.GetProperty("datasets").GetArrayLength());
    }

    [Fact]
    public async Task Delete_WithoutPin_IsRefused_AndKeepsTheDataset()
    {
        var sc = await SeedAsync("dscat-b", "20260101-000001-aaaaaa");

        var resp = await factory.CreateClient().DeleteAsync($"{Base}/20260101-000001-aaaaaa?scenario_id={sc}");

        Assert.Equal(HttpStatusCode.Unauthorized, resp.StatusCode);
        var summary = await factory.CreateClient().GetStringAsync($"{Base}/summary?scenario_id={sc}");
        Assert.Equal(1, JsonDocument.Parse(summary).RootElement.GetProperty("datasets").GetArrayLength());
    }

    [Fact]
    public async Task Delete_RemovesAnUnusedDataset_Then404()
    {
        var sc = await SeedAsync("dscat-c", "20260101-000001-aaaaaa");
        var c = Admin();

        Assert.Equal(HttpStatusCode.NoContent, (await c.DeleteAsync($"{Base}/20260101-000001-aaaaaa?scenario_id={sc}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await c.DeleteAsync($"{Base}/20260101-000001-aaaaaa?scenario_id={sc}")).StatusCode);
    }

    [Fact]
    public async Task Delete_OfAServingBasis_Is409_NamingTheVersion()
    {
        var sc = await SeedAsync("dscat-d", "20260101-000001-aaaaaa");
        var registry = factory.Services.GetRequiredService<IModelRegistry>();
        var v1 = await registry.RegisterAsync(sc, new ModelRegistration { ModelName = "m1", ExportId = "20260101-000001-aaaaaa" });
        await registry.PromoteAsync(sc, v1, "t");

        var resp = await Admin().DeleteAsync($"{Base}/20260101-000001-aaaaaa?scenario_id={sc}");

        Assert.Equal(HttpStatusCode.Conflict, resp.StatusCode);
        Assert.Contains("v1(serving)", await resp.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Delete_WithAScenarioIdOutsideTheWhitelist_Is400()
    {
        var resp = await Admin().DeleteAsync($"{Base}/20260101-000001-aaaaaa?scenario_id=..");

        Assert.Equal(HttpStatusCode.BadRequest, resp.StatusCode);
    }

    [Fact]
    public async Task Delete_WithAnExportIdOutsideTheWhitelist_NeverTouchesDisk()
    {
        var sc = await SeedAsync("dscat-e", "20260101-000001-aaaaaa");

        var resp = await Admin().DeleteAsync($"{Base}/..%2Fdscat-e?scenario_id={sc}");

        Assert.NotEqual(HttpStatusCode.NoContent, resp.StatusCode);
        var summary = await factory.CreateClient().GetStringAsync($"{Base}/summary?scenario_id={sc}");
        Assert.Equal(1, JsonDocument.Parse(summary).RootElement.GetProperty("datasets").GetArrayLength());
    }
}
