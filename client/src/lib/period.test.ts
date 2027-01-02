import { describe, expect, it } from 'vitest'

import { daysBetween, periodToCsv, sumPeriod } from './period'
import type { ScenarioResultsSummary } from './types'

const sum = (id: string, over: Partial<ScenarioResultsSummary>): ScenarioResultsSummary => ({
  scenario_id: id, total: 0, ok: 0, ng: 0, abstained: 0, unjudged: 0, labeled: 0, corrected: 0, corrected_to_ng: 0, corrected_to_ok: 0, pending: 0, hours: [], classes: [], ...over,
})

describe('sumPeriod', () => {
  it('날마다의 수와 클래스를 시나리오마다 더하고, 읽은 것은 바꾸지 않는다', () => {
    const late = [sum('a', { total: 10, ok: 8, ng: 2, labeled: 4, corrected: 1, classes: [{ class: 'dent', total: 2, ng: 2 }] }), sum('b', { total: 90, ok: 90 })]
    const early = [sum('a', { total: 20, ok: 15, ng: 5, labeled: 6, corrected: 2, classes: [{ class: 'dent', total: 1, ng: 1 }, { class: 'scratch', total: 4, ng: 4 }] }), sum('c', {})]
    const sums = sumPeriod([late, early])
    expect(sums.map((s) => s.scenario_id)).toEqual(['b', 'a'])
    expect(sums[1]).toMatchObject({ total: 30, ok: 23, ng: 7, labeled: 10, corrected: 3, classes: [{ class: 'dent', total: 3, ng: 3 }, { class: 'scratch', total: 4, ng: 4 }] })
    expect(late[0].classes).toEqual([{ class: 'dent', total: 2, ng: 2 }])
  })
})

describe('periodToCsv', () => {
  it('이른 날부터 하루 한 줄, 검사가 없는 날은 줄이 없다', () => {
    const pages = [[sum('a', { total: 3, ok: 2, ng: 1, labeled: 1 })], [sum('a', {})], [sum('a', { total: 5, ok: 5 })]]
    expect(periodToCsv(pages, '2027-01-02', () => '캔들, 1호').split('\r\n').slice(0, 3)).toEqual([
      '\uFEFFdate,scenario_id,scenario,total,ok,ng,abstained,unjudged,labeled,corrected,corrected_to_ng,corrected_to_ok,pending',
      '2026-12-31,a,"캔들, 1호",5,5,0,0,0,0,0,0,0,0',
      '2027-01-02,a,"캔들, 1호",3,2,1,0,0,1,0,0,0,0',
    ])
  })
})

it('daysBetween 은 양 끝을 센다', () => {
  expect(daysBetween('2027-01-02', '2027-01-02')).toBe(1)
  expect(daysBetween('2026-12-31', '2027-01-02')).toBe(3)
})
