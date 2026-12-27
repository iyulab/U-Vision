import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { JudgesStatus, Scenario } from '../lib/types'

const getJudges = vi.fn<() => Promise<JudgesStatus>>()
const getAuthority = vi.fn()
const getMetrics = vi.fn()
const getDatasetSummary = vi.fn()
const getTrainingReadiness = vi.fn()
const getTraining = vi.fn()
const startTraining = vi.fn()
const listModels = vi.fn()
const getModelDuel = vi.fn()
const READINESS = { scenario_id: 's1', classes: [{ id: 'OK', count: 3 }, { id: 'NG', count: 1 }], min_per_class: 20, build_ready: false, opening: { id: 'NG', count: 1 }, rebuild_min_new_labels: 50 }
const ADVISORY = { scenario_id: 's1', stage: 'advisory', previous_stage: null, updated_at: '', updated_by: '', reason: null, history: [] }

vi.mock('../lib/api', () => ({
  getTrainingReadiness: () => getTrainingReadiness(),
  getTraining: () => getTraining(),
  startTraining: (...args: unknown[]) => startTraining(...args),
  getNextQuestion: () => Promise.resolve(null),
  getModelHistory: () => Promise.reject(new Error('기록 없음')),
  listScenarioTypes: () => Promise.resolve(SCENARIO_TYPES),
  getMemory: () => Promise.reject(new Error('기억 꺼짐')),
  getModelDuel: () => getModelDuel(),
  getModelSwap: () => Promise.resolve({ mode: 'off', events: [] }),
  getJudges: () => getJudges(),
  getDatasetSummary: () => getDatasetSummary(),
  getMetrics: () => getMetrics(),
  listModels: () => listModels(),
  getAuthority: () => getAuthority(),
}))

import { SCENARIO_TYPES } from '../lib/scenarioTypes.fixture'
import { ModelsConsole } from './ModelsConsole'

afterEach(cleanup)
beforeEach(() => {
  getAuthority.mockReset().mockResolvedValue(ADVISORY)
  getMetrics.mockReset().mockRejectedValue(new Error('근거 없음'))
  getDatasetSummary.mockReset().mockResolvedValue({ datasets: [] })
  getTrainingReadiness.mockReset().mockResolvedValue(READINESS)
  getTraining.mockReset().mockResolvedValue({ enabled: false, provider: 'none', runs: [], checked_at: null })
  getModelDuel.mockReset().mockResolvedValue({ state: 'off', photos_needed: 30 })
  startTraining.mockReset().mockResolvedValue({})
  listModels.mockReset().mockResolvedValue({ active_version: null, previous_version: null, versions: [] })
})

