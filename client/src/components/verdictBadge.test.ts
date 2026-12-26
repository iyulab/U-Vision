import { describe, expect, it } from 'vitest'
import { blockReasonText, reviewBandText } from './verdictBadgeText'
import type { InspectResult } from '../lib/types'

function r(over: Partial<InspectResult>): InspectResult {
  return { verdict: 'OK', findings: '', confidence: 0.9, timestamp: 't', image_id: 'i', ...over }
}

describe('reviewBandText', () => {
  it('requires_review=true + ML 불일치 → 검토 + ML 의견', () => {
    expect(reviewBandText(r({ requires_review: true, ml: { label: 'ng', confidence: 0.8 }, agreement: false })))
      .toBe('🔍 검토 필요 · ML 의견: NG')
  })
  it('대조 단과 맞섬 → 검토 + 읽은 코드가 다르다는 사실', () => {
    expect(reviewBandText(r({ requires_review: true, contested_by: [{ tier: 'match', class: 'MISMATCH' }] })))
      .toBe('🔍 검토 필요 · 읽은 코드가 기대 품번과 다릅니다')
  })
  it('requires_review=true, ML 없음 → 검토만', () => {
    expect(reviewBandText(r({ requires_review: true }))).toBe('🔍 검토 필요')
    expect(reviewBandText(r({ requires_review: true, unlisted_anomaly: '망이 빠져 있다' }))).toBe('🔍 기준에 없는 이상 · 망이 빠져 있다')
  })
  it('requires_review 아님 → null', () => {
    expect(reviewBandText(r({ requires_review: false }))).toBeNull()
    expect(reviewBandText(r({}))).toBeNull()
  })

  it('기권이면 전용 모델의 답을 의견으로 보인다 — 판정은 아니다', () => {
    expect(reviewBandText(r({ requires_review: true, abstained: true, ml: { label: 'ng', confidence: 0.8 } }))).toBe(
      '🔍 검토 필요 · ML 의견: NG',
    )
    expect(reviewBandText(r({ requires_review: true, abstained: true }))).toBe('🔍 검토 필요')
  })
})

describe('blockReasonText — 멈춘 화면은 원인을 말한다', () => {
  const base = { image_id: 'i', verdict: 'NG', findings: '', confidence: 0.9, timestamp: 't', posture: 'review_block' } as InspectResult
  it('기권 · 코드 대조 · 판정원 불일치 · 그 밖을 가른다', () => {
    expect(blockReasonText({ ...base, abstained: true }).title).toMatch(/판단 보류/)
    expect(blockReasonText({ ...base, contested_by: [{ tier: 'match', class: 'MISMATCH' }] } as InspectResult).detail).toMatch(/기대 품번과 다릅니다/)
    expect(blockReasonText({ ...base, ml: { label: 'ok', confidence: 0.9 }, agreement: false }).detail).toMatch(/불일치/)
    expect(blockReasonText(base).detail).not.toMatch(/불일치/) // 원인을 모르면 «불일치» 라고 하지 않는다
  })
})
