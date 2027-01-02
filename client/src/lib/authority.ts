import type { AutoReleaseStatus } from './types'

/** 권한 이양 단계(A1) — 서버 AuthorityStage 미러. 서수: shadow<advisory<co_primary<ml_primary. */
export type AuthorityStage = 'shadow' | 'advisory' | 'co_primary' | 'ml_primary'

export const AUTHORITY_STAGES: AuthorityStage[] = ['shadow', 'advisory', 'co_primary', 'ml_primary']

const LABEL: Record<AuthorityStage, string> = {
  shadow: '그림자(기록만)',
  advisory: '의견(기본)',
  co_primary: '동등 — 불일치 시 차단',
  ml_primary: 'ML 주판정',
}

/** `neverStops` — 놓치면 안 되는 분류가 없는 선별은 갈려도 라인을 세우지 않는다. */
export function stageLabel(stage: AuthorityStage, neverStops = false): string {
  return neverStops && stage === 'co_primary' ? '동등 — 불일치 시 검토 목록' : LABEL[stage]
}

const HINT: Record<AuthorityStage, string> = {
  shadow: '판정은 VLM 이 합니다. 전용 모델의 답은 기록에만 남고 작업 화면에는 나오지 않습니다.',
  advisory: '판정은 VLM 이 합니다. 전용 모델의 답이 다르거나 확신이 서버에 정한 하한(기본은 없음)보다 낮으면 «검토 대기» 로 표시하고, 라인은 계속 갑니다.',
  co_primary: '판정은 VLM 이 합니다. 전용 모델의 답이 다르거나 확신이 서버에 정한 하한(기본은 없음)보다 낮으면 사람이 확인할 때까지 촬영을 멈춥니다.',
  ml_primary: '판정을 전용 모델이 합니다. VLM 의 답이 다르거나 확신이 서버에 정한 하한(기본은 없음)보다 낮으면 멈추고 사람에게 묻습니다. 전용 모델이 답하지 못하면 판정하지 않습니다.',
}

/** 단계가 라인에서 실제로 하는 일 한 줄 — 서버 `AuthorityLadder` 의 규칙을 말로 옮긴 것이다. */
export function stageHint(stage: AuthorityStage, neverStops = false): string {
  return (neverStops && GOES_ON_HINT[stage]) || HINT[stage]
}

const GOES_ON_HINT: Partial<Record<AuthorityStage, string>> = {
  co_primary: '판정은 VLM 이 합니다. 전용 모델의 답이 다르거나 확신이 서버에 정한 하한(기본은 없음)보다 낮으면 «검토 대기» 로 표시하고, 라인은 계속 갑니다.',
  ml_primary: '판정을 전용 모델이 합니다. VLM 의 답이 다르거나 확신이 서버에 정한 하한(기본은 없음)보다 낮으면 «검토 대기» 로 표시하고, 라인은 계속 갑니다. 전용 모델이 답하지 못하면 판정하지 않습니다.',
}

/** 스스로 올리고 내리기의 지금 한 줄(서버 `auto_release`). 모르는 상태는 지어내지 않고 그대로 보인다. */
export function autoReleaseText(s: AutoReleaseStatus): { text: string; tone: 'calm' | 'go' | 'warn' } {
  switch (s.state) {
    case 'off':
      return { text: '꺼짐 — 단계는 사람이 올립니다.', tone: 'calm' }
    case 'must_catch':
      return { text: '놓치면 안 되는 분류가 있어 켤 수 없습니다 — 단계는 사람이 올립니다.', tone: 'calm' }
    case 'no_ml':
      return { text: '켜짐 — 답할 전용 모델이 없어 쉬고 있습니다.', tone: 'warn' }
    case 'hidden':
      return { text: '켜짐 — 그림자 단계에서는 올리지 않습니다. 먼저 사람이 의견 단계로 올려 주세요.', tone: 'warn' }
    case 'held':
      return { text: '멈춤 — 90일 안에 두 번 내려갔습니다. 사람이 다시 열 때까지 올리지 않습니다.', tone: 'warn' }
    case 'person':
      return { text: '기다림 — 사람이 내린 단계라 스스로 올리지 않습니다.', tone: 'warn' }
    case 'top':
      return { text: '켜짐 — 맨 위 단계입니다. VLM 이 분명히 더 맞히면 한 단계 내립니다.', tone: 'go' }
    case 'collecting':
      return { text: '켜짐 — 시험 사진으로 견주는 중입니다.', tone: 'go' }
    default:
      return { text: s.state, tone: 'calm' }
  }
}

