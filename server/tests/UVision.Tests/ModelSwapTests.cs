using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using UVision.Api.Models;
using UVision.Api.Services.Training;
using UVision.Api.Storage;
using Xunit;
using Bench = UVision.Tests.ModelDuelTests.Bench;

namespace UVision.Tests;

/// <summary>
/// 이긴 판으로 스스로 바꾸고, 지켜보고, 되돌리고, 멈추는 일 — 점검을 실제로 돌려 포인터와 조회 응답으로 본다. 답하는 모델은 대역이다.
/// </summary>
public class ModelSwapTests
{
    private const string Swap = "/api/u-vision/scenarios/duel-demo/models/swap";

    // 기대값은 이항 분포의 꼬리(0.5^6 = 0.0156, 0.5^5 = 0.031, 9 대 2 = 0.0327, 10 대 2 = 0.0193).
    [Theory]
    [InlineData(0, 0, false)]
    [InlineData(5, 0, false)]
    [InlineData(6, 0, true)]
    [InlineData(9, 2, false)]
    [InlineData(10, 2, true)]
    [InlineData(2, 10, false)]
    [InlineData(600, 500, true)]
    public void AVersionIsClearlyWorse_OnlyWhenTheSplitPhotosCannotBeLuck(int worse, int better, bool clear) =>
        Assert.Equal(clear, RollbackJudge.ClearlyMore(worse, better));

    [Fact]
    public void MissingMoreMustCatchPhotos_IsWorse_EvenWhenOverallErrorsAreNot()
    {
        DuelItem Item(int i, string truth, string now, string before) => new() { Date = "2026-12-01", ImageId = $"i{i}", Truth = truth, Candidate = now, Champion = before };
        var items = Enumerable.Range(0, 6).Select(i => Item(i, "NG", "OK", "NG"))
            .Concat(Enumerable.Range(6, 10).Select(i => Item(i, "OK", "OK", "NG"))).ToList();

        var rules = RollbackJudge.Judge(items, ["NG"]);

        Assert.True(rules.Single(r => r.Rule == "worse").Passed);
        var miss = rules.Single(r => r.Rule == "worse_miss");
        Assert.Equal((false, 6, 0, 6, "NG"), (miss.Passed, miss.Value, miss.Limit, miss.Photos, miss.Class));
    }

    private static string Right(bool ng) => ng ? "ng" : "ok";
    private static string Wrong(bool ng) => ng ? "ok" : "ng";

    /// <summary>학습 데이터를 아는 판 하나를 만든다 — 학습 기록 · 데이터셋이 진짜다.</summary>
    private static async Task TrainAsync(Bench bench)
    {
        await bench.PhotoAsync(ng: true, stream: null);
        await bench.PhotoAsync(ng: false, stream: null);
        (await bench.Client.PostAsync("/api/u-vision/scenarios/duel-demo/training", null)).EnsureSuccessStatusCode();
    }

    private static async Task ExamAsync(Bench bench, int photos = 4)
    {
        for (var i = 0; i < photos; i++) await bench.PhotoAsync(ng: i % 2 == 0);
    }

    private static Task<ModelPointer?> PointerAsync(Bench bench) => bench.Services.GetRequiredService<IModelRegistry>().ReadPointerAsync("duel-demo");
    private static async Task<string?> ActiveAsync(Bench bench) => (await PointerAsync(bench))?.ActiveVersion;
    private static Task<JsonElement> StatusAsync(Bench bench) => bench.Client.GetFromJsonAsync<JsonElement>(Swap);
    private static string? Text(JsonElement e, string name) => e.TryGetProperty(name, out var v) ? v.GetString() : null;
    private static string[] Kinds(JsonElement status) => [.. status.GetProperty("events").EnumerateArray().Select(e => Text(e, "kind")!)];

    /// <summary>v1 을 쓰는 중에 v2 가 겨루기를 이길 준비가 된 벤치 — 다음 점검이 겨루고 바꾼다.</summary>
    private static async Task<Bench> ReadyAsync()
    {
        var bench = new Bench();
        bench.Client.DefaultRequestHeaders.Add("X-Admin-Pin", PinFactory.Pin);
        await TrainAsync(bench);
        await bench.CheckAsync();
        await bench.PromoteAsync("v1");
        await TrainAsync(bench);
        await ExamAsync(bench);
        return bench;
    }

