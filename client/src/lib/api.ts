import type { JudgeOutage, UnjudgedCapture, UnjudgedCaptures, CriteriaStatus, AdminStatus, Ambiguity, AnomalyMap, AuthorityState, DatasetExportManifest, DatasetSummaryList, DecisionEvidence, EdgeNode, EdgeNodeEvents, EdgeTokenInput, EdgeTokenIssued, RejudgeResponse, EventsStatus, FlywheelReport, HealthStatus, InspectResultV2, JudgeSources, JudgesStatus, JudgeTestResult, ModelDuel, ModelDuelStatus, ModelHistory, ModelSwapStatus, ModelList, MemoryReport, MetricsSummary, MlResult, Question, QuestionAnswer, Reference, RetentionPurgeInput, RetentionPurgeResponse, Scenario, ResultsSummary, ScenarioRecords, ScenarioTypeInfo, SolverTrust, StrictnessReport, ScenarioInput, StoredLabel, StoredResult, TrainingList, TabletReport, TabletState, TrainingReadiness, TrainingRun } from './types'
import type { QuestionAnswerInput } from './contract.gen'
import type { AuthorityStage } from './authority'
import { resolveApiBase } from './runtimeConfig'

const API_BASE = resolveApiBase()

/** API 오류 — HTTP 상태를 보존해 호출부가 401(PIN 불일치) 등을 구분할 수 있게 한다. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/**
 * 판정 불가(fail-closed, 503) — 주 검출원(VLM) 사용 불가(③.5 E2). transient 네트워크 오류(ApiError)와
 * 구분해 운영 화면이 '판정 불가 — 사람 확인 필요'를 띄우게 한다. mlHint 는 advisory 참고 의견(verdict 아님).
 */
export class DetectionUnavailableError extends Error {
  constructor(
    readonly reason: string,
    readonly mlHint?: MlResult,
    /** 서버에 남은 사진의 레코드 — 판정원이 돌아온 뒤 이 레코드를 판정한다. 없으면 서버에 흔적이 없다. */
    readonly record?: { imageId: string; timestamp: string },
  ) {
    super('판정 불가 — 사람 확인 필요')
    this.name = 'DetectionUnavailableError'
  }
}

/**
 * 서버에 닿지 못했다(fetch 자체 실패 — 오프라인 · 연결 끊김). HTTP 응답이 온 실패(ApiError · 판정 불가)와 달리
 * 서버가 아무것도 결정하지 않았으므로, 캡처 큐는 이 오류일 때만 항목을 남겨 다시 보낸다.
 */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super('서버에 연결할 수 없음', { cause })
    this.name = 'NetworkError'
  }
}

/**
 * 판정 요청이 답을 기다리는 한도 — 서버가 매달려 응답이 안 오면 «검사 중…» 이 영영 풀리지 않는다. 한도를 넘기면 서버에 닿지 못한 것과 같이
 * 다룬다(캡처는 큐에 남아 같은 멱등 키로 다시 간다 — 서버가 이미 판정했다면 처음 응답을 돌려받는다). 서버의 VLM 한도(기본 30초)보다 넉넉하다.
 */
export const INSPECT_TIMEOUT_MS = 90_000

