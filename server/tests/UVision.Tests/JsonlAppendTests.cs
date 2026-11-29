using System.Text;
using UVision.Api.Storage;
using Xunit;

namespace UVision.Tests;

/// <summary>
/// JSONL 에 줄을 덧붙일 때 앞 쓰기가 줄바꿈 없이 잘려 있으면(전원 · 강제 종료) 그 꼬리를 먼저 닫는다 — 안 그러면 다음 정상 줄이
/// 잘린 꼬리에 붙어 둘 다 읽을 수 없게 되고, 멀쩡한 줄 하나가 함께 사라진다.
/// </summary>
public class JsonlAppendTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "uvjsonl-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_dir))
            Directory.Delete(_dir, recursive: true);
    }

    private static byte[] Line(string s) => Encoding.UTF8.GetBytes(s + "\n");

    [Fact]
    public async Task A_Truncated_Tail_Is_Closed_So_The_Next_Line_Stays_Readable()
    {
        var path = Path.Combine(_dir, "sub", "a.jsonl");
        await StoragePaths.AppendJsonlAsync(path, Line("{\"n\":1}"));
        await File.AppendAllTextAsync(path, "{\"n\":2,\"cut"); // 쓰다 끊긴 줄
        await StoragePaths.AppendJsonlAsync(path, Line("{\"n\":3}"));

        var lines = await File.ReadAllLinesAsync(path);
        Assert.Equal("{\"n\":1}", lines[0]);
        Assert.Equal("{\"n\":3}", lines[^1]); // 정상 줄은 자기 줄에 있다
        Assert.Equal(3, lines.Length);        // 잘린 꼬리는 한 줄로 남아 읽는 쪽이 건너뛴다
    }

    [Fact]
    public async Task A_Clean_File_Gets_No_Extra_Blank_Line()
    {
        var path = Path.Combine(_dir, "b.jsonl");
        await StoragePaths.AppendJsonlAsync(path, Line("{\"n\":1}"));
        await StoragePaths.AppendJsonlAsync(path, Line("{\"n\":2}"));

        Assert.Equal("{\"n\":1}\n{\"n\":2}\n", await File.ReadAllTextAsync(path));
    }
}
