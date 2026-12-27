/** 판정이 끝난 캡처 하나 — 찍은 시각과 답이 온 시각(ms). */
export interface Settled {
  capturedAt: number
  settledAt: number
}

/** 이만큼 이어서 봐야 말한다 — 한 번 늦은 답으로 라인을 늦추게 하지 않는다. */
export const PACE_WINDOW = 5
/** 답 사이가 촬영 사이보다 이만큼 길어야 «느리다» 고 본다. */
const SLOWER = 1.1

/**
 * 판정이 제품 속도를 따라가지 못하면 밀리지 않을 촬영 간격(초), 따라가고 있으면 null. 보내기는 한 번에 하나씩이라, 줄이 비지 않은 동안
 * 답 사이의 시간이 곧 판정 하나에 드는 시간이다. 끊겼다 밀린 것을 비우는 중에는 답이 촬영보다 촘촘해 null 이다.
 */
export function neededInterval(settled: readonly Settled[]): number | null {
  const last = settled.slice(-PACE_WINDOW)
  if (last.length < PACE_WINDOW) return null
  // 줄이 빈 적이 있으면 답 사이에는 다음 제품을 기다린 시간이 섞인다.
  if (last.some((s, i) => i > 0 && s.capturedAt >= last[i - 1].settledAt)) return null
  const gap = (of: (s: Settled) => number) => (of(last[last.length - 1]) - of(last[0])) / (last.length - 1)
  const judging = gap((s) => s.settledAt)
  return judging > gap((s) => s.capturedAt) * SLOWER ? Math.ceil(judging / 1000) : null
}