async function post(url: string, body: FormData | string, headers?: HeadersInit, timeoutMs = INSPECT_TIMEOUT_MS): Promise<Response> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), timeoutMs)
  try {
    return await fetch(url, { method: 'POST', body, headers, signal: abort.signal })
  } catch (e) {
    throw new NetworkError(e)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 서버의 ProblemDetails(`{"type":…,"detail":"…"}`)에서 사람이 읽을 `detail` 만 꺼낸다 — 원시 JSON 을 운영자 화면에 그대로 보이지 않는다.
 * JSON 이 아니거나 `detail` 이 없으면 본문 그대로(예전 동작).
 */
export function problemDetail(text: string): string {
  try {
    const body = JSON.parse(text) as { detail?: unknown } | null
    if (typeof body?.detail === 'string' && body.detail.trim()) return body.detail.trim()
  } catch {
    /* JSON 이 아님 — 그대로 */
  }
  return text
}

async function ensureOk(res: Response, what: string): Promise<void> {
  if (res.ok) return
  const text = await res.text().catch(() => '')
  throw new ApiError(res.status, `${what} 실패 (${res.status}) ${problemDetail(text)}`.trim())
}

/**
 * 같은 캡처를 다시 보내도 서버가 한 번만 판정 · 기록하게 하는 키(`Idempotency-Key`) — 캡처 id 를 쓴다. 응답을 잃고
 * 다시 보내면 서버는 처음 응답을 그대로 돌려준다.
 */
function idempotency(captureId?: string): HeadersInit | undefined {
  return captureId ? { 'Idempotency-Key': captureId } : undefined
}

/**
 * 결과 v2 로 판정한다(`POST /v2/inspect`) — 운영 화면의 모든 판정이 이 길이다(v1 은 기권한 기록을 화면으로 돌려주지 못한다).
 * 오투입 확인은 요청 맥락(기대 품번 · 장치가 읽은 코드)을 함께 싣는다. 판정 불가(503)는 DetectionUnavailableError.
 */
export async function inspectImageV2(
  image: Blob,
  scenarioId: string,
  deviceId: string,
  deviceLabel: string,
  context: { expectedPart?: string; observedCode?: string },
  capturedAt?: string,
  captureId?: string,
): Promise<InspectResultV2> {
  const form = new FormData()
  form.append('image', image, 'capture.jpg')
  form.append('scenario_id', scenarioId)
  form.append('device_id', deviceId)
  form.append('device_label', deviceLabel)
  if (context.expectedPart) form.append('expected_part', context.expectedPart)
  if (context.observedCode) form.append('observed_code', context.observedCode)
  if (capturedAt) form.append('captured_at', capturedAt)

  const res = await post(`${API_BASE}/v2/inspect`, form, idempotency(captureId))
  return readJudged(res, '판정 요청')
}

async function readJudged(res: Response, what: string): Promise<InspectResultV2> {
  if (res.status === 503) {
    const body = (await res.json().catch(() => null)) as InspectResultV2 | null
    if (body?.detection_unavailable)
      throw new DetectionUnavailableError(
        body.reason ?? 'unavailable',
        body.ml_hint,
        // 레코드가 있으면 결정 id 가 그 이미지 id 다 — 레코드 없는 판정 불가(옛 서버)는 다른 머리글자를 쓴다.
        body.decision_id?.startsWith('img_') ? { imageId: body.decision_id, timestamp: body.timestamp } : undefined,
      )
  }
  await ensureOk(res, what)
  return (await res.json()) as InspectResultV2
}

/** 판정하지 못하고 사진만 남은 캡처(먼저 받은 것부터, 무인증). 시나리오를 주지 않으면 전부. */
export async function listUnjudged(scenarioId?: string): Promise<UnjudgedCaptures> {
  const res = await fetch(`${API_BASE}/results/unjudged${scenarioId === undefined ? '' : `?scenario_id=${encodeURIComponent(scenarioId)}`}`)
  await ensureOk(res, '판정하지 못한 캡처 목록')
  return (await res.json()) as UnjudgedCaptures
}

/** 남은 캡처 하나를 지금 판정한다(무인증) — 이미 판정됐으면 그 결과가 온다. 여전히 판정할 수 없으면 DetectionUnavailableError. */
export async function judgeHeld(item: Pick<UnjudgedCapture, 'scenario_id' | 'date' | 'image_id'>): Promise<InspectResultV2> {
  const body = JSON.stringify({ scenario_id: item.scenario_id, date: item.date, image_id: item.image_id })
  return readJudged(await post(`${API_BASE}/results/judge`, body, { 'Content-Type': 'application/json' }), '다시 판정')
}

// --- 결과 조회 (무인증 읽기 — 서버 /api/results* 계약) --------------------

/** 시나리오의 검사 날짜 목록(yyyy-MM-dd, 최신 먼저). 기록 없으면 빈 배열. */
export async function listResultDates(scenarioId: string): Promise<string[]> {
  const res = await fetch(
    `${API_BASE}/results/dates?scenario_id=${encodeURIComponent(scenarioId)}`,
  )
  await ensureOk(res, '검사 날짜 목록')
  return (await res.json()) as string[]
}

/**
 * 시나리오의 메트릭 날짜 목록(yyyy-MM-dd, 최신 먼저). 검사 날짜와 다르다 — 검출기 불능은 레코드 없이 메트릭 행만 남기고
 * 보존 삭제는 부류별이라, 레코드가 없는 날에도 읽을 메트릭이 있을 수 있다.
 */
export async function listMetricsDates(scenarioId: string): Promise<string[]> {
  const res = await fetch(
    `${API_BASE}/metrics/dates?scenario_id=${encodeURIComponent(scenarioId)}`,
  )
  await ensureOk(res, '메트릭 날짜 목록')
  return (await res.json()) as string[]
}

/** 구간(시각)의 판정을 모든 시나리오에 대해 센 것 — 하루 요약이 쓴다. */
export async function getResultsSummary(from: string, to: string): Promise<ResultsSummary> {
  const res = await fetch(`${API_BASE}/results/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
  await ensureOk(res, '하루 요약')
  return (await res.json()) as ResultsSummary
}

/** 시나리오·날짜의 검사 결과 레코드(최신 먼저). */
export async function listResults(scenarioId: string, date: string): Promise<StoredResult[]> {
  const res = await fetch(
    `${API_BASE}/results?scenario_id=${encodeURIComponent(scenarioId)}&date=${encodeURIComponent(date)}`,
  )
  await ensureOk(res, '검사 결과 목록')
  return (await res.json()) as StoredResult[]
}

/**
 * 그 날 판정마다 판정원별 답(`GET /results/sources`) — 결과 표의 판정원별 열. 결정 장부에서 읽는다; 장부 줄이 없는 판정은
 * 목록에 없다(받는 쪽이 «기록 없음» 으로 보인다).
 */
export async function listSources(scenarioId: string, date: string): Promise<JudgeSources[]> {
  const res = await fetch(
    `${API_BASE}/results/sources?scenario_id=${encodeURIComponent(scenarioId)}&date=${encodeURIComponent(date)}`,
  )
  await ensureOk(res, '판정원 근거')
  return (await res.json()) as JudgeSources[]
}

/** 저장된 캡처 이미지 서빙 URL(무인증, `<img src>` 직접 사용). */
export function resultImageUrl(scenarioId: string, date: string, imageId: string): string {
  return `${API_BASE}/results/image?scenario_id=${encodeURIComponent(scenarioId)}&date=${encodeURIComponent(date)}&image_id=${encodeURIComponent(imageId)}`
}

/**
 * 문제의 사진 서빙 URL(무인증, `<img src>` 직접 사용). 모든 문제가 같은 주소 모양을 쓴다 — 사진이 어디서 왔는지(판정 결과 · 기준 이미지)가
 * 주소에 드러나지 않아야 풀이자 눈에 문제 사이의 차이가 없다.
 */
export function questionImageUrl(scenarioId: string, questionId: string): string {
  return `${API_BASE}/questions/image?scenario_id=${encodeURIComponent(scenarioId)}&question_id=${encodeURIComponent(questionId)}`
}

/**
 * 한 검사의 이상 지도(패치별 정상 기억까지의 거리 — 열지도 근거). 서버가 패치 이상 점수를 쌓지 않았거나 그 검사에 지도가 없으면
 * `null`(404 는 오류가 아니다). 판정과 무관한 관찰 자료라 그 밖의 실패만 던진다.
 */
export async function getAnomalyMap(scenarioId: string, date: string, imageId: string): Promise<AnomalyMap | null> {
  const res = await fetch(
    `${API_BASE}/results/anomaly-map?scenario_id=${encodeURIComponent(scenarioId)}&date=${encodeURIComponent(date)}&image_id=${encodeURIComponent(imageId)}`,
  )
  if (res.status === 404) return null
  await ensureOk(res, '이상 지도')
  return (await res.json()) as AnomalyMap
}

/**
 * 저장된 판정 한 건의 판정 근거(누가 · 어떤 경로로 · 무엇을 근거로) — 레코드 + 결정 장부, 읽기 전용. 레코드가 없으면
 * `null`(404 는 오류가 아니다). 판정 흐름 밖의 조회라 그 밖의 실패만 던진다.
 */
export async function getDecisionEvidence(scenarioId: string, date: string, imageId: string): Promise<DecisionEvidence | null> {
  const res = await fetch(
    `${API_BASE}/results/decision?scenario_id=${encodeURIComponent(scenarioId)}&date=${encodeURIComponent(date)}&image_id=${encodeURIComponent(imageId)}`,
  )
  if (res.status === 404) return null
  await ensureOk(res, '판정 근거')
  return (await res.json()) as DecisionEvidence
}

/**
 * 저장된 판정 한 건에 고른 판정원을 지금 물어 원 판정과 나란히 받는다(관리자 PIN). 판정을 바꾸지 않는다 — 서버가 별도 기록에만
 * 남긴다. 400(오라클 꺼짐 · 송출 불허 · 계수 시나리오 …)은 서버가 준 사유를 그대로 메시지로 던진다.
 */
export async function rejudgeResult(
  scenarioId: string,
  date: string,
  imageId: string,
  tiers: string[],
  pin: string,
): Promise<RejudgeResponse> {
  const res = await fetch(`${API_BASE}/results/rejudge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    body: JSON.stringify({ scenario_id: scenarioId, date, image_id: imageId, tiers }),
  })
  if (!res.ok) {
    const problem = (await res.json().catch(() => null)) as { detail?: string } | null
    throw new ApiError(res.status, problem?.detail ?? `다시 판정 실패 (${res.status})`)
  }
  return (await res.json()) as RejudgeResponse
}

