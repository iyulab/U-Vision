import { describe, expect, it } from 'vitest'

import { neededInterval, type Settled } from './linePace'

/** 촬영 간격 · 판정 시간(초)으로 만든 줄 — 한 번에 하나씩 판정한다. */
function line(every: number, judging: number, n: number): Settled[] {
  let free = 0
  return Array.from({ length: n }, (_, i) => {
    const capturedAt = i * every * 1000
    free = Math.max(free, capturedAt) + judging * 1000
    return { capturedAt, settledAt: free }
  })
}

describe('neededInterval', () => {
  it('판정이 제품보다 느리면 밀리지 않을 간격을 답한다', () => {
    expect(neededInterval(line(5, 6.6, 8))).toBe(7)
  })

  it('따라가고 있거나 아직 적게 봤으면 말하지 않는다', () => {
    expect(neededInterval(line(5, 4, 12))).toBeNull()
    expect(neededInterval(line(5, 7, 4))).toBeNull()
  })

  it('한 번만 늦은 답 · 밀린 것을 비우는 중은 느린 라인이 아니다', () => {
    const once = line(5, 4, 5).map((s, i) => (i === 4 ? { ...s, settledAt: s.settledAt + 20_000 } : s))
    expect(neededInterval(once)).toBeNull()
    expect(neededInterval(Array.from({ length: 6 }, (_, i) => ({ capturedAt: i * 5000, settledAt: 60_000 + i * 2000 })))).toBeNull()
  })
})
