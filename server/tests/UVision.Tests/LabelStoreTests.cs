using System;
using UVision.Api.Configuration;
using UVision.Api.Services.Label;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>FileLabelStore 사이드카 CRUD + StoragePaths.LabelJson sanitize.</summary>
public class LabelStoreTests
{
    private static StoragePaths NewPaths(out string root)
    {
        root = Path.Combine(Path.GetTempPath(), "uvision-label-" + Guid.NewGuid().ToString("N"));
        return new StoragePaths(new StorageOptions { DataPath = root }, AppContext.BaseDirectory);
    }

    [Fact]
    public void LabelJson_PlacesSidecarNextToResult()
    {
        var paths = NewPaths(out _);
        var label = paths.LabelJson("demo", "2026-06-09", "img_abc");
        var result = paths.ResultFile("demo", "2026-06-09", "img_abc");

        Assert.Equal(Path.GetDirectoryName(result), Path.GetDirectoryName(label));
        Assert.EndsWith("img_abc.label.json", label);
    }

    [Theory]
    [InlineData("../etc")]
    [InlineData("bad/id")]
    public void LabelJson_RejectsMalformedImageId(string imageId)
    {
        var paths = NewPaths(out _);
        Assert.Throws<ArgumentException>(() => paths.LabelJson("demo", "2026-06-09", imageId));
    }

    [Fact]
    public void LabelJson_RejectsMalformedDate()
    {
        var paths = NewPaths(out _);
        Assert.Throws<ArgumentException>(() => paths.LabelJson("demo", "not-a-date", "img_abc"));
    }

    [Fact]
    public async Task AppendThenRead_RoundTrips()
    {
        var paths = NewPaths(out _);
        var store = new FileLabelStore(paths);

        await store.AppendLabelAsync("demo", "2026-06-09", "img_abc", "NG", "dev");
        var read = await store.ReadAsync("demo", "2026-06-09", "img_abc");

        Assert.NotNull(read);
        Assert.Equal("NG", read!.Label);
        Assert.Equal("img_abc", read.ImageId);
    }

    [Fact]
    public async Task AppendLabel_LastIsOperative()
    {
        var paths = NewPaths(out _);
        var store = new FileLabelStore(paths);
        await store.AppendLabelAsync("demo", "2026-06-09", "img_abc", "OK", "dev");
        await store.AppendLabelAsync("demo", "2026-06-09", "img_abc", "NG", "dev");

        var read = await store.ReadAsync("demo", "2026-06-09", "img_abc");
        Assert.Equal("NG", read!.Label); // 마지막 쓰기가 이긴다
    }

    [Fact]
    public async Task AppendLabel_CarriesStreamMarker_AndOmitsItWhenAbsent()
    {
        var paths = NewPaths(out _);
        var store = new FileLabelStore(paths);
        await store.AppendLabelAsync("demo", "2026-06-09", "img_learn", "NG", "dev", stream: LabelStream.Learn);
        await store.AppendLabelAsync("demo", "2026-06-09", "img_plain", "NG", "dev");

        var learn = await store.ReadAsync("demo", "2026-06-09", "img_learn");
        var plain = await store.ReadAsync("demo", "2026-06-09", "img_plain");

        Assert.True(learn!.IsLearnStream);
        Assert.Equal(LabelStream.Learn, learn.OperativeStream);
        Assert.False(plain!.IsLearnStream);
        Assert.Null(plain.OperativeStream);
        // 표식이 없는 라벨은 디스크에서 이전 사이드카와 byte 같다(wire · 저장 형태 보존).
        Assert.DoesNotContain("\"stream\"", await File.ReadAllTextAsync(paths.LabelJson("demo", "2026-06-09", "img_plain")));
        using var doc = System.Text.Json.JsonDocument.Parse(await File.ReadAllTextAsync(paths.LabelJson("demo", "2026-06-09", "img_learn")));
        Assert.Equal("learn", doc.RootElement.GetProperty("history")[0].GetProperty("stream").GetString());
    }

    [Fact]
    public async Task AppendLabel_RejectsUnknownStream()
    {
        var store = new FileLabelStore(NewPaths(out _));
        await Assert.ThrowsAsync<ArgumentException>(() =>
            store.AppendLabelAsync("demo", "2026-06-09", "img_abc", "NG", "dev", stream: "weird"));
    }