// --- 사람 라벨 (무인증 운영 데이터 — 서버 /results/label[s] 계약) -----------

/** 시나리오에 쌓인 판정 기록의 양(무인증) — 지우기 전에 보인다. */
export async function getScenarioRecords(scenarioId: string): Promise<ScenarioRecords> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/records`)
  await ensureOk(res, '기록 수')
  return (await res.json()) as ScenarioRecords
}

/** 시나리오·날짜의 사람 라벨 목록(표 병합용). */
export async function listLabels(scenarioId: string, date: string): Promise<StoredLabel[]> {
  const res = await fetch(
    `${API_BASE}/results/labels?scenario_id=${encodeURIComponent(scenarioId)}&date=${encodeURIComponent(date)}`,
  )
  await ensureOk(res, '라벨 목록')
  return (await res.json()) as StoredLabel[]
}

/** 보고 있던 라벨이 그 사이 바뀌어 서버가 쓰지 않았다(409) — 지금 라벨을 보고 다시 정한다. */
export class LabelConflictError extends ApiError {
  constructor(
    /** 지금 라벨 — 라벨이 없으면 빈 문자열. */
    readonly currentLabel: string,
    readonly changedAt: string,
    message: string,
  ) {
    super(409, message)
    this.name = 'LabelConflictError'
  }
}

async function ensureLabelOk(res: Response, what: string): Promise<void> {
  if (res.status === 409) {
    const body = (await res.clone().json().catch(() => null)) as { current_label?: unknown; changed_at?: unknown } | null
    if (typeof body?.current_label === 'string')
      throw new LabelConflictError(body.current_label, String(body.changed_at ?? ''), `${what} 실패 — 그 사이 라벨이 바뀌었습니다`)
  }
  await ensureOk(res, what)
}

/** 사람 라벨 쓰기/정정(무인증). label 은 LABEL_SET 멤버. by=라벨러 device id(C1 provenance). */
export async function putLabel(
  scenarioId: string,
  date: string,
  imageId: string,
  label: string,
  by?: string,
  /** 라벨을 붙인 통로 — `operator`(운영 화면 즉시 보정 → 학습용 흐름) · `results`(결과 조회). */
  via?: 'operator' | 'results',
  /** 사람이 보고 있던 라벨(없었으면 빈 문자열) — 그 사이 바뀌었으면 쓰지 않고 `LabelConflictError`. */
  seen?: string,
): Promise<void> {
  const res = await fetch(`${API_BASE}/results/label`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario_id: scenarioId, date, image_id: imageId, label, by, via, seen_label: seen }),
  })
  await ensureLabelOk(res, '라벨 저장')
}

/** 사람 라벨을 거둔다(무인증, 미라벨로 환원) — 서버는 지우지 않고 거둔 사실을 이력에 더한다(`by` = 거둔 장치). */
export async function deleteLabel(
  scenarioId: string,
  date: string,
  imageId: string,
  by?: string,
  /** 사람이 보고 있던 라벨 — 그 사이 바뀌었으면 거두지 않고 `LabelConflictError`. */
  seen?: string,
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/results/label?scenario_id=${encodeURIComponent(scenarioId)}&date=${encodeURIComponent(date)}&image_id=${encodeURIComponent(imageId)}${by ? `&by=${encodeURIComponent(by)}` : ''}${seen !== undefined ? `&seen_label=${encodeURIComponent(seen)}` : ''}`,
    { method: 'DELETE' },
  )
  await ensureLabelOk(res, '라벨 삭제')
}

// --- 문제 큐 (무인증 운영 데이터 — 서버 /questions/next · /questions/answer 계약) -----------

/** 다음 문제를 받는다(무인증). 풀이자(`by` = 장치 id)에게 답하지 않은 문제가 있으면 서버가 그것을 다시 준다. 물을 사진이 없으면 null(204). `exam` 이면 시험지로 뗀 사진만. */
export async function getNextQuestion(scenarioId: string, by: string, exam = false): Promise<Question | null> {
  const res = await fetch(
    `${API_BASE}/questions/next?scenario_id=${encodeURIComponent(scenarioId)}&by=${encodeURIComponent(by)}${exam ? '&exam=true' : ''}`,
  )
  if (res.status === 204) return null
  await ensureOk(res, '다음 문제')
  return (await res.json()) as Question
}

