import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { trendDays } from './trend'

describe('trend', () => {
  beforeEach(() => void vi.stubEnv('TZ', 'Asia/Seoul'))
  afterEach(() => void vi.unstubAllEnvs())

  it('아직 읽지 않은 날은 «검사 없음» 과 가른다', () => {
    expect(trendDays([], '2026-12-28', 2).map((d) => d.read)).toEqual([...Array(12).fill(false), true, true])
  })

  it('시간 칸을 현지의 날로 모으고, 비율에서 보류를 빼며, 쉰 날은 비율이 없다', () => {
    const days = trendDays(
      [
        { start: '2026-12-27T14:00:00Z', total: 10, ng: 1 }, // 27일 23시
        { start: '2026-12-27T15:00:00Z', total: 12, ng: 2, held: 2, missed: 1 }, // 28일 0시
        { start: '2026-12-28T01:00:00Z', total: 10, ng: 0 },
      ],
      '2026-12-28',
    )
    expect(days).toHaveLength(14)
    expect(days[0]).toEqual({ day: '2026-12-15', read: true, total: 0, decided: 0, ng: 0, missed: 0, rate: null })
    expect(days[12]).toMatchObject({ day: '2026-12-27', total: 10, rate: 0.1 })
    expect(days[13]).toMatchObject({ day: '2026-12-28', total: 22, decided: 20, ng: 2, missed: 1, rate: 0.1 })
  })
})
