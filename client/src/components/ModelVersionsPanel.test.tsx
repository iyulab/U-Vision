import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AuthorityState, ModelList } from '../lib/types'

const listModels = vi.fn<() => Promise<ModelList>>()
const promoteModel = vi.fn()
const registerModel = vi.fn()
const getAuthority = vi.fn<() => Promise<AuthorityState>>()

vi.mock('../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/api')>()),
  promoteModel: (...a: unknown[]) => promoteModel(...a),
  registerModel: (...a: unknown[]) => registerModel(...a),
  getAuthority: () => getAuthority(),
}))

import { useResource } from '../hooks/useResource'
import { ApiError } from '../lib/api'
import { ModelVersionsPanel } from './ModelVersionsPanel'

const runWithPin = vi.fn(async (action: (pin: string) => Promise<void>) => {
  await action('1234')
  return 'ok' as const
})

function Harness() {
  const models = useResource('models|s1', () => listModels(), '모델 판 목록 조회 실패')
  return (
    <ModelVersionsPanel
      scenarioId="s1"
      models={models}
      datasets={[{ export_id: 'ds-1', created_at: '', total: 268, classes: [], warnings: [], used_by: [], deletable: true }]}
      runWithPin={runWithPin}
      onChanged={() => void models.reload()}
    />
  )
}

const manifest = (version: string, extra: object = {}) => ({
  version,
  scenario_id: 's1',
  model_name: `m-${version}`,
  endpoint: null,
  export_id: null,
  metrics: null,
  created_at: '2026-11-30T05:52:00Z',
  created_by: '',
  note: null,
  ...extra,
})

const LIST: ModelList = {
  active_version: 'v3',
  previous_version: 'v2',
  versions: [manifest('v2'), manifest('v3', { export_id: 'ds-1', metrics: { accuracy: 0.93 } }), manifest('v4', { metrics: { accuracy: 0.95 } })],
  roles: { v2: 'previous', v3: 'serving', v4: 'candidate' },
}

const stage = (s: AuthorityState['stage']): AuthorityState => ({
  stage: s,
  previous_stage: null,
  updated_at: '',
  updated_by: '',
  reason: null,
  history: [],
})

beforeEach(() => {
  listModels.mockReset()
  promoteModel.mockReset()
  registerModel.mockReset()
  getAuthority.mockReset()
  runWithPin.mockClear()
})
afterEach(cleanup)