/** 답을 낸다(무인증) — 클래스를 고르거나 «모르겠음». 이미 닫힌 문제는 409(`ApiError`). */
export async function answerQuestion(input: QuestionAnswerInput): Promise<QuestionAnswer> {
  const res = await fetch(`${API_BASE}/questions/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  await ensureOk(res, '답 제출')
  return (await res.json()) as QuestionAnswer
}

/** 이 사진을 «모르겠음» 으로 다른 사람의 사진 확인 줄에 넘긴다(무인증). 이미 줄에 있으면 그대로다. */
export async function referResult(scenarioId: string, date: string, imageId: string, by: string): Promise<void> {
  const res = await fetch(`${API_BASE}/questions/refer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario_id: scenarioId, date, image_id: imageId, by }),
  })
  await ensureOk(res, '사진 넘기기')
}

// --- 라벨 감사 (C1 — 블라인드 재라벨, 무인증 운영 데이터) --------------------

/** 블라인드 재감사 표본(image_id 배열 — 직전 라벨 미포함). */
export async function listAuditSample(scenarioId: string, date: string): Promise<string[]> {
  const res = await fetch(
    `${API_BASE}/results/audit-sample?scenario_id=${encodeURIComponent(scenarioId)}&date=${encodeURIComponent(date)}`,
  )
  await ensureOk(res, '감사 표본')
  return (await res.json()) as string[]
}

/** 블라인드 재라벨 제출 → 일관성 결과 + 공개된 직전 라벨(C1). by=라벨러 device id. */
export async function putAudit(
  scenarioId: string,
  date: string,
  imageId: string,
  label: string,
  by?: string,
): Promise<{ status: string; prior_label: string }> {
  const res = await fetch(`${API_BASE}/results/audit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario_id: scenarioId, date, image_id: imageId, label, by }),
  })
  await ensureOk(res, '감사 제출')
  return (await res.json()) as { status: string; prior_label: string }
}

// --- 메트릭/관측성 (B3, 무인증 읽기 — 서버 /api/metrics 계약) ---------------

/** 이 기기의 하루로 세라는 시차 — 옛 서버는 모르는 값이라 무시하고 날짜 폴더로 센다. */
const offsetQuery = (utcOffset?: number) => (utcOffset === undefined ? '' : `&utc_offset=${utcOffset}`)

/** 시나리오·날짜의 메트릭 집계(agreement·degrade·검토율·NG recall). 데이터 없으면 0 집계. */
export async function getMetrics(scenarioId: string, date: string, days = 1, utcOffset?: number): Promise<MetricsSummary> {
  // days 가 2 이상이면 date 가 마지막 날인 창 전체를 한 집계로 — 기본(1)은 날짜 하나, 서버 응답도 그대로.
  const window = days > 1 ? `&days=${days}` : ''
  const res = await fetch(
    `${API_BASE}/metrics?scenario_id=${encodeURIComponent(scenarioId)}&date=${encodeURIComponent(date)}${window}${offsetQuery(utcOffset)}`,
  )
  await ensureOk(res, '메트릭 조회')
  return (await res.json()) as MetricsSummary
}

/** 쌓인 불량 점수를 여러 선으로 다시 센 것(최근 16주, 무인증 읽기). */
export async function getStrictness(scenarioId: string): Promise<StrictnessReport> {
  const res = await fetch(`${API_BASE}/metrics/strictness?scenario_id=${encodeURIComponent(scenarioId)}`)
  await ensureOk(res, '확실함 표 조회')
  return (await res.json()) as StrictnessReport
}

/** 확정 사례 기억의 상태와 그날의 문턱 재생(무인증 읽기). 꺼져 있으면 `enabled: false`. */
export async function getMemory(scenarioId: string, date: string, days = 1, utcOffset?: number): Promise<MemoryReport> {
  // 하루(기본)는 `days` 를 싣지 않는다 — 서버의 기본과 같고, 옛 서버(창 파라미터가 없던 판)에도 그대로 통한다.
  const window = days > 1 ? `&days=${days}` : ''
  const res = await fetch(
    `${API_BASE}/memory?scenario_id=${encodeURIComponent(scenarioId)}&date=${encodeURIComponent(date)}${window}${offsetQuery(utcOffset)}`,
  )
  await ensureOk(res, '기억 조회')
  return (await res.json()) as MemoryReport
}

/** 플라이휠 곡선(무인증 읽기) — 사람 확정 라벨이 쌓이는 순서대로 실제 판정 · 기억 단의 정확도. `date` 까지 `days` 일을 읽는다. */
export async function getFlywheel(scenarioId: string, date: string, bucket: number, days = 30, utcOffset?: number): Promise<FlywheelReport> {
  const res = await fetch(
    `${API_BASE}/flywheel?scenario_id=${encodeURIComponent(scenarioId)}&date=${encodeURIComponent(date)}&days=${days}&bucket=${bucket}${offsetQuery(utcOffset)}`,
  )
  await ensureOk(res, '플라이휠 곡선 조회')
  return (await res.json()) as FlywheelReport
}

/** 전용 ML 학습 준비 신호(무인증 읽기) — 빌드 · 재빌드는 관리자가 한다. */
export async function getTrainingReadiness(scenarioId: string): Promise<TrainingReadiness> {
  const res = await fetch(`${API_BASE}/datasets/readiness?scenario_id=${encodeURIComponent(scenarioId)}`)
  await ensureOk(res, '학습 준비 조회')
  return (await res.json()) as TrainingReadiness
}

/**
 * 전용 ML 학습 호출의 켜짐 여부와 학습 기록(무인증 읽기). 진행 중인 기록은 읽을 때 서버가 학습기에서 상태를 당겨 오고,
 * 완료하면 후보 판을 등록한다 — 그래서 열려 있는 동안 다시 읽는 것이 곧 «완료 확인» 이다.
 */
/** 유형마다 엔진이 하는 일(학습 · ML 판정 단 · 사진 판정) — 콘솔이 유형 이름 대신 이것으로 단추를 감춘다. 무인증. */
export async function listScenarioTypes(): Promise<ScenarioTypeInfo[]> {
  const res = await fetch(`${API_BASE}/scenario-types`)
  await ensureOk(res, '시나리오 유형 조회')
  return (await res.json()) as ScenarioTypeInfo[]
}

/** 판정 기준 글을 시험할 수 있는 사진 · 마지막 시험 · 바꾼 기록(무인증). */
export async function getCriteria(scenarioId: string): Promise<CriteriaStatus> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/criteria`)
  await ensureOk(res, '판정 기준 조회')
  return (await res.json()) as CriteriaStatus
}

