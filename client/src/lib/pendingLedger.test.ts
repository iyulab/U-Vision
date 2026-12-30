import { describe, expect, it } from 'vitest'

import { DetectionUnavailableError } from './api'
import {
  arrivalAlertKind,
  buildLedgerRows,
  entryFromFailure,
  entryFromResult,
  failureReason,
  ledgerKindOf,
  ledgerSummary,
  sortLedger,
  type LedgerEntry,
} from './pendingLedger'
import type { InspectResult } from './types'

const result = (over: Partial<InspectResult> = {}): InspectResult => ({
  verdict: 'OK',
  findings: '',
  confidence: 0.9,
  timestamp: '2026-11-29T05:00:00Z',
  image_id: 'img-1',
  ...over,
})

const entry = (over: Partial<LedgerEntry>): LedgerEntry => ({
  id: 'e',
  kind: 'ng',
  capturedAt: '2026-11-29T05:00:00Z',
  recordedAt: '2026-11-29T05:01:00Z',
  scenarioId: 's',
  label: 'NG',
  summary: '',
  ...over,
})

describe('ledgerKindOf — 늦은 결과 중 사람이 확인할 것', () => {
  it('늦은 OK 는 확인할 것이 없다', () => {
    expect(ledgerKindOf(result())).toBeNull()
  })

  it('OK 보기인데 검토 대기(must-catch 충돌)이면 장부에 오른다 — 초록 «지연» 한 줄로 지나가지 않는다', () => {
    expect(ledgerKindOf(result({ verdict: 'OK', posture: 'review_block' }))).toBe('review_block')
  })

  it('NG · 반응 클래스(주의 · 경보) · 기권이 오른다', () => {
    expect(ledgerKindOf(result({ verdict: 'NG' }))).toBe('ng')
    expect(ledgerKindOf(result({ alert: 'notice' }))).toBe('alert')
    expect(ledgerKindOf(result({ alert: 'stop' }))).toBe('alert')
    expect(ledgerKindOf(result({ verdict: 'NG', abstained: true }))).toBe('abstained')
  })

  it('둘 이상에 맞으면 사람이 먼저 봐야 하는 쪽: 기권 → 검토 대기 → NG → 반응', () => {
    expect(ledgerKindOf(result({ verdict: 'NG', posture: 'review_block', alert: 'stop' }))).toBe('review_block')
    expect(ledgerKindOf(result({ verdict: 'NG', alert: 'notice' }))).toBe('ng')
  })
})

describe('정렬 · 요약 · 묶음', () => {
  const entries = [
    entry({ id: 'u1', kind: 'unjudged', capturedAt: '2026-11-29T05:01:00Z', summary: '사유 A' }),
    entry({ id: 'n1', kind: 'ng', capturedAt: '2026-11-29T05:02:00Z' }),
    entry({ id: 'r1', kind: 'review_block', capturedAt: '2026-11-29T05:00:00Z' }),
    entry({ id: 'u2', kind: 'unjudged', capturedAt: '2026-11-29T05:03:00Z', summary: '사유 A' }),
    entry({ id: 'u3', kind: 'unjudged', capturedAt: '2026-11-29T05:04:00Z', summary: '사유 B' }),
    entry({ id: 'n2', kind: 'ng', capturedAt: '2026-11-29T05:05:00Z' }),
  ]

  it('급한 순서(검토 대기 → NG → 판정 못함 → 기권), 같은 급은 최근에 찍은 것이 위', () => {
    expect(sortLedger(entries).map((e) => e.id)).toEqual(['r1', 'n2', 'n1', 'u3', 'u2', 'u1'])
  })

  it('칩의 부제는 종류별 건수를 글로 쓴다', () => {
    expect(ledgerSummary(entries)).toBe('검토 대기 1 · NG 2 · 판정 못함 3')
    expect(ledgerSummary([])).toBe('')
  })

  it('같은 사유로 판정 못한 둘 이상만 묶고, 검토 대기 · NG 는 묶지 않는다', () => {
    const rows = buildLedgerRows(entries)
    expect(rows.map((r) => (r.type === 'item' ? r.entry.id : `group:${r.entries.map((e) => e.id).sort().join('+')}`))).toEqual([
      'r1',
      'n2',
      'n1',
      'u3', // 사유 B 하나뿐 — 묶지 않는다
      'group:u1+u2', // 사유 A 둘
    ])
  })
})

describe('항목 만들기', () => {
  it('늦은 검토 대기는 서버 레코드를 가리킨다', () => {
    const e = entryFromResult('c1', '2026-11-29T05:00:00Z', 's', result({ verdict: 'OK', posture: 'review_block', findings: '코드 불일치' }), 'now')
    expect(e).toMatchObject({ id: 'c1', kind: 'review_block', label: '검토 대기', imageId: 'img-1', serverTimestamp: '2026-11-29T05:00:00Z' })
    expect(e?.summary).toContain('코드 불일치')
  })

  it('늦은 OK 는 항목을 만들지 않는다', () => {
    expect(entryFromResult('c1', 't', 's', result(), 'now')).toBeNull()
  })

  it('판정 불가는 서버에 남은 레코드를 가리킨다', () => {
    const e = entryFromFailure('c2', 't', 's', new DetectionUnavailableError('vlm_unavailable', undefined, { imageId: 'img_1', timestamp: 'ts' }), 'now')
    expect(e).toMatchObject({ kind: 'unjudged', imageId: 'img_1', serverTimestamp: 'ts' })
  })

  it('서버가 레코드를 알려 주지 않은 판정 불가는 가리킬 것이 없다 — 사유를 작업자의 말로', () => {
    const e = entryFromFailure('c2', '2026-11-29T05:00:00Z', 's', new DetectionUnavailableError('vlm_unavailable'), 'now')
    expect(e).toMatchObject({ kind: 'unjudged', label: '판정 못함' })
    expect(e.imageId).toBeUndefined()
    expect(e.summary).toContain('판정 불가')
    expect(e.summary).toContain('VLM')
  })

  it('판정 불가가 아닌 거절은 서버 메시지를 그대로', () => {
    expect(failureReason(new Error('잘못된 요청'))).toContain('잘못된 요청')
  })
})

describe('도착 알림음의 급', () => {
  it('판정 못함 · 검토 대기 · NG 는 경보와 같은 급, 주의 · 기권은 한 번', () => {
    expect(arrivalAlertKind(entry({ kind: 'unjudged' }))).toBe('stop')
    expect(arrivalAlertKind(entry({ kind: 'review_block' }))).toBe('stop')
    expect(arrivalAlertKind(entry({ kind: 'ng' }))).toBe('stop')
    expect(arrivalAlertKind(entry({ kind: 'alert' }), result({ alert: 'stop' }))).toBe('stop')
    expect(arrivalAlertKind(entry({ kind: 'alert' }), result({ alert: 'notice' }))).toBe('notice')
    expect(arrivalAlertKind(entry({ kind: 'abstained' }))).toBe('notice')
  })
})
