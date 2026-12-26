/** 이미 지나간 품목을 라인에서 찾는 말 — 카메라 앞에 멈췄던 순서로 센다. 순서를 모르면(0) «앞 제품». */
export function agoText(ago: number): string {
  if (ago <= 0) return '앞 제품'
  return ago === 1 ? '바로 앞 제품' : `${ago}개 앞 제품`
}
