namespace UVision.Api.Services.Training;

/// <summary>학습기가 알려 준 잡의 지금 모습 — 엔진의 네 상태(<see cref="Models.TrainingStates"/>)로 접은 것.</summary>
/// <param name="State"><c>queued</c> | <c>running</c> | <c>completed</c> | <c>failed</c>.</param>
/// <param name="Message">학습기가 알려 준 사정(경로는 지운 짧은 문장). 없으면 null.</param>
/// <param name="Experiment">완료한 학습이 낸 실험 id.</param>
/// <param name="Metrics">완료한 학습의 평가 지표.</param>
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
    /// 엔진이 export 한 폴더 데이터셋(<c>{class}/…</c> 클래스 하위 폴더를 가진 폴더)을 학습기가 읽을 수 있는 자리에 둔다 — 학습기에
    /// 보낼 데이터 위치를 돌려준다. 이것이 학습 데이터의 <b>전달 방식</b>이다(MLoop 0.50.0 은 HTTP 로 받지 못해 프로젝트 폴더에
    /// 복사한다 — 공유 파일시스템 전제, TODO(upstream)).
    /// </summary>
    Task<string> StageAsync(string classFoldersRoot, string folderName, CancellationToken cancellationToken = default);

    /// <summary>학습을 시작한다 — 잡 id 를 돌려준다. 실패는 예외로 알린다.</summary>
    /// <param name="modelSlot">학습기의 모델 칸(시나리오마다 하나).</param>
    /// <param name="dataLocation"><see cref="StageAsync"/> 가 돌려준 위치.</param>
    Task<string> StartAsync(string modelSlot, string dataLocation, CancellationToken cancellationToken = default);

    /// <summary>잡의 지금 모습. 학습기가 그 잡을 모르면 <see cref="Models.TrainingStates.Failed"/> 로 접어 돌려준다.</summary>
    Task<TrainingProgress> GetAsync(string jobId, CancellationToken cancellationToken = default);
}
