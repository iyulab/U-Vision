namespace UVision.Api.Configuration;

/// <summary>
/// 전용 ML 학습의 호출 경계 설정 — 관리자가 «학습 시작» 을 누르거나 새 라벨이 기준만큼 쌓이면(<see cref="AutoRetrain"/>) 엔진이 <c>mloop serve</c> 의 <c>POST /train</c> 으로
/// 이미지 분류 학습을 시작한다. 호스트 config 섹션 <c>UVision:Training</c>.
/// <para>
/// 기본 <c>none</c> = 꺼짐 — 학습 시작은 409 이고 다른 동작은 그대로다(엔진은 «빌드 권고» 와 데이터셋 export 까지).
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

    /// <summary>
    /// 재학습을 엔진이 스스로 시작하는가(기본 켜짐 — 학습기가 꺼져 있으면 아무것도 하지 않는다). 켜져 있으면 <see cref="AutoRetrainCheckMinutes"/>
    /// 마다 시나리오별로 «마지막으로 완료한 학습이 배운 데이터 뒤 새 확정 라벨이 시나리오의 재학습 기준(<c>rebuild_min_new_labels</c>)에 닿았고,
    /// 마지막 학습(실패 포함) 뒤 <see cref="AutoRetrainMinIntervalHours"/> 가 지났고, 진행 중인 학습이 없다» 면 학습을 시작한다. 첫 모델은
    /// 클래스마다 기준(<c>min_per_class</c>)을 채웠을 때. 끝난 학습은 후보로 올라가고, 쓰는 판으로 바뀌는 것은 겨루기 뒤다(<see cref="AutoSwap"/>).
    /// </summary>
    public bool AutoRetrain { get; set; } = true;

    /// <summary>자동 학습 두 번 사이의 최소 시간(시간, 0~8760). 실패한 시작 · 실패한 학습도 센다 — 학습기가 죽어 있으면 이 간격으로만 다시 해 본다.</summary>
    public double AutoRetrainMinIntervalHours { get; set; } = 24;

    /// <summary>
    /// 학습 점검 주기(분, 1~1440) — 진행 중인 학습의 상태를 당겨 와 끝난 것을 후보로 올리고(콘솔을 열지 않아도), 자동 재학습이 켜져 있으면
    /// 시작할지 본다. 학습기가 꺼져 있으면 돌지 않는다.
    /// </summary>
    public int AutoRetrainCheckMinutes { get; set; } = 10;

    /// <summary>
    /// 새 판과 쓰는 판을 겨루는 데 필요한 시험지 장수(1 이상). 모자라면 후보는 버리지 않고 기다린다. 시험지는 시험 문제(<c>UVision:Questions:ExamShare</c>)로
    /// 답한 사진 가운데 두 판이 모두 배우지 않은 것이다.
    /// </summary>
    public int DuelMinPhotos { get; set; } = 30;

    /// <summary>
    /// 겨루기에서 새 판의 오답률이 쓰는 판보다 높을 수 있는 한도(0 이상 1 미만, 0.02 = 2%p) — 차이의 95% 구간 위 끝이 이 안이어야 통과한다.
    /// 0 이면 «나쁘지 않은 것이 분명할» 때만 통과한다.
    /// </summary>
    public double DuelMargin { get; set; } = 0.02;

    /// <summary>
    /// 겨루기를 통과한 판으로 엔진이 스스로 바꾸는가(기본 켜짐) — 전용 ML 이 판정 권한을 갖지 않은 단계(<c>shadow</c> · <c>advisory</c>)에서만이라
    /// 바뀌어도 OK/NG 는 그대로다. 바꾼 뒤에는 시험지 답이 <see cref="DuelMinPhotos"/> 장 쌓일 때마다 네 번까지 앞 판과 견주어, 나빠진 것이 분명하면
    /// 되돌린다. 끄면 둘 다 하지 않고 사람이 승격한다.
    /// </summary>
    public bool AutoSwap { get; set; } = true;

    /// <summary>스스로 되돌리는 일이 이만큼 잇따르면(90일 안, 그 사이 끝까지 지켜보고 남긴 판 없이) 교체를 멈추고 사람을 기다린다(0 이면 멈추지 않는다).</summary>
    public int AutoSwapHoldAfterRollbacks { get; set; } = 2;
}