    [Fact]
    public async Task AWinnerReplacesTheServingVersion_IsWatched_AndKeptWhenItDoesNotGetWorse()
    {
        using var bench = await ReadyAsync();
        Assert.Equal("auto", Text(await StatusAsync(bench), "mode"));

        await bench.CheckAsync();

        var pointer = await PointerAsync(bench);
        Assert.Equal(("v2", "v1", "engine"), (pointer!.ActiveVersion, pointer.PreviousVersion, pointer.UpdatedBy));
        var watching = await StatusAsync(bench);
        Assert.Equal(["swapped"], Kinds(watching));
        Assert.False(watching.TryGetProperty("winner", out _));
        var watch = watching.GetProperty("watch");
        // 겨루기에 쓴 넉 장은 세지 않는다 — 그 답으로 바꾸기로 정했다.
        Assert.Equal((0, 16), (watch.GetProperty("photos").GetInt32(), watch.GetProperty("photos_target").GetInt32()));

        var asked = bench.Predictor.Asked;
        await ExamAsync(bench, 3);
        await bench.CheckAsync(); // 넉 장이 차기 전에는 묻지 않는다
        Assert.Equal(asked, bench.Predictor.Asked);
        Assert.Equal(3, (await StatusAsync(bench)).GetProperty("watch").GetProperty("photos").GetInt32());

        await ExamAsync(bench, 5);
        await bench.CheckAsync();
        Assert.Equal(asked + 16, bench.Predictor.Asked);
        await ExamAsync(bench, 8);
        await bench.CheckAsync(); // 앞의 여덟 장은 다시 묻지 않는다
        Assert.Equal(asked + 32, bench.Predictor.Asked);

        var kept = await StatusAsync(bench);
        Assert.Equal(["kept", "swapped"], Kinds(kept));
        Assert.Equal("kept", Text(kept.GetProperty("watch"), "outcome"));
        Assert.Equal(16, kept.GetProperty("live").GetProperty("photos").GetInt32());
        Assert.Equal("v2", await ActiveAsync(bench));
    }

    [Fact]
    public async Task AVersionThatGetsClearlyWorse_IsPutBack_AndNeverComesBackByItself()
    {
        using var bench = await ReadyAsync();
        await bench.CheckAsync();
        bench.Predictor.Answer = (version, ng) => version == "v2" ? Wrong(ng) : Right(ng);

        await ExamAsync(bench, 4);
        await bench.CheckAsync(); // 넉 장이 모두 틀려도 아직 운일 수 있다
        Assert.Equal("v2", await ActiveAsync(bench));
        await ExamAsync(bench, 4);
        await bench.CheckAsync();

        Assert.Equal("v1", await ActiveAsync(bench));
        var back = await StatusAsync(bench);
        Assert.Equal(["rolled_back", "swapped"], Kinds(back));
        var did = back.GetProperty("events")[0];
        Assert.Equal(("v1", "v2", 0, 8), (Text(did, "version"), Text(did, "other"), did.GetProperty("version_wrong").GetInt32(), did.GetProperty("other_wrong").GetInt32()));
        Assert.Equal("served_before", Text(back.GetProperty("winner"), "why_not"));
        Assert.Equal("auto", Text(back, "mode")); // 한 번으로는 멈추지 않는다

        await bench.CheckAsync();
        Assert.Equal("v1", await ActiveAsync(bench));
    }

    [Fact]
    public async Task TwoRollbacksInARow_HoldTheSwaps_UntilAPersonReopensThem()
    {
        using var bench = await ReadyAsync();
        async Task LoseInUseAsync(string version)
        {
            bench.Predictor.Answer = (v, ng) => v == version ? Right(ng) : "ok";
            await bench.CheckAsync();
            Assert.Equal(version, await ActiveAsync(bench));
            bench.Predictor.Answer = (v, ng) => v == version ? Wrong(ng) : Right(ng);
            await ExamAsync(bench, 8);
            await bench.CheckAsync();
            Assert.Equal("v1", await ActiveAsync(bench));
        }
        await LoseInUseAsync("v2");
        await TrainAsync(bench);
        await LoseInUseAsync("v3");

        var held = await StatusAsync(bench);
        Assert.Equal("held", Text(held, "mode"));
        Assert.True(held.GetProperty("hold").GetProperty("auto").GetBoolean());
        Assert.Equal(["held", "rolled_back", "swapped", "rolled_back", "swapped"], Kinds(held));

        // 멈춘 동안에도 겨루고, 이긴 판은 바꾸지 않는다 — 다시 연 뒤에도 그 판은 사람이 고른다.
        await TrainAsync(bench);
        bench.Predictor.Answer = (v, ng) => v == "v4" ? Right(ng) : "ok";
        await bench.CheckAsync();
        Assert.Equal("held", Text((await StatusAsync(bench)).GetProperty("winner"), "why_not"));
        Assert.Equal(HttpStatusCode.BadRequest, (await bench.Client.PostAsJsonAsync($"{Swap}/reopen", new { note = " " })).StatusCode);
        (await bench.Client.PostAsJsonAsync($"{Swap}/reopen", new { note = "조명을 되돌림", by = "김" })).EnsureSuccessStatusCode();
        await bench.CheckAsync();
        var open = await StatusAsync(bench);
        Assert.Equal(("auto", "won_while_held"), (Text(open, "mode"), Text(open.GetProperty("winner"), "why_not")));
        Assert.Equal("조명을 되돌림", Text(open.GetProperty("events")[0], "note"));
        Assert.Equal("v1", await ActiveAsync(bench));

        // 다시 센다 — 연 뒤의 첫 되돌림은 멈추지 않는다.
        await TrainAsync(bench);
        await LoseInUseAsync("v5");
        Assert.Equal("auto", Text(await StatusAsync(bench), "mode"));
    }

