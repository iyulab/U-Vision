/**
 * `from` 자리의 제품이 지금 자리(`now`)에서 몇 개 앞인가. 멈춤마다 자리 번호가 오르지만 빈 자리에서도 멈추므로, 그 사이에서는 제품이
 * 보인 자리(`seen`)만 센다 — 빈 자리를 제품으로 세면 작업자가 라인에서 엉뚱한 제품을 집는다. 손만 드나들어 앞자리의 제품이 그대로인
 * 자리(`joined`)는 앞자리와 한 제품이다. 0 이면 지금 앞에 있는 그 제품이다.
 */
export function itemsAgo(from: number, now: number, seen: readonly number[], joined: readonly number[] = []): number {
  const [first, last] = [itemOf(from, joined), itemOf(now, joined)]
  if (first >= last) return 0
  return 1 + new Set(seen.map((s) => itemOf(s, joined)).filter((s) => s > first && s < last)).size
}

/** 그 자리의 제품이 처음 멈춘 자리. */
export function itemOf(stage: number, joined: readonly number[]): number {
  let first = stage
  while (joined.includes(first)) first -= 1
  return first
}

/** 이미 지나간 품목을 라인에서 찾는 말 — 카메라 앞에 멈췄던 순서로 센다. 0 이면 아직 앞에 있는 그 제품이다. */
export function agoText(ago: number): string {
  if (ago <= 0) return '지금 제품'
  return ago === 1 ? '바로 앞 제품' : `${ago}개 앞 제품`
}
