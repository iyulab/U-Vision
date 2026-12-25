namespace UVision.Api.Endpoints;

/// <summary>
/// 이미지 업로드 검증 공통 — <c>/api/inspect</c> 와 기준이미지 업로드가 공유한다.
/// 형식 화이트리스트·크기 상한·빈 파일 검사를 한 곳에 둔다.
/// </summary>
public static class ImageUpload
{
    public static readonly HashSet<string> AllowedTypes = new() { "image/jpeg", "image/png" };

    /// <summary>
    /// 업로드 이미지를 검증한다. 위반 시 <see cref="IResult"/>(415/413/400)를 반환하고,
    /// 통과 시 <c>null</c>. 호출부는 null 일 때만 진행한다.
    /// </summary>
    public static IResult? Validate(IFormFile image, int maxUploadSizeMb)
    {
        if (!AllowedTypes.Contains(image.ContentType))
            return Results.Problem(statusCode: 415, detail: $"지원하지 않는 이미지 형식: {image.ContentType}");

        var maxBytes = maxUploadSizeMb * 1024L * 1024L;
        if (image.Length > maxBytes)
            return Results.Problem(statusCode: 413, detail: $"이미지가 너무 큼(>{maxUploadSizeMb}MB)");
        if (image.Length == 0)
            return Results.Problem(statusCode: 400, detail: "빈 이미지");
        if (!LooksLikeImage(image))
            return Results.Problem(statusCode: 415, detail: "JPEG 이나 PNG 사진이 아닙니다(내용이 선언한 형식과 다름)");

        return null;
    }

    /// <summary>
    /// 첫 바이트가 JPEG 이나 PNG 인가. 둘 가운데 어느 쪽으로 선언했는지는 따지지 않는다 — PNG 를 JPEG 로 적어 보내는 앱의 사진은 판정할 수 있다.
    /// </summary>
    private static bool LooksLikeImage(IFormFile image)
    {
        Span<byte> head = stackalloc byte[8];
        using var stream = image.OpenReadStream();
        head = head[..stream.ReadAtLeast(head, head.Length, throwOnEndOfStream: false)];
        return head.StartsWith(Jpeg) || head.SequenceEqual(Png);
    }

    private static ReadOnlySpan<byte> Jpeg => [0xFF, 0xD8, 0xFF];
    private static ReadOnlySpan<byte> Png => [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

    /// <summary><see cref="Validate"/> 가 낼 수 있는 응답을 엔드포인트 메타데이터(OpenAPI)에 적는다 — 상태 목록을 검증과 한곳에 둔다.</summary>
    public static RouteHandlerBuilder ProducesUploadProblems(this RouteHandlerBuilder builder) =>
        builder.ProducesProblem(400).ProducesProblem(413).ProducesProblem(415);

    /// <summary>업로드 스트림을 바이트로 읽는다(빈 결과면 null).</summary>
    public static async Task<byte[]?> ReadBytesAsync(IFormFile image, CancellationToken ct)
    {
        using var buffer = new MemoryStream();
        await image.CopyToAsync(buffer, ct);
        var data = buffer.ToArray();
        return data.Length == 0 ? null : data;
    }
}