    [Fact]
    public async Task Read_ReturnsNull_WhenAbsent()
    {
        var paths = NewPaths(out _);
        var store = new FileLabelStore(paths);
        Assert.Null(await store.ReadAsync("demo", "2026-06-09", "img_missing"));
    }

    [Fact]
    public async Task Retract_LeavesNoOperativeLabel_ButKeepsTheHistory_AndIsNoopWhenThereIsNothingToRetract()
    {
        var paths = NewPaths(out _);
        var store = new FileLabelStore(paths);
        await store.AppendLabelAsync("demo", "2026-06-09", "img_abc", "OK", "dev");
        await store.AppendOracleAsync("demo", "2026-06-09", "img_abc", "NG", "oracle");
        await store.AppendAuditAsync("demo", "2026-06-09", "img_abc", "NG", "auditor");

        await store.RetractAsync("demo", "2026-06-09", "img_abc", "dev2");

        var after = (await store.ReadAsync("demo", "2026-06-09", "img_abc"))!;
        Assert.Null(after.OperativeLabel);                      // 미라벨로 돌아갔다
        Assert.Null(after.Label);
        Assert.Equal(                                           // 앞선 라벨 · 오라클 소견 · 감사는 그대로, 거둔 사실이 더해진다
            [LabelMode.Label, LabelMode.Oracle, LabelMode.Audit, LabelMode.Retract], after.History!.Select(e => e.Mode));
        Assert.Equal("dev2", after.History![^1].By);
        Assert.Equal("NG", after.LatestOracleOpinion);
        Assert.Equal(LabelAuditStatus.Conflicted, after.Audit?.Status);

        // 거둘 것이 없으면 no-op — 이력이 늘지 않고, 없는 사이드카를 만들지도 않는다.
        await store.RetractAsync("demo", "2026-06-09", "img_abc", "dev2");
        Assert.Equal(4, (await store.ReadAsync("demo", "2026-06-09", "img_abc"))!.History!.Count);
        await store.RetractAsync("demo", "2026-06-09", "img_none", "dev2");
        Assert.Null(await store.ReadAsync("demo", "2026-06-09", "img_none"));
    }

    [Fact]
    public async Task Relabel_AfterRetract_IsOperativeAgain()
    {
        var store = new FileLabelStore(NewPaths(out _));
        await store.AppendLabelAsync("demo", "2026-06-09", "img_abc", "OK", "dev");
        await store.RetractAsync("demo", "2026-06-09", "img_abc", "dev");
        await store.AppendLabelAsync("demo", "2026-06-09", "img_abc", "NG", "dev");
        Assert.Equal("NG", (await store.ReadAsync("demo", "2026-06-09", "img_abc"))!.OperativeLabel);
    }

    [Fact]
    public async Task List_ReturnsAllLabelsForDate()
    {
        var paths = NewPaths(out _);
        var store = new FileLabelStore(paths);
        await store.AppendLabelAsync("demo", "2026-06-09", "img_a", "OK", "dev");
        await store.AppendLabelAsync("demo", "2026-06-09", "img_b", "NG", "dev");

        var all = await store.ListAsync("demo", "2026-06-09");
        Assert.Equal(2, all.Count);
        Assert.Contains(all, l => l.ImageId == "img_a" && l.Label == "OK");
        Assert.Contains(all, l => l.ImageId == "img_b" && l.Label == "NG");
    }

    [Fact]
    public async Task Store_IsClassAgnostic_RoundTripsArbitraryLabel()
    {
        // 저장소는 라벨을 string 으로 보존한다 — 이진(OK/NG)에 묶이지 않는다.
        // 다중분류 확장 시 허용집합(LabelSet)만 넓히면 저장/조회는 그대로 동작함을 증명.
        // (v1 의 OK/NG 강제는 엔드포인트 책임이지 저장소 책임이 아니다.)
        var paths = NewPaths(out _);
        var store = new FileLabelStore(paths);
        await store.AppendLabelAsync("demo", "2026-06-09", "img_multi", "SCRATCH_A", "dev");

        var read = await store.ReadAsync("demo", "2026-06-09", "img_multi");
        Assert.Equal("SCRATCH_A", read!.Label); // 임의 클래스 문자열 무손실 왕복
    }