/** 시험지가 얼마나 찼나 — 켜져 있을 때만. */
export function autoReleaseProgress(s: AutoReleaseStatus): string | null {
  if (s.objects === undefined || s.next_look === undefined) return null
  const saw = s.saw_prediction ? ` · 예측을 보고 답한 것 ${s.saw_prediction}` : ''
  return `시험 사진 물건 ${s.objects}개 (다음 견줌 ${s.next_look}개) · 전용 모델이 더 맞힘 ${s.ml_better ?? 0} / VLM 이 더 맞힘 ${s.vlm_better ?? 0}${saw}`
}

/** 이력이 싣는 단계 원문을 이름으로 — 모르는 값은 그대로 보인다. */
export function stageName(stage: string): string {
  return (LABEL as Record<string, string>)[stage] ?? stage
}

/** 누가 바꿨나 — 사람이면 바꾼 태블릿의 이름(이름이 없으면 «관리자»), 스스로 바뀐 것은 엔진. */
export function changedByText(h: { mode: string; by?: string }): string {
  if (h.mode.endsWith('-auto')) return '엔진'
  return !h.by || h.by === 'console' ? '관리자' : h.by
}

/** 단계가 어떻게 바뀌었나(서버 어휘). */
export function transitionText(mode: string): string {
  switch (mode) {
    case 'promote':
      return '사람이 올림'
    case 'promote-auto':
      return '스스로 올림'
    case 'reopen':
      return '사람이 스스로 올리기를 다시 엶'
    case 'demote-manual':
      return '사람이 내림'
    case 'demote-auto':
      return '자동으로 내림'
    default:
      return mode
  }
}

/** 한 단계 위(격상 대상). 최상위면 null. */
export function nextStageUp(stage: AuthorityStage): AuthorityStage | null {
  const i = AUTHORITY_STAGES.indexOf(stage)
  return i < 0 || i >= AUTHORITY_STAGES.length - 1 ? null : AUTHORITY_STAGES[i + 1]
}

/**
 * 권한 근거의 기준 한 줄 — 서버가 `GET /authority` 의 `evidence` 로 준 설치 설정값을 그대로 옮긴다(화면이 숫자를 따로 적지 않는다).
 * 격상 신호와 자동 격하가 같은 창 · 같은 바닥을 읽는다(자동 격하는 그 창에서 마지막 격상 뒤의 판정만).
 * 놓치면 안 되는 분류가 없는 선별(`noDefectClass`)에는 채울 수 없는 불량 기준을 적지 않는다.
 */
export function criteriaLine(c: {
  window_days: number
  min_window: number
  min_ng_samples: number
  min_ok_samples: number
  recall_floor: number
  false_alarm_ceiling: number
  agreement_floor: number
}, noDefectClass = false): string {
  if (noDefectClass)
    return (
      `기준(설치 설정) — 최근 ${c.window_days}일 창 · 판정 ≥ ${c.min_window}건 · 일치율 ≥ ${c.agreement_floor}. ` +
      `자동 격하는 같은 창에서 마지막 격상 뒤의 판정만 읽어, 사람 라벨이 붙은 물건에서 VLM 이 분명히 더 맞히면 한 단계 내립니다.`
    )
  return (
    `기준(설치 설정) — 최근 ${c.window_days}일 창 · 판정 ≥ ${c.min_window}건 · 라벨된 불량 ≥ ${c.min_ng_samples}건 · 정상 ≥ ${c.min_ok_samples}건 · ` +
    `재현율 ≥ ${c.recall_floor} · 정상 오경보 ≤ ${c.false_alarm_ceiling} · 일치율 ≥ ${c.agreement_floor}. ` +
    `자동 격하도 같은 창에서 마지막 격상 뒤의 판정만 읽어, ML 불량 재현율이 VLM 이나 ${c.recall_floor} 보다 낮으면 한 단계 내립니다(그날 라벨이 없어도 — 격상 앞의 근거로는 되돌리지 않습니다).`
  )
}

/**
 * 이 격상에 명시 확인이 필요한가 — 서버(`AuthorityPromotionGuard`)와 같은 규칙의 미러다. 판정은 서버가 하고(근거를 직접 다시 읽는다),
 * 여기서는 «물어볼지» 만 미리 안다: ML 이 판정 권한을 받는 단계(co_primary 이상)로 올리는데 신호가 «적격» 이 아니거나, 한 단계를 건너뛴다.
 * 신호를 아직 못 읽었으면(null) «적격» 이 아니다.
 */