/** 새 글을 답이 있는 사진으로 시험한다 — 같은 글의 멈춘 시험이 있으면 이어서 한다. 글은 바뀌지 않는다. */
export async function startCriteriaTrial(scenarioId: string, criteria: string, pin: string): Promise<void> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/criteria/trial`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    body: JSON.stringify({ criteria }),
  })
  await ensureOk(res, '판정 기준 시험')
}

export async function stopCriteriaTrial(scenarioId: string, pin: string): Promise<void> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/criteria/trial/stop`, { method: 'POST', headers: { [PIN_HEADER]: pin } })
  // 409 는 누르는 사이 끝난 것 — 다시 읽으면 결과가 보인다.
  if (res.status !== 409) await ensureOk(res, '시험 멈추기')
}

/** 새 모델 판과 쓰는 판의 겨루기 — 지금 상태와 결과(무인증). */
export async function getModelDuel(scenarioId: string): Promise<ModelDuelStatus> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/models/duel`)
  await ensureOk(res, '겨루기 조회')
  return (await res.json()) as ModelDuelStatus
}

/** 쓰는 모델 판을 엔진이 스스로 바꾸고 · 지켜보고 · 되돌린 일(무인증). */
export async function getModelSwap(scenarioId: string): Promise<ModelSwapStatus> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/models/swap`)
  await ensureOk(res, '모델 교체 조회')
  return (await res.json()) as ModelSwapStatus
}

/** 전용 모델에 지금까지 일어난 일과 스스로 움직이는 규칙(무인증). */
export async function getModelHistory(scenarioId: string): Promise<ModelHistory> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/models/history`)
  await ensureOk(res, '한 일 조회')
  return (await res.json()) as ModelHistory
}

/** 두 판이 같은 사진에 낸 답 — 겨루기의 것, `watch` 면 바꾼 뒤 지켜보며 물은 것(무인증). */
export async function getModelDuelResult(scenarioId: string, candidate: string, champion: string, watch: boolean): Promise<ModelDuel> {
  const pair = `${encodeURIComponent(candidate)}/${encodeURIComponent(champion)}`
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/models/duels/${pair}${watch ? '?watch=true' : ''}`)
  await ensureOk(res, '근거 조회')
  return (await res.json()) as ModelDuel
}

/** 모델 교체를 멈추거나(`hold`) 다시 연다(PIN) — 메모는 꼭 있어야 한다. 409=이미 그 상태. */
export async function holdModelSwap(scenarioId: string, hold: boolean, note: string, pin: string, by?: string): Promise<void> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/models/swap/${hold ? 'hold' : 'reopen'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    body: JSON.stringify({ note, by }),
  })
  await ensureOk(res, hold ? '교체 멈추기' : '교체 다시 열기')
}

export async function getTraining(scenarioId: string): Promise<TrainingList> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/training`)
  await ensureOk(res, '학습 상태 조회')
  return (await res.json()) as TrainingList
}

/** 전용 ML 학습 시작(PIN) — 서버가 지금의 사람 라벨로 데이터셋을 만들어 학습기에 시킨다. 202 + 학습 기록. */
/**
 * 진행 중인 학습을 «멈춘 것으로 처리»(PIN) — 엔진이 더 따라가지 않고 새 학습을 받는다. 학습기 쪽 작업은 멈추지 않는다(학습기에 취소가 없다).
 * 404=기록 없음 · 409=이미 끝난 학습.
 */
export async function abandonTraining(scenarioId: string, runId: string, pin: string, by?: string): Promise<TrainingRun> {
  const res = await fetch(
    `${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/training/${encodeURIComponent(runId)}/abandon`,
    { method: 'POST', headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin }, body: JSON.stringify({ by }) },
  )
  await ensureOk(res, '학습 멈춤 처리')
  return (await res.json()) as TrainingRun
}

/** 진행 중인 학습을 학습기에서 취소한다(관리자 PIN) — 대기 중이면 바로, 도는 중이면 학습기가 멈춘 뒤 `cancelled` 가 된다. 409=이미 끝남 · 502=학습기가 받지 못함. */
export async function cancelTraining(scenarioId: string, runId: string, pin: string, by?: string): Promise<TrainingRun> {
  const res = await fetch(
    `${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/training/${encodeURIComponent(runId)}/cancel`,
    { method: 'POST', headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin }, body: JSON.stringify({ by }) },
  )
  await ensureOk(res, '학습 취소')
  return (await res.json()) as TrainingRun
}

export async function startTraining(scenarioId: string, pin: string, by?: string, exportId?: string): Promise<TrainingRun> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/training`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    // export_id 가 없으면 서버가 지금의 사람 라벨로 새 데이터셋을 만들어 학습한다.
    body: JSON.stringify({ by, export_id: exportId }),
  })
  await ensureOk(res, '학습 시작')
  return (await res.json()) as TrainingRun
}

/**
 * 모델 판을 현재 판으로 올린다(PIN) — 판정에 쓰이는 것은 사람이 정한다(권한 단계가 쓰이는 정도를 가른다). ML 이 판정 권한을 가진
 * 단계에서는 서버가 명시 확인 없이 409 로 거절한다 — `acknowledgeUnverified` 는 그것을 알고 올린다는 표시이고 포인터에 남는다.
 */
