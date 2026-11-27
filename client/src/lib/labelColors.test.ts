import { describe, expect, it } from 'vitest'

import { addLateAlert } from './lateResults'
import { autoColorAt, CLASS_COLORS, classColorOf, isClassColor } from './labelColors'
import type { InspectResult, InspectResultV2 } from './types'
import { toInspectResult } from './verification'

describe('classColorOf', () => {
  const classes = [{ id: 'L400', color: 'pink' }, { id: 'L500' }, { id: 'L600', color: 'red' }]

  it('정한 색 토큰은 그 색, 정하지 않았거나 모르는 토큰은 클래스 순서대로 팔레트를 돈다', () => {
    expect(classColorOf(classes, 'l400')).toBe(CLASS_COLORS.pink)
    expect(classColorOf(classes, 'L500')).toBe(CLASS_COLORS[autoColorAt(1)])
    expect(classColorOf(classes, 'L600')).toBe(CLASS_COLORS[autoColorAt(2)])
    expect(classColorOf(classes, 'nope')).toBeUndefined()
  })

  it('팔레트에 상태 색(빨강 · 노랑 · 초록) 이름이 없다', () => {
    for (const status of ['red', 'yellow', 'amber', 'green', 'emerald']) expect(isClassColor(status)).toBe(false)
  })
})

describe('반응(alert)', () => {
  const v2 = (cls: string, alert?: 'notice' | 'stop'): InspectResultV2 =>
    ({ decision_id: 'img_1', scenario_id: 's', timestamp: 't', class: cls, verdict: 'OK', confidence: 0.9, alert }) as InspectResultV2

  it('결과 v2 의 반응과 클래스 식별 색을 운영 결과로 옮긴다', () => {
    const r = toInspectResult(v2('L400', 'stop'), [{ id: 'L400', color: 'teal' }, { id: 'L500' }])
    expect(r.alert).toBe('stop')
    expect(r.class_color).toBe(CLASS_COLORS.teal)
    expect(r.verdict).toBe('OK') // 경보는 OK/NG 보기를 바꾸지 않는다
    expect(toInspectResult(v2('L500'), [{ id: 'L400' }, { id: 'L500' }]).alert).toBeUndefined()
  })

  it('늦게 판정된 반응 클래스는 OK 보기여도 늦은 알림에 남는다', () => {
    const ok = { verdict: 'OK', image_id: 'a' } as InspectResult
    expect(addLateAlert([], ok)).toEqual([])
    expect(addLateAlert([], { ...ok, alert: 'notice' })).toHaveLength(1)
  })
})
