import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as api from '../lib/api'
import type { InspectResultV2, UnjudgedCapture } from '../lib/types'
import { HeldCaptures } from './HeldCaptures'

vi.mock('../lib/api', async (original) => ({ ...(await original<typeof api>()), listUnjudged: vi.fn(), judgeHeld: vi.fn() }))

const onLook = vi.fn()
const scenarios = [{ scenario_id: 'flange', name: '플랜지' }]
const items = [1, 2].map(
  (n): UnjudgedCapture => ({ scenario_id: 'flange', date: '2026-12-30', image_id: `img_${n}`, reason: 'vlm_unavailable', taken_at: '2026-12-30T01:00:00Z' }),
)

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('HeldCaptures', () => {
  it('기다리는 것이 없으면 아무것도 그리지 않는다', async () => {
    vi.mocked(api.listUnjudged).mockResolvedValue({ total: 0, items: [] })
    const { container } = render(<HeldCaptures scenarios={scenarios} onJudged={vi.fn()} onLook={vi.fn()} />)
    await waitFor(() => expect(api.listUnjudged).toHaveBeenCalledWith('flange'))
    expect(container.innerHTML).toBe('')
  })

  it('누르면 모두 판정하고 볼 것의 수를 말하며, 둘러싼 화면이 다시 읽게 한다', async () => {
    const left = [...items]
    vi.mocked(api.listUnjudged).mockImplementation(async () => ({ total: left.length, items: [...left] }))
    vi.mocked(api.judgeHeld).mockImplementation(async () => ({ timestamp: '2026-12-30T01:00:00Z', class: left.splice(0, 1)[0].image_id === 'img_1' ? 'NG' : 'OK' }) as InspectResultV2)
    const onJudged = vi.fn()
    render(<HeldCaptures scenarios={scenarios} onJudged={onJudged} onLook={onLook} />)
    fireEvent.click(await screen.findByRole('button', { name: '2건 다시 판정' }))
    await waitFor(() => expect(screen.getByTestId('held-outcome').textContent).toContain('2건을 판정했습니다 — 사람이 볼 것 1건'))
    expect(screen.getByText('남은 캡처를 모두 판정했습니다')).toBeTruthy()
    expect(onJudged).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: /^플랜지 12월 30일.*1건 보기$/ }))
    expect(onLook).toHaveBeenCalledWith('flange', '2026-12-30', ['img_1'])
  })

  it('판정원이 아직 내려가 있으면 까닭과 함께 그대로 남았다고 말하고, 다시 누를 수 있다', async () => {
    vi.mocked(api.listUnjudged).mockResolvedValue({ total: 2, items })
    vi.mocked(api.judgeHeld).mockRejectedValue(new api.DetectionUnavailableError('vlm_unavailable'))
    const onJudged = vi.fn()
    render(<HeldCaptures scenarios={scenarios} onJudged={onJudged} onLook={onLook} />)
    fireEvent.click(await screen.findByRole('button', { name: '2건 다시 판정' }))
    await waitFor(() => expect(screen.getByTestId('held-outcome').textContent).toBe(
      '플랜지: AI 판정 서버(VLM)에 연결하지 못했거나 시간 안에 답이 없었습니다. 남은 사진은 그대로 있습니다 — 판정 서버를 확인하고 다시 누르세요.',
    ))
    expect(screen.getByRole('button', { name: '2건 다시 판정' })).toBeTruthy()
    expect(onJudged).not.toHaveBeenCalled()
  })

  it('끊긴 동안 읽지 못한 목록은 서버가 돌아오면 스스로 다시 읽는다', async () => {
    vi.useFakeTimers()
    try {
      vi.mocked(api.listUnjudged).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ total: 2, items })
      render(<HeldCaptures scenarios={scenarios} onJudged={vi.fn()} />)
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
      expect(screen.getByRole('status').textContent).toContain('서버에 닿지 못했습니다')
      await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)))
      expect(screen.getByRole('button', { name: '2건 다시 판정' })).toBeTruthy()
      const asked = vi.mocked(api.listUnjudged).mock.calls.length
      await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)))
      expect(api.listUnjudged).toHaveBeenCalledTimes(asked) // 읽은 뒤에는 되풀이하지 않는다
    } finally {
      vi.useRealTimers()
    }
  })
})