export function needsAcknowledgement(
  current: AuthorityStage,
  target: AuthorityStage,
  signal: 'eligible' | 'unmet' | 'insufficient' | null,
): boolean {
  const skips = AUTHORITY_STAGES.indexOf(target) - AUTHORITY_STAGES.indexOf(current) > 1
  return skips || (givesMlAuthority(target) && signal !== 'eligible')
}

/** 이 단계에서 ML 이 판정 권한을 받는가(co_primary 이상) — 서버 `AuthorityPromotionGuard.GivesMlAuthority` 와 같다. */
export function givesMlAuthority(stage: AuthorityStage): boolean {
  return AUTHORITY_STAGES.indexOf(stage) >= AUTHORITY_STAGES.indexOf('co_primary')
}

const BASIS_LABEL: Record<string, string> = {
  skipped_stage: '단계를 건너뜀',
  signal_unmet: '격상 신호 «적격 아님»',
  signal_insufficient: '격상 신호 표본 부족',
}

/**
 * 격상 이력 한 줄의 «근거 없이 올림» 표지 — 서버가 확인을 요구했고 사람이 확인한 격상에만 있다(`acknowledged_unverified`). 근거가 있었던
 * 격상 · 격하 · 이 필드가 생기기 전의 옛 이력은 null. 모르는 사유 표지는 지어내지 않고 그대로 보인다.
 */
export function unverifiedMark(h: { acknowledged_unverified?: boolean; unverified_basis?: string[] }): string | null {
  if (!h.acknowledged_unverified) return null
  const why = (h.unverified_basis ?? []).map((b) => BASIS_LABEL[b] ?? b)
  return why.length > 0 ? `근거 없이 올림 — ${why.join(' · ')}` : '근거 없이 올림'
}

export type EvidenceMetrics = {
  labeled_ng?: number
  labeled_ok?: number
  ml_ng_scored?: number
  ml_ng_hits?: number
  ml_ok_scored?: number
  ml_false_alarms?: number
  ml_ng_recall?: number | null
  ml_false_alarm_rate?: number | null
  /** 정상 오경보를 상한으로 묶었을 때의 재현율 — 격상 신호의 재현율 항. 점수가 붙은 건이 없으면 생략. */
  ml_recall_at_far?: number | null
  ml_auroc?: number | null
  ml_ranked_ng?: number | null
  ml_ranked_ok?: number | null
  promotion_eligible?: boolean | null
  /** 신호의 기준마다 지금 값 · 설정값 · 충족 — 옛 서버 · ML 을 물은 판정이 없는 창에는 없다. */
  promotion_checks?: PromotionCheck[] | null
  /** 신호가 읽은 ML 모델 판과 그 판의 사람 라벨 표본 — 행이 모델 신원을 싣지 않으면 생략. */
  promotion_basis?: { model: string; ng_scored: number; ok_scored: number } | null
  classification?: { ml_vs_vlm?: { compared: number; ml_better: number; vlm_better: number } } | null
}

/**
 * 놓치면 안 되는 클래스가 없는 선별인가 — 서버가 불량으로 재는 기준을 목록에서 뺀 응답이다. 격상 신호가 영영 서지 않으므로 «표본 부족» 이라
 * 말하면 라벨을 더 모으면 될 것처럼 읽힌다.
 */
export const hasNoDefectClass = (m: EvidenceMetrics | null | undefined) =>
  (m?.promotion_checks?.length ?? 0) > 0 && !m!.promotion_checks!.some((c) => c.rule === 'defect_samples')

export type EvidenceSummary = {
  /** 격상 신호의 뜻 — 점추정이라 확정이 아니다. */
  signal: 'eligible' | 'unmet' | 'insufficient'
  /** 신호가 읽은 모델 판의 표본 — 서버가 준 것만(없으면 null). 모델을 다시 지으면 새 판이 표본을 채울 때까지 신호가 비는 이유다. */
  basis: { model: string; ngScored: number; okScored: number } | null
  rows: { label: string; value: string }[]
}

export type PromotionCheck = { rule: string; value?: number; limit?: number; met?: boolean }

const CHECK_NAME: Record<string, string> = {
  judged: '전용 모델이 답한 판정',
  defect_samples: '불량 표본 (사람 라벨 + 모델 점수)',
  ok_samples: '정상 표본 (사람 라벨 + 모델 점수)',
  recall: '불량을 잡았을 비율 (점수 순서로만 · 오경보를 상한으로 묶었을 때)',
  recall_confident: '그 비율을 표본이 받치는가 (95 % 신뢰 하한 · 같은 물건의 사진은 하나로 셈)',
  recall_vs_vlm: '그 비율이 VLM 보다 못하지 않은가',
  recall_answered: '모델이 실제로 낸 답이 잡은 불량 (맡기면 이 답이 판정이 된다)',
  recall_answered_vs_vlm: '실제로 낸 답이 VLM 보다 못하지 않은가 (잡은 불량)',
  false_alarm: '정상을 불량으로 부른 비율',
  agreement: 'VLM 과의 일치율',
}
const SAMPLE_CHECKS = ['judged', 'defect_samples', 'ok_samples']

