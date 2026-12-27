import { describe, expect, it } from 'vitest'

import { countedItems, diffWords, trialHeadline, trialSides, versionsOf } from './criteriaTrial'
import type { CriteriaTrial, CriteriaTrialItem, CriteriaTrialSummary } from './types'

const item = (truth: string, current?: string, proposed?: string, exam = true): CriteriaTrialItem => ({ date: '2026-12-01', image_id: `${Math.random()}`, truth, current, proposed, exam })
const trialOf = (items: CriteriaTrialItem[], over: Partial<CriteriaTrial> = {}): CriteriaTrial => ({
  number: 1, current: '앞', proposed: '뒤', state: 'done', started_at: '', planned: items.length, items, verdict: 'passed', ...over,
})
const sumOf = (over: Partial<CriteriaTrialSummary> = {}): CriteriaTrialSummary => ({
  number: 1, photos: 48, current_wrong: 9, proposed_wrong: 4, current_missed: 3, proposed_missed: 0, verdict: 'passed', ...over,
})
const head = (t: CriteriaTrial, s = sumOf()) => trialHeadline(t, s, trialSides(countedItems(t)), 30, (id) => id)

describe('trialSides', () => {
  it('보류는 맞힌 것이 아니고, 틀린 채 답만 바뀐 것은 따로 둔다', () => {
    const sides = trialSides([item('NG', 'OK', 'ng'), item('NG', 'NG', undefined), item('dent', 'OK', 'scratch'), item('OK', 'OK', 'OK'), item('OK', undefined, undefined)])
    expect([sides.gained.length, sides.lost.length, sides.moved.length, sides.same.length]).toEqual([1, 1, 1, 2])
  })
})

describe('trialHeadline', () => {
  const better = [item('NG', 'OK', 'NG'), item('NG', 'OK', 'NG'), item('OK', 'OK', 'NG')]

  it('통과했을 때만 좋다고 말한다', () => {
    expect(head(trialOf(better))).toMatchObject({ tone: 'good', text: '새 기준이 2장을 더 맞히고 1장을 새로 틀립니다' })
    expect(head(trialOf(better, { verdict: 'not_passed' }))).toMatchObject({ tone: 'plain' })
    expect(head(trialOf(better, { verdict: 'repeated', number: 4, photos_short: 18 }))).toMatchObject({ tone: 'plain', note: expect.stringContaining('18장 더') })
  })

  it('놓침이 늘면 더 맞힌 수보다 먼저 말한다', () => {
    expect(head(trialOf(better, { verdict: 'not_passed' }), sumOf({ proposed_missed: 5 }))).toEqual({ tone: 'bad', text: '새 기준은 놓치면 안 되는 것을 2장 더 놓칩니다' })
  })

  it('견줄 사진이 모자라면 좋고 나쁨을 말하지 않고, 고친 사진이 섞였으면 그 뜻을 말한다', () => {
    const few = head(trialOf([...better, item('NG', 'OK', 'NG', false)], { verdict: 'too_few' }))
    expect(few).toMatchObject({ tone: 'plain', text: '견줄 사진이 3장뿐이라 나아졌다고 말할 수 없습니다' })
    expect(few.note).toContain('새 기준에 유리하게')
    expect(head(trialOf(better, { verdict: 'too_few', missing_classes: ['NG'] })).text).toContain('«NG» 사진이 없어')
  })

  it('판결한 시험은 시험지만 센다', () => {
    const items = [item('NG', 'OK', 'NG'), item('NG', 'OK', 'NG', false)]
    expect(countedItems(trialOf(items))).toHaveLength(1)
    expect(countedItems(trialOf(items, { verdict: 'too_few' }))).toHaveLength(2)
  })
})

describe('diffWords', () => {
  it('바뀐 낱말만 표시하고, 이어 붙이면 두 글이 그대로 나온다', () => {
    const from = '구멍은 NG. 점은 정상.'
    const to = '구멍은 NG. 점은 크면 NG, 작으면 정상.'
    const parts = diffWords(from, to)
    expect(parts.filter((p) => p.kind === 'added').map((p) => p.text.trim())).toEqual(['크면 NG, 작으면'])
    expect(parts.some((p) => p.kind === 'removed')).toBe(false)
    expect(parts.map((p) => p.text).join('')).toBe(to)
    expect(diffWords('', to)).toEqual([{ kind: 'added', text: to }])
    expect(diffWords(from, '')).toEqual([{ kind: 'removed', text: from }])
  })
})

it('versionsOf — 기록을 시작하기 전의 글도 되돌릴 수 있게 끝에 붙는다', () => {
  const versions = versionsOf([{ at: 'b', from: '둘', to: '셋' }, { at: 'a', from: '하나', to: '둘' }])
  expect(versions.map((v) => [v.text, v.at])).toEqual([['셋', 'b'], ['둘', 'a'], ['하나', undefined]])
  expect(versionsOf([])).toEqual([])
})
