import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import type { HealthStatus } from '../lib/types'

const getHealth = vi.fn<() => Promise<HealthStatus>>()
vi.mock('../lib/api', () => ({ getHealth: () => getHealth() }))

const { JudgeTrouble } = await import('./JudgeTrouble')
const health = (judge_calls?: HealthStatus['judge_calls']): HealthStatus => ({ status: 'ok', provider: 'x', judge_calls })
afterEach(cleanup)

it('답하지 않는 것과 느린 것을 갈라 말하고, 괜찮으면 그리지 않는다', async () => {
  getHealth.mockResolvedValue(
    health([
      { role: 'vlm', consecutive_failures: 0, last_success_at: '2026-12-30T01:00:00Z', last_duration_ms: 45_200 },
      { role: 'ml', consecutive_failures: 3, last_error_at: '2026-12-30T01:00:00Z' },
    ]),
  )
  render(<JudgeTrouble />)
  const box = await screen.findByTestId('judge-trouble')
  expect(box.textContent).toMatch(/AI 판정 서버가 느립니다.*45초/)
  expect(box.textContent).toMatch(/전용 모델 서버가 답하지 않습니다.*아직 답한 적이 없습니다/)
})

it('끊겼던 서버에 다시 닿으면 «답하지 않는다» 대신 그렇게 말한다', async () => {
  getHealth.mockResolvedValue(health([{ role: 'vlm', consecutive_failures: 2, last_error_at: '2026-12-30T01:00:00Z', reachable_at: '2026-12-30T01:05:00Z' }]))
  render(<JudgeTrouble />)
  const box = await screen.findByTestId('judge-trouble')
  expect(box.textContent).toMatch(/다시 닿습니다.*한 건을 판정해 봐야/)
  expect(box.textContent).not.toContain('답하지 않습니다')
})

it('돌아오면 스스로 걷힌다', async () => {
  getHealth.mockResolvedValueOnce(health([{ role: 'vlm', consecutive_failures: 1, last_error_at: '2026-12-30T01:00:00Z' }]))
  getHealth.mockResolvedValue(health([{ role: 'vlm', consecutive_failures: 0, last_success_at: '2026-12-30T01:01:00Z', last_duration_ms: 1500 }]))
  render(<JudgeTrouble everyMs={20} />)
  await screen.findByTestId('judge-trouble')
  await waitFor(() => expect(screen.queryByTestId('judge-trouble')).toBeNull())
})