export async function promoteModel(
  scenarioId: string,
  version: string,
  pin: string,
  by?: string,
  acknowledgeUnverified?: boolean,
): Promise<void> {
  const query = new URLSearchParams()
  if (by) query.set('by', by)
  if (acknowledgeUnverified) query.set('acknowledge_unverified', 'true')
  const qs = query.toString()
  const res = await fetch(
    `${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/models/${encodeURIComponent(version)}/promote${qs ? `?${qs}` : ''}`,
    { method: 'POST', headers: { [PIN_HEADER]: pin } },
  )
  await ensureOk(res, '모델 판 승격')
}

/** 모델 판 목록(무인증) — 등록한 판 · 서빙 포인터 · 판마다 자격(`roles`). */
export async function listModels(scenarioId: string): Promise<ModelList> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/models`)
  await ensureOk(res, '모델 판 목록 조회')
  return (await res.json()) as ModelList
}

/**
 * 후보 판 등록(PIN) — 엔진 밖에서 학습한 모델을 이름으로 올린다. 모델 자체는 ML 서빙 쪽(MLoop)이 갖고 엔진은 참조 · 이력만 갖는다.
 * 등록은 서빙을 바꾸지 않는다(승격은 따로).
 */
export async function registerModel(
  scenarioId: string,
  input: { model_name: string; export_id?: string; experiment?: string; metrics?: Record<string, number>; note?: string },
  pin: string,
): Promise<string> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/models`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    body: JSON.stringify(input),
  })
  await ensureOk(res, '후보 판 등록')
  return ((await res.json()) as { version: string }).version
}

/**
 * 판정원 연결 상태(PIN) — 판정원마다 방식 · 끝점(호스트까지) · 마지막 성공 · 오류. 읽기뿐이고 켜고 끄는 것은 설치자의 설정이다.
 * 마지막 성공 · 오류는 엔진이 기억하는 값이라 재시작하면 비어 있다.
 */
export async function getJudges(pin: string): Promise<JudgesStatus> {
  const res = await fetch(`${API_BASE}/admin/judges`, { headers: { [PIN_HEADER]: pin } })
  await ensureOk(res, '판정원 연결 상태 조회')
  return (await res.json()) as JudgesStatus
}

/** VLM 을 시험 그림 한 장으로 한 번 불러 본다(PIN) — 기록은 남지 않는다. 답하지 않아도 200 이고 까닭은 `error` 에 있다. */
export async function testVlm(pin: string): Promise<JudgeTestResult> {
  const res = await fetch(`${API_BASE}/admin/judges/vlm/test`, { method: 'POST', headers: { [PIN_HEADER]: pin } })
  await ensureOk(res, '연결 시험')
  return (await res.json()) as JudgeTestResult
}

/** 데이터셋 목록(무인증) — 최신 먼저, 데이터셋마다 그것으로 배운 모델 판 · 지울 수 있는가 · 디스크 크기. */
export async function getDatasetSummary(scenarioId: string): Promise<DatasetSummaryList> {
  const res = await fetch(`${API_BASE}/datasets/summary?scenario_id=${encodeURIComponent(scenarioId)}`)
  await ensureOk(res, '데이터셋 목록 조회')
  return (await res.json()) as DatasetSummaryList
}

/** 데이터셋 만들기(PIN) — 지금의 확정 라벨에서 학습 입력 사본을 만든다. 409 = 학습하지 않는 유형(서버가 이유를 준다). */
export async function exportDataset(scenarioId: string, pin: string): Promise<DatasetExportManifest> {
  const res = await fetch(`${API_BASE}/datasets/export?scenario_id=${encodeURIComponent(scenarioId)}`, {
    method: 'POST',
    headers: { [PIN_HEADER]: pin },
  })
  await ensureOk(res, '데이터셋 만들기')
  return (await res.json()) as DatasetExportManifest
}

/** 데이터셋 지우기(PIN) — 409 = 서빙 · 되돌리기 대상 · 후보 판의 학습 근거(지울 수 없다). */
export async function deleteDataset(scenarioId: string, exportId: string, pin: string): Promise<void> {
  const res = await fetch(`${API_BASE}/datasets/${encodeURIComponent(exportId)}?scenario_id=${encodeURIComponent(scenarioId)}`, {
    method: 'DELETE',
    headers: { [PIN_HEADER]: pin },
  })
  await ensureOk(res, '데이터셋 지우기')
}

/** 데이터셋 받기(PIN) — 폴더 그대로의 zip. PIN 헤더가 필요해 링크가 아니라 내려받은 뒤 저장을 띄운다. */
export async function downloadDataset(scenarioId: string, exportId: string, pin: string): Promise<{ blob: Blob; fileName: string }> {
  const res = await fetch(
    `${API_BASE}/datasets/${encodeURIComponent(exportId)}/archive?scenario_id=${encodeURIComponent(scenarioId)}`,
    { headers: { [PIN_HEADER]: pin } },
  )
  await ensureOk(res, '데이터셋 받기')
  return { blob: await res.blob(), fileName: `${scenarioId}-${exportId}.zip` }
}

/** 서버 상태(무인증 읽기) — 판정원 이름과 데이터 볼륨 여유(읽을 수 있을 때). */
export async function getHealth(): Promise<HealthStatus> {
  const res = await fetch(`${API_BASE}/health`)
  await ensureOk(res, '서버 상태 조회')
  return (await res.json()) as HealthStatus
}

/** 그 구간에 판정원이 답하지 못한 때(무인증). */
export async function listJudgeOutages(from: string, to: string): Promise<JudgeOutage[]> {
  const res = await fetch(`${API_BASE}/judge-outages?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
  await ensureOk(res, '고장 이력 조회')
  return (await res.json()) as JudgeOutage[]
}

/** 이 기기에 남은 캡처를 알린다(무인증) — 서버는 기기 안의 대기열을 볼 수 없다. */
export async function reportTablet(report: TabletReport): Promise<void> {
  const res = await fetch(`${API_BASE}/tablets/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
  })
  await ensureOk(res, '남은 캡처 알림')
}

/** 촬영 기기마다 마지막으로 알린 것(무인증 읽기). */
export async function listTablets(): Promise<TabletState[]> {
  const res = await fetch(`${API_BASE}/tablets`)
  await ensureOk(res, '태블릿 상태 조회')
  return (await res.json()) as TabletState[]
}

