import { describe, expect, it } from 'vitest'

import { summarizeTablets } from './tablets'
import type { TabletState } from './types'

const tablet = (over: Partial<TabletState>): TabletState => ({ device_id: 'abcd-1', waiting: 0, reported_at: '2026-12-30T03:00:00Z', seconds_since: 20, ...over })

describe('summarizeTablets', () => {
  it('남은 것이 있는 기기 · 소식이 끊긴 기기를 가르고, 괜찮은 기기는 수로만 센다', () => {
    const { lines, clear } = summarizeTablets([
      tablet({ device_label: '라인 A', waiting: 3, oldest_captured_at: '2026-12-30T02:50:00Z' }),
      tablet({ device_label: '라인 B', waiting: 2, seconds_since: 600 }),
      tablet({ seconds_since: 600 }),
      tablet({}),
    ])
    expect(clear).toBe(1)
    expect(lines.map((l) => l.kind)).toEqual(['wait', 'wait', 'quiet'])
    expect(lines[0].text).toMatch(/^라인 A — 판정을 기다리는 검사 3건.*가장 먼저 찍은 것은/)
    expect(lines[1].text).toMatch(/소식이 없습니다. 그때 .*2건이 남아/)
    expect(lines[2].text).toMatch(/^이름 없는 태블릿\(abcd\)/)
  })

  it('하루 넘게 조용한 기기는 남은 것이 있을 때만 말한다', () => {
    const old = 3 * 24 * 3600
    expect(summarizeTablets([tablet({ seconds_since: old })])).toEqual({ lines: [], clear: 0 })
    expect(summarizeTablets([tablet({ seconds_since: old, waiting: 1 })]).lines).toHaveLength(1)
  })
})
