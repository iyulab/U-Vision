/* Generated from server/openapi/u-vision.json by scripts/generate-types.mjs — do not edit. */

/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AuthorityStage".
 */
export type AuthorityStage = 'shadow' | 'advisory' | 'co_primary' | 'ml_primary'
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "JsonElement".
 */
export type JsonElement = unknown
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "IFormFile".
 */
export type IFormFile = string
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "Verdict".
 */
export type Verdict = 'OK' | 'NG'
/**
 * 0 = ok reference, 1 = ng reference
 *
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ReferenceLabel".
 */
export type ReferenceLabel = 0 | 1
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "Stream".
 */
export type Stream = string

export interface Contract {
  AbandonTrainingInput?: AbandonTrainingInput
  AdminPinChangeInput?: AdminPinChangeInput
  AdminSetupInput?: AdminSetupInput
  AdminSetupRequiredResponse?: AdminSetupRequiredResponse
  AdminStatusResponse?: AdminStatusResponse
  AmbiguityGroup?: AmbiguityGroup
  AmbiguityResponse?: AmbiguityResponse
  AnomalyCrop?: AnomalyCrop
  AnomalyMap?: AnomalyMap
  AuditInput?: AuditInput
  AuditResponse?: AuditResponse
  AuthorityEvidenceCriteria?: AuthorityEvidenceCriteria
  AuthorityStage?: AuthorityStage
  AuthorityState?: AuthorityState
  AuthorityTransition?: AuthorityTransition
  AuthorityTransitionResponse?: AuthorityTransitionResponse
  AutoReleaseStatus?: AutoReleaseStatus
  CancelTrainingInput?: CancelTrainingInput
  ClassificationMetrics?: ClassificationMetrics
  ContestedBy?: ContestedBy
  CountBox?: CountBox
  CountInfo?: CountInfo
  CountingMetrics?: CountingMetrics
  CountItemInfo?: CountItemInfo
  CriteriaChange?: CriteriaChange
  CriteriaStatus?: CriteriaStatus
  CriteriaTrial?: CriteriaTrial
  CriteriaTrialInput?: CriteriaTrialInput
  CriteriaTrialItem?: CriteriaTrialItem
  CriteriaTrialSummary?: CriteriaTrialSummary
  DatasetClassCount?: DatasetClassCount
  DatasetExportManifest?: DatasetExportManifest
  DatasetItem?: DatasetItem
  DatasetSelection?: DatasetSelection
  DatasetSummary?: DatasetSummary
  DatasetSummaryResponse?: DatasetSummaryResponse
  DatasetUseResponse?: DatasetUseResponse
  DataVolumeStatus?: DataVolumeStatus
  DecisionEvidence?: DecisionEvidence
  DemoteAuthorityInput?: DemoteAuthorityInput
  DetectionUnavailableResponse?: DetectionUnavailableResponse
  DuelAttempt?: DuelAttempt
  DuelItem?: DuelItem
  DuelRule?: DuelRule
  EdgeConfig?: EdgeConfig
  EdgeCurrentAlarm?: EdgeCurrentAlarm
  EdgeCurrentCount?: EdgeCurrentCount
  EdgeCurrentSource?: EdgeCurrentSource
  EdgeCurrentState?: EdgeCurrentState
  EdgeEventInput?: EdgeEventInput
  EdgeEventRecord?: EdgeEventRecord
  EdgeEventResult?: EdgeEventResult
  EdgeEventsRequest?: EdgeEventsRequest
  EdgeEventsResponse?: EdgeEventsResponse
  EdgeNode?: EdgeNode
  EdgeNodeEventsView?: EdgeNodeEventsView
  EdgeNodeStatus?: EdgeNodeStatus
  EdgeRegisterRequest?: EdgeRegisterRequest
  EdgeRegisterResponse?: EdgeRegisterResponse
  EdgeScenarioConfig?: EdgeScenarioConfig
  EdgeScenariosInput?: EdgeScenariosInput
  EdgeStatusReport?: EdgeStatusReport
  EdgeTokenRequest?: EdgeTokenRequest
  EdgeTokenResponse?: EdgeTokenResponse
  EdgeWorkerStatus?: EdgeWorkerStatus
  EventsRetryRequest?: EventsRetryRequest
  EventsRetryResponse?: EventsRetryResponse
  EventsStatusResponse?: EventsStatusResponse
  EvidenceStep?: EvidenceStep
  FlywheelPoint?: FlywheelPoint
  FlywheelReport?: FlywheelReport
  HealthResponse?: HealthResponse
  IFormFile?: IFormFile
  InspectResponse?: InspectResponse
  InspectResultV2?: InspectResultV2
  JsonElement?: JsonElement
  JudgeAnswer?: JudgeAnswer
  JudgeCallStatus?: JudgeCallStatus
  JudgeComparison?: JudgeComparison
  JudgeHeldRequest?: JudgeHeldRequest
  JudgeLatencySummary?: JudgeLatencySummary
  JudgeOutage?: JudgeOutage
  JudgeSources?: JudgeSources
  JudgesStatusResponse?: JudgesStatusResponse
  JudgeStatus?: JudgeStatus
  JudgeTestResult?: JudgeTestResult
  LabelAudit?: LabelAudit
  LabelEvent?: LabelEvent
  LabelInput?: LabelInput
  LabelSaved?: LabelSaved
  MemoryNeighborCurve?: MemoryNeighborCurve
  MemoryNeighborRow?: MemoryNeighborRow
  MemoryRecommendation?: MemoryRecommendation
  MemoryReplayRow?: MemoryReplayRow
  MemoryReport?: MemoryReport
  MetricsLatency?: MetricsLatency
  MetricsSummary?: MetricsSummary
  MlResult?: MlResult
  ModelAutomationRules?: ModelAutomationRules
  ModelDuel?: ModelDuel
  ModelDuelRef?: ModelDuelRef
  ModelDuelStatus?: ModelDuelStatus
  ModelHistoryEvent?: ModelHistoryEvent
  ModelHistoryResponse?: ModelHistoryResponse
  ModelListResponse?: ModelListResponse
  ModelPointerResponse?: ModelPointerResponse
  ModelRegisteredResponse?: ModelRegisteredResponse
  ModelSwapEvent?: ModelSwapEvent
  ModelSwapHold?: ModelSwapHold
  ModelSwapNote?: ModelSwapNote
  ModelSwapStatus?: ModelSwapStatus
  ModelSwapWinner?: ModelSwapWinner
  ModelVersionManifest?: ModelVersionManifest
  ModelWatch?: ModelWatch
  MqttStatus?: MqttStatus
  OpcUaStatus?: OpcUaStatus
  PathStepV2?: PathStepV2
  ProblemDetails?: ProblemDetails
  PromoteAuthorityInput?: PromoteAuthorityInput
  PromotionBasis?: PromotionBasis
  PromotionCheck?: PromotionCheck
  QuestionAnswerInput?: QuestionAnswerInput
  QuestionAnswerResponse?: QuestionAnswerResponse
  QuestionReferInput?: QuestionReferInput
  QuestionReferResponse?: QuestionReferResponse
  QuestionResponse?: QuestionResponse
  ReferenceInfo?: ReferenceInfo
  ReferenceLabel?: ReferenceLabel
  RegisterModelInput?: RegisterModelInput
  RejudgeOpinion?: RejudgeOpinion
  RejudgeRequest?: RejudgeRequest
  RejudgeResponse?: RejudgeResponse
  RejudgeSynthesis?: RejudgeSynthesis
  ReopenAuthorityInput?: ReopenAuthorityInput
  ResultsClassCount?: ResultsClassCount
  ResultsHour?: ResultsHour
  ResultsSummary?: ResultsSummary
  RetentionKindSummary?: RetentionKindSummary
  RetentionLoss?: RetentionLoss
  RetentionPurgeInput?: RetentionPurgeInput
  RetentionPurgeResponse?: RetentionPurgeResponse
  Roi?: Roi
  Scenario?: Scenario
  ScenarioClass?: ScenarioClass
  ScenarioInput?: ScenarioInput
  ScenarioJudge?: ScenarioJudge
  ScenarioLine?: ScenarioLine
  ScenarioOutput?: ScenarioOutput
  ScenarioRecords?: ScenarioRecords
  ScenarioResultsSummary?: ScenarioResultsSummary
  ScenarioRule?: ScenarioRule
  ScenarioSource?: ScenarioSource
  ScenarioTargets?: ScenarioTargets
  ScenarioTraining?: ScenarioTraining
  ScenarioTrust?: ScenarioTrust
  ScenarioTypeInfo?: ScenarioTypeInfo
  ScenarioZone?: ScenarioZone
  SeqRange?: SeqRange
  SettledBy?: SettledBy
  SolverTrustDevice?: SolverTrustDevice
  SolverTrustResponse?: SolverTrustResponse
  StartTrainingInput?: StartTrainingInput
  StoredLabel?: StoredLabel
  StoredResult?: StoredResult
  Stream?: Stream
  StrictnessLine?: StrictnessLine
  StrictnessReport?: StrictnessReport
  TabletReport?: TabletReport
  TabletState?: TabletState
  TrainingAutoAttempt?: TrainingAutoAttempt
  TrainingAutoStart?: TrainingAutoStart
  TrainingAutoStatus?: TrainingAutoStatus
  TrainingClassCountDto?: TrainingClassCountDto
  TrainingListResponse?: TrainingListResponse
  TrainingReadinessResponse?: TrainingReadinessResponse
  TrainingRun?: TrainingRun
  UnjudgedCapture?: UnjudgedCapture
  UnjudgedCaptures?: UnjudgedCaptures
  Verdict?: Verdict
  VlmOpinion?: VlmOpinion
  WebhookStatus?: WebhookStatus
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AbandonTrainingInput".
 */
export interface AbandonTrainingInput {
  by?: null | string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AdminPinChangeInput".
 */
export interface AdminPinChangeInput {
  current_pin?: null | string
  new_pin?: null | string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AdminSetupInput".
 */
export interface AdminSetupInput {
  setup_token?: null | string
  new_pin?: null | string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AdminSetupRequiredResponse".
 */
export interface AdminSetupRequiredResponse {
  setup_required: boolean
  detail: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AdminStatusResponse".
 */
export interface AdminStatusResponse {
  pin_configured: boolean
  setup_required: boolean
  pin_changeable: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AmbiguityGroup".
 */
export interface AmbiguityGroup {
  answered: number
  abstained: number
  open: number
  abstain_rate?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AmbiguityResponse".
 */
export interface AmbiguityResponse {
  scenario_id: string
  min_answers_for_rate: number
  representative: AmbiguityGroup
  targeted: AmbiguityGroup
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AnomalyCrop".
 */
export interface AnomalyCrop {
  x0: number
  y0: number
  x1: number
  y1: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AnomalyMap".
 */
export interface AnomalyMap {
  encoder: string
  rows: number
  columns: number
  crop?: AnomalyCrop
  distances: number[]
  patch_score: number
  global_score: number
  bank_size: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AuditInput".
 */
export interface AuditInput {
  scenario_id: string
  date: string
  image_id: string
  label: string
  by?: null | string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AuditResponse".
 */
export interface AuditResponse {
  status: string
  prior_label: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AuthorityEvidenceCriteria".
 */
export interface AuthorityEvidenceCriteria {
  window_days: number
  min_window: number
  min_ng_samples: number
  min_ok_samples: number
  recall_floor: number
  false_alarm_ceiling: number
  agreement_floor: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AuthorityState".
 */
export interface AuthorityState {
  stage: AuthorityStage
  previous_stage: null | AuthorityStage
  updated_at: string
  updated_by: string
  reason: null | string
  history: AuthorityTransition[]
  evidence?: AuthorityEvidenceCriteria
  ml_authority_blocked?: string
  auto_release?: AutoReleaseStatus
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AuthorityTransition".
 */
export interface AuthorityTransition {
  from: string
  to: string
  at: string
  by: string
  mode: string
  reason: null | string
  acknowledged_unverified?: boolean
  unverified_basis?: string[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AutoReleaseStatus".
 */
export interface AutoReleaseStatus {
  state: string
  objects?: number
  next_look?: number
  sheet_size?: number
  ml_better?: number
  vlm_better?: number
  saw_prediction?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "AuthorityTransitionResponse".
 */
export interface AuthorityTransitionResponse {
  stage: AuthorityStage
  previous_stage: AuthorityStage
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "CancelTrainingInput".
 */
export interface CancelTrainingInput {
  by?: null | string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ClassificationMetrics".
 */
export interface ClassificationMetrics {
  checked: number
  predicted: {
    [k: string]: number
  }
  labeled: number
  agreed: number
  confusion: {
    [k: string]: {
      [k: string]: number
    }
  }
  agreement_rate?: number
  ml_vs_vlm?: JudgeComparison
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "JudgeComparison".
 */
export interface JudgeComparison {
  compared: number
  ml_better: number
  vlm_better: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ContestedBy".
 */
export interface ContestedBy {
  tier: string
  class: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "CountBox".
 */
export interface CountBox {
  class: string
  x: number
  y: number
  w: number
  h: number
  confidence: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "CountInfo".
 */
export interface CountInfo {
  total: number
  by_class: {
    [k: string]: number
  }
  expected: number
  tolerance: number
  items?: CountItemInfo[]
  extra_policy?: string
  min_confidence: number
  uncertain: boolean
  boxes: CountBox[]
  near_boxes?: CountBox[]
  model_sha256?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "CountItemInfo".
 */
export interface CountItemInfo {
  class: string
  expected: number
  found: number
  status: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "CountingMetrics".
 */
export interface CountingMetrics {
  checked: number
  unavailable: number
  ng: number
  uncertain: number
  dataset_checked: number
  composition_checked: number
  with_missing: number
  with_extra: number
  missing_by_kind: {
    [k: string]: number
  }
  extra_by_kind: {
    [k: string]: number
  }
  ng_rate: null | number
  uncertain_rate: null | number
  unavailable_rate: null | number
  missing_rate: null | number
  extra_rate: null | number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "CriteriaChange".
 */
export interface CriteriaChange {
  at: string
  from: string
  to: string
  trial?: CriteriaTrialSummary
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "CriteriaTrialSummary".
 */
export interface CriteriaTrialSummary {
  number: number
  photos: number
  current_wrong: number
  proposed_wrong: number
  current_missed: number
  proposed_missed: number
  verdict: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "CriteriaStatus".
 */
export interface CriteriaStatus {
  unavailable?: string
  photos: number
  exam_photos: number
  photos_needed: number
  trial?: CriteriaTrial
  trial_summary?: CriteriaTrialSummary
  changes: CriteriaChange[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "CriteriaTrial".
 */
export interface CriteriaTrial {
  number: number
  current: string
  proposed: string
  state: string
  started_at: string
  finished_at?: string
  planned: number
  items: CriteriaTrialItem[]
  skipped?: number
  verdict?: string
  rules?: DuelRule[]
  photos_short?: number
  missing_classes?: string[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "CriteriaTrialItem".
 */
export interface CriteriaTrialItem {
  date: string
  image_id: string
  truth: string
  current?: string
  proposed?: string
  exam: boolean
  saw_prediction?: boolean
  group_id?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DuelRule".
 */
export interface DuelRule {
  rule: string
  passed: boolean
  value: number
  limit: number
  low?: number
  class?: string
  photos?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "CriteriaTrialInput".
 */
export interface CriteriaTrialInput {
  criteria: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DatasetClassCount".
 */
export interface DatasetClassCount {
  class_dir: string
  count: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DatasetExportManifest".
 */
export interface DatasetExportManifest {
  export_id: string
  scenario_id: string
  created_at: string
  images_root: string
  total: number
  classes: DatasetClassCount[]
  warnings: string[]
  items: DatasetItem[]
  selection?: DatasetSelection
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DatasetItem".
 */
export interface DatasetItem {
  image_id: string
  date: string
  label: string
  class_dir: string
  image_file: string
  stream?: string
  group_id?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DatasetSelection".
 */
export interface DatasetSelection {
  ok_ratio_cap: number
  hard_negatives: number
  dropped_conflicted: number
  dropped_ok_over_cap: number
  dropped_undeclared?: number
  held_for_exam?: number
  untaught?: TrainingClassCountDto[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "TrainingClassCountDto".
 */
export interface TrainingClassCountDto {
  id: string
  count: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DatasetSummary".
 */
export interface DatasetSummary {
  export_id: string
  created_at: string
  total: number
  classes: DatasetClassCount[]
  warnings: string[]
  used_by: DatasetUseResponse[]
  training?: boolean
  deletable: boolean
  size_bytes?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DatasetUseResponse".
 */
export interface DatasetUseResponse {
  version: string
  role: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DatasetSummaryResponse".
 */
export interface DatasetSummaryResponse {
  datasets: DatasetSummary[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DataVolumeStatus".
 */
export interface DataVolumeStatus {
  free_bytes: number
  total_bytes: number
  low: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DecisionEvidence".
 */
export interface DecisionEvidence {
  image_id: string
  scenario_id: string
  date: string
  class: string
  abstained?: boolean
  unjudged?: string
  confidence: number
  findings?: string
  requires_review?: boolean
  posture?: string
  agreement?: boolean
  ml?: MlResult
  vlm?: VlmOpinion
  unanswered?: string
  count?: CountInfo
  ledger_recorded: boolean
  settled_by?: SettledBy
  tier_version?: string
  path?: EvidenceStep[]
  human_label?: string
  oracle_opinion?: string
  rejudges?: RejudgeResponse[]
  annotations?: {
    [k: string]: string
  }
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "MlResult".
 */
export interface MlResult {
  label: string
  confidence: number
  model_version?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "VlmOpinion".
 */
export interface VlmOpinion {
  class?: string
  confidence?: number
  findings?: string
  abstained?: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "SettledBy".
 */
export interface SettledBy {
  tier: string
  kind: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EvidenceStep".
 */
export interface EvidenceStep {
  tier: string
  kind: string
  outcome: string
  detail?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "RejudgeResponse".
 */
export interface RejudgeResponse {
  image_id: string
  scenario_id: string
  date: string
  requested_at: string
  original_class: string
  original_abstained?: boolean
  original_version?: string
  opinions: RejudgeOpinion[]
  synthesis: RejudgeSynthesis
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "RejudgeOpinion".
 */
export interface RejudgeOpinion {
  tier: string
  kind: string
  status: string
  class?: string
  confidence?: number
  findings?: string
  version?: string
  reason?: string
  differs_from_original?: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "RejudgeSynthesis".
 */
export interface RejudgeSynthesis {
  agreement: string
  differing_tiers: string[]
  answered: number
  votes: {
    [k: string]: number
  }
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DemoteAuthorityInput".
 */
export interface DemoteAuthorityInput {
  by?: null | string
  reason?: null | string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DetectionUnavailableResponse".
 */
export interface DetectionUnavailableResponse {
  detection_unavailable: boolean
  reason: string
  ml_hint?: MlResult
  image_id?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DuelAttempt".
 */
export interface DuelAttempt {
  candidate: string
  champion: string
  at: string
  detail: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "DuelItem".
 */
export interface DuelItem {
  date: string
  image_id: string
  truth: string
  candidate: string
  champion: string
  group_id?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeConfig".
 */
export interface EdgeConfig {
  node_id: string
  version: string
  scenarios: EdgeScenarioConfig[]
  missing_scenarios?: string[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeScenarioConfig".
 */
export interface EdgeScenarioConfig {
  scenario_id: string
  name: string
  type: string
  trigger?: string
  classes?: ScenarioClass[]
  expected_count?: number
  count_tolerance?: number
  expected_by_class?: {
    [k: string]: number
  }
  extra_policy?: string
  min_confidence?: number
  count_classes?: string[]
  sources?: ScenarioSource[]
  rules?: ScenarioRule[]
  outputs?: ScenarioOutput[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioClass".
 */
export interface ScenarioClass {
  id: string
  label?: string
  description?: string
  settleable?: boolean
  must_catch?: boolean
  color?: string
  alert?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioSource".
 */
export interface ScenarioSource {
  id: string
  camera_ref: string
  zones?: ScenarioZone[]
  lines?: ScenarioLine[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioZone".
 */
export interface ScenarioZone {
  id: string
  polygon: number[][]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioLine".
 */
export interface ScenarioLine {
  id: string
  a: number[]
  b: number[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioRule".
 */
export interface ScenarioRule {
  id: string
  kind: string
  source: string
  zone?: string
  line?: string
  class: string
  stable_frames?: number
  stable_seconds?: number
  min_count?: number
  max_count?: number
  for_seconds?: number
  clear_seconds?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioOutput".
 */
export interface ScenarioOutput {
  event: string
  rule?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeCurrentAlarm".
 */
export interface EdgeCurrentAlarm {
  scenario_id: string
  rule: string
  source: null | string
  zone?: string
  class: null | string
  state: string
  count?: number
  since?: string
  device_time: string
  received_at: string
  config_stale?: boolean
  awaiting_confirmation?: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeCurrentCount".
 */
export interface EdgeCurrentCount {
  scenario_id: string
  rule: string
  source: null | string
  zone?: string
  class: null | string
  count: number
  since?: string
  device_time: string
  received_at: string
  config_stale?: boolean
  awaiting_confirmation?: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeCurrentSource".
 */
export interface EdgeCurrentSource {
  scenario_id: string
  source: null | string
  camera: null | string
  state: string
  reason?: string
  device_time: string
  received_at: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeCurrentState".
 */
export interface EdgeCurrentState {
  counts: EdgeCurrentCount[]
  alarms: EdgeCurrentAlarm[]
  sources: EdgeCurrentSource[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeEventInput".
 */
export interface EdgeEventInput {
  event_id?: null | string
  seq?: null | number
  scenario_id?: null | string
  kind?: null | string
  device_time?: null | string
  data?: JsonElement
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeEventRecord".
 */
export interface EdgeEventRecord {
  node_id: string
  event_id: string
  seq: number
  scenario_id: string
  kind: string
  device_time: string
  received_at: string
  clock_offset_ms?: number
  corrected_time?: string
  data?: JsonElement
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeEventResult".
 */
export interface EdgeEventResult {
  event_id: string
  status: string
  code?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeEventsRequest".
 */
export interface EdgeEventsRequest {
  events: EdgeEventInput[]
  clock_offset_ms?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeEventsResponse".
 */
export interface EdgeEventsResponse {
  results: EdgeEventResult[]
  missing_seq?: SeqRange[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "SeqRange".
 */
export interface SeqRange {
  from: number
  to: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeNode".
 */
export interface EdgeNode {
  node_id: string
  name: string
  registered_at: string
  last_seen?: string
  scenarios: string[]
  clock_offset_ms?: number
  clock_skewed?: boolean
  status?: EdgeNodeStatus
  revoked_at?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeNodeStatus".
 */
export interface EdgeNodeStatus {
  reported_at: string
  outbox_depth: number
  outbox_bytes: number
  dropped_crops: number
  parked: number
  delivery_blocked?: string
  agent_version?: string
  worker?: EdgeWorkerStatus
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeWorkerStatus".
 */
export interface EdgeWorkerStatus {
  connected: boolean
  last_message_at?: string
  frames: number
  dropped: number
  last_drop_reason?: string
  rules: number
  skipped_rules: number
  skipped?: string[]
  config_stale?: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeNodeEventsView".
 */
export interface EdgeNodeEventsView {
  node_id: string
  events: EdgeEventRecord[]
  current: EdgeCurrentState
  scanned: number
  truncated: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeRegisterRequest".
 */
export interface EdgeRegisterRequest {
  token: string
  name?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeRegisterResponse".
 */
export interface EdgeRegisterResponse {
  node_id: string
  secret: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeScenariosInput".
 */
export interface EdgeScenariosInput {
  scenarios: string[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeStatusReport".
 */
export interface EdgeStatusReport {
  outbox_depth: number
  outbox_bytes: number
  dropped_crops: number
  parked: number
  delivery_blocked?: string
  agent_version?: string
  worker?: EdgeWorkerStatus
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeTokenRequest".
 */
export interface EdgeTokenRequest {
  name?: string
  ttl_minutes?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EdgeTokenResponse".
 */
export interface EdgeTokenResponse {
  token: string
  expires_at: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EventsRetryRequest".
 */
export interface EventsRetryRequest {
  name: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EventsRetryResponse".
 */
export interface EventsRetryResponse {
  name: string
  requeued: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "EventsStatusResponse".
 */
export interface EventsStatusResponse {
  enabled: boolean
  webhooks: WebhookStatus[]
  mqtt?: MqttStatus[]
  opcua?: OpcUaStatus[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "WebhookStatus".
 */
export interface WebhookStatus {
  name: string
  pending: number
  dead: number
  oldest_pending_at?: string
  last_error?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "MqttStatus".
 */
export interface MqttStatus {
  name: string
  pending: number
  dead: number
  oldest_pending_at?: string
  last_error?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "OpcUaStatus".
 */
export interface OpcUaStatus {
  name: string
  pending: number
  dead: number
  oldest_pending_at?: string
  last_error?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "FlywheelPoint".
 */
export interface FlywheelPoint {
  labeled_through: number
  judged: number
  operative_agreement?: number
  labeled_defects: number
  operative_missed: number
  operative_defect_pass?: number
  memory_answered: number
  memory_answered_rate: number
  memory_agreement?: number
  memory_missed: number
  ml_checked: number
  ml_agreement?: number
  ml_missed: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "FlywheelReport".
 */
export interface FlywheelReport {
  scenario_id: string
  date: string
  days: number
  bucket_size: number
  memory_max_distance: number
  labeled: number
  points: FlywheelPoint[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "HealthResponse".
 */
export interface HealthResponse {
  status: string
  provider: string
  version?: string
  data_volume?: DataVolumeStatus
  simulated?: string[]
  judge_calls?: JudgeCallStatus[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "JudgeCallStatus".
 */
export interface JudgeCallStatus {
  role: string
  last_success_at?: string
  last_error_at?: string
  consecutive_failures: number
  last_duration_ms?: number
  reachable_at?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "InspectResponse".
 */
export interface InspectResponse {
  verdict: Verdict
  findings: string
  confidence: number
  timestamp: string
  image_id: string
  ml?: MlResult
  agreement?: boolean
  requires_review?: boolean
  posture?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "InspectResultV2".
 */
export interface InspectResultV2 {
  decision_id: string
  scenario_id: string
  timestamp: string
  class?: string
  alert?: string
  verdict?: Verdict
  settled_by?: SettledBy
  confidence?: number
  findings?: string
  requires_review?: boolean
  ml?: MlResult
  agreement?: boolean
  ml_hint?: MlResult
  posture?: string
  contested_by?: ContestedBy[]
  path?: PathStepV2[]
  count?: CountInfo
  detection_unavailable?: boolean
  reason?: string
  abstained?: boolean
  device_id?: string
  device_label?: string
  captured_at?: string
  origin?: string
  origin_ref?: string
  group_id?: string
  unlisted_anomaly?: string
  judged_at?: string
  vlm?: VlmOpinion
  unanswered?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "PathStepV2".
 */
export interface PathStepV2 {
  tier: string
  outcome: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "JudgeAnswer".
 */
export interface JudgeAnswer {
  tier: string
  kind: string
  outcome: string
  class?: string
  score?: number
  score_kind?: string
  detail?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "JudgeHeldRequest".
 */
export interface JudgeHeldRequest {
  scenario_id: string
  date: string
  image_id: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "JudgeLatencySummary".
 */
export interface JudgeLatencySummary {
  n: number
  p50_ms: number
  p95_ms: number
  max_ms: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "JudgeOutage".
 */
export interface JudgeOutage {
  role: string
  started_at: string
  last_failed_at: string
  failures: number
  reachable_at?: string
  ended_at?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "JudgeSources".
 */
export interface JudgeSources {
  image_id: string
  operative?: string
  judges: JudgeAnswer[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "JudgesStatusResponse".
 */
export interface JudgesStatusResponse {
  judges: JudgeStatus[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "JudgeStatus".
 */
export interface JudgeStatus {
  role: string
  provider: string
  enabled: boolean
  simulated: boolean
  endpoint?: string
  last_success_at?: string
  last_error_at?: string
  last_error?: string
  consecutive_failures: number
  last_duration_ms?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "JudgeTestResult".
 */
export interface JudgeTestResult {
  ok: boolean
  duration_ms: number
  error?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "LabelAudit".
 */
export interface LabelAudit {
  status: string
  at?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "LabelEvent".
 */
export interface LabelEvent {
  label: string
  by: string
  at: string
  mode: string
  stream?: string
  via?: string
  saw_prediction?: boolean
  exam?: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "LabelInput".
 */
export interface LabelInput {
  scenario_id: string
  date: string
  image_id: string
  label: string
  by?: null | string
  via?: null | string
  seen_label?: null | string
  saw_prediction?: null | boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "LabelSaved".
 */
export interface LabelSaved {
  exam: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "MemoryNeighborCurve".
 */
export interface MemoryNeighborCurve {
  max_distance: number
  rows: MemoryNeighborRow[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "MemoryNeighborRow".
 */
export interface MemoryNeighborRow {
  k: number
  configured: boolean
  counted: number
  answered: number
  answer_rate: number
  labeled_defects: number
  missed: number
  defect_pass_rate?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "MemoryRecommendation".
 */
export interface MemoryRecommendation {
  max_distance?: number
  answered: number
  labeled_defects: number
  missed: number
  defect_pass_upper_95?: number
  sufficient: boolean
  target_miss_rate: number
  defects_needed: number
  reason: string
  neighbor_curve?: MemoryNeighborCurve
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "MemoryReplayRow".
 */
export interface MemoryReplayRow {
  max_distance: number
  configured: boolean
  answered: number
  teacher_checked: number
  teacher_agreement: null | number
  labeled: number
  label_agreement: null | number
  missed: number
  miss_rate: null | number
  labeled_defects: number
  defect_pass_rate: null | number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "MemoryReport".
 */
export interface MemoryReport {
  scenario_id: string
  date: string
  enabled: boolean
  encoder?: string
  cases?: number
  built_at?: string
  replayed: number
  replay: MemoryReplayRow[]
  days?: number
  recommendation?: MemoryRecommendation
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "MetricsLatency".
 */
export interface MetricsLatency {
  vlm?: JudgeLatencySummary
  ml?: JudgeLatencySummary
  memory?: JudgeLatencySummary
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "MetricsSummary".
 */
export interface MetricsSummary {
  scenario_id: string
  date: string
  inspections: number
  ml_checked: number
  match_mismatches: number
  match_abstained: number
  contested: number
  dataset_inspections: number
  ml_degraded: number
  fail_closed: number
  fail_closed_recovered?: number
  abstained: number
  agreements: number
  reviews_required: number
  audited: number
  label_consistent: number
  label_conflicts_open: number
  audit_ng_ng: number
  audit_ng_ok: number
  audit_ok_ng: number
  audit_ok_ok: number
  oracle_evaluated: number
  oracle_conflicts: number
  oracle_pending: number
  labeled: number
  labeled_ng: number
  vlm_ng_hits: number
  labeled_ok: number
  labeled_undeclared?: number
  labeled_learning?: number
  vlm_false_alarms: number
  ml_ok_scored: number
  ml_false_alarms: number
  ml_ng_scored: number
  ml_ng_hits: number
  agreement_rate: null | number
  review_rate: null | number
  degrade_rate: null | number
  vlm_ng_recall: null | number
  ml_ng_recall: null | number
  vlm_false_alarm_rate: null | number
  ml_false_alarm_rate: null | number
  ml_ranked_ng?: number
  ml_ranked_ok?: number
  ml_auroc?: number
  ml_recall_at_far?: number
  fail_closed_rate: null | number
  abstain_rate?: number
  label_consistency_rate: null | number
  audit_positive_agreement: null | number
  audit_negative_agreement: null | number
  oracle_consistency_rate: null | number
  oracle_coverage_rate: null | number
  promotion_eligible?: boolean
  promotion_basis?: PromotionBasis
  promotion_checks?: PromotionCheck[]
  window_days?: number
  counting?: CountingMetrics
  latency?: MetricsLatency
  classification?: ClassificationMetrics
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "PromotionBasis".
 */
export interface PromotionBasis {
  model: string
  ng_scored: number
  ok_scored: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "PromotionCheck".
 */
export interface PromotionCheck {
  rule: string
  value?: number
  limit?: number
  met?: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelAutomationRules".
 */
export interface ModelAutomationRules {
  min_per_class: number
  rebuild_min_new_labels: number
  auto_retrain: boolean
  auto_swap: boolean
  check_minutes: number
  min_interval_hours: number
  duel_min_photos: number
  duel_margin: number
  watch_photos: number
  hold_after_rollbacks: number
  hold_window_days: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelDuel".
 */
export interface ModelDuel {
  candidate: string
  champion: string
  passed: boolean
  at: string
  photos: number
  candidate_wrong: number
  champion_wrong: number
  rules: DuelRule[]
  items: DuelItem[]
  skipped?: number
  learned?: number
  unknown_training_data?: string[]
  untaught?: number
  saw_prediction?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelDuelRef".
 */
export interface ModelDuelRef {
  candidate: string
  champion: string
  watch: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelDuelStatus".
 */
export interface ModelDuelStatus {
  state: string
  candidate?: string
  champion?: string
  photos?: number
  photos_needed: number
  missing_classes?: string[]
  last_attempt?: DuelAttempt
  duel?: ModelDuel
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelHistoryEvent".
 */
export interface ModelHistoryEvent {
  at: string
  kind: string
  auto: boolean
  by: string
  version?: string
  other?: string
  photos?: number
  version_wrong?: number
  other_wrong?: number
  note?: string
  run_id?: string
  export_id?: string
  start?: TrainingAutoStart
  minutes?: number
  proof?: ModelDuelRef
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "TrainingAutoStart".
 */
export interface TrainingAutoStart {
  why: string
  new_labels: number
  threshold: number
  classes?: string[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelHistoryResponse".
 */
export interface ModelHistoryResponse {
  events: ModelHistoryEvent[]
  rules: ModelAutomationRules
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelListResponse".
 */
export interface ModelListResponse {
  active_version: null | string
  previous_version: null | string
  acknowledged_unverified?: boolean
  versions: ModelVersionManifest[]
  roles?: {
    [k: string]: string
  }
  judgments?: {
    [k: string]: number
  }
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelVersionManifest".
 */
export interface ModelVersionManifest {
  version: string
  scenario_id: string
  model_name: string
  endpoint: null | string
  export_id: null | string
  metrics: null | {
    [k: string]: number
  }
  created_at: string
  created_by: string
  note: null | string
  experiment?: string
  classes?: string[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelPointerResponse".
 */
export interface ModelPointerResponse {
  active_version: null | string
  previous_version: null | string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelRegisteredResponse".
 */
export interface ModelRegisteredResponse {
  version: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelSwapEvent".
 */
export interface ModelSwapEvent {
  at: string
  kind: string
  auto: boolean
  by: string
  version?: string
  other?: string
  photos?: number
  version_wrong?: number
  other_wrong?: number
  note?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelSwapHold".
 */
export interface ModelSwapHold {
  at: string
  by: string
  auto: boolean
  note: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelSwapNote".
 */
export interface ModelSwapNote {
  note?: null | string
  by?: null | string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelSwapStatus".
 */
export interface ModelSwapStatus {
  mode: string
  winner?: ModelSwapWinner
  hold?: ModelSwapHold
  watch?: ModelWatch
  live?: ModelDuel
  events: ModelSwapEvent[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelSwapWinner".
 */
export interface ModelSwapWinner {
  version: string
  why_not?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ModelWatch".
 */
export interface ModelWatch {
  version: string
  previous: string
  since: string
  photos: number
  photos_target: number
  judged: number
  outcome?: string
  last_error?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ProblemDetails".
 */
export interface ProblemDetails {
  type?: string
  title?: string
  status?: number
  detail?: string
  instance?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "PromoteAuthorityInput".
 */
export interface PromoteAuthorityInput {
  stage: AuthorityStage
  by?: null | string
  reason?: null | string
  acknowledge_unverified?: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "QuestionAnswerInput".
 */
export interface QuestionAnswerInput {
  scenario_id: string
  question_id: string
  choice?: string
  abstain?: boolean
  rejected_predicted?: boolean
  by?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "QuestionAnswerResponse".
 */
export interface QuestionAnswerResponse {
  question_id: string
  recorded: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "QuestionReferInput".
 */
export interface QuestionReferInput {
  scenario_id: string
  date: string
  image_id: string
  by?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "QuestionReferResponse".
 */
export interface QuestionReferResponse {
  question_id: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "QuestionResponse".
 */
export interface QuestionResponse {
  question_id: string
  scenario_id: string
  date: string
  image_id: string
  form: string
  choices: string[]
  reason: string
  predicted_class?: string
  created_at: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ReferenceInfo".
 */
export interface ReferenceInfo {
  ref_id: string
  label: ReferenceLabel
  ng_label: null | string
  class?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "RegisterModelInput".
 */
export interface RegisterModelInput {
  model_name: string
  export_id?: null | string
  endpoint?: null | string
  metrics?: null | {
    [k: string]: number
  }
  note?: null | string
  experiment?: null | string
  by?: null | string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "RejudgeRequest".
 */
export interface RejudgeRequest {
  scenario_id: string
  date: string
  image_id: string
  tiers: string[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ReopenAuthorityInput".
 */
export interface ReopenAuthorityInput {
  note: string
  by?: null | string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ResultsClassCount".
 */
export interface ResultsClassCount {
  class: string
  total: number
  ng: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ResultsHour".
 */
export interface ResultsHour {
  start: string
  total: number
  ng: number
  held?: number
  missed?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ResultsSummary".
 */
export interface ResultsSummary {
  from: string
  to: string
  scenarios: ScenarioResultsSummary[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioResultsSummary".
 */
export interface ScenarioResultsSummary {
  scenario_id: string
  total: number
  ok: number
  ng: number
  abstained: number
  unjudged: number
  labeled: number
  corrected: number
  corrected_to_ng: number
  corrected_to_ok: number
  pending: number
  hours: ResultsHour[]
  classes: ResultsClassCount[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "RetentionKindSummary".
 */
export interface RetentionKindSummary {
  kind: string
  days: number
  files: number
  bytes: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "RetentionLoss".
 */
export interface RetentionLoss {
  results: number
  human_labels: number
  labels_not_exported: number
  open_questions: number
  decisions: number
  metric_rows: number
  rejudges: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "RetentionPurgeInput".
 */
export interface RetentionPurgeInput {
  from: string
  to: string
  kinds: string[]
  dry_run?: null | boolean
  plan_fingerprint?: null | string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "RetentionPurgeResponse".
 */
export interface RetentionPurgeResponse {
  scenario_id: string
  from: string
  to: string
  dry_run: boolean
  purged: boolean
  plan_fingerprint: string
  kinds: RetentionKindSummary[]
  lost: RetentionLoss
  covered_by_export?: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "Roi".
 */
export interface Roi {
  x?: number
  y?: number
  w?: number
  h?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "Scenario".
 */
export interface Scenario {
  scenario_id: string
  name: string
  criteria: string
  roi: Roi
  motion_threshold: number
  still_frames: number
  min_sharpness: number
  max_image_dimension: number
  reference_cap: number
  ng_labels: {
    [k: string]: string
  }
  allow_cloud_egress: boolean
  type?: string
  trigger?: string
  classes?: ScenarioClass[]
  judges?: ScenarioJudge[]
  trust?: ScenarioTrust
  patch_encoder?: string
  memory_max_distance?: number
  expected_count?: number
  count_tolerance?: number
  expected_by_class?: {
    [k: string]: number
  }
  extra_policy?: string
  min_confidence?: number
  count_classes?: string[]
  sources?: ScenarioSource[]
  rules?: ScenarioRule[]
  outputs?: ScenarioOutput[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioJudge".
 */
export interface ScenarioJudge {
  tier: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioTrust".
 */
export interface ScenarioTrust {
  slice_key?: string
  targets?: ScenarioTargets
  training?: ScenarioTraining
  auto_release?: boolean
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioTargets".
 */
export interface ScenarioTargets {
  agreement?: number
  max_miss_rate?: number
  sample_size?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioTraining".
 */
export interface ScenarioTraining {
  min_per_class?: number
  ok_ratio_cap?: number
  rebuild_min_new_labels?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioInput".
 */
export interface ScenarioInput {
  scenario_id?: string
  name: string
  criteria?: string
  roi?: Roi
  motion_threshold?: number
  still_frames?: number
  min_sharpness?: number
  max_image_dimension?: number
  reference_cap?: number
  ng_labels?: {
    [k: string]: string
  }
  allow_cloud_egress?: boolean
  type?: null | string
  trigger?: null | string
  classes?: null | ScenarioClass[]
  judges?: null | ScenarioJudge[]
  trust?: null | ScenarioTrust
  patch_encoder?: null | string
  memory_max_distance?: null | number
  expected_count?: null | number
  count_tolerance?: null | number
  expected_by_class?: null | {
    [k: string]: number
  }
  extra_policy?: null | string
  min_confidence?: null | number
  count_classes?: null | string[]
  sources?: null | ScenarioSource[]
  rules?: null | ScenarioRule[]
  outputs?: null | ScenarioOutput[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioRecords".
 */
export interface ScenarioRecords {
  records: number
  first_date?: string
  last_date?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "ScenarioTypeInfo".
 */
export interface ScenarioTypeInfo {
  type: string
  takes_photos: boolean
  trainable: boolean
  not_trainable_because?: string
  ml_can_judge: boolean
  tiers: string[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "SolverTrustDevice".
 */
export interface SolverTrustDevice {
  device: string
  planted: number
  correct: number
  wrong: number
  unsure: number
  open: number
  accuracy?: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "SolverTrustResponse".
 */
export interface SolverTrustResponse {
  scenario_id: string
  planted: number
  correct: number
  wrong: number
  unsure: number
  open: number
  min_answers_for_rate: number
  accuracy?: number
  devices: SolverTrustDevice[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "StartTrainingInput".
 */
export interface StartTrainingInput {
  export_id?: null | string
  by?: null | string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "StoredLabel".
 */
export interface StoredLabel {
  image_id: string
  label?: string
  timestamp: string
  history?: LabelEvent[]
  audit?: LabelAudit
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "StoredResult".
 */
export interface StoredResult {
  scenario_id: string
  image_id: string
  verdict: Verdict
  findings: string
  confidence: number
  timestamp: string
  image_file: string
  device_id: string
  device_label: string
  ml?: MlResult
  agreement?: boolean
  requires_review?: boolean
  posture?: string
  expected_part?: string
  observed_code?: string
  captured_at?: string
  origin?: string
  origin_ref?: string
  group_id?: string
  class?: string
  alert?: string
  count?: CountInfo
  abstained?: boolean
  unjudged?: string
  judged_at?: string
  unlisted_anomaly?: string
  vlm?: VlmOpinion
  unanswered?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "StrictnessLine".
 */
export interface StrictnessLine {
  threshold: number
  missed: number
  passed: number
  miss_upper_95?: number
  state: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "StrictnessReport".
 */
export interface StrictnessReport {
  scenario_id: string
  date: string
  window_days: number
  miss_limit: number
  model?: string
  defects: number
  normals: number
  defects_needed: number
  lines: StrictnessLine[]
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "TabletReport".
 */
export interface TabletReport {
  device_id: string
  device_label?: null | string
  waiting: number
  oldest_captured_at?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "TabletState".
 */
export interface TabletState {
  device_id: string
  device_label?: string
  waiting: number
  oldest_captured_at?: string
  reported_at: string
  seconds_since: number
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "TrainingAutoAttempt".
 */
export interface TrainingAutoAttempt {
  at: string
  outcome: string
  run_id?: string
  detail?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "TrainingAutoStatus".
 */
export interface TrainingAutoStatus {
  enabled: boolean
  start: boolean
  why: string
  new_labels?: number
  threshold: number
  min_interval_hours: number
  next_eligible_at?: string
  check_minutes: number
  last_attempt?: TrainingAutoAttempt
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "TrainingListResponse".
 */
export interface TrainingListResponse {
  enabled: boolean
  provider: string
  runs: TrainingRun[]
  checked_at: null | string
  auto?: TrainingAutoStatus
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "TrainingRun".
 */
export interface TrainingRun {
  run_id: string
  scenario_id: string
  state: string
  export_id: string
  model_name: string
  job_id: null | string
  experiment?: string
  metrics?: {
    [k: string]: number
  }
  message?: string
  registered_version?: string
  data_upload?: string
  learner_seen_at?: string
  abandoned_by?: string
  cancel_requested_at?: string
  cancelled_by?: string
  started_by: string
  auto?: TrainingAutoStart
  started_at: string
  updated_at: string
  completed_at?: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "TrainingReadinessResponse".
 */
export interface TrainingReadinessResponse {
  scenario_id: string
  classes: TrainingClassCountDto[]
  min_per_class: number
  build_ready?: boolean
  opening?: TrainingClassCountDto
  active_version?: string
  new_labels_since_model?: number
  rebuild_min_new_labels: number
  dropped_undeclared?: number
  rebuild_suggested?: boolean
  selection?: DatasetSelection
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "UnjudgedCapture".
 */
export interface UnjudgedCapture {
  scenario_id: string
  date: string
  image_id: string
  reason: string
  taken_at: string
}
/**
 * This interface was referenced by `Contract`'s JSON-Schema
 * via the `definition` "UnjudgedCaptures".
 */
export interface UnjudgedCaptures {
  total: number
  items: UnjudgedCapture[]
}
