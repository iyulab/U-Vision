import { operativeLabel } from './labels'
import type { StoredLabel, StoredResult } from './types'

/**
 * 검토 상태 — 신뢰성 플라이휠 ④-A HITL 검토 큐.
 *
 * ③ 2중체크가 `requires_review` 로 불일치/저신뢰를 표면화하면, 사람이 라벨(라벨 사이드카)을
 * 달아 해소한다. 검토 행위 = 라벨링이므로 별도 "검토 완료" 저장 없이 라벨 유무로 큐가 닫힌다.
 *
 * - `auto`: ③가 검토 불요(일치+충분신뢰) 판정 또는 ML 비활성(`requires_review` 부재) → 자동확정.
 * - `pending`: ③가 검토 필요(`requires_review=true`) 판정 + 아직 사람 라벨 없음 → 검토 대기.
 * - `reviewed`: 검토 필요였으나 사람이 라벨을 달아 해소 → 검토 완료.
 */
export type ReviewState = 'auto' | 'pending' | 'reviewed'

export function reviewStateOf(result: StoredResult, label: StoredLabel | undefined): ReviewState {
  if (result.requires_review !== true) return 'auto'
  return operativeLabel(label) !== undefined ? 'reviewed' : 'pending'
}

/**
 * 왜 사람을 기다리는가 — 레코드에 남은 것만으로 말한다. 전용 모델이 일치했는데도 멈춘 판정은 확신이 낮아서인지 다른 판정원과 맞서서인지
 * 레코드가 가르지 않으므로 이유를 지어내지 않고 «확인 필요» 로 둔다.
 */
export function reviewReasonOf(r: Pick<StoredResult, 'abstained' | 'unjudged' | 'count' | 'agreement' | 'ml' | 'posture' | 'unlisted_anomaly'>): string {
  if (r.unjudged !== undefined) return '판정 못함'
  if (r.abstained) return '기권'
  if (r.count?.uncertain) return '개수 흔들림'
  if (r.agreement === false) return '불일치'
  if (r.unlisted_anomaly && r.posture !== 'review_block') return '기준에 없는 이상'
  if (r.ml == null) return '충돌' // 전용 모델 없이 멈추는 나머지 하나 — 놓치면 안 되는 답을 위 판정원이 뒤집었다
  return r.posture === 'review_block' ? '확인 필요' : '확신 낮음'
}

/** 대기 사유별 건수(많은 것 먼저) — 칩 옆 한 줄. */
export function pendingReasons(results: StoredResult[], labels: Map<string, StoredLabel>): [string, number][] {
  const counts = new Map<string, number>()
  for (const r of results) {
    if (reviewStateOf(r, labels.get(r.image_id)) !== 'pending') continue
    const why = reviewReasonOf(r)
    counts.set(why, (counts.get(why) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1])
}

/** 검토 칸 · 거르기를 보일 날인가 — 전용 모델이 답했거나, 없어도 사람을 기다리는 판정이 있었다(기권 · 판정 못함 · 충돌 · 개수 흔들림). */
export function hasReviewQueue(results: StoredResult[]): boolean {
  return results.some((r) => r.ml != null || r.requires_review === true)
}

/** 검토 대기(미해소) 건수 — 큐 배지·필터용. */
export function pendingReviewCount(
  results: StoredResult[],
  labels: Map<string, StoredLabel>,
): number {
  return results.filter((r) => reviewStateOf(r, labels.get(r.image_id)) === 'pending').length
}
