using Microsoft.Extensions.DependencyInjection.Extensions;
using UVision.Api.Auth;
using UVision.Api.Configuration;
using UVision.Api.Services.Vlm;
using UVision.Api.Storage;

namespace UVision.Api;

public static class UVisionServiceExtensions
{
    /// <summary>
    /// U-Vision 코어 서비스를 DI에 등록한다. <paramref name="contentRoot"/> 아래로 스토리지를 절대화한다.
    /// </summary>
    public static IServiceCollection AddUVision(
        this IServiceCollection services, IConfiguration configuration, string contentRoot)
    {
        var options = configuration.GetSection(UVisionOptions.SectionName).Get<UVisionOptions>()
            ?? new UVisionOptions();
        services.AddSingleton(options);

        // 데이터 폴더는 한 프로세스만 — 호스티드 서비스는 등록 순서대로 시작하므로 다른 저장소 일꾼보다 먼저 잠근다.
        services.AddHostedService<DataFolderLock>();

        // VLM provider — singleton(ironhive hive 1회 빌드). 등록할 때 만든다: 잘못된 provider · 빠진 Endpoint 는 첫 판정
        // 요청이 아니라 기동에서 멈춘다.
        services.AddSingleton(options.Vlm);
        services.AddSingleton<IVlmProvider>(VlmProviderFactory.Create(options.Vlm));

        // 전용 ML 분류기(신뢰성 플라이휠 ②~③) — 기본 none(VLM 단독, 현재 동작 무변경).
        services.AddSingleton(options.Ml);
        services.AddSingleton<Services.Ml.IMlClassifier>(sp =>
            Services.Ml.MlClassifierFactory.Create(
                options.Ml, sp.GetService<Services.Models.ModelBindingResolver>()));

        // 전용 ML 학습의 호출 경계(관리자 «학습 시작») — 기본 none(꺼짐, 현재 동작 무변경). 잘못된 설정은 기동에서 멈춘다.
        services.AddSingleton(options.Training);
        services.AddSingleton<Services.Training.IModelTrainer>(
            Services.Training.ModelTrainerFactory.Create(options.Training, options.Ml));
        services.AddSingleton<ITrainingRunStore, FileTrainingRunStore>();
        services.AddSingleton<Services.Training.TrainingService>();
        services.AddSingleton<Services.Training.AutoRetrainer>();
        services.AddSingleton<Services.Training.IVersionPredictor>(
            Services.Training.VersionPredictorFactory.Create(options.Training, options.Ml));
        services.AddSingleton<Services.Training.ModelDuels>();
        services.AddSingleton<Services.Training.ModelSwaps>();
        services.AddSingleton<Services.Training.ModelHistory>();
        services.AddSingleton<Services.Training.AutoRetrainService>();
        services.AddHostedService(sp => sp.GetRequiredService<Services.Training.AutoRetrainService>());

        // 확정 사례 임베딩 기억 단(system 1) — 기본 none(단 없음, 현재 동작 무변경). 잘못된 설정은 기동에서 멈춘다.
        services.AddSingleton(options.Memory);
        services.AddSingleton<Services.Memory.IImageEmbedder>(Services.Memory.ImageEmbedderFactory.Create(options.Memory));
        services.AddSingleton<Services.Memory.CaseMemory>();
        services.AddHostedService<Services.Memory.CaseMemorySyncService>();

        // 객체 검출기(계수의 검출기 단) — 기본 none(단 없음, 현재 동작 무변경). 잘못된 설정은 기동에서 멈춘다.
        services.AddSingleton(options.Detection);
        services.AddSingleton<Services.Counting.IObjectDetector>(Services.Counting.ObjectDetectorFactory.Create(options.Detection));

        // ML · 기억이 mloop 이면 기동 뒤 한 번 판을 확인해 알린다(로그만 — 판정 · 기동 무변경).
        services.AddHttpClient(Services.Mloop.MloopVersionCheckService.HttpClientName,
            c => c.Timeout = TimeSpan.FromSeconds(5));
        services.AddHostedService<Services.Mloop.MloopVersionCheckService>();

        // 오라클(2차 의견 VLM, ④-B) — 기본 none(스윕 BackgroundService 즉시 종료, 동작 무변경).
        services.AddSingleton(options.Oracle);
        services.AddSingleton<Services.Oracle.IOracleProvider>(Services.Oracle.OracleProviderFactory.Create(options.Oracle));
        services.AddSingleton<Services.Oracle.OracleSweepService>();
        services.AddHostedService<Services.Oracle.OracleSweepBackgroundService>();

        // A3: confidence 표준화 — 콜드스타트 정적 변환(데이터 쌓이면 캘리브레이션 맵으로 교체).
        services.AddSingleton<Services.Confidence.IConfidenceCalibrator,
            Services.Confidence.StaticConfidenceCalibrator>();

        // 파일시스템 저장소.
        var storagePaths = new StoragePaths(options.Storage, contentRoot);
        services.AddSingleton(storagePaths);
        services.AddSingleton(new DataVolumeReader(storagePaths, options.Storage));
        services.AddSingleton<IScenarioStore, FileScenarioStore>();
        services.AddSingleton<IInspectionStore, FileInspectionStore>();
        services.AddSingleton<IReferenceStore, FileReferenceStore>();
        services.AddSingleton<ILabelStore, FileLabelStore>();

        // 문제 큐 — 잘못된 설정은 기동에서 멈춘다. 기본은 무작위 출제(기억 단의 신호로 고르는 규칙은 켜야 한다).
        options.Questions.Validate();
        services.AddSingleton(options.Questions);
        services.AddSingleton<IQuestionStore, FileQuestionStore>();
        services.AddSingleton<Services.Questions.IQuestionCandidateSource, Services.Questions.LedgerQuestionCandidateSource>();
        services.AddSingleton<Services.Questions.PlantFlow>();
        services.AddSingleton<Services.Questions.QuestionService>();
        services.AddSingleton<Services.Questions.ExamReferenceGuard>();
        services.AddSingleton<IMemoryVectorStore, FileMemoryVectorStore>();
        services.AddSingleton<IPatchBankStore, FilePatchBankStore>();
        services.AddSingleton<IAnomalyMapStore, FileAnomalyMapStore>();

        // 모델 버저닝(신뢰성 플라이휠 B1) — 시나리오별 모델 참조·이력 레지스트리.
        services.AddSingleton<IModelRegistry, FileModelRegistry>();
        services.AddSingleton<Services.Models.ModelBindingResolver>();

        // 권한 이양 사다리(신뢰성 플라이휠 A1) — per-scenario 단계 상태.
        services.AddSingleton<IAuthorityStore, FileAuthorityStore>();

        // 권한 사다리 레버(A1) — 격상 신호·자동격하 임계.
        var authorityOptions = configuration.GetSection("UVision:Authority").Get<AuthorityOptions>()
            ?? new AuthorityOptions();
        services.AddSingleton(authorityOptions);
        services.AddSingleton<Services.Authority.AutoRelease>();
        services.AddSingleton<Services.Authority.AutoReleaseService>();
        services.AddHostedService(sp => sp.GetRequiredService<Services.Authority.AutoReleaseService>());

        // 관측성 메트릭(신뢰성 플라이휠 B3) — inspect 예측 신호의 append-only 시계열.
        services.AddSingleton<IMetricsStore, FileMetricsStore>();
        services.AddSingleton<Services.Metrics.ModelJudgmentCounter>();
        services.AddSingleton<Services.Retention.RetentionService>();

        // 판정 파이프라인 — 판정원 실행 · 판정 결정 · 기록. HTTP 엔드포인트는 이것을 부르기만 한다.
        services.AddSingleton<Services.Inspection.DecisionLedger>();
        services.AddSingleton<Services.Inspection.DecisionEvidenceReader>();
        services.AddSingleton<Services.Inspection.JudgeSourcesReader>();
        services.AddSingleton<Storage.RejudgeLog>();
        // 엣지 노드 신원 — 호스트가 TimeProvider 를 이미 등록했으면 그것을 쓴다.
        services.TryAddSingleton(TimeProvider.System);
        services.AddSingleton<Services.Edge.EdgeNodeStore>();
        services.AddSingleton<Services.Inspection.TabletReports>();
        services.AddSingleton<Services.Edge.EdgeEventStore>();
        services.AddSingleton<Services.Edge.EdgeEventReader>();
        services.AddSingleton<Services.Edge.EdgeConfigBuilder>();
        services.AddSingleton<Services.Inspection.RejudgeService>();
        services.AddSingleton<Services.Health.JudgeOutageLog>();
        services.AddSingleton<Services.Health.JudgeHealthTracker>();
        services.AddHttpClient(Services.Health.JudgeReachability.HttpClientName, c => c.Timeout = TimeSpan.FromSeconds(5))
            .RemoveAllLoggers(); // 10초마다 닿는지만 묻는다 — 로그를 채우지 않는다
        services.AddHostedService<Services.Health.JudgeReachability>();
        services.AddSingleton<Services.Inspection.InspectionPipeline>();
        services.AddSingleton<Services.Inspection.HeldCaptures>();
        services.AddSingleton<Services.Scenarios.CriteriaTrials>();
        services.AddSingleton(options.Storage);
        services.AddSingleton<Services.Inspection.InspectionReplays>();
        services.AddHostedService<Services.Inspection.InspectionReplayExpiryService>();

        // 판정 사건 내보내기(P4) — 받는 곳(웹훅)이 없으면 사건을 쓰지도 보내지도 않는다.
        ValidateEvents(options.Events);
        services.AddSingleton(options.Events);
        services.AddSingleton<Services.Events.EventDeliverySignal>();
        services.AddSingleton<Services.Events.DecisionEventPublisher>();
        services.AddHttpClient(Services.Events.WebhookTransport.HttpClientName,
            c => c.Timeout = TimeSpan.FromSeconds(10));
        services.AddSingleton<Services.Events.EventTransports>();
        services.AddSingleton<Services.Events.EventDispatcher>();
        services.AddSingleton<Services.Events.EventStatusReader>();
        services.AddSingleton<Services.Events.DeadEventRetry>();
        services.AddHostedService<Services.Events.EventDeliveryService>();

        // 데이터셋 export(신뢰성 플라이휠 ② — 전용 ML 빌드 데이터 준비).
        services.AddSingleton<Services.Dataset.IDatasetExporter, Services.Dataset.FileDatasetExporter>();
        services.AddSingleton<Services.Dataset.DatasetExportTrimmer>();
        services.AddSingleton<Services.Dataset.DatasetCatalog>();

        // 라벨 감사(C1) 옵션.
        services.Configure<LabelAuditOptions>(configuration.GetSection("UVision:LabelAudit"));

        // 관리자 PIN — config(평문) 우선, 미설정 시 파일시스템 부트스트랩(admin-pin.json).
        services.AddSingleton(new AdminPinOptions { Pin = options.AdminPin });
        services.AddSingleton<AdminPinService>();
        // 부팅 시 setup-token 준비(config PIN 설정 시 no-op → 기존 동작 보존).
        services.AddHostedService<AdminSetupBootstrapService>();
        // 데이터 루트의 예약 이름(edge)과 겹치는 옛 시나리오 폴더를 기동에서 알린다(로그만).
        services.AddHostedService<Services.Edge.ReservedNameCheckService>();

        // ⚠️ 전역 ConfigureHttpJsonOptions 를 등록하지 않는다(프로세스 전역 오염 방지).
        // wire snake_case 는 Task 4B 의 [JsonPropertyName] 으로 DTO 자체가 보유 → ambient 정책 무관.
        // Verdict "OK"/"NG" 도 모델 부착 [JsonConverter] 로 자기서술.

        return services;
    }

