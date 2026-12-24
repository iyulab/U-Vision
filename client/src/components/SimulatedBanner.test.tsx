import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { HealthStatus } from '../lib/types'

const getHealth = vi.fn<() => Promise<HealthStatus>>()

vi.mock('../lib/api', () => ({ getHealth: () => getHealth() }))

import { SimulatedBanner } from './SimulatedBanner'

const health = (simulated?: string[]): HealthStatus => ({ status: 'ok', provider: simulated?.includes('vlm') ? 'mock' : 'openai-compatible', simulated })

beforeEach(() => getHealth.mockReset())
afterEach(cleanup)

describe('SimulatedBanner', () => {
  it('모의 판정원이 있으면 실제 검사가 아님을 띄운다', async () => {
    getHealth.mockResolvedValue(health(['vlm']))
    render(<SimulatedBanner />)
    expect((await screen.findByTestId('simulated-banner')).textContent).toContain('모의 판정 — 실제 검사가 아닙니다')
  })

  it('모의 판정원이 없으면 아무것도 그리지 않는다', async () => {
    getHealth.mockResolvedValue(health())
    const { container } = render(<SimulatedBanner />)
    await waitFor(() => expect(getHealth).toHaveBeenCalled())
    expect(container.firstChild).toBeNull()
  })

  it('상태를 읽지 못했으면 읽힐 때까지 다시 묻는다 — 서버가 돌아오면 띠가 뜬다', async () => {
    getHealth.mockRejectedValueOnce(new Error('Failed to fetch'))
    getHealth.mockRejectedValueOnce(new Error('Failed to fetch'))
    getHealth.mockResolvedValue(health(['vlm']))
    const { container } = render(<SimulatedBanner retryMs={10} />)
    await waitFor(() => expect(getHealth).toHaveBeenCalledTimes(1))
    expect(container.firstChild).toBeNull() // 못 읽은 동안은 그리지 않는다(화면을 막지 않는다)
    expect((await screen.findByTestId('simulated-banner')).textContent).toContain('모의 판정')
    // 읽힌 뒤에는 멈춘다. 띠가 그려지고 타이머가 정리되기 전에 한 번 더 물을 수 있으므로, 횟수가 아니라 «간격의 열 배 동안 더 묻지 않는 때가 온다» 를 본다.
    await waitFor(async () => {
      const asked = getHealth.mock.calls.length
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(getHealth).toHaveBeenCalledTimes(asked)
    })
  })
})
