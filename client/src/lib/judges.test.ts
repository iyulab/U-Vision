import { describe, expect, it } from 'vitest'

import { describeJudge, judgeChip } from './judges'
import type { JudgeStatus } from './types'

const base = (over: Partial<JudgeStatus> = {}): JudgeStatus => ({
  role: 'ml',
  provider: 'mloop',
  enabled: true,
  simulated: false,
  consecutive_failures: 0,
  ...over,
})

describe('judgeChip — 꺼짐 · 모의 · 오류를 가른다', () => {
  it('꺼진 판정원은 오류가 아니라 꺼짐이다', () => {
    expect(judgeChip(base({ enabled: false, provider: 'none' }))).toBe('off')
  })

  it('모의는 오류 기록이 있어도 모의로 보인다', () => {
    expect(judgeChip(base({ provider: 'mock', simulated: true, consecutive_failures: 2 }))).toBe('mock')
  })

  it('연속 실패가 있으면 오류다', () => {
    expect(judgeChip(base({ last_success_at: '2026-12-03T10:00:00Z', last_error_at: '2026-12-03T09:00:00Z', consecutive_failures: 3 }))).toBe('error')
  })

  it('마지막 오류가 마지막 성공보다 늦으면 오류다', () => {
    expect(judgeChip(base({ last_success_at: '2026-12-03T09:00:00Z', last_error_at: '2026-12-03T10:00:00Z' }))).toBe('error')
  })

  it('성공이 오류보다 늦고 연속 실패가 없으면 연결됨이다', () => {
    expect(judgeChip(base({ last_success_at: '2026-12-03T10:00:00Z', last_error_at: '2026-12-03T09:00:00Z' }))).toBe('ok')
  })

  it('답은 오지만 오래 걸리면 «연결됨» 이 아니라 느림이다', () => {
    const slow = base({ role: 'vlm', last_success_at: '2026-12-03T10:00:00Z', last_duration_ms: 44_800 })
    expect(judgeChip(slow)).toBe('slow')
    expect(describeJudge(slow).rows).toContainEqual(['마지막 응답에 걸린 시간', '44.8초'])
    expect(judgeChip({ ...slow, last_duration_ms: 3_000 })).toBe('ok')
  })

  it('엔진이 시작된 뒤 부르지 않았으면 «아직 호출 없음»', () => {
    expect(judgeChip(base())).toBe('idle')
  })
})

describe('describeJudge', () => {
  it('꺼진 칸은 방식만 보이고 뜻과 켜는 설정을 알린다', () => {
    const v = describeJudge(base({ role: 'training', enabled: false, provider: 'none' }))
    expect(v.chipText).toBe('꺼짐')
    expect(v.rows).toEqual([['방식', 'none']])
    expect(v.note).toContain('후보로 등록')
    expect(v.setting).toBe('UVision:Training:Provider')
  })

  it('오류 칸은 마지막 오류의 사유와 연속 실패 수, 판정에 미치는 영향을 보인다', () => {
    const v = describeJudge(base({ endpoint: 'http://ml-box:8081', last_error_at: '2026-12-03T10:00:00Z', last_error: '연결 거부', consecutive_failures: 41 }))
    expect(v.rows.find(([k]) => k === '끝점')?.[1]).toBe('http://ml-box:8081')
    const last = v.rows.find(([k]) => k === '마지막 오류')?.[1] ?? ''
    expect(last).toContain('연결 거부')
    expect(last).toContain('41건 연속 실패')
    expect(v.note).toContain('VLM 단독')
  })

  it('모의 칸은 격상 근거로 쓰지 말라고 한다', () => {
    const v = describeJudge(base({ role: 'vlm', provider: 'mock', simulated: true }))
    expect(v.chipText).toBe('모의')
    expect(v.note).toContain('격상 근거')
    expect(v.setting).toBe('VLM_PROVIDER')
  })

  it('VLM 이 답하지 않으면 켜는 이름이 아니라 주소 · 모델 · 키를 가리킨다', () => {
    const v = describeJudge(base({ role: 'vlm', provider: 'openai-compatible', last_error_at: '2026-12-03T10:00:00Z', consecutive_failures: 1 }))
    expect(v.setting).toContain('VLM_ENDPOINT')
    expect(v.setting).not.toContain('VLM_PROVIDER')
  })
})
