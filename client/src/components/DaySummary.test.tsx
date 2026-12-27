import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '../lib/api'
import type { Scenario, ScenarioResultsSummary } from '../lib/types'
import { DaySummary } from './DaySummary'

vi.mock('../lib/api', async (original) => ({ ...(await original<typeof api>()), getResultsSummary: vi.fn() }))

const sum = (id: string, over: Partial<ScenarioResultsSummary> = {}): ScenarioResultsSummary => ({
  scenario_id: id,
  total: 0,
  ok: 0,
  ng: 0,
  abstained: 0,
  corrected: 0,
  classes: [],
  hours: [],
  ...over,
})
const scenarios = [
  { scenario_id: 'flange', name: '플랜지', criteria: '', min_sharpness: 0 },
  { scenario_id: 'idle', name: '쉬는 라인', criteria: '', min_sharpness: 0 },
] as unknown as Scenario[]

const TODAY = '2026-12-27T15:00:00.000Z'
const busy = sum('flange', {
  total: 101,
  ng: 10,
  abstained: 1,
  corrected: 2,
  hours: [{ start: '2026-12-28T00:00:00Z', total: 101, ng: 10 }],
})

const answer = (today: ScenarioResultsSummary[], before: ScenarioResultsSummary[]) =>
  vi.mocked(api.getResultsSummary).mockImplementation(async (from, to) => ({ from, to, scenarios: from === TODAY ? today : before }))

beforeEach(() => {
  vi.stubEnv('TZ', 'Asia/Seoul')
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T05:00:00Z') })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('DaySummary', () => {
  it('비율은 보류를 뺀 판정으로 내고 전날과 견주며, 시간 막대는 그 시간의 이력을 연다', async () => {
    answer([busy, sum('idle')], [sum('flange', { total: 100, ng: 5 }), sum('idle')])
    const onOpen = vi.fn()
    render(<DaySummary scenarios={scenarios} onOpen={onOpen} />)
    const card = within(await screen.findByRole('region', { name: '플랜지' }))
    expect(card.getByTestId('rate').textContent).toContain('10%')
    expect(card.getByTestId('rate').textContent).toContain('전날보다 +5점')
    expect(screen.getByText(/이날 검사가 없는 시나리오: 쉬는 라인/)).toBeTruthy()
    fireEvent.click(card.getByRole('button', { name: /^9시 101건/ }))
    expect(onOpen).toHaveBeenCalledWith('flange', '2026-12-28', 9)
  })

  it('전날 표본이 적으면 견주지 않는다', async () => {
    answer([busy], [sum('flange', { total: 3, ng: 3 })])
    render(<DaySummary scenarios={scenarios} onOpen={vi.fn()} />)
    expect((await screen.findByTestId('rate')).textContent).toContain('전날 표본이 적어 견주지 않음')
  })

  it('읽지 못한 것을 «기록이 없습니다» 로 말하지 않는다', async () => {
    vi.mocked(api.getResultsSummary).mockRejectedValueOnce(new Error('x'))
    render(<DaySummary scenarios={scenarios} onOpen={vi.fn()} />)
    expect(await screen.findByTestId('summary-unread')).toBeTruthy()
    expect(screen.queryByText(/검사 기록이 없습니다/)).toBeNull()
    answer([], [])
    fireEvent.click(screen.getByRole('button', { name: '다시 읽기' }))
    await waitFor(() => expect(screen.getByText('이날에는 검사 기록이 없습니다.')).toBeTruthy())
  })
})
