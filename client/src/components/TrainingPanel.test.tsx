import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { RunWithPin } from '../hooks/usePin'
import type { DatasetSummary, TrainingList, TrainingRun } from '../lib/types'

const getTraining = vi.fn<(id: string) => Promise<TrainingList>>()
const startTraining = vi.fn<(id: string, pin: string, by?: string, exportId?: string) => Promise<TrainingRun>>()
const cancelTraining = vi.fn<(id: string, runId: string, pin: string) => Promise<TrainingRun>>()
const abandonTraining = vi.fn<(id: string, runId: string, pin: string) => Promise<TrainingRun>>()
const promoteModel = vi.fn<(id: string, version: string, pin: string, by?: string, acknowledge?: boolean) => Promise<void>>()

// 서버가 답한 실패 — 패널은 상태 코드로 «확인이 필요하다»(409)와 다른 실패를 가른다. (vi.mock 이 파일 맨 위로 올라가므로 hoisted 로 만든다.)
const { ApiError } = vi.hoisted(() => ({
  ApiError: class ApiError extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message)
    }
  },
}))

vi.mock('../lib/api', () => ({
  ApiError,
  getTraining: (id: string) => getTraining(id),
  abandonTraining: (id: string, runId: string, pin: string) => abandonTraining(id, runId, pin),
  cancelTraining: (id: string, runId: string, pin: string) => cancelTraining(id, runId, pin),
  // 데이터셋을 고르지 않으면 인자 셋 그대로 — 고른 export 가 있을 때만 넷째가 붙는다.
  startTraining: (id: string, pin: string, by?: string, exportId?: string) =>
    exportId === undefined ? startTraining(id, pin, by) : startTraining(id, pin, by, exportId),
  // 확인 없이 부르면 인자 셋 그대로 — 알고 올릴 때만 뒤 인자가 붙는다.
  promoteModel: (id: string, version: string, pin: string, by?: string, acknowledge?: boolean) =>
    acknowledge === undefined ? promoteModel(id, version, pin) : promoteModel(id, version, pin, by, acknowledge),
}))

import type { ComponentProps } from 'react'

import { useResource } from '../hooks/useResource'
import { TrainingPanel as Panel } from './TrainingPanel'

/** 탭이 하는 것처럼 학습 기록을 읽어 넘긴다. */
function TrainingPanel(props: Omit<ComponentProps<typeof Panel>, 'training'>) {
  const training = useResource(props.scenarioId, () => getTraining(props.scenarioId), '학습 상태 조회 실패')
  return <Panel training={training} {...props} />
}

function run(over: Partial<TrainingRun> = {}): TrainingRun {
  return {
    run_id: 'r1',
    scenario_id: 's1',
    state: 'completed',
    export_id: 'e1',
    job_id: 'job-1',
    model_name: 'uv-s1',
    started_by: '',
    started_at: '2026-11-12T10:00:00Z',
    updated_at: '2026-11-12T10:01:00Z',
    experiment: 'exp-003',
    registered_version: 'v1',
    metrics: { macro_accuracy: 1, log_loss: 0.0226 },
    ...over,
  }
}

const list = (enabled: boolean, runs: TrainingRun[] = [], checkedAt = new Date().toISOString()): TrainingList => ({
  enabled,
  provider: enabled ? 'mloop' : 'none',
  runs,
  checked_at: checkedAt,
})

// PIN 을 이미 쥔 러너 — 단추가 액션에 PIN 을 넘기는지만 본다.
const runWithPin: RunWithPin = async (action) => {
  await action('1234')
  return 'ok'
}

beforeEach(() => {
  getTraining.mockReset()
  startTraining.mockReset()
  promoteModel.mockReset()
  abandonTraining.mockReset()
  cancelTraining.mockReset()
})
afterEach(cleanup)

