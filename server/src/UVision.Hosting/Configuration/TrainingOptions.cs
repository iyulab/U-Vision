namespace UVision.Api.Configuration;

/// <summary>
/// 전용 ML 학습의 호출 경계 설정 — 관리자가 «학습 시작» 을 누르면 엔진이 <c>mloop serve</c> 의 <c>POST /train</c> 으로
/// 이미지 분류 학습을 시작한다. 호스트 config 섹션 <c>UVision:Training</c>.
/// <para>
/// 기본 <c>none</c> = 꺼짐 — 학습 시작은 409 이고 다른 동작은 그대로다(엔진은 «빌드 권고» 와 데이터셋 export 까지).
/// 엔진은 혼자 학습을 시작하지 않는다: 시작은 관리자 PIN 이 있는 요청뿐이다.
/// </para>
/// </summary>
public sealed class TrainingOptions
{
    /// <summary>none | mock | mloop</summary>
    public string Provider { get; set; } = "none";

    /// <summary>
    /// mloop serve 의 base URL. 비어 있으면 <see cref="MlOptions.Endpoint"/> 를 쓴다(같은 서버를 부르는 보통의 구성).
    /// </summary>
    public string Endpoint { get; set; } = "";

    /// <summary>mloop serve admin JWT(<c>POST /train</c> 은 admin 역할이 필요하다). 비어 있으면 <see cref="MlOptions.Token"/> 을 쓴다.</summary>
    public string Token { get; set; } = "";

    /// <summary>mloop serve 한 번 호출의 시간 제한(초, 1~600). 학습 자체가 아니라 «시작 · 상태 조회» 한 번의 상한이다.</summary>
    public int TimeoutSeconds { get; set; } = 30;

    /// <summary>
    /// <b>MLoop 프로젝트의 <c>datasets</c> 디렉터리</b>(엔진이 쓸 수 있는 경로) — 엔진이 export 한 폴더 데이터셋을 이 아래에 복사하고
    /// 그 상대 경로(<c>datasets/…</c>)를 <c>dataFile</c> 로 보낸다. MLoop 0.50.0 은 학습 데이터를 HTTP 로 받지 못하고
    /// <c>dataFile</c> 이 프로젝트 폴더 안이어야 하므로, <b>엔진과 MLoop 프로젝트가 같은 파일시스템을 본다는 전제</b>(같은 호스트 ·
    /// 공유 볼륨)다. TODO(upstream): MLoop 가 데이터셋을 HTTP 로 받으면 이 설정을 걷는다.
    /// </summary>
    public string MloopDatasetsDir { get; set; } = "";
}
