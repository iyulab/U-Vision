import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { devicesOf, filterResults, hoursOf, NO_FILTER, verdictChoices } from './resultFilter'
import type { StoredLabel, StoredResult } from './types'

const rec = (id: string, over: Partial<StoredResult> = {}): StoredResult => ({
  scenario_id: 's',
  image_id: id,
  verdict: 'OK',
  findings: '',
  confidence: 0.9,
  timestamp: '2026-12-25T01:00:00Z',
  image_file: `${id}.jpg`,
  device_id: 'dev-1',
  device_label: '',
  ...over,
})
const label = (id: string, value: string): [string, StoredLabel] => [id, { image_id: id, label: value, timestamp: 't' }]
const ids = (rs: StoredResult[]) => rs.map((r) => r.image_id)

beforeEach(() => vi.stubEnv('TZ', 'Asia/Seoul'))
afterEach(() => vi.unstubAllEnvs())

describe('이력 거르기', () => {
  const results = [
    rec('ok'),
    rec('ng', { verdict: 'NG', timestamp: '2026-12-25T02:00:00Z', device_label: '라인2' }),
    rec('held', { verdict: 'NG', abstained: true }),
    rec('late', { captured_at: '2026-12-24T22:30:00Z' }),
  ]
  const labels = new Map([label('ok', 'NG'), label('ng', 'NG'), label('held', 'OK')])

  it('판단 보류는 NG 에 들지 않고, 사람이 고친 것은 판정이 있던 것만 센다', () => {
    expect(ids(filterResults(results, labels, { ...NO_FILTER, verdict: 'NG' }, false))).toEqual(['ng'])
    expect(ids(filterResults(results, labels, { ...NO_FILTER, verdict: 'held' }, false))).toEqual(['held'])
    expect(ids(filterResults(results, labels, { ...NO_FILTER, verdict: 'corrected' }, false))).toEqual(['ok'])
    expect(verdictChoices(results, labels, false)).toEqual([
      { value: 'NG', count: 1 },
      { value: 'OK', count: 2 },
      { value: 'held', count: 1 },
      { value: 'corrected', count: 1 },
    ])
  })

  it('판정하지 못한 것은 NG 도 판단 보류도 아니다', () => {
    const rs = [...results, rec('gone', { verdict: 'NG', unjudged: 'vlm_unavailable' })]
    expect(ids(filterResults(rs, labels, { ...NO_FILTER, verdict: 'NG' }, false))).toEqual(['ng'])
    expect(ids(filterResults(rs, labels, { ...NO_FILTER, verdict: 'held' }, false))).toEqual(['held'])
    expect(ids(filterResults(rs, labels, { ...NO_FILTER, verdict: 'unjudged' }, false))).toEqual(['gone'])
  })

  it('시간은 찍은 시각의 현지 시, 태블릿은 이름이 있으면 이름이다', () => {
    expect(hoursOf(results)).toEqual([7, 10, 11])
    expect(ids(filterResults(results, labels, { ...NO_FILTER, hour: 7 }, false))).toEqual(['late'])
    expect(devicesOf(results)).toEqual(['dev-1', '라인2'])
    expect(ids(filterResults(results, labels, { ...NO_FILTER, device: '라인2' }, false))).toEqual(['ng'])
  })

  it('다중 분류는 클래스로 고르고 많은 것부터 보인다', () => {
    const rs = [rec('a', { class: 'bolt' }), rec('b', { class: 'nut' }), rec('c', { class: 'nut' })]
    expect(verdictChoices(rs, new Map(), true)).toEqual([
      { value: 'nut', count: 2 },
      { value: 'bolt', count: 1 },
    ])
    expect(ids(filterResults(rs, new Map(), { ...NO_FILTER, verdict: 'nut' }, true))).toEqual(['b', 'c'])
  })
})

describe('모델이 틀린 것 · 라벨이 갈린 것', () => {
  const ml = (label: string) => ({ ml: { label, confidence: 0.9 } })
  const results = [rec('right', ml('ok')), rec('wrong', ml('ng')), rec('silent'), rec('unlabeled', ml('ng'))]
  const labels = new Map([label('right', 'OK'), label('wrong', 'OK'), label('silent', 'NG')])

  it('전용 모델이 답했고 사람이 다르게 답한 것만 틀린 것으로 센다', () => {
    expect(ids(filterResults(results, labels, { ...NO_FILTER, verdict: 'ml_wrong' }, false))).toEqual(['wrong'])
  })

  it('감사에서 갈린 라벨은 풀릴 때까지 고를 수 있다', () => {
    const disputed = new Map(labels).set('silent', { ...labels.get('silent')!, audit: { status: 'conflicted', at: 't' } } as StoredLabel)
    expect(ids(filterResults(results, disputed, { ...NO_FILTER, verdict: 'disputed' }, false))).toEqual(['silent'])
    expect(verdictChoices(results, labels, false).some((c) => c.value === 'disputed')).toBe(false)
  })
})
