using System.Text.Json.Serialization;

namespace UVision.Api.Models;

/// <summary>
/// 모델 버전의 불변 참조·이력 레코드(신뢰성 플라이휠 B1). 모델 바이너리는 MLoop serve 가 소유하고,
/// 여기서는 그것을 가리키는 <b>레시피</b>(model_name + 학습 데이터 provenance + 격상 메트릭)만 버전한다.
/// 디스크: <c>{scenario}/models/{version}/manifest.json</c>.
/// </summary>
public sealed record ModelVersionManifest
{
    [JsonPropertyName("version")] public required string Version { get; init; }
    [JsonPropertyName("scenario_id")] public required string ScenarioId { get; init; }

    /// <summary>mloop serve 호출명(<c>/predict?name=</c>). 버전마다 유일해야 추적성 성립.</summary>
    [JsonPropertyName("model_name")] public required string ModelName { get; init; }

    /// <summary>provenance 기록용. B1 해석은 전역 MlOptions.Endpoint 사용(per-scenario override 는 YAGNI).</summary>
    [JsonPropertyName("endpoint")] public string? Endpoint { get; init; }

    /// <summary>학습 데이터 출처(→ datasets/{export_id}, 재현성). 콜드스타트·수동 등록 시 null.</summary>
    [JsonPropertyName("export_id")] public string? ExportId { get; init; }

    /// <summary>격상 시 B3 메트릭 스냅샷(예: ng_recall). 선택.</summary>
    [JsonPropertyName("metrics")] public IReadOnlyDictionary<string, double>? Metrics { get; init; }

    /// <summary>등록 시각. ISO-8601 UTC.</summary>
    [JsonPropertyName("created_at")] public required string CreatedAt { get; init; }

    /// <summary>등록한 태블릿 식별자(장치 UUID). 누락 시 "".</summary>
    [JsonPropertyName("created_by")] public string CreatedBy { get; init; } = "";

    [JsonPropertyName("note")] public string? Note { get; init; }

    /// <summary>
    /// 이 버전이 가리키는 MLoop 실험 id(예: <c>exp-003</c>) — 있으면 예측이 <c>/predict?name=&amp;experiment=</c> 로 그 실험을 부른다
    /// (MLoop 쪽에서 승격하지 않은 staging 후보도 서빙된다). 없으면 칸의 production 모델을 쓴다(지금까지의 동작). 학습 호출 경계가 채운다.
    /// </summary>
    [JsonPropertyName("experiment")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Experiment { get; init; }

    /// <summary>
    /// 이 판이 배운 클래스 — 등록할 때 학습 데이터셋에서 읽는다. 시나리오의 클래스 가운데 여기 없는 것은 «이 모델이 모르는 클래스» 이고, 판정은 그런
    /// 클래스가 걸린 사진에서 이 모델의 답을 쓰지 않는다. 데이터셋 없이 등록한 판과 옛 판은 없다(모두 아는 것으로 본다).
    /// </summary>
    [JsonPropertyName("classes")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? Classes { get; init; }
}

/// <summary>
/// active 모델 포인터(가변). promote 가 교체하고 rollback 이 <c>active↔previous</c> 를 스왑한다.
/// 디스크: <c>{scenario}/models/active.json</c>(atomic 교체).
/// </summary>
public sealed record ModelPointer
{
    [JsonPropertyName("active_version")] public required string ActiveVersion { get; init; }

    /// <summary>직전 active(1-클릭 rollback 지원). 최초 promote 시 null.</summary>
    [JsonPropertyName("previous_version")] public string? PreviousVersion { get; init; }

    [JsonPropertyName("updated_at")] public required string UpdatedAt { get; init; }

    [JsonPropertyName("updated_by")] public string UpdatedBy { get; init; } = "";

    /// <summary>
    /// ML 이 판정 권한을 가진 단계에서 운영 기록 없이 이 판으로 바꿨음을 알고 승격했는가 — 그렇게 승격했을 때만 <c>true</c>, 아니면 칸이 없다.
    /// </summary>
    [JsonPropertyName("acknowledged_unverified")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? AcknowledgedUnverified { get; init; }
}

/// <summary>레지스트리 register 입력(서비스 경계 — wire 타입 아님).</summary>
public sealed record ModelRegistration
{
    public required string ModelName { get; init; }
    public string? ExportId { get; init; }
    public string? Endpoint { get; init; }
    public IReadOnlyDictionary<string, double>? Metrics { get; init; }
    public string? Note { get; init; }
    public string? Experiment { get; init; }
    public IReadOnlyList<string>? Classes { get; init; }
    public string By { get; init; } = "";
}

/// <summary><c>POST /scenarios/{id}/models</c> 요청 본문(wire, snake_case).</summary>
public sealed record RegisterModelInput
{
    [JsonPropertyName("model_name")] public required string ModelName { get; init; }
    [JsonPropertyName("export_id")] public string? ExportId { get; init; }
    [JsonPropertyName("endpoint")] public string? Endpoint { get; init; }
    [JsonPropertyName("metrics")] public IReadOnlyDictionary<string, double>? Metrics { get; init; }
    [JsonPropertyName("note")] public string? Note { get; init; }
    [JsonPropertyName("experiment")] public string? Experiment { get; init; }
    [JsonPropertyName("by")] public string? By { get; init; }
}

/// <summary>해석된 active 바인딩 — inspect 핫패스가 소비(version=추적성, model_name=mloop 호출).</summary>
public sealed record ModelBinding
{
    public required string Version { get; init; }
    public required string ModelName { get; init; }

    /// <summary>MLoop 실험 id — 있으면 예측이 그 실험을 부른다.</summary>
    public string? Experiment { get; init; }

    /// <summary>배운 클래스 — 모르면 null.</summary>
    public IReadOnlyList<string>? Classes { get; init; }
}