    [Fact]
    public async Task AppendLabel_AccumulatesHistory_OperativeIsLast()
    {
        var paths = NewPaths(out _);
        var store = new FileLabelStore(paths);
        await store.AppendLabelAsync("demo", "2026-06-09", "img_a", "OK", "dev");
        await store.AppendLabelAsync("demo", "2026-06-09", "img_a", "NG", "dev");

        var read = await store.ReadAsync("demo", "2026-06-09", "img_a");
        Assert.Equal("NG", read!.Label);          // 최신 operative
        Assert.Equal(2, read.History!.Count);     // 이력 누적(덮어쓰지 않음)
    }

    [Fact]
    public async Task AppendAudit_SameLabel_IsConsistent_OperativeUnchanged()
    {
        var paths = NewPaths(out _);
        var store = new FileLabelStore(paths);
        await store.AppendLabelAsync("demo", "2026-06-09", "img_a", "NG", "dev");

        var outcome = await store.AppendAuditAsync("demo", "2026-06-09", "img_a", "NG", "dev");

        Assert.Equal(LabelAuditStatus.Consistent, outcome.Status);
        Assert.Equal("NG", outcome.PriorLabel);
        var read = await store.ReadAsync("demo", "2026-06-09", "img_a");
        Assert.Equal("NG", read!.Label);                          // operative 불변
        Assert.Equal(LabelAuditStatus.Consistent, read.Audit!.Status);
        Assert.Equal(2, read.History!.Count);                     // label + audit
        Assert.Equal(LabelMode.Audit, read.History[1].Mode);
    }

    [Fact]
    public async Task AppendAudit_DifferentLabel_IsConflicted_ThenResolvedByLabel()
    {
        var paths = NewPaths(out _);
        var store = new FileLabelStore(paths);
        await store.AppendLabelAsync("demo", "2026-06-09", "img_a", "OK", "dev");

        var outcome = await store.AppendAuditAsync("demo", "2026-06-09", "img_a", "NG", "dev");
        Assert.Equal(LabelAuditStatus.Conflicted, outcome.Status);
        Assert.Equal("OK", outcome.PriorLabel);                   // 블라인드였던 직전 라벨 공개

        // 사람 해소 = 일반 라벨 쓰기 → resolved.
        await store.AppendLabelAsync("demo", "2026-06-09", "img_a", "NG", "dev");
        var read = await store.ReadAsync("demo", "2026-06-09", "img_a");
        Assert.Equal("NG", read!.Label);
        Assert.Equal(LabelAuditStatus.Resolved, read.Audit!.Status);
    }

    [Fact]
    public async Task AppendAudit_UnlabeledImage_Throws()
    {
        var paths = NewPaths(out _);
        var store = new FileLabelStore(paths);
        // 라벨 없는 이미지는 감사 대상이 아님.
        await Assert.ThrowsAsync<InvalidOperationException>(
            () => store.AppendAuditAsync("demo", "2026-06-09", "img_missing", "NG", "dev"));
    }

    [Fact]
    public async Task ReadAsync_LegacySidecar_NormalizesHistory()
    {
        // 구 사이드카를 직접 디스크에 쓴 뒤 읽으면 history 가 합성된다.
        var paths = NewPaths(out _);
        var path = paths.LabelJson("demo", "2026-06-09", "img_legacy");
        await StoragePaths.AtomicWriteJsonAsync(path,
            new UVision.Api.Models.StoredLabel { ImageId = "img_legacy", Label = "NG", Timestamp = "2026-06-09T00:00:00Z" });

        var store = new FileLabelStore(paths);
        var read = await store.ReadAsync("demo", "2026-06-09", "img_legacy");
        Assert.Single(read!.History!);
        Assert.Equal(LabelAuditStatus.Unaudited, read.Audit!.Status);
    }

    [Fact]
    public async Task ConcurrentHumanAndOracleWrites_LoseNoEvent()
    {
        // 사람 라벨(HTTP)과 오라클 스윕(백그라운드)이 같은 사이드카를 동시에 읽고-고치고-쓴다.
        var paths = NewPaths(out _);
        var store = new FileLabelStore(paths);
        await store.AppendLabelAsync("demo", "2026-06-09", "img_abc", "OK", "dev");

        var writes = Enumerable.Range(0, 40).Select(i => i % 2 == 0
            ? store.AppendLabelAsync("demo", "2026-06-09", "img_abc", "NG", "dev")
            : store.AppendOracleAsync("demo", "2026-06-09", "img_abc", "OK", "oracle"));
        await Task.WhenAll(writes.Select(w => Task.Run(() => w)));

        var read = await store.ReadAsync("demo", "2026-06-09", "img_abc");
        Assert.Equal(41, read!.History!.Count);
    }
}