describe('ModelVersionsPanel', () => {
  it('판마다 상태 · 근거 데이터셋과 장수 · 정확도를 보이고, 서빙 판에는 동작이 없다', async () => {
    listModels.mockResolvedValue(LIST)
    getAuthority.mockResolvedValue(stage('advisory'))

    render(<Harness />)

    const serving = await screen.findByTestId('model-v3')
    expect(serving.textContent).toContain('서빙')
    expect(serving.textContent).toContain('ds-1')
    expect(serving.textContent).toContain('268장')
    expect(serving.textContent).toContain('0.93')
    expect(serving.querySelector('button')).toBeNull()
    expect(screen.getByTestId('model-v4').textContent).toContain('서빙으로 승격')
    expect(screen.getByTestId('model-v2').textContent).toContain('이 판으로 되돌리기')
    expect((await screen.findByTestId('model-authority-banner')).textContent).toContain('판을 바꿔도 판정은 그대로')
  })

  it('«서빙 중 판정» 칸은 판마다 센 수를, 서버가 세지 않으면(옛 서버) «—» 를 보인다', async () => {
    listModels.mockResolvedValueOnce({ ...LIST, judgments: { v2: 1204, v3: 37, v4: 0 } })
    getAuthority.mockResolvedValue(stage('advisory'))
    const { unmount } = render(<Harness />)
    expect((await screen.findByTestId('model-v2')).textContent).toContain('1,204건')
    expect(screen.getByTestId('model-v4').textContent).toContain('0건')
    unmount()

    listModels.mockResolvedValueOnce(LIST)
    render(<Harness />)
    expect((await screen.findByTestId('model-v3')).textContent).toContain('—')
    expect(screen.getByTestId('model-v3').textContent).not.toContain('건')
  })

  it('다시 읽기가 실패하면 마지막 목록을 흐리게 남기고, 그 위에서는 승격 · 등록하지 못한다', async () => {
    listModels.mockResolvedValueOnce(LIST).mockRejectedValue(new Error('서버에 닿지 못함'))
    getAuthority.mockResolvedValue(stage('advisory'))
    promoteModel.mockResolvedValue(undefined)
    render(<Harness />)
    await screen.findByTestId('model-v4')

    fireEvent.click(screen.getByRole('button', { name: '서빙으로 승격' })) // 승격 뒤 목록 다시 읽기가 실패한다

    expect((await screen.findByTestId('stale-note')).textContent).toContain('서버에 닿지 못함 — 마지막으로 읽은 값(')
    expect(screen.getByTestId('model-v4')).toBeTruthy()
    expect((screen.getByRole('button', { name: '후보 등록' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '이 판으로 되돌리기' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('되돌리기는 승격과 같은 동작이고, 서버가 확인을 요구하면 확인 상자를 거쳐 «알고 승격» 으로 다시 보낸다', async () => {
    listModels.mockResolvedValue({ ...LIST, judgments: { v2: 40, v3: 1204, v4: 0 } })
    getAuthority.mockResolvedValue(stage('co_primary'))
    promoteModel.mockRejectedValueOnce(new ApiError(409, '확인 필요')).mockResolvedValueOnce(undefined)

    render(<Harness />)

    expect((await screen.findByTestId('model-authority-banner')).textContent).toContain('확인이 한 번 더')
    fireEvent.click(screen.getByRole('button', { name: '이 판으로 되돌리기' }))
    await screen.findByTestId('model-acknowledge-box')
    // 바꾸면 무엇을 버리는지 — 서빙 중 판이 낸 판정 수(시안 ⑧)
    expect(screen.getByTestId('model-acknowledge-serving').textContent).toBe('이 판은 서빙 중 v3 의 판정 1,204건 기준과 다릅니다 — 알고 바꿉니다.')
    // 되돌리기 대상은 앞서 서빙한 기록이 있다 — «운영 기록이 없다» 고 말하지 않고 그 수와 근거가 아님을 보인다
    expect(screen.getByTestId('model-acknowledge-target').textContent).toContain('판 v2 은 앞서 서빙하며 판정 40건을 냈습니다')
    expect(screen.getByTestId('model-acknowledge-box').textContent).not.toContain('운영 기록이 없는')
    expect(promoteModel).toHaveBeenCalledWith('s1', 'v2', '1234')
    fireEvent.click(screen.getByRole('button', { name: '알고 승격' }))

    await waitFor(() => expect(promoteModel).toHaveBeenLastCalledWith('s1', 'v2', '1234', undefined, true))
    await waitFor(() => expect(listModels).toHaveBeenCalledTimes(2))
  })

  it('후보 등록은 모델 이름이 있어야 보내고 근거 데이터셋 · 정확도를 싣는다', async () => {
    listModels.mockResolvedValue({ active_version: null, previous_version: null, versions: [] })
    getAuthority.mockRejectedValue(new Error('없음'))
    registerModel.mockResolvedValue('v1')

    render(<Harness />)

    expect(await screen.findByText(/아직 등록된 판이 없습니다/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '후보 등록' }))
    const submit = screen.getByRole('button', { name: '등록' }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('모델 이름'), { target: { value: 'flange-v5' } })
    fireEvent.change(screen.getByLabelText('학습 근거 데이터셋'), { target: { value: 'ds-1' } })
    fireEvent.change(screen.getByLabelText('정확도'), { target: { value: '1.5' } })
    expect(submit.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('정확도'), { target: { value: '0.91' } })
    fireEvent.click(submit)

    await waitFor(() =>
      expect(registerModel).toHaveBeenCalledWith('s1', { model_name: 'flange-v5', export_id: 'ds-1', metrics: { accuracy: 0.91 } }, '1234'),
    )
    await waitFor(() => expect(screen.queryByTestId('model-register-form')).toBeNull())
  })
})
