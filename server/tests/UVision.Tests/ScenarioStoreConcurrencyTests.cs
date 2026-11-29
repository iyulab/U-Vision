using Microsoft.Extensions.Logging.Abstractions;
using UVision.Api.Configuration;
using UVision.Api.Models;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// 시나리오 저장소의 읽고-고치고-쓰기는 직렬이다 — 관리 화면 둘이 동시에 고쳐도 한쪽의 변경이 말없이 사라지지 않고,
/// 같은 id 를 두 번 만들 수 없다.
/// </summary>
public class ScenarioStoreConcurrencyTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "uvscn_" + Guid.NewGuid().ToString("N"));
    private readonly FileScenarioStore _store;

    public ScenarioStoreConcurrencyTests() =>
        _store = new FileScenarioStore(new StoragePaths(new StorageOptions { DataPath = _root }, _root));

    public void Dispose()
    {
        if (Directory.Exists(_root))
            Directory.Delete(_root, recursive: true);
    }

    [Fact]
    public async Task Concurrent_Ng_Label_Edits_All_Survive()
    {
        var id = (await _store.CreateAsync(new ScenarioInput { Name = "labels", ScenarioId = "labels" }))!.ScenarioId;

        await Task.WhenAll(Enumerable.Range(0, 30).Select(i =>
            Task.Run(() => _store.SetNgLabelAsync(id, $"ref{i}", $"label {i}"))));

        var saved = await _store.GetAsync(id);
        Assert.Equal(30, saved!.NgLabels.Count);
    }

    [Fact]
    public async Task The_Same_Explicit_Id_Is_Created_Once()
    {
        var created = await Task.WhenAll(Enumerable.Range(0, 12).Select(_ =>
            Task.Run(() => _store.CreateAsync(new ScenarioInput { Name = "line", ScenarioId = "line" }))));

        Assert.Single(created, s => s is not null);
    }

    [Fact]
    public async Task Concurrent_Creates_With_The_Same_Name_Get_Distinct_Ids()
    {
        var created = await Task.WhenAll(Enumerable.Range(0, 12).Select(_ =>
            Task.Run(() => _store.CreateAsync(new ScenarioInput { Name = "line" }))));

        Assert.Equal(12, created.Select(s => s!.ScenarioId).Distinct().Count());
    }

    [Fact]
    public async Task A_Second_Engine_On_The_Same_Data_Folder_Is_Refused_Until_The_First_Lets_Go()
    {
        using var first = await DataFolderLock.TryAcquireAsync(_root, TimeSpan.Zero, NullLogger.Instance, default);
        Assert.NotNull(first);

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            DataFolderLock.TryAcquireAsync(_root, TimeSpan.FromMilliseconds(600), NullLogger.Instance, default));
        Assert.Contains("다른 U-Vision 프로세스", refused.Message);

        first!.Dispose();
        using var second = await DataFolderLock.TryAcquireAsync(_root, TimeSpan.Zero, NullLogger.Instance, default);
        Assert.NotNull(second);
    }

    [Fact]
    public async Task The_Lock_Is_Part_Of_The_Hosted_Startup_Unless_Switched_Off()
    {
        var paths = new StoragePaths(new StorageOptions { DataPath = _root }, _root);
        using var on = new DataFolderLock(paths, new StorageOptions { SingleProcessLock = true }, NullLogger<DataFolderLock>.Instance);
        await on.StartAsync(default);
        // 켜져 있으면 폴더가 잠겼다 — 다른 쪽이 못 연다.
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            DataFolderLock.TryAcquireAsync(_root, TimeSpan.Zero, NullLogger.Instance, default));

        await on.StopAsync(default);
        using var off = new DataFolderLock(paths, new StorageOptions { SingleProcessLock = false }, NullLogger<DataFolderLock>.Instance);
        await off.StartAsync(default);
        using var free = await DataFolderLock.TryAcquireAsync(_root, TimeSpan.Zero, NullLogger.Instance, default);
        Assert.NotNull(free); // 꺼져 있으면 잠그지 않는다
    }

    [Fact]
    public async Task A_Handover_Within_The_Grace_Period_Succeeds()
    {
        var first = await DataFolderLock.TryAcquireAsync(_root, TimeSpan.Zero, NullLogger.Instance, default);
        var waiting = DataFolderLock.TryAcquireAsync(_root, TimeSpan.FromSeconds(10), NullLogger.Instance, default);
        await Task.Delay(700);
        first!.Dispose(); // 옛 판이 멈췄다

        using var second = await waiting;
        Assert.NotNull(second);
    }
}
