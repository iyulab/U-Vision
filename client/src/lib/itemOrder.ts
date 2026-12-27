/**
 * `from` 자리의 제품이 지금 자리(`now`)에서 몇 개 앞인가. 멈춤마다 자리 번호가 오르지만 빈 자리에서도 멈추므로, 그 사이에서는 제품이
 * 보인 자리(`seen`)만 센다 — 빈 자리를 제품으로 세면 작업자가 라인에서 엉뚱한 제품을 집는다.
 */
export function itemsAgo(from: number, now: number, seen: readonly number[]): number {
  return from >= now ? 0 : 1 + seen.filter((s) => s > from && s < now).length
}

/** 이미 지나간 품목을 라인에서 찾는 말 — 카메라 앞에 멈췄던 순서로 센다. 순서를 모르면(0) «앞 제품». */
export function agoText(ago: number): string {
  if (ago <= 0) return '앞 제품'
  return ago === 1 ? '바로 앞 제품' : `${ago}개 앞 제품`
}
