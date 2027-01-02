using System.Text.Json.Serialization;

namespace UVision.Api.Models;

// 작은 응답 본문들. 예전엔 익명 객체였다 — 이름이 있어야 OpenAPI 문서가 모양을 적고 생성 클라이언트가 형을 갖는다.
// 속성 순서 · null 직렬화는 익명 객체 때와 같다(wire byte 보존).

/// <summary><c>GET /health</c>.</summary>
public sealed record HealthResponse
{
    [JsonPropertyName("status")] public required string Status { get; init; }
    [JsonPropertyName("provider")] public required string Provider { get; init; }

    /// <summary>도는 엔진의 판(<c>UVision.Hosting</c> 의 판, 예 <c>1.2.3</c>) — 화면이 그 판의 소스를 가리키는 데 쓴다(additive).</summary>
    [JsonPropertyName("version")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Version { get; init; }

    /// <summary>데이터 볼륨 여유 — 읽을 수 없는 환경이면 생략한다(additive).</summary>
    [JsonPropertyName("data_volume")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DataVolumeStatus? DataVolume { get; init; }

    /// <summary>
    /// 모의(mock) 구현으로 도는 판정원의 역할 — <c>vlm</c> · <c>ml</c> · <c>memory</c> · <c>detector</c> · <c>training</c>.
    /// 모의 판정원의 답은 실제 검사가 아니다(사진 내용을 읽지 않는다) — 화면은 이 칸이 있으면 그 사실을 띄운다. 없으면 칸이 없다(additive).
    /// </summary>
    [JsonPropertyName("simulated")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? Simulated { get; init; }

    /// <summary>
    /// 판정을 내는 판정원(<c>vlm</c> · <c>ml</c>)의 마지막 호출 — 관리 화면이 PIN 없이 «답하지 않는다 · 느리다» 를 알린다. 끝점 · 오류 문구는 싣지
    /// 않는다(<c>GET /admin/judges</c>). 엔진이 뜬 뒤 부른 적 없는 판정원은 빠지고, 하나도 없으면 칸이 없다(additive).
    /// </summary>
    [JsonPropertyName("judge_calls")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<JudgeCallStatus>? JudgeCalls { get; init; }
}

/// <summary>판정원 하나의 마지막 호출(<c>GET /health</c>).</summary>
public sealed record JudgeCallStatus
{
    /// <summary><c>vlm</c> · <c>ml</c>.</summary>
    [JsonPropertyName("role")] public required string Role { get; init; }

    [JsonPropertyName("last_success_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTimeOffset? LastSuccessAt { get; init; }

    [JsonPropertyName("last_error_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTimeOffset? LastErrorAt { get; init; }

    /// <summary>마지막 성공 뒤의 연속 실패 수 — 0 이면 마지막 호출이 성공이다.</summary>
    [JsonPropertyName("consecutive_failures")] public required int ConsecutiveFailures { get; init; }

    /// <summary>마지막으로 성공한 호출이 답하는 데 걸린 밀리초.</summary>
    [JsonPropertyName("last_duration_ms")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? LastDurationMs { get; init; }

    /// <summary>
    /// 호출이 실패한 뒤 끊겼던 서버에 다시 닿은 시각 — 판정이 되는지는 아직 모른다(다음 호출이 정하고 이 칸을 지운다).
    /// 주소가 설정에 있는 셀프호스트 VLM 서버만 확인하고, 줄곧 닿는데 판정만 실패하는 서버에는 나오지 않는다.
    /// </summary>
    [JsonPropertyName("reachable_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTimeOffset? ReachableAt { get; init; }
}

/// <summary>
/// 판정원 연결 상태(<c>GET /admin/judges</c>) — 판정원마다 «지금 무엇이 켜져 있고 왜 안 되는가». 켜고 끄는 것은 설치자의 설정이고
/// 이 응답은 읽기뿐이다. 마지막 성공 · 오류는 프로세스 안 기억이라 재시작하면 «아직 호출 없음»(두 칸이 모두 비는 것)이다.
/// </summary>
public sealed record JudgesStatusResponse
{
    [JsonPropertyName("judges")] public required IReadOnlyList<JudgeStatus> Judges { get; init; }
}

/// <summary>
/// VLM 연결 시험의 결과(<c>POST /admin/judges/vlm/test</c>) — 엔진이 만든 그림 한 장을 실제 판정과 같은 길로 물었다. 답의 내용은 보지
/// 않는다: 답이 왔으면 주소 · 모델 · 키 · 그림 입력 · 답의 형식이 모두 맞은 것이다. 레코드 · 사진 · 메트릭은 남지 않는다.
/// </summary>
public sealed record JudgeTestResult
{
    [JsonPropertyName("ok")] public required bool Ok { get; init; }

    /// <summary>답하거나 실패하기까지 걸린 밀리초.</summary>
    [JsonPropertyName("duration_ms")] public required long DurationMs { get; init; }

    /// <summary>실패한 까닭 — 답이 왔으면 생략.</summary>
    [JsonPropertyName("error")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Error { get; init; }
}

/// <summary>
/// 데이터셋 목록(<c>GET /datasets/summary</c>) — 최신 먼저. 데이터셋마다 «어느 모델 판이 이것으로 배웠나» 와 지울 수 있는가를 함께 준다.
/// </summary>
public sealed record DatasetSummaryResponse
{
    [JsonPropertyName("datasets")] public required IReadOnlyList<DatasetSummary> Datasets { get; init; }
}

/// <summary>데이터셋 한 건 — manifest 의 요약 + 모델 판과의 관계.</summary>
public sealed record DatasetSummary
{
    [JsonPropertyName("export_id")] public required string ExportId { get; init; }
    [JsonPropertyName("created_at")] public required string CreatedAt { get; init; }
    [JsonPropertyName("total")] public required int Total { get; init; }
    [JsonPropertyName("classes")] public required IReadOnlyList<DatasetClassCount> Classes { get; init; }

    /// <summary>학습 적합성 경고(manifest 와 같다). 비어 있으면 양호.</summary>
    [JsonPropertyName("warnings")] public required IReadOnlyList<string> Warnings { get; init; }

    /// <summary>이 데이터셋으로 배운 모델 판들(없으면 빈 목록).</summary>
    [JsonPropertyName("used_by")] public required IReadOnlyList<DatasetUseResponse> UsedBy { get; init; }

    /// <summary>끝나지 않은 학습이 이 데이터셋으로 배우는 중이면 <c>true</c>(아니면 없음) — 끝나면 그 판이 <c>used_by</c> 에 오른다.</summary>
    [JsonPropertyName("training")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? Training { get; init; }

    /// <summary>서빙 · 되돌리기 대상 · 후보 판이 배운 것도, 학습이 배우는 중인 것도 아니면 <c>true</c> — 그렇지 않은 것은 <c>DELETE</c> 가 409 로 거절한다.</summary>
    [JsonPropertyName("deletable")] public required bool Deletable { get; init; }

    /// <summary>디스크에서 차지하는 바이트(사진 · manifest 전부). 지우면 비는 크기다.</summary>
    [JsonPropertyName("size_bytes")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? SizeBytes { get; init; }
}

/// <summary>모델 판 하나가 데이터셋을 쓰는 자격.</summary>
public sealed record DatasetUseResponse
{
    [JsonPropertyName("version")] public required string Version { get; init; }

    /// <summary><c>serving</c> · <c>previous</c>(되돌리기 대상) · <c>candidate</c>(승격 전) · <c>past</c>(지난 판).</summary>
    [JsonPropertyName("role")] public required string Role { get; init; }
}

/// <summary>판정원 하나의 상태.</summary>
public sealed record JudgeStatus
{
    /// <summary><c>vlm</c> · <c>ml</c> · <c>memory</c> · <c>training</c>.</summary>
    [JsonPropertyName("role")] public required string Role { get; init; }

    /// <summary>설정된 방식 이름(<c>mock</c> · <c>mloop</c> · <c>none</c> …).</summary>
    [JsonPropertyName("provider")] public required string Provider { get; init; }

    /// <summary>켜져 있는가 — <c>none</c> 은 꺼짐(오류가 아니다).</summary>
    [JsonPropertyName("enabled")] public required bool Enabled { get; init; }

    /// <summary>모의 구현인가 — 모의의 답은 실제 검사가 아니다.</summary>
    [JsonPropertyName("simulated")] public required bool Simulated { get; init; }

    /// <summary>설정된 끝점의 <c>scheme://host:port</c> — 경로 · 자격 · 쿼리는 싣지 않는다. 없으면 생략.</summary>
    [JsonPropertyName("endpoint")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Endpoint { get; init; }

    [JsonPropertyName("last_success_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTimeOffset? LastSuccessAt { get; init; }

    [JsonPropertyName("last_error_at")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTimeOffset? LastErrorAt { get; init; }

    /// <summary>마지막 오류 문구(길이 상한 있음).</summary>
    [JsonPropertyName("last_error")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? LastError { get; init; }

    /// <summary>마지막 성공 뒤의 연속 실패 수 — 0 이면 마지막 호출이 성공이거나 호출이 없었다.</summary>
    [JsonPropertyName("consecutive_failures")] public required int ConsecutiveFailures { get; init; }

    /// <summary>마지막으로 성공한 호출이 답하는 데 걸린 밀리초 — 닿기는 하지만 느린 판정원을 가른다. 재지 않는 역할(기억 · 학습기) · 성공이 없으면 생략.</summary>
    [JsonPropertyName("last_duration_ms")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? LastDurationMs { get; init; }
}

/// <summary>데이터 루트가 놓인 볼륨의 여유(<c>GET /health</c>).</summary>
public sealed record DataVolumeStatus
{
    /// <summary>이 프로세스가 쓸 수 있는 여유 바이트(쿼터 반영).</summary>
    [JsonPropertyName("free_bytes")] public required long FreeBytes { get; init; }

    [JsonPropertyName("total_bytes")] public required long TotalBytes { get; init; }

    /// <summary>여유가 <c>Storage:LowSpaceWarningBytes</c> 미만 — 디스크가 가득 차면 저장이 실패한다(판정 기록은 must-succeed).</summary>
    [JsonPropertyName("low")] public required bool Low { get; init; }
}

/// <summary>권한 단계 격상 · 격하 결과.</summary>
public sealed record AuthorityTransitionResponse
{
    [JsonPropertyName("stage")] public required AuthorityStage Stage { get; init; }
    [JsonPropertyName("previous_stage")] public required AuthorityStage PreviousStage { get; init; }
}

/// <summary>라벨 감사 1건의 결과.</summary>
public sealed record AuditResponse
{
    [JsonPropertyName("status")] public required string Status { get; init; }
    [JsonPropertyName("prior_label")] public required string PriorLabel { get; init; }
}

/// <summary>모델 버전 등록 결과.</summary>
public sealed record ModelRegisteredResponse
{
    [JsonPropertyName("version")] public required string Version { get; init; }
}

/// <summary>모델 포인터(승격 · 롤백 뒤).</summary>
public sealed record ModelPointerResponse
{
    [JsonPropertyName("active_version")] public string? ActiveVersion { get; init; }
    [JsonPropertyName("previous_version")] public string? PreviousVersion { get; init; }
}

/// <summary>시나리오의 모델 버전 목록과 포인터.</summary>
public sealed record ModelListResponse
{
    [JsonPropertyName("active_version")] public string? ActiveVersion { get; init; }
    [JsonPropertyName("previous_version")] public string? PreviousVersion { get; init; }

    /// <summary>지금 판이 «판정 권한이 있는 단계에서 운영 기록 없이» 승격됐으면 <c>true</c>, 아니면 칸이 없다.</summary>
    [JsonPropertyName("acknowledged_unverified")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? AcknowledgedUnverified { get; init; }

    [JsonPropertyName("versions")] public required IReadOnlyList<ModelVersionManifest> Versions { get; init; }

    /// <summary>
    /// 판마다 자격 — <c>serving</c> · <c>previous</c> · <c>candidate</c> · <c>past</c>(데이터셋 목록의 <c>used_by[].role</c> 과 같은 규칙).
    /// 화면이 포인터와 판 번호로 다시 계산하지 않게 서버가 한 번 말한다.
    /// </summary>
    [JsonPropertyName("roles")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyDictionary<string, string>? Roles { get; init; }

    /// <summary>
    /// 판마다 «서빙 중 판정 수» — ML 이 그 판으로 답한 판정의 수(메트릭 행의 <c>ml_version</c>). 모든 판이 키로 있고 없으면 0.
    /// 관측이다: 보존 삭제로 지운 날과 이 기록이 생기기 전의 판정은 세지 않는다.
    /// </summary>
    [JsonPropertyName("judgments")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyDictionary<string, int>? Judgments { get; init; }
}