describe('ModelsConsole', () => {
  const inspection = [{ scenario_id: 's1', name: '검사', type: 'inspection' }] as unknown as Scenario[]
  const pin = async (action: (pin: string) => Promise<void>) => {
    await action('1234')
    return 'ok' as const
  }

  it('학습하지 않는 유형은 학습 칸 대신 서버가 준 이유를 보인다', async () => {
    const verification = [{ scenario_id: 's1', name: '오투입', type: 'verification' }] as unknown as Scenario[]

    render(<ModelsConsole scenarios={verification} initialScenarioId="s1" />)

    expect((await screen.findByTestId('not-trainable')).textContent).toContain('기대 품번에 상대적')
    expect(screen.queryByText(/학습 시작/)).toBeNull()
  })

  it('판정원 연결 상태는 탭을 열 때 PIN 을 묻지 않고, «확인» 을 누르면 PIN 으로 읽는다', async () => {
    getJudges.mockResolvedValue({
      judges: [
        { role: 'vlm', provider: 'mock', enabled: true, simulated: true, consecutive_failures: 0 },
        { role: 'ml', provider: 'none', enabled: false, simulated: false, consecutive_failures: 0 },
      ],
    })
    const runWithPin = vi.fn(async (action: (pin: string) => Promise<void>) => {
      await action('1234')
      return 'ok' as const
    })

    render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" runWithPin={runWithPin} />)

    expect(await screen.findByText(/«확인» 을 누르세요/)).toBeTruthy()
    expect(runWithPin).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '확인' }))
    expect((await screen.findByTestId('judge-vlm')).textContent).toContain('모의')
    expect(screen.getByTestId('judge-ml').textContent).toContain('꺼짐')
    expect(screen.getByRole('button', { name: '다시 확인' })).toBeTruthy()
  })

  it('맨 위가 지금 한 문장과 할 일을 말하고, 문제는 이 화면 위에서 푼다', async () => {
    render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" />)

    expect((await screen.findByTestId('models-now')).textContent).toContain('첫 모델까지 라벨 36장이 남았습니다.')
    expect(screen.getByTestId('models-labels').textContent).toContain('1 / 20장')
    fireEvent.click(within(screen.getByTestId('models-you')).getByRole('button', { name: '문제 풀기' }))
    expect(screen.getByRole('dialog', { name: '문제 풀기' }).textContent).toContain('사진 확인 — 검사')
    fireEvent.click(screen.getByRole('button', { name: '학습 · 모델로' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('학습을 시작하지 못했으면 «지금 다시 시도» 가 PIN 으로 바로 시작하고, 거절되면 까닭을 보인다', async () => {
    getTraining.mockResolvedValue({
      enabled: true, provider: 'mloop', runs: [], checked_at: null,
      auto: { enabled: true, start: false, why: 'interval', threshold: 20, min_interval_hours: 24, check_minutes: 10, last_attempt: { at: '2026-12-10T00:00:00Z', outcome: 'failed', detail: '연결 거부' } },
    })
    startTraining.mockRejectedValueOnce(new Error('학습기에 닿지 못함'))
    render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" runWithPin={pin} />)

    fireEvent.click(await screen.findByRole('button', { name: '지금 다시 시도' }))
    expect(await screen.findByText('학습기에 닿지 못함')).toBeTruthy()
    expect(startTraining).toHaveBeenCalledWith('s1', '1234')
  })

  it('엔진이 서빙 판을 바꾸면 데이터셋의 «쓰인 모델» 도 다시 읽는다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      getModelDuel.mockResolvedValue({ state: 'ready', photos_needed: 30, photos: 40 })
      listModels.mockResolvedValue({ active_version: 'v1', previous_version: null, versions: [] })
      render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" />)
      await waitFor(() => expect(listModels).toHaveBeenCalledTimes(1))
      await vi.advanceTimersByTimeAsync(30_000)
      await waitFor(() => expect(listModels).toHaveBeenCalledTimes(2))
      expect(getDatasetSummary).toHaveBeenCalledTimes(1)

      listModels.mockResolvedValue({ active_version: 'v2', previous_version: 'v1', versions: [] })
      await vi.advanceTimersByTimeAsync(30_000)

      await waitFor(() => expect(getDatasetSummary).toHaveBeenCalledTimes(2))
    } finally {
      vi.useRealTimers()
    }
  })

  it('격상 신호가 차면 권한 탭으로 넘긴다', async () => {
    getAuthority.mockResolvedValue({ ...ADVISORY, evidence: { window_days: 14 } })
    getMetrics.mockResolvedValue({ promotion_eligible: true })
    getTrainingReadiness.mockResolvedValue({ ...READINESS, active_version: 'v1', new_labels_since_model: 3 })
    listModels.mockResolvedValue({ active_version: 'v1', previous_version: null, versions: [{ version: 'v1' }], roles: { v1: 'serving' } })
    const onOpenAuthority = vi.fn()
    render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" onOpenAuthority={onOpenAuthority} />)

    fireEvent.click(await screen.findByRole('button', { name: '권한 보기' }))
    expect(onOpenAuthority).toHaveBeenCalledWith('s1')
  })

  it('읽지 못한 칸은 «읽는 중» 이 아니라 오류로 보이고, «다시 읽기» 가 다시 읽는다', async () => {
    listModels.mockRejectedValueOnce(new Error('끊김'))
    render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" />)

    await waitFor(() => expect(screen.getByTestId('models-serving').textContent).toContain('읽지 못했습니다'))
    fireEvent.click(within(screen.getByTestId('models-error')).getByRole('button', { name: '다시 읽기' }))
    await waitFor(() => expect(screen.getByTestId('models-serving').textContent).toContain('VLM 이 판정'))
    expect(screen.queryByTestId('models-error')).toBeNull()
  })
})
