import { describe, expect, it } from 'vitest'
import { canCaptureNext, isInspectionFree, shouldTriggerCapture } from './capturePolicy'

describe('isInspectionFree', () => {
  it('idle/done/error/rejected는 free', () => {
    expect(isInspectionFree('idle')).toBe(true)
    expect(isInspectionFree('done')).toBe(true)
    expect(isInspectionFree('error')).toBe(true)
    expect(isInspectionFree('rejected')).toBe(true)
  })
  it('capturing/uploading은 busy', () => {
    expect(isInspectionFree('capturing')).toBe(false)
    expect(isInspectionFree('uploading')).toBe(false)
  })
  it('unavailable은 free (라인 계속, 작업자 물리 보류)', () => {
    expect(isInspectionFree('unavailable')).toBe(true)
  })
})

describe('shouldTriggerCapture', () => {
  const base = { isStill: true, capturedEpisode: false, phase: 'idle' as const, enabled: true }

  it('정지 + 미촬영 + free + enabled → 발화', () => {
    expect(shouldTriggerCapture(base)).toBe(true)
  })
  it('이미 이 에피소드 촬영함 → 발화 안 함(double-fire 방지)', () => {
    expect(shouldTriggerCapture({ ...base, capturedEpisode: true })).toBe(false)
  })
  it('앞 제품을 판정하는 중에도 발화한다 — 판정이 느려도 제품을 놓치지 않는다', () => {
    expect(shouldTriggerCapture({ ...base, phase: 'uploading' })).toBe(true)
  })
  it('사진을 뜨는 중 · 차단 게이트 · 대기가 상한에 닿았으면 발화하지 않는다', () => {
    expect(canCaptureNext('capturing')).toBe(false)
    expect(shouldTriggerCapture({ ...base, phase: 'blocked' })).toBe(false)
    expect(shouldTriggerCapture({ ...base, backlogFull: true })).toBe(false)
  })
  it('정지 아님 → 발화 안 함', () => {
    expect(shouldTriggerCapture({ ...base, isStill: false })).toBe(false)
  })
  it('비활성(수동 모드) → 발화 안 함', () => {
    expect(shouldTriggerCapture({ ...base, enabled: false })).toBe(false)
  })
})

describe('capturePolicy blocked gate', () => {
  it('blocked is NOT free (holds continuous capture)', () => {
    expect(isInspectionFree('blocked')).toBe(false)
  })
  it('done remains free', () => {
    expect(isInspectionFree('done')).toBe(true)
  })
})