/** 판정 사건 내보내기(웹훅) 받는 곳별 대기 · 포기 수(무인증 읽기). */
export async function getEventsStatus(): Promise<EventsStatus> {
  const res = await fetch(`${API_BASE}/events/status`)
  await ensureOk(res, '사건 내보내기 상태')
  return (await res.json()) as EventsStatus
}

/** 포기한 사건을 다시 보낼 줄로 되돌린다(관리자 PIN) — 되돌린 수. 받는 곳이 또 거절하면 한 번 만에 포기로 돌아온다. */
export async function retryDeadEvents(name: string, pin: string): Promise<number> {
  const res = await fetch(`${API_BASE}/events/retry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    body: JSON.stringify({ name }),
  })
  await ensureOk(res, '사건 다시 보내기')
  return ((await res.json()) as { requeued: number }).requeued
}

// --- 관리자 PIN 최초 설정 (first-run bootstrap — 서버 /admin/* 계약) ----------
// 계정 시스템 없는 셀프호스트에서 신규 설치가 서버 파일 수정·재시작 없이 PIN 을 정하게 한다.
// status 는 무인증, setup 은 서버 데이터 폴더의 일회용 setup-token(파일시스템 = 신뢰 루트)으로 게이트.

/** PIN 설정 상태(무인증). setup_required 면 콘솔이 최초 설정 화면을 띄운다. */
export async function getAdminStatus(): Promise<AdminStatus> {
  const res = await fetch(`${API_BASE}/admin/status`)
  await ensureOk(res, '관리자 상태 조회')
  return (await res.json()) as AdminStatus
}

/** 최초 PIN 설정(토큰 게이트). 204 성공, 401=토큰 불일치·400=PIN 형식·409=이미 설정·410=비활성. */
export async function setupAdmin(setupToken: string, newPin: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ setup_token: setupToken, new_pin: newPin }),
  })
  await ensureOk(res, '최초 PIN 설정')
}

/**
 * PIN 변경(본문의 현재 PIN 이 인증). 204 성공, 400=새 PIN 형식 · 401=현재 PIN 불일치 · 409=설치 설정의 PIN ·
 * 429=틀림 제한으로 잠김(메시지에 남은 초) · 503=PIN 없음.
 */
export async function changeAdminPin(currentPin: string, newPin: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/pin`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ current_pin: currentPin, new_pin: newPin }),
  })
  await ensureOk(res, 'PIN 변경')
}

const PIN_HEADER = 'X-Admin-Pin'

// --- 권한 이양 사다리 (A1 — get 무인증·promote/demote PIN) --------------------

