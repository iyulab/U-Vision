import { describe, expect, it } from 'vitest'

import { labelMapOf } from './labels'
import { hasReviewQueue, pendingReasons, pendingReviewCount, reviewReasonOf, reviewStateOf } from './review'
import type { StoredLabel, StoredResult } from './types'

function result(over: Partial<StoredResult>): StoredResult {
  return {
    scenario_id: 's',
    image_id: 'i',
    verdict: 'OK',
    findings: '',
    confidence: 0.9,
    timestamp: 't',
    image_file: 'i.jpg',
    device_id: '',
    device_label: '',
    ...over,
  }
}

describe('review', () => {
  it("reviewStateOf is 'auto' when ML inactive (requires_review absent)", () => {
    expect(reviewStateOf(result({}), undefined)).toBe('auto')
  })

  it("reviewStateOf is 'auto' when dual-check did not flag review", () => {
    expect(reviewStateOf(result({ requires_review: false }), undefined)).toBe('auto')
  })

  it("reviewStateOf is 'pending' when flagged and not yet labeled", () => {
    const r = result({ image_id: 'a', requires_review: true })
    expect(reviewStateOf(r, undefined)).toBe('pending')
  })

  it("reviewStateOf is 'reviewed' once a human label resolves it", () => {
    const r = result({ image_id: 'a', requires_review: true })
    const label: StoredLabel = { image_id: 'a', label: 'NG', timestamp: 't' }
    expect(reviewStateOf(r, label)).toBe('reviewed')
  })

  it('pendingReviewCount counts only flagged-and-unlabeled rows', () => {
    const results = [
      result({ image_id: 'a', requires_review: true }), // pending
      result({ image_id: 'b', requires_review: true }), // reviewed (labeled below)
      result({ image_id: 'c', requires_review: false }), // auto
      result({ image_id: 'd' }), // auto (ML inactive)
    ]
    const labels = labelMapOf([{ image_id: 'b', label: 'OK', timestamp: 't' }])
    expect(pendingReviewCount(results, labels)).toBe(1)
  })

  it('pendingReviewCount is 0 when nothing is flagged', () => {
    const results = [result({ image_id: 'a' }), result({ image_id: 'b' })]
    expect(pendingReviewCount(results, labelMapOf([]))).toBe(0)
  })

  it('대기 사유는 레코드에 남은 것만으로 — 가르지 못하면 지어내지 않는다', () => {
    const ml = { label: 'ok', confidence: 0.5 }
    expect(reviewReasonOf(result({ abstained: true }))).toBe('기권')
    expect(reviewReasonOf(result({ unjudged: 'vlm_unavailable' }))).toBe('판정 못함')
    expect(reviewReasonOf(result({ ml, agreement: false, posture: 'review_block' }))).toBe('불일치')
    expect(reviewReasonOf(result({ posture: 'review_block' }))).toBe('충돌')
    expect(reviewReasonOf(result({ unlisted_anomaly: '망이 빠짐' }))).toBe('기준에 없는 이상')
    expect(reviewReasonOf(result({ unlisted_anomaly: '망이 빠짐', posture: 'review_block' }))).toBe('충돌')
    expect(reviewReasonOf(result({ ml, agreement: true }))).toBe('확신 낮음')
    expect(reviewReasonOf(result({ ml, agreement: true, posture: 'review_block' }))).toBe('확인 필요')
  })

  it('사유별로 대기만 세고, 전용 모델이 없어도 기다리는 판정이 있으면 큐가 있다', () => {
    const results = [
      result({ image_id: 'a', requires_review: true, abstained: true }),
      result({ image_id: 'b', requires_review: true, abstained: true }),
      result({ image_id: 'c', requires_review: true, posture: 'review_block' }),
      result({ image_id: 'd', requires_review: true, abstained: true }), // 라벨로 해소
    ]
    const labels = labelMapOf([{ image_id: 'd', label: 'OK', timestamp: 't' }])
    expect(pendingReasons(results, labels)).toEqual([['기권', 2], ['충돌', 1]])
    expect(hasReviewQueue(results)).toBe(true)
    expect(hasReviewQueue([result({})])).toBe(false)
  })

  it('oracle-only sidecar(operative 라벨 없음)는 여전히 pending', () => {
    const r = result({ image_id: 'a', requires_review: true })
    const oracleOnly: StoredLabel = {
      image_id: 'a',
      timestamp: 't',
      history: [{ label: 'NG', by: 'oracle', at: 't', mode: 'oracle' }],
    }
    expect(reviewStateOf(r, oracleOnly)).toBe('pending')
  })
})
