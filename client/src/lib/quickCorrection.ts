import { sameClass } from './labels'
import type { InspectResult } from './types'

/**
 * 즉시 보정에서 고를 수 있는 라벨 — 시나리오가 받는 라벨 가운데 판정과 다른 것. 판정의 클래스는 결과 v2 의 `class_label` 이
 * 라벨이면 그것(다중 분류 · 불량 유형), 아니면 OK/NG 보기(`verdict`)다. 불량 유형을 나누는 검사를 v1 으로 판정해 유형을 모르면
 * NG 만으로는 어느 유형인지 알 수 없어 OK 만 빼지 않는다 — 같은 유형을 고르면 판정을 확인한 라벨이 될 뿐이다.
 */
export function correctionChoices(
  result: Pick<InspectResult, 'verdict' | 'class_label' | 'abstained'>,
  labels: string[],
): string[] {
  // 기권은 판정이 없다 — 어느 라벨도 «판정과 같은 것» 이 아니라 모두 고를 수 있다(NG 보기를 고르면 사람이 NG 로 정한 것이다).
  if (result.abstained) return labels
  const byClass = result.class_label !== undefined ? labels.find((l) => sameClass(l, result.class_label!)) : undefined
  const decided = byClass ?? labels.find((l) => sameClass(l, result.verdict))
  return decided === undefined ? labels : labels.filter((l) => !sameClass(l, decided))
}

/** 판정 레코드의 날짜 폴더 — 서버가 받은 시각(`timestamp`, UTC)의 날짜(`StoragePaths.DateBucketOf` 와 같은 규칙). */
export function recordDateOf(timestamp: string): string {
  return new Date(timestamp).toISOString().slice(0, 10)
}