/** 기준 한 줄 — 서버의 값과 판정을 그대로 옮긴다. 표본 미달은 «부족», 잴 수 없으면 «아직 모름»(미달과 가른다). */
export function checkRow(c: PromotionCheck): { name: string; limit: string; now: string; state: 'met' | 'missed' | 'short' | 'unknown' } {
  const sample = SAMPLE_CHECKS.includes(c.rule)
  const show = (v: number | undefined) => (v === undefined ? '—' : sample ? `${v.toLocaleString()}건` : pct(v))
  return {
    name: CHECK_NAME[c.rule] ?? c.rule,
    limit: c.limit === undefined ? '—' : `${c.rule === 'false_alarm' ? '≤' : '≥'} ${show(c.limit)}`,
    now: show(c.value),
    state: c.met === undefined ? 'unknown' : c.met ? 'met' : sample || c.rule === 'recall_confident' ? 'short' : 'missed',
  }
}

const pct = (r: number | null | undefined) => (r == null ? '—' : `${(r * 100).toFixed(1)} %`)
const frac = (a: number | undefined, b: number | undefined) => (b ? `${a ?? 0}/${b}` : '0건')

/** 서버 집계(창)를 격상 확인 화면의 읽기 전용 근거 줄로 바꾼다 — 값을 지어내지 않고 서버가 준 것만 옮긴다. */
export function evidenceSummary(m: EvidenceMetrics): EvidenceSummary {
  const b = m.promotion_basis ?? null
  const duel = m.classification?.ml_vs_vlm
  const versus = duel
    ? [{ label: '사람 라벨과 견줌 (물건 수 · 전용 모델이 더 맞힘 / VLM 이 더 맞힘)', value: `${duel.compared} · ${duel.ml_better} / ${duel.vlm_better}` }]
    : []
  if (hasNoDefectClass(m))
    return { signal: 'insufficient', basis: null, rows: versus.length ? versus : [{ label: '사람 라벨과 견줌', value: '아직 없음' }] }
  return {
    signal: m.promotion_eligible === true ? 'eligible' : m.promotion_eligible === false ? 'unmet' : 'insufficient',
    basis: b ? { model: b.model, ngScored: b.ng_scored, okScored: b.ok_scored } : null,
    rows: [
      ...versus,
      { label: '사람 라벨 불량 / 정상', value: `${m.labeled_ng ?? 0} / ${m.labeled_ok ?? 0}` },
      { label: '모델이 실제로 낸 답으로 잡은 불량 (재현율 — 판정을 맡기면 이만큼 잡는다)', value: `${frac(m.ml_ng_hits, m.ml_ng_scored)} (${pct(m.ml_ng_recall)})` },
      { label: 'ML 이 점수 매긴 정상 중 불량으로 부름 (오경보율)', value: `${frac(m.ml_false_alarms, m.ml_ok_scored)} (${pct(m.ml_false_alarm_rate)})` },
      // 신호의 재현율 항은 위 한 작동점(적중)이 아니라 이 값이다 — 같은 모델도 작동점은 문턱 하나로 크게 갈린다.
      { label: '정상 오경보를 상한으로 묶었을 때 잡았을 불량 (신호의 재현율 항 — 기준을 다시 맞춘 값이라 실제 답과 다를 수 있다)', value: `${pct(m.ml_recall_at_far)} · 점수 표본 불량 ${m.ml_ranked_ng ?? 0} / 정상 ${m.ml_ranked_ok ?? 0}` },
      { label: '순위 품질 (AUROC — 불량 점수가 정상보다 높을 확률)', value: m.ml_auroc == null ? '—' : m.ml_auroc.toFixed(3) },
      // 신호의 ML 쪽 항은 창 전체가 아니라 가장 최근에 답한 모델 판의 표본만 읽는다 — 위 줄들(창 전체)과 다른 표본이다.
      ...(b ? [{ label: '신호가 읽는 모델 판 (이 판의 표본만 잰다)', value: `${b.model.slice(0, 12)} · 불량 ${b.ng_scored} / 정상 ${b.ok_scored}` }] : []),
    ],
  }
}
