import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ModelHistoryEvent } from '../lib/types'

const getModelDuelResult = vi.fn()
vi.mock('../lib/api', () => ({ resultImageUrl: () => 'about:blank', getModelDuelResult: (...args: unknown[]) => getModelDuelResult(...args) }))

import { ModelHistoryPanel } from './ModelHistoryPanel'

afterEach(cleanup)

const RULES = {
  min_per_class: 30, rebuild_min_new_labels: 50, auto_retrain: true, auto_swap: false, check_minutes: 10, min_interval_hours: 24,
  duel_min_photos: 30, duel_margin: 0.02, watch_photos: 120, hold_after_rollbacks: 2, hold_window_days: 90,
}
const event = (over: Partial<ModelHistoryEvent>): ModelHistoryEvent => ({ at: '2026-12-03T00:00:00Z', kind: 'train_started', auto: true, by: 'engine', ...over })

function show(events: ModelHistoryEvent[]) {
  render(
    <ModelHistoryPanel
      scenarioId="s1"
      history={{ data: { events, rules: RULES }, error: null, loading: false, stale: null, reload: () => Promise.resolve() }}
      photosOf={(id) => (id === 'ds-4' ? 268 : undefined)}
      nameOf={(id) => id}
    />,
  )
}
const lines = () => screen.queryAllByRole('listitem').map((li) => li.textContent)

describe('ModelHistoryPanel', () => {
  it('무엇을 누가 했는지 한 줄씩, 종류로 거르고 많으면 접는다', () => {
    show([
      event({ kind: 'promoted', auto: false, by: 'kim', version: 'v3', other: 'v4' }),
      event({ kind: 'train_finished', version: 'v4', export_id: 'ds-4', minutes: 31, run_id: 'a' }),
      ...Array.from({ length: 40 }, (_, i) => event({ run_id: `r${i}` })),
    ])
    expect(lines()).toHaveLength(6)
    expect(lines()[0]).toMatch(/v3 을 쓰기로 고름 — 앞 모델 v4.*kim/)
    expect(lines()[1]).toMatch(/v4 학습 끝 — 라벨 268장, 31분.*엔진/)
    fireEvent.click(screen.getByRole('button', { name: '더 보기 (36건)' }))
    expect(lines()).toHaveLength(36)
    fireEvent.change(screen.getByLabelText('종류'), { target: { value: '교체' } })
    expect(screen.getByTestId('history-count').textContent).toBe('1건')
    expect(lines()).toHaveLength(1)
  })

  it('«근거» 는 그 일의 두 판이 낸 답을 그 자리에서 연다', async () => {
    getModelDuelResult.mockResolvedValue({ candidate: 'v4', champion: 'v3', passed: false, at: '2026-12-05T00:00:00Z', photos: 1, candidate_wrong: 1, champion_wrong: 0, rules: [], items: [{ date: 'd', image_id: 'i', truth: 'NG', candidate: 'OK', champion: 'NG' }] })
    show([event({ kind: 'rolled_back', version: 'v3', other: 'v4', photos: 1, version_wrong: 0, other_wrong: 1, proof: { candidate: 'v4', champion: 'v3', watch: true } })])
    fireEvent.click(screen.getByRole('button', { name: '근거' }))
    expect((await screen.findByTestId('duel-verdict')).textContent).toBe('v3 으로 되돌림 — 같은 시험지 1장에서 v3 0장, v4 1장 틀림')
    expect(getModelDuelResult).toHaveBeenCalledWith('s1', 'v4', 'v3', true)
    fireEvent.click(screen.getByRole('button', { name: '접기' }))
    expect(screen.queryByTestId('history-proof')).toBeNull()
  })

  it('한 일이 없으면 없다고 하고, 규칙의 지금 값과 바꾸는 곳을 보인다', () => {
    show([])
    expect(screen.getByText(/아직 없습니다/)).toBeTruthy()
    const row = (name: string) => screen.getByText(name).closest('tr')?.textContent
    expect(row('새 라벨이 이만큼 모이면 배운다')).toContain('50장시나리오')
    expect(row('새 모델의 오답률이 높아도 되는 한도')).toContain('2%p설치 설정 DuelMargin')
    expect(row('이긴 모델로 스스로 바꾸기')).toContain('꺼짐')
    expect(row('교체를 멈추는 잇단 되돌림')).toContain('90일 안 2번')
  })
})
