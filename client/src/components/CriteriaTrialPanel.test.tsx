import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CriteriaStatus, CriteriaTrial } from '../lib/types'

const api = vi.hoisted(() => ({ getCriteria: vi.fn(), startCriteriaTrial: vi.fn(), stopCriteriaTrial: vi.fn() }))
vi.mock('../lib/api', () => ({ ...api, resultImageUrl: (_s: string, _d: string, id: string) => `about:blank#${id}` }))

import { CriteriaTrialPanel } from './CriteriaTrialPanel'

const OLD = '점은 정상.'
const NEW = '점은 크면 NG.'
const trialOf = (over: Partial<CriteriaTrial> = {}): CriteriaTrial => ({
  number: 1, current: OLD, proposed: NEW, state: 'done', started_at: 's', planned: 3, verdict: 'passed',
  items: [
    { date: 'd', image_id: 'same', truth: 'OK', current: 'OK', proposed: 'OK', exam: true },
    { date: 'd', image_id: 'gain', truth: 'NG', current: 'OK', proposed: 'NG', exam: true, saw_prediction: true },
    { date: 'd', image_id: 'lost', truth: 'OK', current: 'OK', proposed: undefined, exam: true },
  ],
  ...over,
})
const statusOf = (over: Partial<CriteriaStatus> = {}): CriteriaStatus => ({ photos: 48, exam_photos: 48, photos_needed: 30, changes: [], ...over })
const summary = { number: 1, photos: 3, current_wrong: 1, proposed_wrong: 1, current_missed: 1, proposed_missed: 0, verdict: 'passed' }

const onRevert = vi.fn()
async function show(status: CriteriaStatus, draft = NEW, saved = OLD) {
  api.getCriteria.mockResolvedValue(status)
  const view = (text: string) => (
    <CriteriaTrialPanel
      scenarioId="s1" saved={saved} draft={text} busy={false} nameOf={(id) => id} onRevert={onRevert}
      runWithPin={async (action) => {
        await action('1234')
        return 'ok'
      }}
    />
  )
  const { rerender } = render(view(draft))
  await waitFor(() => screen.getByLabelText('판정 기준 시험'))
  return (text: string) => rerender(view(text))
}
const button = (name: RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('CriteriaTrialPanel', () => {
  it('글이 저장된 것과 다를 때만 시험할 수 있고, 몇 번 묻는지 먼저 말한다', async () => {
    const type = await show(statusOf(), ` ${OLD} `)
    expect(button(/시험하기/).disabled).toBe(true)
    type(NEW)
    expect(screen.getByText(/모델에 96번/)).toBeTruthy()
    fireEvent.click(button(/답이 있는 사진 48장/))
    await waitFor(() => expect(api.startCriteriaTrial).toHaveBeenCalledWith('s1', NEW, '1234'))
  })

  it('답이 있는 사진이 없으면 어떻게 모으는지 말한다', async () => {
    await show(statusOf({ photos: 0, exam_photos: 0 }))
    expect(button(/시험하기/).disabled).toBe(true)
    expect(screen.getByText(/«사진 확인» 에서 답하면/)).toBeTruthy()
  })

  it('도는 동안 진행을 다시 읽고, 멈출 수 있다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await show(statusOf({ trial: trialOf({ state: 'running', planned: 48, verdict: undefined }) }))
    expect(screen.getByRole('status').textContent).toContain('48장 중 3장')
    await act(() => vi.advanceTimersByTimeAsync(2100))
    expect(api.getCriteria.mock.calls.length).toBeGreaterThan(1)
    fireEvent.click(button(/멈추기/))
    await waitFor(() => expect(api.stopCriteriaTrial).toHaveBeenCalled())
  })

  it('바뀐 사진만, 새로 틀린 것을 위에 보이고 나머지는 누르면 나온다', async () => {
    await show(statusOf({ trial: trialOf(), trial_summary: summary }))
    expect(screen.getByTestId('trial-headline').textContent).toBe('새 기준이 1장을 더 맞히고 1장을 새로 틀립니다')
    const order = () => screen.getAllByRole('img').map((i) => (i as HTMLImageElement).src.split('#')[1])
    expect(order()).toEqual(['lost', 'gain'])
    expect(screen.getByText('판단 보류')).toBeTruthy()
    expect(screen.getByText(/1장은 답한 사람이 모델의 답을 보고/)).toBeTruthy()
    fireEvent.click(button(/바뀌지 않은 사진도 보기 \(1장\)/))
    expect(order()).toEqual(['lost', 'gain', 'same'])
  })

  it('글을 더 고치면 앞 시험의 결과를 이 글의 것처럼 보이지 않는다', async () => {
    const type = await show(statusOf({ trial: trialOf(), trial_summary: summary }))
    type(`${NEW} 작으면 정상.`)
    expect(screen.queryByTestId('trial-headline')).toBeNull()
    expect(button(/시험하기/).disabled).toBe(false)
  })

  it('모델 서버가 답하지 않으면 어디까지 했는지와 이어서 하는 길을 준다', async () => {
    await show(statusOf({ trial: trialOf({ state: 'failed', verdict: undefined }) }))
    expect(screen.getByTestId('trial-unfinished').textContent).toContain('3장에서 멈췄습니다')
    fireEvent.click(button(/이어서 시험/))
    await waitFor(() => expect(api.startCriteriaTrial).toHaveBeenCalled())
  })

  it('바꾼 기록에서 앞 글로 되돌린다 — 지금 쓰는 글에는 단추가 없다', async () => {
    await show(statusOf({ changes: [{ at: '2026-12-28T05:10:00Z', from: OLD, to: NEW, trial: summary }] }), NEW, NEW)
    expect(screen.getByText(/시험: 3장 중 틀린 답 1장 → 1장/)).toBeTruthy()
    const back = screen.getAllByRole('button', { name: /이 글로 되돌리기/ })
    expect(back).toHaveLength(1)
    fireEvent.click(back[0])
    expect(onRevert).toHaveBeenCalledWith(OLD)
  })

  it('되돌려 글이 바뀌면 기록을 다시 읽되, 펼친 기록은 접히지 않는다', async () => {
    const first = { at: '2026-12-28T05:10:00Z', from: OLD, to: NEW }
    api.getCriteria.mockResolvedValue(statusOf({ changes: [first] }))
    const view = (saved: string) => <CriteriaTrialPanel scenarioId="s1" saved={saved} draft={saved} busy={false} nameOf={(id) => id} runWithPin={async () => 'ok'} onRevert={onRevert} />
    const { rerender, container } = render(view(NEW))
    await waitFor(() => screen.getByText(/바꾼 기록 \(1\)/))
    container.querySelector('details')!.open = true
    api.getCriteria.mockResolvedValue(statusOf({ changes: [{ at: '2026-12-28T05:20:00Z', from: NEW, to: OLD }, first] }))
    rerender(view(OLD))
    await waitFor(() => screen.getByText(/바꾼 기록 \(2\)/))
    expect(container.querySelector('details')!.open).toBe(true)
  })

  it('시험할 수 없는 유형이면 아무것도 보이지 않는다', async () => {
    api.getCriteria.mockResolvedValue(statusOf({ unavailable: '검사만' }))
    const { container } = render(<CriteriaTrialPanel scenarioId="s1" saved={OLD} draft={NEW} busy={false} nameOf={(id) => id} runWithPin={async () => 'ok'} onRevert={onRevert} />)
    await waitFor(() => expect(api.getCriteria).toHaveBeenCalled())
    expect(container.textContent).toBe('')
  })
})
