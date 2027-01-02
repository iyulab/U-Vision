import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { JudgesStatus, Scenario } from '../lib/types'

const getJudges = vi.fn<() => Promise<JudgesStatus>>()
const testVlm = vi.fn()
const getAuthority = vi.fn()
const getMetrics = vi.fn()
const getDatasetSummary = vi.fn()
const getTrainingReadiness = vi.fn()
const getTraining = vi.fn()
const startTraining = vi.fn()
const getNextQuestion = vi.fn()
const listModels = vi.fn()
const getModelDuel = vi.fn()
const getStrictness = vi.fn()
const READINESS = { scenario_id: 's1', classes: [{ id: 'OK', count: 3 }, { id: 'NG', count: 1 }], min_per_class: 20, build_ready: false, opening: { id: 'NG', count: 1 }, rebuild_min_new_labels: 50 }
const NO_SCORES = { scenario_id: 's1', date: '2026-12-30', window_days: 112, miss_limit: 0.05, defects: 0, normals: 0, defects_needed: 59, lines: [] }
const ADVISORY = { scenario_id: 's1', stage: 'advisory', previous_stage: null, updated_at: '', updated_by: '', reason: null, history: [] }

vi.mock('../lib/api', () => ({
  getTrainingReadiness: () => getTrainingReadiness(),
  getTraining: () => getTraining(),
  startTraining: (...args: unknown[]) => startTraining(...args),
  getNextQuestion: (...args: unknown[]) => getNextQuestion(...args),
  getModelHistory: () => Promise.reject(new Error('기록 없음')),
  listScenarioTypes: () => Promise.resolve(SCENARIO_TYPES),
  getMemory: () => Promise.reject(new Error('기억 꺼짐')),
  getModelDuel: () => getModelDuel(),
  getModelSwap: () => Promise.resolve({ mode: 'off', events: [] }),
  getJudges: () => getJudges(),
  testVlm: (pin: string) => testVlm(pin),
  getHealth: () => Promise.resolve({}),
  getDatasetSummary: () => getDatasetSummary(),
  getMetrics: () => getMetrics(),
  getStrictness: () => getStrictness(),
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
  getNextQuestion.mockReset().mockResolvedValue(null)
  getStrictness.mockReset().mockResolvedValue(NO_SCORES)
  listModels.mockReset().mockResolvedValue({ active_version: null, previous_version: null, versions: [] })
})

describe('ModelsConsole', () => {
  const inspection = [{ scenario_id: 's1', name: '검사', type: 'inspection' }] as unknown as Scenario[]
  const pin = async (action: (pin: string) => Promise<void>) => {
    await action('1234')
    return 'ok' as const
  }

  it('학습 시작의 실패는 다른 시나리오로 따라가지 않고, 고른 시나리오를 알린다', async () => {
    getTraining.mockResolvedValue({ enabled: true, provider: 'mloop', runs: [], checked_at: null })
    startTraining.mockRejectedValue(new Error('학습기가 거절했다'))
    const onPick = vi.fn()
    const two = [...inspection, { scenario_id: 's2', name: '다른 검사', type: 'inspection' }] as unknown as Scenario[]
    render(<ModelsConsole scenarios={two} initialScenarioId="s1" runWithPin={pin} onPick={onPick} />)

    fireEvent.click(await screen.findByRole('button', { name: '학습 시작' }))
    await screen.findByText('학습기가 거절했다')
    fireEvent.change(screen.getByLabelText('시나리오'), { target: { value: 's2' } })

    await screen.findByRole('button', { name: '학습 시작' })
    expect(screen.queryByText('학습기가 거절했다')).toBeNull()
    expect(onPick).toHaveBeenCalledWith('s2')
  })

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

  it('«연결 시험» 은 찍지 않고 불러 보고, 답하지 않은 까닭과 새 상태를 보인다 — 모의에는 단추가 없다', async () => {
    const vlm = { role: 'vlm', provider: 'openai-compatible', enabled: true, simulated: false, consecutive_failures: 0 }
    getJudges
      .mockResolvedValueOnce({ judges: [vlm, { ...vlm, role: 'ml', simulated: true }] })
      .mockResolvedValue({ judges: [{ ...vlm, consecutive_failures: 1, last_error_at: '2026-12-30T00:00:00Z', last_error: '401' }] })
    testVlm.mockResolvedValue({ ok: false, duration_ms: 1200, error: '401 Unauthorized' })
    render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" runWithPin={pin} />)
    fireEvent.click(await screen.findByRole('button', { name: '확인' }))
    await screen.findByTestId('judge-ml')
    expect(screen.getAllByRole('button', { name: '연결 시험' })).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '연결 시험' }))

    expect((await screen.findByText(/답을 받지 못했습니다/)).textContent).toContain('1.2초) — 401 Unauthorized')
    expect(testVlm).toHaveBeenCalledWith('1234')
    expect(screen.getByTestId('judge-vlm').textContent).toContain('오류')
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

  it('겨룰 시험지가 모자라면 «시험 문제 풀기» 가 시험지로 뗀 사진만 부른다', async () => {
    const version = (v: string) => ({ version: v, scenario_id: 's1', model_name: v, endpoint: null, export_id: 'd1', metrics: null, created_at: '2026-12-30T00:00:00Z', created_by: '', note: null })
    getTraining.mockResolvedValue({ enabled: true, provider: 'mloop', runs: [], checked_at: null })
    listModels.mockResolvedValue({ active_version: 'v1', previous_version: null, versions: [version('v1'), version('v2')], roles: { v1: 'serving', v2: 'candidate' } })
    getModelDuel.mockResolvedValue({ state: 'waiting', candidate: 'v2', champion: 'v1', photos: 0, photos_needed: 30 })
    render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" />)

    fireEvent.click(await screen.findByRole('button', { name: '시험 문제 풀기' }))

    expect(await screen.findByText('시험지로 뗀 사진을 다 풀었습니다.')).toBeTruthy()
    expect(getNextQuestion.mock.calls[0][0]).toBe('s1')
    expect(getNextQuestion.mock.calls[0][2]).toBe(true)
  })

  it('탭을 여는 그 읽기가 학습을 마무리했으면 나란히 읽은 목록을 한 번 더 읽는다', async () => {
    const run = { run_id: 'r1', scenario_id: 's1', state: 'completed', export_id: 'd1', model_name: 'm', job_id: null, registered_version: 'v2', started_by: '', started_at: '2026-12-30T00:00:00Z', updated_at: '2026-12-30T00:01:00Z', completed_at: '2026-12-30T00:01:00Z' }
    getTraining.mockResolvedValue({ enabled: true, provider: 'mloop', runs: [run], checked_at: '2026-12-30T00:01:01Z' })
    render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" />)
    await waitFor(() => expect(getModelDuel).toHaveBeenCalledTimes(2))
    expect(listModels).toHaveBeenCalledTimes(2)

    cleanup()
    listModels.mockClear()
    getTraining.mockResolvedValue({ enabled: true, provider: 'mloop', runs: [run], checked_at: '2026-12-30T09:00:00Z' })
    render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" />)
    await screen.findByTestId('models-now')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(listModels).toHaveBeenCalledTimes(1)
  })

  it('쌓인 점수를 선마다 다시 센 표를 보이고, 점수가 붙은 라벨이 없으면 칸을 두지 않는다', async () => {
    getStrictness.mockResolvedValue({
      ...NO_SCORES, defects: 80, normals: 200,
      lines: [
        { threshold: 0.01, missed: 0, passed: 90, miss_upper_95: 0.037, state: 'held' },
        { threshold: 0.5, missed: 20, passed: 198, miss_upper_95: 0.34, state: 'broken' },
      ],
    })
    render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" />)

    const held = (await screen.findByTestId('strictness-0.01')).textContent
    expect(held).toContain('1% 미만')
    expect(held).toContain('90 / 200 (45.0%)')
    expect(held).toContain('약속 안')
    expect(screen.getByTestId('strictness-0.5').textContent).toContain('약속 밖')

    cleanup()
    getStrictness.mockResolvedValue(NO_SCORES)
    render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" />)
    await screen.findByTestId('models-now')
    await waitFor(() => expect(getStrictness).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('region', { name: '얼마나 확실할 때 맡길 수 있나' })).toBeNull()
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
