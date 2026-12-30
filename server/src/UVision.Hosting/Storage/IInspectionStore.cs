using UVision.Api.Models;

namespace UVision.Api.Storage;

/// <summary>읽어 온 검사 이미지 바이트 + content-type(서빙용). <see cref="ReferenceBytes"/> 와 동형.</summary>
public sealed record InspectionImage(byte[] Data, string ContentType);

/// <summary>결과 목록 한 쪽 — <see cref="NextCursor"/> 는 더 있을 때만 있다(다음 쪽을 부를 때 그대로 돌려준다).</summary>
public sealed record ResultPage(IReadOnlyList<StoredResult> Items, string? NextCursor);

/// <summary>
/// 캡처 이미지 + 판정 결과의 영속화 저장소(system-of-record).
/// 이미지를 먼저 쓰고 <c>{image_id}.json</c> 으로 커밋한다 — json 존재 = 완결 레코드.
/// </summary>
public interface IInspectionStore
{
    /// <summary>
    /// 캡처 이미지와 판정 결과를 atomic 하게 저장한다. must-succeed —
    /// 실패 시 예외를 던진다(endpoint 에서 500, 200 위장 금지). 같은 id 로 다시 저장하면 그 레코드를 바꾼다(판정 못함 → 판정).
    /// </summary>
    Task SaveAsync(
        ReadOnlyMemory<byte> image,
        string ext,
        StoredResult result,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// 아직 판정하지 못한 레코드(<see cref="StoredResult.Unjudged"/>)를 먼저 받은 것부터 — 날짜 폴더를 훑지 않고 표지로 찾는다.
    /// 표지는 파생 색인이다: 레코드가 없거나 이미 판정된 표지는 읽으면서 치운다.
    /// </summary>
    Task<IReadOnlyList<(string Date, StoredResult Result)>> ListUnjudgedAsync(
        string scenarioId, CancellationToken cancellationToken = default);

    /// <summary>시나리오·날짜의 완결 레코드를 image_id 순으로 조회한다.</summary>
    Task<IReadOnlyList<StoredResult>> ListAsync(
        string scenarioId, string date, CancellationToken cancellationToken = default);

    /// <summary>
    /// 시나리오·날짜의 완결 레코드를 <b>최신 먼저</b>(레코드 파일의 기록 시각) 한 쪽씩 조회한다 — 읽는 것은 그 쪽의 레코드뿐이다
    /// (네트워크 공유에서 레코드 하나가 파일 열기 한 번이라 «오늘 전부» 읽기가 느리다). <paramref name="cursor"/> 는 이전 쪽의
    /// <see cref="ResultPage.NextCursor"/> — 이후에 기록된 레코드는 커서 앞(더 최신)에 놓이므로 쪽 사이에 새 검사가 들어와도
    /// 밀리거나 겹치지 않는다. 형식 위반(<paramref name="limit"/> &lt; 1 · 읽을 수 없는 커서)은 <see cref="ArgumentException"/>.
    /// </summary>
    Task<ResultPage> ListPageAsync(
        string scenarioId, string date, int limit, string? cursor, CancellationToken cancellationToken = default);

    /// <summary>
    /// 판정 레코드 한 건을 읽는다(이미지 id 로). 없으면 null. 날짜 폴더 전체를 열거하지 않는다 — 라벨에서 짝 레코드로 가는 읽기용.
    /// </summary>
    Task<StoredResult?> ReadResultAsync(
        string scenarioId, string date, string imageId,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// 이 바이트와 똑같은 캡처 사진을 시나리오 전체에서 찾는다 — 크기가 같은 파일만 열어 견준다. 다시 압축하거나 크기를 바꾼 사본은 찾지 못한다.
    /// </summary>
    Task<IReadOnlyList<(string Date, string ImageId)>> FindCopiesAsync(
        string scenarioId, ReadOnlyMemory<byte> image, CancellationToken cancellationToken = default);

    /// <summary>
    /// 저장된 캡처 이미지 바이트를 읽는다(조회 UI 서빙). stem(<paramref name="imageId"/>)으로
    /// 디렉토리에서 매칭(ext 무관, json 제외). 없으면 null.
    /// </summary>
    Task<InspectionImage?> ReadImageAsync(
        string scenarioId, string date, string imageId,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// 시나리오에 검사 기록이 있는 날짜 목록(yyyy-MM-dd, 최신 먼저). 기록 없으면 빈 리스트.
    /// </summary>
    Task<IReadOnlyList<string>> ListDatesAsync(
        string scenarioId, CancellationToken cancellationToken = default);

    /// <summary>그 날의 판정 레코드 수 — 레코드를 열지 않고 이름만 센다. 날짜 폴더가 없으면 0.</summary>
    Task<int> CountAsync(string scenarioId, string date, CancellationToken cancellationToken = default);

    /// <summary>
    /// 그 날 사진이 남아 있는 판정의 이미지 id — 사진을 읽지 않고 이름만 본다(폴더를 한 번 연다). 학습 후보처럼 «사진이 있어야 쓸 수 있는»
    /// 읽기가 건마다 사진을 열지 않고 거른다. 날짜 폴더가 없으면 빈 집합.
    /// </summary>
    Task<IReadOnlySet<string>> ListImageIdsAsync(
        string scenarioId, string date, CancellationToken cancellationToken = default);
}
