namespace UVision.Api;

/// <summary>standalone dev 의 평면 환경변수(.env)를 UVision 섹션 키로 매핑. 임베드 호스트는 미사용.</summary>
internal static class StandaloneEnv
{
    /// <summary>
    /// <c>--env-file &lt;경로&gt;</c> 로 받은 파일, 없으면 작업 폴더에서 위로 올라가며 처음 만나는 <c>.env</c> 를 환경변수로 올린다. 이미 있는 환경변수가 우선하고, 파일 안에서 같은 이름이 두 번
    /// 나오면 <b>뒤에 적은 줄</b>이 이긴다(컨테이너의 env_file 과 같다) — 앞줄이 이기면 새 값을 덧붙인 설정이 아무 말 없이 무시된다.
    /// </summary>
    /// <remarks>Windows 서비스의 작업 폴더는 <c>system32</c> 라 찾아 올라갈 수 없어 경로를 받는다. 지정한 파일이 없으면 기본값으로 뜨지 않고 멈춘다.</remarks>
    public static void LoadFile(string[] args)
    {
        var path = new ConfigurationBuilder().AddCommandLine(args).Build()["env-file"];
        if (path is not null && !File.Exists(path))
            throw new InvalidOperationException($"--env-file 로 지정한 설정 파일이 없거나 읽을 수 없습니다: {path}");

        var file = path is null ? DotNetEnv.Env.TraversePath().NoEnvVars().Load() : DotNetEnv.Env.NoEnvVars().Load(path);
        foreach (var values in file.GroupBy(v => v.Key, StringComparer.Ordinal))
            if (Environment.GetEnvironmentVariable(values.Key) is null)
                Environment.SetEnvironmentVariable(values.Key, values.Last().Value);
    }

    public static Dictionary<string, string?> ToConfig()
    {
        var map = new Dictionary<string, string?>();
        void Put(string env, string key)
        {
            var v = Environment.GetEnvironmentVariable(env);
            if (!string.IsNullOrEmpty(v)) map[key] = v;
        }
        Put("VLM_PROVIDER", "UVision:Vlm:Provider");
        Put("VLM_MODEL", "UVision:Vlm:Model");
        Put("VLM_API_KEY", "UVision:Vlm:ApiKey");
        Put("VLM_ENDPOINT", "UVision:Vlm:Endpoint");
        Put("VLM_TIMEOUT_SECONDS", "UVision:Vlm:TimeoutSeconds");
        Put("VLM_MAX_OUTPUT_TOKENS", "UVision:Vlm:MaxOutputTokens");
        Put("VLM_THINKING_EFFORT", "UVision:Vlm:ThinkingEffort");
        Put("VLM_REPORT_UNLISTED", "UVision:Vlm:ReportUnlisted");
        Put("MAX_UPLOAD_SIZE_MB", "UVision:Vlm:MaxUploadSizeMb");
        // 전용 ML 분류기(③ 2중체크) — VLM_* 와 대칭인 평면 env. 기본 none(VLM 단독).
        Put("ML_PROVIDER", "UVision:Ml:Provider");
        Put("ML_ENDPOINT", "UVision:Ml:Endpoint");
        Put("ML_MODEL", "UVision:Ml:Model");
        Put("ML_TOKEN", "UVision:Ml:Token");
        Put("ML_REVIEW_CONFIDENCE_THRESHOLD", "UVision:Ml:ReviewConfidenceThreshold");
        // 확정 사례 기억 단(system 1) — 기본 none(단 없음). 임베딩은 mloop serve 의 /embed.
        Put("MEMORY_PROVIDER", "UVision:Memory:Provider");
        Put("MEMORY_ENDPOINT", "UVision:Memory:Endpoint");
        Put("MEMORY_ENCODER", "UVision:Memory:Encoder");
        Put("MEMORY_TOKEN", "UVision:Memory:Token");
        // 객체 검출기(계수 시나리오의 검출기 단) — 기본 none. 검출은 mloop serve 의 object-detection 모델 /predict.
        Put("DETECTION_PROVIDER", "UVision:Detection:Provider");
        Put("DETECTION_ENDPOINT", "UVision:Detection:Endpoint");
        Put("DETECTION_MODEL", "UVision:Detection:Model");
        Put("DETECTION_TOKEN", "UVision:Detection:Token");
        Put("CORS_ALLOWED_ORIGINS", CrossOrigin.Key);
        Put("ADMIN_PIN", "UVision:AdminPin");
        // Storage__DataPath: .NET 시절부터 문서화된 기존 override 키(하위호환 보존). VLM_* 는 Python .env 유래.
        Put("Storage__DataPath", "UVision:Storage:DataPath");
        return map;
    }
}
