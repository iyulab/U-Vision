import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useLocalToday, useUtcToday, utcToday } from './useToday'

afterEach(() => {
  vi.unstubAllEnvs()
  cleanup()
  vi.useRealTimers()
})

describe('useUtcToday', () => {
  it('UTC 날짜를 쓴다', () => {
    expect(utcToday(new Date('2026-10-22T23:30:00-09:00'))).toBe('2026-10-23')
  })

  it('UTC 자정이 지나면 다음 날로 바뀐다', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-22T23:59:00Z'))
    const { result } = renderHook(() => useUtcToday())
    expect(result.current).toBe('2026-10-22')
    act(() => {
      vi.advanceTimersByTime(2 * 60 * 1000)
    })
    expect(result.current).toBe('2026-10-23')
  })
})

describe('useLocalToday', () => {
  it('오전 9시(UTC 자정)에는 그대로이고 현지 자정에 바뀐다', () => {
    vi.stubEnv('TZ', 'Asia/Seoul')
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-25T08:59:00+09:00'))
    const { result } = renderHook(() => useLocalToday())
    expect(result.current).toBe('2026-12-25')
    act(() => {
      vi.advanceTimersByTime(2 * 60 * 1000)
    })
    expect(result.current).toBe('2026-12-25')
    act(() => {
      vi.advanceTimersByTime(15 * 60 * 60 * 1000)
    })
    expect(result.current).toBe('2026-12-26')
  })
})
