import { describe, expect, it } from 'vitest'

import { classDistribution, percent, summarizeResults } from './resultSummary'
import type { StoredLabel, StoredResult } from './types'

const result = (image_id: string, verdict: 'OK' | 'NG', cls?: string): StoredResult =>
  ({ image_id, verdict, class: cls, findings: '', confidence: 1, timestamp: 't', scenario_id: 's', image_file: `${image_id}.jpg`, device_id: '', device_label: '' }) as StoredResult

const label = (image_id: string, l: string): StoredLabel => ({ image_id, label: l, timestamp: 't' })

describe('summarizeResults', () => {
  it('판정 수 · NG 비율 · 사람 라벨과의 불일치를 센다', () => {
    const results = [result('a', 'OK'), result('b', 'NG'), result('c', 'OK'), result('d', 'OK')]
    const labels = new Map([
      ['a', label('a', 'OK')],
      ['c', label('c', 'NG')], // 사람이 OK 판정을 NG 로 고침
    ])

    expect(summarizeResults(results, labels)).toEqual({ total: 4, ok: 3, ng: 1, abstained: 0, unjudged: 0, ngRate: 0.25, labeled: 2, corrected: 1, defects: [] })
  })

  it('기권 기록은 OK · NG · 비율 · «판정과 다름» 에 들지 않는다 — 사람 라벨이 붙으면 «사람 확인» 에만 든다', () => {
    const abstained = { ...result('x', 'NG'), abstained: true } as StoredResult
    const unjudged = { ...result('y', 'NG'), unjudged: 'vlm_unavailable' } as StoredResult
    const s = summarizeResults([result('a', 'NG'), result('b', 'OK'), abstained, unjudged], new Map([['x', label('x', 'OK')]]))
    expect(s).toMatchObject({ total: 4, ok: 1, ng: 1, abstained: 1, unjudged: 1, ngRate: 0.5, labeled: 1, corrected: 0 })
  })

  it('라벨 이력은 최신 사람 라벨을 쓴다(오라클 소견은 세지 않는다)', () => {
    const l: StoredLabel = {
      image_id: 'a',
      label: 'OK',
      timestamp: 't',
      history: [
        { label: 'NG', by: 'd', at: 't1', mode: 'label' },
        { label: 'OK', by: 'oracle', at: 't2', mode: 'oracle' },
      ],
    }
    expect(summarizeResults([result('a', 'OK')], new Map([['a', l]])).corrected).toBe(1)
  })

  it('불량 유형을 많은 순으로 세고, 사람 라벨은 유형까지 맞아야 일치다', () => {
    const results = [result('a', 'NG', 'dent'), result('b', 'NG', 'scratch'), result('c', 'NG', 'dent'), result('d', 'OK', 'OK')]
    const labels = new Map([
      ['a', label('a', 'dent')],
      ['b', label('b', 'dent')], // 유형을 고침
    ])

    const s = summarizeResults(results, labels)
    expect(s.defects).toEqual([
      { id: 'dent', count: 2 },
      { id: 'scratch', count: 1 },
    ])
    expect(s).toMatchObject({ ng: 3, labeled: 2, corrected: 1 })
  })

  it('기록이 없으면 비율은 null', () => {
    expect(summarizeResults([], new Map()).ngRate).toBeNull()
  })
})

describe('percent', () => {
  it('소수 한 자리, 정수면 소수 없이', () => {
    expect(percent(0.25)).toBe('25%')
    expect(percent(1 / 3)).toBe('33.3%')
    expect(percent(0)).toBe('0%')
  })
})

describe('classDistribution', () => {
  it('OK/NG 가 아니라 모든 판정을 클래스로 센다(많은 순, 같으면 이름 순) — 클래스 없는 레코드는 세지 않는다', () => {
    const results = [
      result('a', 'OK', 'A100'),
      result('b', 'OK', 'B200'),
      result('c', 'OK', 'A100'),
      result('d', 'NG', 'reject'),
      result('e', 'OK'),
    ]
    expect(classDistribution(results)).toEqual([
      { id: 'A100', count: 2 },
      { id: 'B200', count: 1 },
      { id: 'reject', count: 1 },
    ])
    expect(classDistribution([])).toEqual([])
  })
})