    // 잘못된 받는 곳 설정은 기동에서 멈춘다 — 조용히 사건을 잃는 것보다 낫다.
    private static void ValidateEvents(Configuration.EventsOptions events)
    {
        var names = new HashSet<string>(StringComparer.Ordinal);
        foreach (var hook in events.Webhooks)
        {
            StoragePaths.Id(hook.Name); // outbox 디렉터리 이름
            if (!names.Add(hook.Name))
                throw new InvalidOperationException($"UVision:Events:Webhooks 이름 중복: {hook.Name}");
            if (!Uri.TryCreate(hook.Url, UriKind.Absolute, out var url)
                || (url.Scheme != Uri.UriSchemeHttp && url.Scheme != Uri.UriSchemeHttps))
                throw new InvalidOperationException($"UVision:Events:Webhooks[{hook.Name}].Url 은 http(s) 절대 주소여야 한다");
            if (hook.Secret.StartsWith("whsec_", StringComparison.Ordinal))
                _ = Services.Events.WebhookSignature.SecretBytes(hook.Secret); // base64 형식 검사(FormatException)
        }
        foreach (var mqtt in events.Mqtt)
        {
            StoragePaths.Id(mqtt.Name); // outbox 디렉터리 이름
            if (!names.Add(mqtt.Name))
                throw new InvalidOperationException($"UVision:Events 받는 곳 이름 중복(웹훅 · MQTT 통틀어): {mqtt.Name}");
            if (string.IsNullOrWhiteSpace(mqtt.Host))
                throw new InvalidOperationException($"UVision:Events:Mqtt[{mqtt.Name}].Host 가 비어 있다");
            if (mqtt.Port is < 0 or > 65535)
                throw new InvalidOperationException($"UVision:Events:Mqtt[{mqtt.Name}].Port 는 0(기본) 또는 1~65535 여야 한다");
            if (mqtt.QualityOfService is not (1 or 2))
                throw new InvalidOperationException(
                    $"UVision:Events:Mqtt[{mqtt.Name}].QualityOfService 는 1(최소 한 번) 또는 2(정확히 한 번) 여야 한다");
            if (string.IsNullOrWhiteSpace(mqtt.TopicPrefix) || mqtt.TopicPrefix.StartsWith('$')
                || mqtt.TopicPrefix.AsSpan().IndexOfAny('+', '#') >= 0
                || mqtt.TopicPrefix.Contains("//", StringComparison.Ordinal))
                throw new InvalidOperationException(
                    $"UVision:Events:Mqtt[{mqtt.Name}].TopicPrefix 는 비어 있지 않고 와일드카드(+ #) · 선행 $ · 빈 수준(//)이 없어야 한다");
        }
    }
}
