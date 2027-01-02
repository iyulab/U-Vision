import { isConflicted } from './audit'
import { agreementOf, decidedClassOf, operativeLabel, sameClass, undecidedText } from './labels'
import type { StoredLabel, StoredResult } from './types'

/** 이력을 거르는 조건 — 빈 값은 «모두». `verdict` 는 `held` · `unjudged` · `corrected` · `ml_wrong` · `disputed`, 아니면 판정 값(다중 분류면 클래스 id). */
export interface ResultFilter {
  verdict: string
  /** 현지 시각의 시(0~23). */
  hour: number | null
  device: string
}

export const NO_FILTER: ResultFilter = { verdict: '', hour: null, device: '' }

export const isFiltered = (f: ResultFilter) => f.verdict !== '' || f.hour !== null || f.device !== ''

/** 찍은 시각 — 늦게 보낸 캡처는 기록한 시각과 다르다. 옛 기록은 기록한 시각뿐이다. */
export const takenAt = (r: Pick<StoredResult, 'captured_at' | 'timestamp'>): Date => new Date(r.captured_at ?? r.timestamp)

const correctedOf = (r: StoredResult, labels: Map<string, StoredLabel>) =>
  undecidedText(r) === undefined && agreementOf(decidedClassOf(r), operativeLabel(labels.get(r.image_id))) === 'mismatch'

/** 전용 모델의 답이 사람의 답과 다르다 — 그 모델이 판정했는지와 무관하다. 답하지 않은 것은 틀린 것이 아니다. */
const mlWrong = (r: StoredResult, labels: Map<string, StoredLabel>) => {
  const human = operativeLabel(labels.get(r.image_id))
  return r.ml !== undefined && human !== undefined && !sameClass(r.ml.label, human)
}

const matchesVerdict = (r: StoredResult, verdict: string, labels: Map<string, StoredLabel>, byClass: boolean) => {
  if (verdict === '') return true
  if (verdict === 'held') return r.abstained === true
  if (verdict === 'unjudged') return r.unjudged !== undefined
  if (verdict === 'corrected') return correctedOf(r, labels)
  if (verdict === 'ml_wrong') return mlWrong(r, labels)
  if (verdict === 'disputed') return isConflicted(labels.get(r.image_id))
  return undecidedText(r) === undefined && (byClass ? (r.class ?? r.verdict) : r.verdict) === verdict
}

export function filterResults(
  results: StoredResult[],
  labels: Map<string, StoredLabel>,
  f: ResultFilter,
  /** 다중 분류 — 판정이 OK/NG 가 아니라 클래스다. */
  byClass: boolean,
): StoredResult[] {
  return results.filter(
    (r) =>
      matchesVerdict(r, f.verdict, labels, byClass) &&
      (f.hour === null || takenAt(r).getHours() === f.hour) &&
      (f.device === '' || deviceOf(r) === f.device),
  )
}

/** 판정 고르기의 값과 건수 — 한 건도 없는 값은 뺀다. 이분 판정은 NG 먼저, 다중 분류는 많은 것부터. */
export function verdictChoices(
  results: StoredResult[],
  labels: Map<string, StoredLabel>,
  byClass: boolean,
): { value: string; count: number }[] {
  const values = byClass ? [...new Set(results.filter((r) => undecidedText(r) === undefined).map((r) => r.class ?? r.verdict))] : ['NG', 'OK']
  const count = (value: string) => ({ value, count: results.filter((r) => matchesVerdict(r, value, labels, byClass)).length })
  const verdicts = values.map(count)
  if (byClass) verdicts.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
  return [...verdicts, count('held'), count('unjudged'), count('corrected'), count('ml_wrong'), count('disputed')].filter((c) => c.count > 0)
}

/** 태블릿을 부르는 말 — 이름을 적지 않은 태블릿은 끝 네 자리로 가른다(긴 식별자는 사람이 읽을 수 없다). */
export const deviceText = (device: string) =>
  device === '' ? '—' : /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(device) ? `이름 없는 태블릿 ${device.slice(-4)}` : device

export const deviceOf = (r: StoredResult) => r.device_label || r.device_id || ''

/** 그날 나온 시(현지)와 태블릿 — 하나뿐이면 고를 것이 없다. */
export const hoursOf = (results: StoredResult[]) => [...new Set(results.map((r) => takenAt(r).getHours()))].sort((a, b) => a - b)
export const devicesOf = (results: StoredResult[]) => [...new Set(results.map(deviceOf).filter((d) => d !== ''))].sort()
