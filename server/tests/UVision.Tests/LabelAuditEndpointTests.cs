using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using UVision.Api.Models;
using Xunit;

namespace UVision.Tests;

/// <summary>C1 — 블라인드 감사 표본(라벨 미포함) + 재라벨 제출(consistent/conflict) 계약.</summary>
public class LabelAuditEndpointTests
{
    private const string Base = "/api/u-vision";

    /// <summary>레코드를 먼저 심고(라벨은 판정 레코드에 매인다) 사람 라벨을 단다.</summary>
    private static async Task LabelAsync(UVisionApiFactory factory, HttpClient c, string imageId, string label)
    {
        await factory.SeedResultAsync("demo", "2026-06-09", imageId);
        var put = await c.PutAsJsonAsync($"{Base}/results/label", new LabelInput
        { ScenarioId = "demo", Date = "2026-06-09", ImageId = imageId, Label = label, By = "dev" });
        put.EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task AuditSample_OmitsPriorLabel_BlindContract()
    {
        using var factory = new UVisionApiFactory();
        var c = factory.CreateClient();
        await LabelAsync(factory, c, "img_a", "NG");

        var resp = await c.GetAsync($"{Base}/results/audit-sample?scenario_id=demo&date=2026-06-09");
        resp.EnsureSuccessStatusCode();
        var raw = await resp.Content.ReadAsStringAsync();

        // 블라인드: 응답 어디에도 라벨 필드가 없어야 한다(image_id 문자열 배열만).
        Assert.DoesNotContain("\"label\"", raw);
        // 응답을 string[] 로 역직렬화해 각 원소가 image_id 임을 확인(OK/NG 라벨 토큰이 아님).
        var ids = JsonSerializer.Deserialize<string[]>(raw);
        Assert.NotNull(ids);
        Assert.DoesNotContain("OK", ids!);
        Assert.DoesNotContain("NG", ids!);
    }

    [Fact]
    public async Task AuditSample_SkipsWithdrawnLabels_BecauseThereIsNothingToAuditAgainst()
    {
        using var factory = new UVisionApiFactory();
        var c = factory.CreateClient();
        // 붙였다 거둔 라벨과 그대로 둔 라벨을 같은 수만큼 — 표본은 해시로 뽑으니 충분히 많이.
        for (var i = 0; i < 60; i++)
        {
            await LabelAsync(factory, c, $"img_k{i}", "OK");
            await LabelAsync(factory, c, $"img_w{i}", "OK");
            (await c.DeleteAsync($"{Base}/results/label?scenario_id=demo&date=2026-06-09&image_id=img_w{i}")).EnsureSuccessStatusCode();
        }

        var ids = await c.GetFromJsonAsync<string[]>($"{Base}/results/audit-sample?scenario_id=demo&date=2026-06-09");

        Assert.NotEmpty(ids!);
        Assert.All(ids!, id => Assert.StartsWith("img_k", id)); // 거둔 라벨은 사이드카가 남아도 감사 표본이 아니다
    }

    [Fact]
    public async Task AuditSample_SkipsDatasetGroundTruth()
    {
        using var factory = new UVisionApiFactory();
        var c = factory.CreateClient();
        // 사람 라벨과 주입 도구가 심은 데이터셋 정답을 같은 수만큼 — 표본은 해시로 뽑으니 충분히 많이.
        for (var i = 0; i < 60; i++)
        {
            await LabelAsync(factory, c, $"img_h{i}", "OK");
            await factory.SeedResultAsync("demo", "2026-06-09", $"img_d{i}");
            await c.PutAsJsonAsync($"{Base}/results/label", new LabelInput
            { ScenarioId = "demo", Date = "2026-06-09", ImageId = $"img_d{i}", Label = "OK", By = CaptureOrigin.LabelerPrefix + "kamp-seq025" });
        }

        var ids = await c.GetFromJsonAsync<string[]>($"{Base}/results/audit-sample?scenario_id=demo&date=2026-06-09");

        Assert.NotEmpty(ids!);
        Assert.All(ids!, id => Assert.StartsWith("img_h", id));
    }

    [Fact]
    public async Task PostAudit_SameLabel_ReturnsConsistent_WithPriorLabel()
    {
        using var factory = new UVisionApiFactory();
        var c = factory.CreateClient();
        await LabelAsync(factory, c, "img_a", "NG");

        var resp = await c.PostAsJsonAsync($"{Base}/results/audit", new AuditInput
        { ScenarioId = "demo", Date = "2026-06-09", ImageId = "img_a", Label = "NG", By = "dev" });

        resp.EnsureSuccessStatusCode();
        var json = await resp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("consistent", json.GetProperty("status").GetString());
        Assert.Equal("NG", json.GetProperty("prior_label").GetString());
    }

    [Fact]
    public async Task PostAudit_DifferentLabel_ReturnsConflicted()
    {
        using var factory = new UVisionApiFactory();
        var c = factory.CreateClient();
        await LabelAsync(factory, c, "img_a", "OK");

        var resp = await c.PostAsJsonAsync($"{Base}/results/audit", new AuditInput
        { ScenarioId = "demo", Date = "2026-06-09", ImageId = "img_a", Label = "NG", By = "dev" });

        var json = await resp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("conflicted", json.GetProperty("status").GetString());

        // 감사 후 라벨 목록에 audit 상태가 표면화된다.
        var labels = await c.GetFromJsonAsync<JsonElement>($"{Base}/results/labels?scenario_id=demo&date=2026-06-09");
        var entry = labels.EnumerateArray().First();
        Assert.Equal("conflicted", entry.GetProperty("audit").GetProperty("status").GetString());
        Assert.Equal("OK", entry.GetProperty("label").GetString()); // operative 불변
    }

    [Fact]
    public async Task PostAudit_InvalidLabel_Returns400()
    {
        using var factory = new UVisionApiFactory();
        var c = factory.CreateClient();
        await LabelAsync(factory, c, "img_a", "NG");
        var resp = await c.PostAsJsonAsync($"{Base}/results/audit", new AuditInput
        { ScenarioId = "demo", Date = "2026-06-09", ImageId = "img_a", Label = "BOGUS", By = "dev" });
        Assert.Equal(HttpStatusCode.BadRequest, resp.StatusCode);
    }

    [Fact]
    public async Task PostAudit_UnlabeledImage_Returns400()
    {
        using var factory = new UVisionApiFactory();
        var c = factory.CreateClient();
        await factory.SeedResultAsync("demo", "2026-06-09", "img_unlabeled");   // 레코드는 있고 라벨만 없다
        var resp = await c.PostAsJsonAsync($"{Base}/results/audit", new AuditInput
        { ScenarioId = "demo", Date = "2026-06-09", ImageId = "img_unlabeled", Label = "NG", By = "dev" });
        Assert.Equal(HttpStatusCode.BadRequest, resp.StatusCode);
    }

    [Fact]
    public async Task PostAudit_NoRecord_Returns404()
    {
        using var factory = new UVisionApiFactory();
        var c = factory.CreateClient();
        var resp = await c.PostAsJsonAsync($"{Base}/results/audit", new AuditInput
        { ScenarioId = "demo", Date = "2026-06-09", ImageId = "img_missing", Label = "NG", By = "dev" });
        Assert.Equal(HttpStatusCode.NotFound, resp.StatusCode);
    }
}
