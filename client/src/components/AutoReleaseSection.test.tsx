import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const getAuthority = vi.fn()
const updateScenario = vi.fn()
const reopenAuthority = vi.fn()

vi.mock('../lib/api', () => ({
  getAuthority: (id: string) => getAuthority(id),
  getMetrics: () => Promise.resolve({}),
  promoteAuthority: vi.fn(),
  demoteAuthority: vi.fn(),
  updateScenario: (...args: unknown[]) => updateScenario(...args),
  reopenAuthority: (...args: unknown[]) => reopenAuthority(...args),
  listScenarioTypes: () => Promise.resolve(SCENARIO_TYPES),
}))

import { SCENARIO_TYPES } from '../lib/scenarioTypes.fixture'
import type { Scenario } from '../lib/types'
import { AuthorityPanel } from './AuthorityPanel'

afterEach(() => {
  cleanup()
  for (const f of [getAuthority, updateScenario, reopenAuthority]) f.mockReset()
})

const parts = { scenario_id: 'parts', name: '플랜지', type: 'classification', criteria: '품번', trust: { slice_key: 'scenario-v1' } } as unknown as Scenario
const withPin = async (action: (pin: string) => Promise<void>) => {
  await action('1234')
  return 'ok' as const
}
const show = (auto_release: object | undefined, more: object = {}, onScenarioChanged = vi.fn()) => {
  getAuthority.mockResolvedValue({ stage: 'co_primary', history: [], auto_release, ...more })
  render(<AuthorityPanel scenarios={[parts]} initialScenarioId="parts" runWithPin={withPin} onScenarioChanged={onScenarioChanged} />)
  return onScenarioChanged
}

describe('스스로 올리고 내리기', () => {
  it('켜기는 한 번 더 묻고, 다른 신뢰 설정을 지우지 않고 저장한다', async () => {
    const changed = show({ state: 'off' })
    fireEvent.click(await screen.findByText('켜기'))
    expect(updateScenario).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('알고 켜기'))
    await waitFor(() => expect(changed).toHaveBeenCalled())
    expect(updateScenario).toHaveBeenCalledWith('parts', expect.objectContaining({ criteria: '품번', trust: { slice_key: 'scenario-v1', auto_release: true } }), '1234')
  })

  it('갈려도 라인을 세우지 않는 단계라고 말하고, 모인 시험 사진을 보인다', async () => {
    show({ state: 'collecting', objects: 12, next_look: 30, sheet_size: 120, ml_better: 4, vlm_better: 1, saw_prediction: 3 })
    expect((await screen.findByTestId('auto-release-progress')).textContent).toBe(
      '시험 사진 물건 12개 (다음 견줌 30개) · 전용 모델이 더 맞힘 4 / VLM 이 더 맞힘 1 · 예측을 보고 답한 것 3',
    )
    expect(screen.getByText('동등 — 불일치 시 검토 목록')).toBeTruthy()
    expect(screen.getByTestId('stage-hint').textContent).toContain('라인은 계속')
  })

  it('놓치면 안 되는 분류가 있으면 켤 수 없고 단계의 말은 차단 그대로다', async () => {
    show({ state: 'must_catch' })
    expect((await screen.findByTestId('auto-release-now')).textContent).toContain('켤 수 없습니다')
    expect(screen.queryByText('켜기')).toBeNull()
    expect(screen.getByText('동등 — 불일치 시 차단')).toBeTruthy()
  })

  it('멈췄으면 확인한 것을 적어야 다시 연다', async () => {
    show({ state: 'held', objects: 0, next_look: 30 })
    fireEvent.click(await screen.findByText('다시 열기'))
    const send = screen.getByText('다시 열기') as HTMLButtonElement
    expect(send.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('무엇을 확인했나요'), { target: { value: ' 조명 고침 ' } })
    fireEvent.click(send)
    await waitFor(() => expect(reopenAuthority).toHaveBeenCalledWith('parts', '조명 고침', '1234', 'console'))
  })

  it('선별이 아닌 시나리오에는 칸이 없다', async () => {
    show(undefined)
    await screen.findByText('동등 — 불일치 시 차단')
    expect(screen.queryByLabelText('스스로 올리고 내리기')).toBeNull()
  })
})