    [Fact]
    public async Task APersonCanHoldTheSwaps_AndTheRequestNeedsThePin()
    {
        using var bench = await ReadyAsync();
        (await bench.Client.PostAsJsonAsync($"{Swap}/hold", new { note = "조명 공사", by = "김" })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict, (await bench.Client.PostAsJsonAsync($"{Swap}/hold", new { note = "또" })).StatusCode);

        await bench.CheckAsync();

        Assert.Equal("v1", await ActiveAsync(bench));
        Assert.Equal("decided", Text(await bench.StatusAsync(), "state"));
        bench.Client.DefaultRequestHeaders.Remove("X-Admin-Pin");
        Assert.Equal(HttpStatusCode.Unauthorized, (await bench.Client.PostAsJsonAsync($"{Swap}/reopen", new { note = "끝" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await bench.Client.GetAsync("/api/u-vision/scenarios/nope/models/swap")).StatusCode);
    }

    [Fact]
    public async Task WhileMlDecidesVerdicts_TheEngineMovesNothing_NotEvenBack()
    {
        using var bench = await ReadyAsync();
        await bench.CheckAsync();
        await bench.Services.GetRequiredService<IAuthorityStore>().SetStageAsync("duel-demo", AuthorityStage.CoPrimary, "tester", "manual", null);
        bench.Predictor.Answer = (version, ng) => version == "v2" ? Wrong(ng) : Right(ng);
        await ExamAsync(bench, 8);

        await bench.CheckAsync();

        Assert.Equal("v2", await ActiveAsync(bench));
        Assert.Equal("person", Text(await StatusAsync(bench), "mode"));
    }

    [Fact]
    public async Task APersonsChoice_IsNotUndone()
    {
        using var bench = await ReadyAsync();
        await bench.CheckAsync();
        var registry = bench.Services.GetRequiredService<IModelRegistry>();
        await registry.RollbackAsync("duel-demo", "김");

        await bench.CheckAsync();

        Assert.Equal("v1", await ActiveAsync(bench));
        var status = await StatusAsync(bench);
        Assert.Equal(("replaced", "served_before"), (Text(status.GetProperty("watch"), "outcome"), Text(status.GetProperty("winner"), "why_not")));
        Assert.Equal(["swapped"], Kinds(status)); // 사람이 바꾼 것은 되돌림으로 세지 않는다
    }

    [Fact]
    public async Task ASwapCutOffHalfway_IsFinishedByTheNextCheck_UnlessAPersonChoseSince()
    {
        using var bench = await ReadyAsync();
        await bench.CheckAsync();
        var file = bench.Services.GetRequiredService<StoragePaths>().ModelSwapsFile("duel-demo");
        var state = JsonSerializer.Deserialize<ModelSwapState>(await File.ReadAllTextAsync(file), StoragePaths.Json)!;
        async Task CutAsync(string at) => await File.WriteAllTextAsync(file,
            JsonSerializer.Serialize(state with { Move = new() { From = "v1", To = "v2", At = at } }, StoragePaths.Json));
        var registry = bench.Services.GetRequiredService<IModelRegistry>();

        await registry.PromoteAsync("duel-demo", "v1", "김");
        await CutAsync(state.Watch!.Since); // 사람이 그 뒤에 v1 을 골랐다
        await bench.CheckAsync();
        Assert.Equal("v1", await ActiveAsync(bench));

        await CutAsync(DateTimeOffset.UtcNow.AddMinutes(1).ToString("O"));
        await bench.CheckAsync();
        Assert.Equal("v2", await ActiveAsync(bench));
    }

    [Fact]
    public async Task WhenTheServerIsDown_TheWatchSaysSo_AndTriesAgain()
    {
        using var bench = await ReadyAsync();
        await bench.CheckAsync();
        await ExamAsync(bench, 4);
        bench.Predictor.Down = true;
        await bench.CheckAsync();
        Assert.Equal("connection refused", Text((await StatusAsync(bench)).GetProperty("watch"), "last_error"));

        bench.Predictor.Down = false;
        await bench.CheckAsync();
        var watch = (await StatusAsync(bench)).GetProperty("watch");
        Assert.Equal((null, 4), (Text(watch, "last_error"), watch.GetProperty("judged").GetInt32()));
    }
}
