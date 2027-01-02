/**
 * 서버 wire 타입 — 계약(`server/openapi/u-vision.json`)에서 생성한 `contract.gen.ts` 를 앱이 쓰는 이름으로 내보낸다.
 * 필드 설명은 계약 · 서버 모델(`server/src/UVision.Hosting/Models/`)에 있다. 여기 손으로 적는 것은 클라 전용 덧붙임뿐이다.
 * 계약을 바꾸면 `npm run generate:types` (CI 가 다시 생성해 대조한다).
 */
import type * as Wire from './contract.gen'

export type Verdict = Wire.Verdict
export type MlResult = Wire.MlResult
export type ContestedBy = Wire.ContestedBy
export type InspectResultV2 = Wire.InspectResultV2
export type StoredResult = Wire.StoredResult
export type CountInfo = Wire.CountInfo
export type Scenario = Wire.Scenario
export type ScenarioRecords = Wire.ScenarioRecords
export type ResultsSummary = Wire.ResultsSummary
export type ScenarioResultsSummary = Wire.ScenarioResultsSummary
export type ScenarioClass = Wire.ScenarioClass
export type ScenarioInput = Wire.ScenarioInput
export type Reference = Wire.ReferenceInfo
export type ReferenceLabel = Wire.ReferenceLabel
export type LabelEvent = Wire.LabelEvent
export type LabelAudit = Wire.LabelAudit
export type StoredLabel = Wire.StoredLabel
export type TrainingReadiness = Wire.TrainingReadinessResponse
export type TrainingRun = Wire.TrainingRun
export type TrainingList = Wire.TrainingListResponse
export type TrainingAutoStatus = Wire.TrainingAutoStatus
export type ModelDuel = Wire.ModelDuel
export type ModelDuelStatus = Wire.ModelDuelStatus
export type ModelSwapStatus = Wire.ModelSwapStatus
export type AutoReleaseStatus = Wire.AutoReleaseStatus
export type ModelHistory = Wire.ModelHistoryResponse
export type ModelHistoryEvent = Wire.ModelHistoryEvent
export type ModelDuelRef = Wire.ModelDuelRef
export type ModelAutomationRules = Wire.ModelAutomationRules
export type ModelWatch = Wire.ModelWatch
export type DuelItem = Wire.DuelItem
export type CriteriaStatus = Wire.CriteriaStatus
export type CriteriaTrial = Wire.CriteriaTrial
export type CriteriaTrialItem = Wire.CriteriaTrialItem
export type CriteriaTrialSummary = Wire.CriteriaTrialSummary
export type CriteriaChange = Wire.CriteriaChange
export type DuelRule = Wire.DuelRule
export type ScenarioTypeInfo = Wire.ScenarioTypeInfo
export type MemoryReport = Wire.MemoryReport
export type AnomalyMap = Wire.AnomalyMap
export type DecisionEvidence = Wire.DecisionEvidence
export type JudgeSources = Wire.JudgeSources
export type JudgeAnswer = Wire.JudgeAnswer
export type SettledBy = Wire.SettledBy
export type EvidenceStep = Wire.EvidenceStep
export type RejudgeResponse = Wire.RejudgeResponse
export type RejudgeOpinion = Wire.RejudgeOpinion
export type VlmOpinion = Wire.VlmOpinion
export type RejudgeSynthesis = Wire.RejudgeSynthesis
export type MemoryReplayRow = Wire.MemoryReplayRow
export type MemoryRecommendation = Wire.MemoryRecommendation
export type MemoryNeighborCurve = Wire.MemoryNeighborCurve
export type FlywheelReport = Wire.FlywheelReport
export type FlywheelPoint = Wire.FlywheelPoint
export type MetricsSummary = Wire.MetricsSummary
export type StrictnessReport = Wire.StrictnessReport
export type StrictnessLine = Wire.StrictnessLine
export type CountingMetrics = Wire.CountingMetrics
export type ClassificationMetrics = Wire.ClassificationMetrics
export type AuthorityTransition = Wire.AuthorityTransition
export type AuthorityState = Wire.AuthorityState
export type AdminStatus = Wire.AdminStatusResponse
export type EventsStatus = Wire.EventsStatusResponse
export type HealthStatus = Wire.HealthResponse
export type TabletReport = Wire.TabletReport
export type TabletState = Wire.TabletState
export type JudgeOutage = Wire.JudgeOutage
export type UnjudgedCapture = Wire.UnjudgedCapture
export type UnjudgedCaptures = Wire.UnjudgedCaptures
export type Question = Wire.QuestionResponse
export type QuestionAnswer = Wire.QuestionAnswerResponse
export type SolverTrust = Wire.SolverTrustResponse
export type SolverTrustDevice = Wire.SolverTrustDevice
export type Ambiguity = Wire.AmbiguityResponse
export type AmbiguityGroup = Wire.AmbiguityGroup
export type RetentionPurgeInput = Wire.RetentionPurgeInput
export type RetentionPurgeResponse = Wire.RetentionPurgeResponse
export type EdgeNode = Wire.EdgeNode
export type EdgeNodeStatus = Wire.EdgeNodeStatus
export type EdgeNodeEvents = Wire.EdgeNodeEventsView
export type EdgeEvent = Wire.EdgeEventRecord
export type EdgeCurrentCount = Wire.EdgeCurrentCount
export type EdgeCurrentAlarm = Wire.EdgeCurrentAlarm
export type EdgeCurrentSource = Wire.EdgeCurrentSource
export type EdgeTokenInput = Wire.EdgeTokenRequest
export type EdgeTokenIssued = Wire.EdgeTokenResponse