describe('TrainingPanel', () => {
  it('학습 호출이 꺼져 있으면 아무것도 그리지 않는다', async () => {
    getTraining.mockResolvedValue(list(false))
    const { container } = render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    await waitFor(() => expect(getTraining).toHaveBeenCalled())
    expect(container.firstChild).toBeNull()
  })

  it('기록이 없으면 «아직 학습한 적이 없습니다» 와 학습 시작 단추를 보이고, 누르면 PIN 으로 시작한다', async () => {
    getTraining.mockResolvedValue(list(true))
    startTraining.mockResolvedValue(run({ state: 'queued', experiment: undefined, registered_version: undefined }))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    expect(await screen.findByText(/아직 학습한 적이 없습니다/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '학습 시작' }))

    await waitFor(() => expect(startTraining).toHaveBeenCalledWith('s1', '1234', undefined))
    await waitFor(() => expect(getTraining.mock.calls.length).toBeGreaterThanOrEqual(2)) // 시작 뒤 다시 읽는다
  })

  it('엔진이 스스로 시작한 학습은 그 근거를, 칸은 자동 재학습의 지금 판정을 보인다', async () => {
    getTraining.mockResolvedValue({
      ...list(true, [run({ state: 'running', experiment: undefined, registered_version: undefined, auto: { why: 'new_labels', new_labels: 31, threshold: 30 } })]),
      auto: { enabled: true, start: false, why: 'in_flight', new_labels: 31, threshold: 30, min_interval_hours: 24, check_minutes: 10 },
    })
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)

    expect((await screen.findByTestId('training-auto-start')).textContent).toBe('자동 시작 — 새 라벨 31장(기준 30장)')
    expect(screen.getByTestId('training-auto').textContent).toContain('진행 중인 학습이 끝나면 다시 봅니다')
  })

  it('다시 읽기가 실패하면 마지막 기록을 흐리게 남기고, 그 위에서는 시작하지 못한다', async () => {
    // 첫 읽기(실패한 학습 하나)는 성공, 시작 뒤 다시 읽기는 실패
    getTraining.mockResolvedValueOnce(list(true, [run({ state: 'failed', message: '연결 거부' })])).mockRejectedValue(new Error('서버에 닿지 못함'))
    startTraining.mockResolvedValue(run({ state: 'queued', experiment: undefined, registered_version: undefined }))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    await screen.findByText(/연결 거부/)

    fireEvent.click(screen.getByRole('button', { name: '학습 시작' }))

    expect((await screen.findByTestId('stale-note')).textContent).toContain('서버에 닿지 못함 — 마지막으로 읽은 값(')
    expect(screen.getByText(/연결 거부/)).toBeTruthy() // 기록이 사라지지 않는다
    expect((screen.getByRole('button', { name: '학습 시작' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('데이터셋을 고르면 그 export 로, 고르지 않으면 새로 만들어 학습한다 — 고를 때 장수를 보인다', async () => {
    getTraining.mockResolvedValue(list(true, []))
    startTraining.mockResolvedValue(run({ state: 'running' }))
    const ds = [{ export_id: 'ds-1', created_at: '2026-12-01T10:00:00Z', total: 40, classes: [], warnings: [], used_by: [], deletable: true }] as DatasetSummary[]
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} datasets={ds} freshCount={52} />)
    const select = (await screen.findByLabelText('학습할 데이터셋')) as HTMLSelectElement
    expect(select.options[0].textContent).toBe('지금 선정해서 새로 만들기 (52장)')
    expect(select.options[1].textContent).toBe('ds-1 (40장)')
    expect(screen.getByText(/지금의 사람 라벨로 데이터셋을 새로 만들어 학습합니다/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '학습 시작' }))
    await waitFor(() => expect(startTraining).toHaveBeenLastCalledWith('s1', '1234', undefined))

    await waitFor(() => expect((screen.getByRole('button', { name: '학습 시작' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.change(select, { target: { value: 'ds-1' } })
    expect(screen.getByText(/ds-1 \(40장\) 로 학습합니다/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '학습 시작' }))
    await waitFor(() => expect(startTraining).toHaveBeenLastCalledWith('s1', '1234', undefined, 'ds-1'))
  })

  it('실패한 학습은 학습기 연결 상태로 가는 링크를 보인다', async () => {
    getTraining.mockResolvedValue(list(true, [run({ state: 'failed', message: '연결 거부', registered_version: undefined })]))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    expect(await screen.findByRole('button', { name: '학습기 연결 상태 보기' })).toBeTruthy()
  })

  it('진행 중인 학습이 있으면 새 학습을 시작할 수 없다', async () => {
    getTraining.mockResolvedValue(list(true, [run({ state: 'running', experiment: undefined, registered_version: undefined, metrics: undefined })]))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    expect(await screen.findByText(/학습 중…/)).toBeTruthy()
    expect((screen.getByRole('button', { name: '학습 시작' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/학습 중에는 새 학습을 시작할 수 없습니다/)).toBeTruthy() // 막은 이유를 보인다
  })

  it('학습기가 10분 넘게 답하지 않으면 배너를 띄우고, 확인 상자를 거쳐 멈춘 것으로 처리한다', async () => {
    const quiet = new Date(Date.now() - 11 * 60 * 1000).toISOString()
    getTraining.mockResolvedValue(
      list(true, [run({ state: 'running', started_at: quiet, learner_seen_at: quiet, experiment: undefined, registered_version: undefined, metrics: undefined })]),
    )
    abandonTraining.mockResolvedValue(run({ state: 'failed', abandoned_by: '' }))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)

    expect(await screen.findByTestId('training-stalled')).toBeTruthy()
    expect(screen.getByText(/학습기 마지막 응답 11분 전/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '멈춘 것으로 처리' }))
    expect(screen.getByTestId('training-abandon-box').textContent).toContain('끝날 때까지 돌 수 있습니다')
    expect(abandonTraining).not.toHaveBeenCalled()

    fireEvent.click(screen.getAllByRole('button', { name: '멈춘 것으로 처리' }).at(-1)!)
    await waitFor(() => expect(abandonTraining).toHaveBeenCalledWith('s1', 'r1', '1234'))
  })

  it('확인 상자를 거쳐 학습을 취소하고, 학습기가 멈추는 동안은 취소 단추 대신 요청됨을 보인다', async () => {
    const running = run({ state: 'running', experiment: undefined, registered_version: undefined, metrics: undefined })
    getTraining.mockResolvedValue(list(true, [running]))
    cancelTraining.mockImplementation(async () => {
      const requested = { ...running, cancel_requested_at: running.updated_at, cancelled_by: '' }
      getTraining.mockResolvedValue(list(true, [requested]))
      return requested
    })
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)

    fireEvent.click(await screen.findByRole('button', { name: '학습 취소' }))
    expect(screen.getByTestId('training-cancel-box')).toBeTruthy()
    expect(cancelTraining).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '취소한다' }))

    await waitFor(() => expect(cancelTraining).toHaveBeenCalledWith('s1', 'r1', '1234'))
    expect(await screen.findByText(/취소 요청됨/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '학습 취소' })).toBeNull()
    expect((screen.getByRole('button', { name: '학습 시작' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('취소한 학습은 실패가 아니라 취소로 보이고 새 학습을 시작할 수 있다', async () => {
    getTraining.mockResolvedValue(list(true, [run({ state: 'cancelled', cancelled_by: 'kim', experiment: undefined, registered_version: undefined, metrics: undefined })]))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    expect(await screen.findByText(/최근 학습을 취소했습니다 \(kim\)/)).toBeTruthy()
    expect((screen.getByRole('button', { name: '학습 시작' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('경과 · 응답 없음은 기기 시계가 아니라 서버가 읽은 시각에 견준다', async () => {
    // 기기 시계는 지금이지만 서버 시각은 학습기 응답 3분 뒤다 — 3분 전이라고 말하고 배너는 없다.
    getTraining.mockResolvedValue(
      list(
        true,
        [run({ state: 'running', started_at: '2026-01-01T00:00:00Z', learner_seen_at: '2026-01-01T00:00:00Z', experiment: undefined, registered_version: undefined, metrics: undefined })],
        '2026-01-01T00:03:00Z',
      ),
    )
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    expect(await screen.findByText(/학습기 마지막 응답 3분 전/)).toBeTruthy()
    expect(screen.queryByTestId('training-stalled')).toBeNull()
  })

  it('학습기가 최근에 답했으면 진행 중이어도 배너가 없다', async () => {
    const recent = new Date(Date.now() - 2 * 60 * 1000).toISOString()
    getTraining.mockResolvedValue(
      list(true, [run({ state: 'running', started_at: recent, learner_seen_at: recent, experiment: undefined, registered_version: undefined, metrics: undefined })]),
    )
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    expect(await screen.findByText(/학습기 마지막 응답 2분 전/)).toBeTruthy()
    expect(screen.queryByTestId('training-stalled')).toBeNull()
  })

  it('멈춘 것으로 처리한 학습은 실패가 아니라 그 사실을 보인다', async () => {
    getTraining.mockResolvedValue(list(true, [run({ state: 'failed', abandoned_by: 'kim', message: '…', experiment: undefined, registered_version: undefined })]))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    expect(await screen.findByText(/멈춘 것으로 처리했습니다 \(kim\)/)).toBeTruthy()
    expect((screen.getByRole('button', { name: '학습 시작' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('진행 중이던 학습이 주기 읽기에서 끝난 것으로 보이면 이웃 읽기(모델 판 · 데이터셋)를 다시 읽게 알린다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      getTraining.mockResolvedValueOnce(list(true, [run({ state: 'running', experiment: undefined, registered_version: undefined, metrics: undefined })]))
      getTraining.mockResolvedValue(list(true, [run()]))
      const onChanged = vi.fn()
      render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} onChanged={onChanged} />)
      expect(await screen.findByText(/학습 중…/)).toBeTruthy()
      expect(onChanged).not.toHaveBeenCalled() // 진행 중이라는 첫 읽기는 알릴 일이 아니다

      await vi.advanceTimersByTimeAsync(5000)

      expect(await screen.findByRole('button', { name: '후보 판 v1 승격' })).toBeTruthy()
      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    } finally {
      vi.useRealTimers()
    }
  })

  it('처음부터 끝난 학습만 있으면 알리지 않는다', async () => {
    getTraining.mockResolvedValue(list(true, [run()]))
    const onChanged = vi.fn()
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} onChanged={onChanged} />)
    expect(await screen.findByRole('button', { name: '후보 판 v1 승격' })).toBeTruthy()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('완료한 학습은 후보 판 · 실험 · 지표를 보이고, 승격은 사람이 단추로 한다', async () => {
    getTraining.mockResolvedValue(list(true, [run()]))
    promoteModel.mockResolvedValue()
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    expect(await screen.findByText(/후보 판 v1 · 실험 exp-003 · 정확도 1\.000 · log_loss 0\.0226/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '후보 판 v1 승격' }))

    await waitFor(() => expect(promoteModel).toHaveBeenCalledWith('s1', 'v1', '1234'))
  })

  it('서버가 확인을 요구하면(409) 오류 대신 확인 상자를 열고, 알고 승격하면 그 표시를 붙여 다시 보낸다', async () => {
    getTraining.mockResolvedValue(list(true, [run()]))
    promoteModel.mockRejectedValueOnce(new ApiError(409, '모델 판 승격 실패 (409) ML 이 판정 권한을 가진 단계'))
    promoteModel.mockResolvedValueOnce()
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    fireEvent.click(await screen.findByRole('button', { name: '후보 판 v1 승격' }))

    const box = await screen.findByTestId('model-acknowledge-box')
    expect(box.textContent).toContain('이 단계의 근거(지금 서빙 판의 기록)로 확인하지')
    expect(screen.queryByText(/모델 판 승격 실패/)).toBeNull() // 오류 줄로 띄우지 않는다

    fireEvent.click(screen.getByRole('button', { name: '알고 승격' }))

    await waitFor(() => expect(promoteModel).toHaveBeenLastCalledWith('s1', 'v1', '1234', undefined, true))
    await waitFor(() => expect(screen.queryByTestId('model-acknowledge-box')).toBeNull())
  })

  it('확인 상자에서 취소하면 다시 보내지 않는다', async () => {
    getTraining.mockResolvedValue(list(true, [run()]))
    promoteModel.mockRejectedValueOnce(new ApiError(409, '확인 필요'))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    fireEvent.click(await screen.findByRole('button', { name: '후보 판 v1 승격' }))
    await screen.findByTestId('model-acknowledge-box')

    fireEvent.click(screen.getByRole('button', { name: '취소' }))

    expect(screen.queryByTestId('model-acknowledge-box')).toBeNull()
    expect(promoteModel).toHaveBeenCalledTimes(1)
  })

  it('409 가 아닌 승격 실패는 그대로 오류로 보인다', async () => {
    getTraining.mockResolvedValue(list(true, [run()]))
    promoteModel.mockRejectedValueOnce(new ApiError(404, '모델 판 승격 실패 (404) 모델 버전 없음: v1'))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    fireEvent.click(await screen.findByRole('button', { name: '후보 판 v1 승격' }))
    expect(await screen.findByText(/모델 버전 없음/)).toBeTruthy()
    expect(screen.queryByTestId('model-acknowledge-box')).toBeNull()
  })

  it('후보가 이미 지금의 판이면 승격 단추를 보이지 않는다', async () => {
    getTraining.mockResolvedValue(list(true, [run()]))
    render(<TrainingPanel scenarioId="s1" activeVersion="v1" runWithPin={runWithPin} />)
    await screen.findByText(/최근 학습 완료/)
    expect(screen.queryByRole('button', { name: /승격/ })).toBeNull()
  })

  it('실패한 학습은 이유를 보이고 다시 시작할 수 있다', async () => {
    getTraining.mockResolvedValue(list(true, [run({ state: 'failed', message: '학습기가 이 잡을 알지 못한다' })]))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    expect(await screen.findByText(/최근 학습 실패 — 학습기가 이 잡을 알지 못한다/)).toBeTruthy()
    expect((screen.getByRole('button', { name: '학습 시작' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('서버가 시작을 거절하면 그 이유를 보인다', async () => {
    getTraining.mockResolvedValue(list(true))
    startTraining.mockRejectedValue(new Error('학습할 데이터가 모자란다'))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} runWithPin={runWithPin} />)
    fireEvent.click(await screen.findByRole('button', { name: '학습 시작' }))
    expect(await screen.findByText('학습할 데이터가 모자란다')).toBeTruthy()
  })

  it('권장 라벨 수에 못 미치면 알리되 시작은 막지 않는다', async () => {
    getTraining.mockResolvedValue(list(true))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} belowRecommended runWithPin={runWithPin} />)
    expect(await screen.findByText(/권장 라벨 수에 못 미친/)).toBeTruthy()
    expect((screen.getByRole('button', { name: '학습 시작' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('PIN 러너가 없으면 읽기 전용 — 단추가 없다', async () => {
    getTraining.mockResolvedValue(list(true, [run()]))
    render(<TrainingPanel scenarioId="s1" activeVersion={undefined} />)
    await screen.findByText(/최근 학습 완료/)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
