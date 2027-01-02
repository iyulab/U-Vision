import { isConflicted } from '../lib/audit'
import type { StoredLabel } from '../lib/types'

/** 갈린 라벨을 푸는 법 — 표의 배지와 상세가 같은 말을 쓴다. */
export const DISPUTED_HELP = '감사에서 답이 갈린 사진입니다. 맞는 답을 누르면 정해지고, 정할 때까지 학습에 쓰지 않습니다.'

/** 결과표 충돌 배지 문구(C1) — 미해소 충돌만. 라벨을 다시 달면 서버가 resolved 로 닫는다. */
export function conflictBadgeLabel(label: StoredLabel | undefined): string | null {
  return isConflicted(label) ? '⚠ 라벨 갈림' : null
}
