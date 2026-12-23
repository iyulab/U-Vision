namespace UVision.Api.Services.Training;

/// <summary>학습기가 알려 준 잡의 지금 모습 — 엔진의 네 상태(<see cref="Models.TrainingStates"/>)로 접은 것.</summary>
/// <param name="State"><c>queued</c> | <c>running</c> | <c>completed</c> | <c>failed</c>.</param>
/// <param name="Message">학습기가 알려 준 사정(경로는 지운 짧은 문장). 없으면 null.</param>
/// <param name="Experiment">완료한 학습이 낸 실험 id.</param>
/// <param name="Metrics">완료한 학습의 평가 지표.</param>
/// <summary>학습기에 건넨 학습 데이터 — <see cref="Location"/> 은 학습 요청에 쓰는 위치, <see cref="UploadId"/> 는 다 쓴 뒤 지울 업로드(없으면 지울 것 없음).</summary>
public sealed record StagedData(string Location, string? UploadId);

public sealed record TrainingProgress(
    string State, string? Message = null, string? Experiment = null, IReadOnlyDictionary<string, double>? Metrics = null);

/// <summary>
/// 전용 ML 학습의 호출 경계(도메인 경계) — 앱 코드는 이 인터페이스만 안다. 구현(none/mock/mloop)은
/// <see cref="ModelTrainerFactory"/> 가 설정(<c>UVision:Training</c>)으로 고른다(<see cref="Ml.IMlClassifier"/> 와 같은 꼴).
/// 학습을 <b>시작</b>하는 것은 관리자 요청뿐이다 — 이 경계는 엔진이 혼자 부르지 않는다.
/// </summary>
public interface IModelTrainer
{
    /// <summary>구현 식별자(none/mock/mloop).</summary>
    string Name { get; }

    /// <summary>학습을 부를 수 있는가. false 면 아래 메서드 호출 금지.</summary>
    bool IsEnabled { get; }

    /// <summary>
    /// 엔진이 export 한 폴더 데이터셋(<c>{class}/…</c> 클래스 하위 폴더를 가진 폴더)을 학습기에 건넨다 — 학습기에 보낼 데이터 위치를
    /// 돌려준다. 이것이 학습 데이터의 <b>전달 방식</b>이다(mloop 은 HTTP 업로드 — 파일시스템을 나누지 않는다).
    /// </summary>
    Task<StagedData> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default);

    /// <summary>학습을 시작한다 — 잡 id 를 돌려준다. 실패는 예외로 알린다.</summary>
    /// <param name="modelSlot">학습기의 모델 칸(시나리오마다 하나).</param>
    /// <param name="dataLocation"><see cref="StageAsync"/> 가 돌려준 <see cref="StagedData.Location"/>.</param>
    Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default);

    /// <summary>
    /// 다 쓴 학습 데이터를 학습기에서 지운다(<see cref="StagedData.UploadId"/>). 이미 없으면 조용히 끝난다. 학습기가 거절하거나(그 데이터로 도는
    /// 학습이 있음) 닿지 못하면 예외 — 부르는 쪽이 다음에 다시 부른다.
    /// </summary>
    Task ReleaseAsync(string uploadId, CancellationToken cancellationToken = default);

    /// <summary>
    /// 잡을 멈춰 달라고 학습기에 청한다. 돌아오면 학습기가 받아들인 것이고 실제로 멈췄는지는 <see cref="GetAsync"/> 가 말한다(도는 잡은 다음 안전
    /// 지점에서 멈춘다). 이미 끝난 잡이면 아무 일도 없다. 학습기가 거절하거나 닿지 못하면 예외.
    /// </summary>
    Task CancelAsync(string jobId, CancellationToken cancellationToken = default);

    /// <summary>잡의 지금 모습. 학습기가 그 잡을 모르면 <see cref="Models.TrainingStates.Failed"/> 로 접어 돌려준다.</summary>
    Task<TrainingProgress> GetAsync(string jobId, CancellationToken cancellationToken = default);
}
