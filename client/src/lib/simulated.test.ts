import { describe, expect, it } from 'vitest'

import { simulatedNotice } from './simulated'

describe('simulatedNotice', () => {
  it('모의 판정원이 없으면 문구가 없다', () => {
    expect(simulatedNotice(undefined)).toBeNull()
    expect(simulatedNotice(null)).toBeNull()
    expect(simulatedNotice([])).toBeNull()
  })

  it('판정에 답하는 판정원이 모의면 실제 검사가 아님을 앞세우고 역할을 이름으로 적는다', () => {
    expect(simulatedNotice(['vlm', 'ml'])).toBe('모의 판정 — 실제 검사가 아닙니다 (모의로 도는 것: VLM · 전용 모델)')
  })

  it('학습기만 모의면 학습 결과가 실제가 아님을 말한다', () => {
    expect(simulatedNotice(['training'])).toBe('모의 학습기 — 학습 결과 · 지표는 실제가 아닙니다 (모의로 도는 것: 학습기)')
  })

  it('모르는 역할 이름은 그대로 보인다', () => {
    expect(simulatedNotice(['oracle'])).toContain('oracle')
  })

  it('곁의 것만 모의면 실 VLM 의 판정까지 실제가 아니라고 하지 않는다', () => {
    const notice = simulatedNotice(['ml', 'training'])
    expect(notice).toBe('일부가 모의입니다 — 이것이 낸 답은 실제가 아닙니다: 전용 모델 · 학습기')
  })
})
