import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DuelItem, ModelDuel, ModelDuelStatus, ModelSwapStatus } from '../lib/types'

vi.mock('../lib/api', () => ({ resultImageUrl: (_s: string, _d: string, id: string) => `about:blank#${id}` }))

import { ModelDuelPanel } from './ModelDuelPanel'

afterEach(cleanup)

const many = (n: number, from: string, truth: string, candidate: string, champion: string): DuelItem[] =>
  Array.from({ length: n }, (_, i) => ({ date: '2026-12-01', image_id: `${from}${i}`, truth, candidate, champion }))

function duelOf(items: DuelItem[], over: Partial<ModelDuel> = {}): ModelDuel {
  return {
    candidate: 'v2', champion: 'v1', passed: true, at: '2026-12-25T02:41:00Z', photos: items.length, candidate_wrong: 1, champion_wrong: 14, items,
    rules: [{ rule: 'photos', passed: true, value: items.length, limit: 30 }, { rule: 'must_catch', passed: false, value: 1, limit: 2, class: 'NG', photos: 3 }],
    ...over,
  }
}

function show(data: ModelDuelStatus, activeVersion = 'v1', swap?: ModelSwapStatus) {
  return render(
    <ModelDuelPanel scenarioId="s1" activeVersion={activeVersion} swap={swap} nameOf={(id) => id} duel={{ data, error: null, loading: false, stale: null, reload: () => Promise.resolve() }} />,
  )
}

describe('ModelDuelPanel', () => {
  it('갈래를 누르면 그 사진만 정답 · 두 답과 함께 나오고, 다시 누르면 접힌다', () => {
    show({ state: 'decided', photos_needed: 30, duel: duelOf([...many(20, 'a', 'OK', 'OK', 'OK'), ...many(14, 'b', 'NG', 'NG', 'OK'), ...many(1, 'c', 'NG', 'OK', 'OK')]) })

    const mine = screen.getByRole('button', { name: /v2만 맞힘 14/ })
    expect(screen.queryAllByRole('listitem').filter((li) => li.querySelector('img'))).toHaveLength(0)
    fireEvent.click(mine)
    expect(screen.getAllByAltText('정답 NG')).toHaveLength(12)
    fireEvent.click(screen.getByRole('button', { name: /더 보기 \(2장 남음\)/ }))
    expect(screen.getAllByAltText('정답 NG')).toHaveLength(14)
    fireEvent.click(mine)
    expect(screen.queryAllByAltText('정답 NG')).toHaveLength(0)
    expect((screen.getByRole('button', { name: /v1만 맞힘 0/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('이겨도 바꾸지 않았다고 말하고, 이미 쓰는 판이면 그렇게 말한다', () => {
    const data: ModelDuelStatus = { state: 'decided', photos_needed: 30, duel: duelOf(many(30, 'a', 'OK', 'OK', 'OK')) }
    show(data)
    expect(screen.getByTestId('duel-verdict').textContent).toContain('관리자가 승격합니다')
    cleanup()
    show(data, 'v1', { mode: 'auto', events: [], winner: { version: 'v2' } })
    expect(screen.getByTestId('duel-verdict').textContent).toContain('다음 점검에서 스스로 바꿉니다')
    cleanup()
    show(data, 'v1', { mode: 'auto', events: [], winner: { version: 'v2', why_not: 'served_before' } })
    expect(screen.getByTestId('duel-verdict').textContent).toContain('쓰다가 물러난 판')
    cleanup()
    const swapped = { at: '2026-12-25T02:42:00Z', kind: 'swapped', auto: true, by: 'engine', version: 'v2', other: 'v1' } as const
    show(data, 'v1', { mode: 'auto', events: [{ ...swapped, kind: 'rolled_back', version: 'v1', other: 'v2' }, swapped] })
    expect(screen.getByTestId('duel-verdict').textContent).toContain('v1 로 되돌렸습니다')
    cleanup()
    show(data, 'v2')
    expect(screen.getByTestId('duel-verdict').textContent).toContain('지금 쓰고 있습니다')
  })

  it('학습 데이터를 모르는 판이 있으면 점수를 그대로 믿지 말라고 알린다', () => {
    show({ state: 'decided', photos_needed: 30, duel: duelOf(many(30, 'a', 'OK', 'OK', 'OK'), { unknown_training_data: ['v1'] }) })
    expect(screen.getByText(/v1 — 무엇으로 학습했는지 기록이 없습니다/)).toBeTruthy()
  })

  it('400장이 넘으면 점 대신 비율 막대', () => {
    show({ state: 'decided', photos_needed: 30, duel: duelOf(many(401, 'a', 'OK', 'OK', 'OK')) })
    expect(screen.getByRole('img', { name: '갈래별 비율' })).toBeTruthy()
  })

  it('겨루지 않는 설치에는 칸이 없다', () => {
    const { container } = show({ state: 'off', photos_needed: 30 })
    expect(container.innerHTML).toBe('')
  })
})
