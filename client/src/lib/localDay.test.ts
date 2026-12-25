import { afterEach, describe, expect, it, vi } from 'vitest'

import { localDayOf, utcDatesOfLocalDay } from './localDay'

afterEach(() => vi.unstubAllEnvs())

describe('현지 하루', () => {
  it('한국의 하루는 UTC 날짜 폴더 둘에 걸친다', () => {
    vi.stubEnv('TZ', 'Asia/Seoul')
    expect(utcDatesOfLocalDay('2026-12-25')).toEqual(['2026-12-25', '2026-12-24'])
    expect(localDayOf('2026-12-24T15:00:00Z')).toBe('2026-12-25')
    expect(localDayOf('2026-12-24T14:59:59.9999999Z')).toBe('2026-12-24')
  })

  it('UTC 보다 늦은 곳에서는 다음 날 폴더에 걸친다', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(utcDatesOfLocalDay('2026-12-31')).toEqual(['2027-01-01', '2026-12-31'])
  })

  it('현지가 UTC 면 폴더 하나다', () => {
    vi.stubEnv('TZ', 'UTC')
    expect(utcDatesOfLocalDay('2026-12-25')).toEqual(['2026-12-25'])
  })

  it('읽을 수 없는 시각은 어느 날에도 들지 않는다', () => {
    expect(localDayOf('')).toBe('')
  })
})