/** 시나리오의 현재 권한 단계 + 이력(무인증). 부재면 서버가 advisory 합성. */
export async function getAuthority(scenarioId: string): Promise<AuthorityState> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/authority`)
  await ensureOk(res, '권한 단계 조회')
  return (await res.json()) as AuthorityState
}

/** 단계 격상(PIN, 단조 상향). */
export async function promoteAuthority(
  scenarioId: string,
  stage: AuthorityStage,
  pin: string,
  by?: string,
  reason?: string,
  acknowledgeUnverified?: boolean,
): Promise<void> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/authority/promote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    // 근거 없는 격상(서버가 409 로 확인을 요구하는 격상)을 알고 하겠다는 확인 — 보내지 않으면 서버가 근거를 다시 읽어 판정한다.
    body: JSON.stringify({ stage, by, reason, ...(acknowledgeUnverified ? { acknowledge_unverified: true } : {}) }),
  })
  await ensureOk(res, '단계 격상')
}

/** 단계 격하(PIN, 1단계 하향). */
export async function demoteAuthority(
  scenarioId: string,
  pin: string,
  by?: string,
  reason?: string,
): Promise<void> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/authority/demote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    body: JSON.stringify({ by, reason }),
  })
  await ensureOk(res, '단계 격하')
}

/** 멈춘 «스스로 올리기» 를 다시 연다(PIN + 메모) — 단계는 그대로이고 내려간 횟수를 다시 센다. */
export async function reopenAuthority(scenarioId: string, note: string, pin: string, by?: string): Promise<void> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/authority/reopen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    body: JSON.stringify({ note, by }),
  })
  await ensureOk(res, '스스로 올리기 다시 열기')
}

/**
 * «모르겠음» 비율(무인증 읽기) — 대표 집단(무작위로 고른 문제)과 치우친 집단(불확실해서 고른 문제)을 따로. 닫힌 문제가 모자라면 비율이 없다.
 */
export async function getAmbiguity(scenarioId: string): Promise<Ambiguity> {
  const res = await fetch(`${API_BASE}/questions/ambiguity?scenario_id=${encodeURIComponent(scenarioId)}`)
  await ensureOk(res, '모르겠음 비율 조회')
  return (await res.json()) as Ambiguity
}

/**
 * 정답 심기로 잰 풀이자(장치)별 정답률(무인증 읽기). 심은 문제가 없으면(기본) 모두 0 이고 정답률은 답한 건수가 모자랄 때 없다.
 */
export async function getSolverTrust(scenarioId: string): Promise<SolverTrust> {
  const res = await fetch(`${API_BASE}/questions/solver-trust?scenario_id=${encodeURIComponent(scenarioId)}`)
  await ensureOk(res, '풀이자 신뢰 조회')
  return (await res.json()) as SolverTrust
}

// --- 보존 삭제 (PIN) -------------------------------------------------------

/**
 * 보존 삭제 한 번. `input.dry_run` 이 true(또는 생략)면 계획만 받고 아무것도 지우지 않는다. 지우려면 `dry_run: false` 와
 * 바로 직전 계획이 돌려준 `plan_fingerprint` 를 함께 보낸다 — 지문이 없거나 그 사이 구간이 달라졌으면 서버가 409 로 거절한다.
 */
export async function runRetention(scenarioId: string, input: RetentionPurgeInput, pin: string): Promise<RetentionPurgeResponse> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/retention/purge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    body: JSON.stringify(input),
  })
  await ensureOk(res, input.dry_run === false ? '보존 삭제' : '보존 삭제 계획')
  return (await res.json()) as RetentionPurgeResponse
}

// --- 엣지 노드 (PIN — 읽기도 관리자만) ---------------------------------------

/** 등록된 노드 목록(등록 순). 비밀은 어떤 응답에도 없다. */
export async function listEdgeNodes(pin: string): Promise<EdgeNode[]> {
  const res = await fetch(`${API_BASE}/edge/nodes`, { headers: { [PIN_HEADER]: pin } })
  await ensureOk(res, '엣지 노드 목록')
  return (await res.json()) as EdgeNode[]
}

/** 노드가 보낸 최근 사건(최신 먼저)과 거기서 파생한 «지금 상태». 읽기 전용 — 판정에 쓰이지 않는다. */
export async function listEdgeNodeEvents(nodeId: string, pin: string, limit = 50): Promise<EdgeNodeEvents> {
  const res = await fetch(`${API_BASE}/edge/nodes/${encodeURIComponent(nodeId)}/events?limit=${limit}`, { headers: { [PIN_HEADER]: pin } })
  await ensureOk(res, '노드 사건')
  return (await res.json()) as EdgeNodeEvents
}

/** 일회용 등록 토큰 발급 — 평문은 이 응답에서만 보인다. */
export async function issueEdgeToken(input: EdgeTokenInput, pin: string): Promise<EdgeTokenIssued> {
  const res = await fetch(`${API_BASE}/edge/tokens`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    body: JSON.stringify(input),
  })
  await ensureOk(res, '등록 토큰 발급')
  return (await res.json()) as EdgeTokenIssued
}

/** 노드에 시나리오를 배정한다(전체 교체 — 빈 목록이면 배정을 모두 거둔다). */
export async function setEdgeNodeScenarios(nodeId: string, scenarios: string[], pin: string): Promise<EdgeNode> {
  const res = await fetch(`${API_BASE}/edge/nodes/${encodeURIComponent(nodeId)}/scenarios`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    body: JSON.stringify({ scenarios }),
  })
  await ensureOk(res, '시나리오 배정')
  return (await res.json()) as EdgeNode
}

/** 노드를 회수한다 — 되돌릴 수 없다(기록은 남는다). */
export async function revokeEdgeNode(nodeId: string, pin: string): Promise<EdgeNode> {
  const res = await fetch(`${API_BASE}/edge/nodes/${encodeURIComponent(nodeId)}`, {
    method: 'DELETE',
    headers: { [PIN_HEADER]: pin },
  })
  await ensureOk(res, '노드 회수')
  return (await res.json()) as EdgeNode
}

// --- 시나리오 CRUD (S-B 서버 계약) ---------------------------------------
// 읽기(목록)는 무인증, 변경(생성/수정/삭제)은 관리자 PIN 헤더(X-Admin-Pin).

/** 모든 시나리오 정의(무인증). */
export async function listScenarios(): Promise<Scenario[]> {
  const res = await fetch(`${API_BASE}/scenarios`)
  await ensureOk(res, '시나리오 목록')
  return (await res.json()) as Scenario[]
}

/** 시나리오 생성(PIN). 201 → 확정 id 포함 시나리오. */
export async function createScenario(input: ScenarioInput, pin: string): Promise<Scenario> {
  const res = await fetch(`${API_BASE}/scenarios`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    body: JSON.stringify(input),
  })
  await ensureOk(res, '시나리오 생성')
  return (await res.json()) as Scenario
}

/** 시나리오 수정(PIN, id 불변). */
export async function updateScenario(
  id: string,
  input: ScenarioInput,
  pin: string,
): Promise<Scenario> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', [PIN_HEADER]: pin },
    body: JSON.stringify(input),
  })
  await ensureOk(res, '시나리오 수정')
  return (await res.json()) as Scenario
}

/** 시나리오 삭제(PIN). */
export async function deleteScenario(id: string, pin: string): Promise<void> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { [PIN_HEADER]: pin },
  })
  await ensureOk(res, '시나리오 삭제')
}

// --- 기준 이미지 (S-D 서버 계약) -----------------------------------------

/**
 * 기준 이미지 서빙 URL(무인증, 미리보기용). `label` 은 검사 시나리오는 `'ok'` · `'ng'`, 다중 분류(classification)는 시나리오가
 * 선언한 클래스 id 다 — 서버가 같은 자리에서 시나리오 유형에 따라 읽는다.
 */
export function referenceUrl(scenarioId: string, label: string, refId: string): string {
  return `${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/references/${label}/${encodeURIComponent(refId)}`
}

/** 시나리오의 기준 이미지 목록(무인증). */
export async function listReferences(scenarioId: string): Promise<Reference[]> {
  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/references`)
  await ensureOk(res, '기준 이미지 목록')
  return (await res.json()) as Reference[]
}

/** 기준 이미지 업로드(PIN). NG 면 ngLabel 로 불량 유형 지정. 다중 분류는 `label` 에 클래스 id 를 주고 ngLabel 은 쓰지 않는다. */
export async function uploadReference(
  scenarioId: string,
  file: File,
  label: string,
  ngLabel: string | undefined,
  pin: string,
): Promise<Reference> {
  const form = new FormData()
  form.append('image', file)
  form.append('label', label)
  if (label === 'ng' && ngLabel) form.append('ng_label', ngLabel)

  const res = await fetch(`${API_BASE}/scenarios/${encodeURIComponent(scenarioId)}/references`, {
    method: 'POST',
    headers: { [PIN_HEADER]: pin },
    body: form,
  })
  await ensureOk(res, '기준 이미지 업로드')
  return (await res.json()) as Reference
}

/** 기준 이미지 삭제(PIN). */
export async function deleteReference(
  scenarioId: string,
  label: string,
  refId: string,
  pin: string,
): Promise<void> {
  const res = await fetch(referenceUrl(scenarioId, label, refId), {
    method: 'DELETE',
    headers: { [PIN_HEADER]: pin },
  })
  await ensureOk(res, '기준 이미지 삭제')
}