/**
 * 시나리오 ROI — 서버 wire 형식(**픽셀** 좌표 `w`/`h`). 계약의 `Roi` 는 요청 본문(`ScenarioInput.roi`)과 같은 스키마라 네 값이
 * 선택으로 적혀 있다(빠지면 서버가 0 으로 읽는다) — 읽는 쪽은 `lib/roi.ts` 가 같은 규칙으로 0 을 채운다.
 * ⚠️ 클라 내부 `lib/roi.ts` 의 `Roi`(0~1 상대 `width`/`height`)와 다르다.
 */
export type ScenarioRoi = Wire.Roi

/**
 * 운영 화면이 쓰는 판정 결과 — 서버 v1 `InspectResponse` 에 클라가 덧붙이는 표시 정보.
 * v2 로 판정했을 때는 v2 응답에서 `contested_by` · `class_label` 을 옮겨 담는다.
 */
export type InspectResult = Wire.InspectResponse & {
  /** 확정에 맞선 아래 단의 must-catch 답(결과 v2 로 판정했을 때만) — 있으면 검토 대기. */
  contested_by?: ContestedBy[]
  /** 실제로 답을 쓴 판정원(결과 v2 로 판정했을 때만) — 배지의 근거 한 줄이 수치의 뜻을 가른다. */
  settled_by?: Wire.SettledBy
  /** 시나리오 클래스(결과 v2 로 판정했을 때 — 오투입 확인의 'MATCH'·'MISMATCH'). 서버 v1 응답에는 없다. */
  class_label?: string
  /** 다중 분류에서 결정된 클래스의 표시 이름(시나리오가 붙인 이름, 없으면 id) — 배지가 OK/NG 대신 이 이름을 보인다. */
  class_name?: string
  /** 결정된 클래스의 식별 색(색값) — 다중 분류에서 배지 바탕이 이 색이다. */
  class_color?: string
  /** 결정된 클래스의 반응(판정 시점 값, 결과 v2 로 판정했을 때만) — 주의는 알리고 계속, 경보는 확인 전까지 다음 촬영을 막는다. */
  alert?: 'notice' | 'stop'
  /** 판정 기준에 없지만 정상이 아닌 것으로 본 것 — 판정은 OK 그대로이고 사람 확인을 기다린다(라인은 막지 않는다). */
  unlisted_anomaly?: string
  /** 전용 모델이 판정했을 때 VLM 이 낸 답과 이유 — 판정이 아니라 견줄 의견이다. */
  vlm?: Wire.VlmOpinion
  /** 함께 물었지만 답하지 못한 판정원(`vlm` · `ml`) — 교차 확인이 빠졌다. */
  unanswered?: string
  /** 큐에 쌓였다가 늦게 판정된 캡처 — 그 사이 다른 캡처가 화면에 있었다. */
  late?: boolean
  /** 늦게 판정된 캡처의 실제 캡처 시각(`timestamp` 는 서버가 받은 시각). */
  captured_at?: string
  /**
   * 판정원이 기권했다(«모름» · 선언 밖 답) — 판정이 아니다. `verdict` 는 fail-closed 보기(NG)이고 레코드가 남아 사람 확인을
   * 기다린다(`review_block`). 배지는 OK · NG 가 아니라 «판단 보류» 로 보인다.
   */
  abstained?: boolean
}

/** 기준 이미지 종류 — wire 는 숫자(0 = ok, 1 = ng), 화면 · 업로드 · 서빙 경로는 'ok' · 'ng'. */
export const REFERENCE_KIND: Record<ReferenceLabel, 'ok' | 'ng'> = { 0: 'ok', 1: 'ng' }
export type JudgeStatus = Wire.JudgeStatus
export type JudgesStatus = Wire.JudgesStatusResponse
export type JudgeTestResult = Wire.JudgeTestResult
export type DatasetSummary = Wire.DatasetSummary
export type DatasetSummaryList = Wire.DatasetSummaryResponse
export type DatasetExportManifest = Wire.DatasetExportManifest
export type ModelList = Wire.ModelListResponse
export type ModelVersion = Wire.ModelVersionManifest
