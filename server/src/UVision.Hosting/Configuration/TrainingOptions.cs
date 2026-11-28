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
    /// 학습 데이터 업로드(<c>POST /datasets</c>) 한 번의 시간 제한(초, 1~3600). 사진 수백 장이면 수백 MB 라(VisA 한 대상 600 장 ≈ 160 MB)
    /// 시작 · 상태 조회보다 길게 둔다 — 느린 망에서 <see cref="TimeoutSeconds"/> 안에 다 올라가지 않는다.
    /// </summary>
    public int UploadTimeoutSeconds { get; set; } = 600;

}
