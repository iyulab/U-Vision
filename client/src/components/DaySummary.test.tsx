import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '../lib/api'
import type { Scenario, ScenarioResultsSummary } from '../lib/types'
import { DaySummary } from './DaySummary'
import { JudgeOutages } from './JudgeOutages'

vi.mock('../lib/api', async (original) => ({ ...(await original<typeof api>()), getResultsSummary: vi.fn(), listUnjudged: vi.fn(), listTablets: vi.fn(async () => []), listJudgeOutages: vi.fn(async () => []) }))

const sum = (id: string, over: Partial<ScenarioResultsSummary> = {}): ScenarioResultsSummary => ({
  scenario_id: id,
  total: 0,
  ok: 0,
  ng: 0,
  abstained: 0,
  unjudged: 0,
  labeled: 0,
  corrected: 0,
  corrected_to_ng: 0,
  corrected_to_ok: 0,
  pending: 0,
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
  vi.mocked(api.listUnjudged).mockResolvedValue({ total: 0, items: [] })
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T05:00:00Z') })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('DaySummary', () => {
  it('지난날에도 그날 판정 서버가 멈췄던 구간을 보인다', async () => {
    answer([busy], [busy])
    vi.mocked(api.listJudgeOutages).mockImplementation(async (from) =>
      from === TODAY ? [] : [{ role: 'vlm', started_at: '2026-12-27T01:00:00Z', last_failed_at: '2026-12-27T01:58:00Z', failures: 7, ended_at: '2026-12-27T02:00:00Z' }])
    render(<DaySummary scenarios={scenarios} startDay="2026-12-27" onOpen={vi.fn()} />)
    expect((await screen.findByTestId('judge-outages')).textContent).toContain('10:00 ~ 11:00 답하지 않음(실패 7건)')
  })

  it('다시 판정한 뒤에는 멈춤 이력을 다시 읽는다', async () => {
    vi.mocked(api.listJudgeOutages).mockResolvedValue([])
    const { rerender } = render(<JudgeOutages day="2026-12-27" />)
    await waitFor(() => expect(api.listJudgeOutages).toHaveBeenCalledTimes(1))
    rerender(<JudgeOutages day="2026-12-27" judged={1} />)
    await waitFor(() => expect(api.listJudgeOutages).toHaveBeenCalledTimes(2))
  })

  it('비율은 보류를 뺀 판정으로 내고 전날과 견주며, 시간 막대는 그 시간의 이력을 연다', async () => {
    answer([busy, sum('idle')], [sum('flange', { total: 100, ng: 5 }), sum('idle')])
    const onOpen = vi.fn()
    render(<DaySummary scenarios={scenarios} onOpen={onOpen} />)
    const card = within(await screen.findByRole('region', { name: '플랜지' }))
    expect(card.getByTestId('rate').textContent).toContain('10%')
    expect(card.getByTestId('rate').textContent).toContain('전날보다 +5%p')
    expect(screen.getByText(/이날 검사가 없는 시나리오: 쉬는 라인/)).toBeTruthy()
    fireEvent.click(card.getByRole('button', { name: /^9시 101건/ }))
    expect(onOpen).toHaveBeenCalledWith('flange', '2026-12-28', 9)
  })

  it('두 주를 한 장으로 보고, 날을 누르면 그날의 요약으로 간다', async () => {
    answer([busy], [])
    render(<DaySummary scenarios={scenarios} onOpen={vi.fn()} />)
    await screen.findByRole('region', { name: '플랜지' })
    const hours = [{ start: '2026-12-26T01:00:00Z', total: 40, ng: 2, missed: 1 }, { start: '2026-12-28T00:00:00Z', total: 101, ng: 10, held: 1 }]
    let fail = true
    vi.mocked(api.getResultsSummary).mockImplementation(async (from, to) => {
      if (fail && from < '2026-12-25') {
        fail = false
        throw new Error('끊김')
      }
      const its = hours.filter((h) => h.start >= from && h.start < to)
      return { from, to, scenarios: [sum('flange', { total: its.reduce((n, h) => n + h.total, 0), hours: its })] }
    })
    fireEvent.click(screen.getByRole('button', { name: '이날까지 14일' }))

    expect(await screen.findByRole('button', { name: '12월 28일(월) 101건 · NG 10%' })).toBeTruthy()
    // 읽다 끊기면 읽은 날은 그대로 두고 그 앞부터 다시 읽는다 — 읽지 않은 날을 «검사 없음» 이라 하지 않는다.
    expect(await screen.findByText(/부터 그 앞의 기록을 읽지 못했습니다/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '12월 15일(화) 아직 읽지 않음' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '다시 읽기' }))
    expect(await screen.findByRole('button', { name: '12월 15일(화) 검사 없음' })).toBeTruthy()
    expect(api.getResultsSummary).toHaveBeenLastCalledWith('2026-12-14T15:00:00.000Z', '2026-12-15T15:00:00.000Z')
    expect((screen.getByRole('button', { name: '12월 27일(일) 검사 없음' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /^12월 26일.* NG 5% · 놓침 1건$/ }))
    expect(screen.getByTestId('day').textContent).toContain('12월 26일')
    expect(await screen.findByRole('button', { name: '하루', pressed: true })).toBeTruthy()
  })

  it('판정하지 못한 것은 비율에서 빼고 따로 세며, 다른 날에 남은 것까지 한꺼번에 판정할 수 있다', async () => {
    answer([sum('flange', { total: 30, ng: 2, unjudged: 10 })], [])
    vi.mocked(api.listUnjudged).mockResolvedValue({ total: 12, items: [] })
    render(<DaySummary scenarios={scenarios} onOpen={vi.fn()} />)
    expect((await screen.findByTestId('rate')).textContent).toContain('10%')
    expect(screen.getByTestId('unjudged').textContent).toBe('판정 못함 10')
    expect(await screen.findByRole('button', { name: '12건 다시 판정' })).toBeTruthy()
  })

  it('전날 표본이 적으면 견주지 않는다', async () => {
    answer([busy], [sum('flange', { total: 3, ng: 3 })])
    render(<DaySummary scenarios={scenarios} onOpen={vi.fn()} />)
    expect((await screen.findByTestId('rate')).textContent).toContain('전날 표본이 적어 견주지 않음')
  })

  it('쉬는 날은 건너뛰고 마지막으로 검사한 날과 견준다', async () => {
    const friday = '2026-12-24T15:00:00.000Z'
    vi.mocked(api.getResultsSummary).mockImplementation(async (from, to) => ({
      from,
      to,
      scenarios: [from === TODAY ? busy : from === friday ? sum('flange', { total: 100, ng: 5 }) : sum('flange')],
    }))
    render(<DaySummary scenarios={scenarios} onOpen={vi.fn()} />)
    expect((await screen.findByTestId('rate')).textContent).toContain('12월 25일(금)보다 +5%p')
    expect(api.getResultsSummary).toHaveBeenCalledTimes(4)
  })

  it('오늘 판정이 몇 건뿐이면 비율의 변화를 말하지 않는다', async () => {
    answer([sum('flange', { total: 1, ng: 1 })], [sum('flange', { total: 100, ng: 5 })])
    render(<DaySummary scenarios={scenarios} onOpen={vi.fn()} />)
    expect((await screen.findByTestId('rate')).textContent).toContain('아직 20건이 안 돼 견주지 않음')
  })

  it('불량이 0% 여도 사람을 기다리는 건수와 고친 방향을 보인다', async () => {
    answer([sum('flange', { total: 36, ok: 36, corrected: 6, corrected_to_ng: 5, corrected_to_ok: 1, pending: 10 })], [])
    const onOpen = vi.fn()
    render(<DaySummary scenarios={scenarios} onOpen={onOpen} />)
    expect((await screen.findByTestId('corrected')).textContent).toBe('사람이 고침 6 (놓친 것 5 · 잘못 잡은 것 1)')
    fireEvent.click(screen.getByRole('button', { name: '사람 확인을 기다림 10' }))
    expect(onOpen).toHaveBeenCalledWith('flange', '2026-12-28', null, true)
  })

  it('놓친 것이 있거나 사람을 기다리는 것이 남았으면 비율이 준 것을 초록으로 말하지 않는다', async () => {
    const before = [sum('flange', { total: 100, ng: 5 })]
    answer([sum('flange', { total: 40, ok: 40, pending: 3 })], before)
    render(<DaySummary scenarios={scenarios} onOpen={vi.fn()} />)
    expect((await screen.findByText(/전날보다 −5%p/)).className).not.toContain('emerald')
    cleanup()
    answer([sum('flange', { total: 40, ok: 40 })], before)
    render(<DaySummary scenarios={scenarios} onOpen={vi.fn()} />)
    expect((await screen.findByText(/전날보다 −5%p/)).className).toContain('emerald')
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
