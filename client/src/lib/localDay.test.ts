import { afterEach, describe, expect, it, vi } from 'vitest'

import { addDays, boundsOfLocalDay, dayText, folderSpanText, localDayOf, utcDatesOfLocalDay, utcOffsetOf } from './localDay'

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

  it('서버에 알리는 시차는 동쪽이 + 이고, 서버 날짜 구간을 이 기기 시각으로 읽어 준다', () => {
    vi.stubEnv('TZ', 'Asia/Seoul')
    expect(utcOffsetOf('2026-12-25')).toBe(540)
    expect(folderSpanText('2026-12-01', '2026-12-03')).toBe('12월 1일 오전 9:00 ~ 12월 4일 오전 9:00')
    vi.stubEnv('TZ', 'America/New_York')
    expect(utcOffsetOf('2026-12-25')).toBe(-300)
  })

  it('현지가 UTC 면 폴더 하나다', () => {
    vi.stubEnv('TZ', 'UTC')
    expect(utcDatesOfLocalDay('2026-12-25')).toEqual(['2026-12-25'])
  })

  it('하루의 경계는 현지 자정이고, 서머타임이 바뀌는 날은 24시간이 아니다', () => {
    vi.stubEnv('TZ', 'Asia/Seoul')
    expect(boundsOfLocalDay('2026-12-25')).toEqual({ from: '2026-12-24T15:00:00.000Z', to: '2026-12-25T15:00:00.000Z' })
    vi.stubEnv('TZ', 'America/New_York')
    expect(boundsOfLocalDay('2026-03-08')).toEqual({ from: '2026-03-08T05:00:00.000Z', to: '2026-03-09T04:00:00.000Z' })
  })

  it('달 · 해를 넘어 건너가고 오늘 · 어제를 말로 부른다', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
    expect(dayText('2026-12-27', '2026-12-28')).toContain('어제')
    expect(dayText('2026-12-28', '2026-12-28')).toContain('오늘')
    expect(dayText('2026-12-25', '2026-12-28')).not.toContain('·')
  })

  it('읽을 수 없는 시각은 어느 날에도 들지 않는다', () => {
    expect(localDayOf('')).toBe('')
  })
})
