using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Services.Training;
using Xunit;
using Bench = UVision.Tests.ModelDuelTests.Bench;

namespace UVision.Tests;

/// <summary>한 일의 목록 — 학습 · 겨루기 · 교체 · 사람의 선택이 한 줄로 이어지고, 근거를 열 수 있는가.</summary>
public class ModelHistoryTests
{
    private const string Models = "/api/u-vision/scenarios/duel-demo/models";

    private static Task<JsonElement> ReadAsync(Bench bench) => bench.Client.GetFromJsonAsync<JsonElement>(Models + "/history");
    private static string[] Lines(JsonElement history) =>
        [.. history.GetProperty("events").EnumerateArray().Select(e => $"{e.GetProperty("kind")} {(e.TryGetProperty("version", out var v) ? v : "-")} {e.GetProperty("by")}")];

    private static Bench New()
    {
        var bench = new Bench();
        bench.Client.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        return bench;
    }

    private static async Task TrainAsync(Bench bench)
    {
        await bench.PhotoAsync(ng: true, stream: null);
        await bench.PhotoAsync(ng: false, stream: null);
        (await bench.Client.PostAsJsonAsync("/api/u-vision/scenarios/duel-demo/training", new { by = "kim" })).EnsureSuccessStatusCode();
        await bench.CheckAsync();
    }

    private static async Task PostAsync(Bench bench, string path) => (await bench.Client.PostAsync(Models + path, null)).EnsureSuccessStatusCode();

    [Fact]
    public async Task EverythingThatHappened_IsOneListNewestFirst_AndASwapOpensItsProof()
    {
        using var bench = New();
        await TrainAsync(bench);
        await PostAsync(bench, "/v1/promote?by=kim");
        await PostAsync(bench, "/v1/promote?by=kim"); // 이미 쓰는 판 — 한 일이 아니다
        for (var i = 0; i < 4; i++) await bench.PhotoAsync(ng: i % 2 == 0);
        await TrainAsync(bench); // 같은 점검이 v2 를 올리고 겨루고 바꾼다
        await PostAsync(bench, "/rollback?by=lee");

        var history = await ReadAsync(bench);

        Assert.Equal(
            ["promoted v1 lee", "swapped v2 engine", "train_finished v2 engine", "train_started - kim", "promoted v1 kim", "train_finished v1 engine", "train_started - kim"],
            Lines(history));
        var swapped = history.GetProperty("events")[1];
        var proof = swapped.GetProperty("proof");
        var duel = await bench.Client.GetFromJsonAsync<JsonElement>($"{Models}/duels/{proof.GetProperty("candidate")}/{proof.GetProperty("champion")}");
        Assert.Equal(swapped.GetProperty("photos").GetInt32(), duel.GetProperty("items").GetArrayLength());
        Assert.Equal(HttpStatusCode.NotFound, (await bench.Client.GetAsync($"{Models}/duels/v2/v1?watch=true")).StatusCode); // 아직 지켜본 답이 없다
    }

    [Fact]
    public async Task ALostDuel_AndAPromotionFromBeforeTheLog_AreListedToo()
    {
        using var bench = New();
        bench.Predictor.Answer = (version, ng) => version == "v1" && ng ? "ng" : "ok";
        await bench.RegisterAsync();
        await bench.PromoteAsync("v1"); // 레지스트리에 바로 — 포인터에만 남는다
        await bench.RegisterAsync();
        for (var i = 0; i < 4; i++) await bench.PhotoAsync(ng: i % 2 == 0);
        await bench.CheckAsync();

        Assert.Equal(["duel_lost v2 engine", "promoted v1 tester"], Lines(await ReadAsync(bench)));
    }

    [Fact]
    public async Task AStartThatFailed_IsListedWithItsReason_AndTheRulesAreTheOnesInForce()
    {
        using var bench = New();
        await bench.Services.GetRequiredService<ModelHistory>().NotStartedAsync("duel-demo", "2026-12-01T00:00:00Z", "connection refused");

        var history = await ReadAsync(bench);

        var only = Assert.Single(history.GetProperty("events").EnumerateArray());
        Assert.Equal(("train_not_started", true, "connection refused"),
            (only.GetProperty("kind").GetString(), only.GetProperty("auto").GetBoolean(), only.GetProperty("note").GetString()));
        var rules = history.GetProperty("rules");
        Assert.Equal((4, 16, false, 30), (rules.GetProperty("duel_min_photos").GetInt32(), rules.GetProperty("watch_photos").GetInt32(),
            rules.GetProperty("auto_retrain").GetBoolean(), rules.GetProperty("rebuild_min_new_labels").GetInt32()));
        Assert.Equal(HttpStatusCode.NotFound, (await bench.Client.GetAsync("/api/u-vision/scenarios/none/models/history")).StatusCode);
    }
}
