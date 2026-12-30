import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import type { HealthStatus } from '../lib/types'

const getHealth = vi.fn<() => Promise<HealthStatus>>()
vi.mock('../lib/api', () => ({ getHealth: () => getHealth() }))
const { useJudgeReachable } = await import('./useJudgeReachable')

const health = (reachable_at?: string): HealthStatus => ({ status: 'ok', provider: 'x', judge_calls: [{ role: 'vlm', consecutive_failures: 2, reachable_at }] })
afterEach(() => {
  cleanup()
  getHealth.mockReset()
})

it('끊겼다가 닿으면 알리고, 엔진에 닿지 못하면 거둔다', async () => {
  getHealth.mockResolvedValueOnce(health()).mockResolvedValueOnce(health('2026-12-30T01:00:00Z')).mockRejectedValue(new Error('끊김'))
  const seen: boolean[] = []
  renderHook(() => seen.push(useJudgeReachable(true, 10)))
  await waitFor(() => expect(seen).toContain(true))
  await waitFor(() => expect(seen.at(-1)).toBe(false))
  expect(seen[0]).toBe(false)
})

it('기다리는 캡처가 없으면 묻지 않는다', async () => {
  const { result } = renderHook(() => useJudgeReachable(false, 10))
  await new Promise((r) => setTimeout(r, 40))
  expect(getHealth).not.toHaveBeenCalled()
  expect(result.current).toBe(false)
})
