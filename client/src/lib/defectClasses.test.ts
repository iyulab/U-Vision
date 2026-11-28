import { describe, expect, it } from 'vitest'

import { defectsOf } from './defectClasses'

describe('defectsOf', () => {
  it('검사가 OK 밖에 둔 유형(표시 이름 포함), 이분 판정 · 오투입 확인은 빈 목록', () => {
    expect(defectsOf({ classes: [{ id: 'OK' }, { id: 'scratch', label: '긁힘' }, { id: 'dent' }] })).toEqual([
      { id: 'scratch', label: '긁힘' },
      { id: 'dent' },
    ])
    expect(defectsOf({ classes: [{ id: 'OK' }, { id: 'NG' }] })).toEqual([])
    expect(defectsOf({})).toEqual([])
    expect(defectsOf({ type: 'verification', classes: [{ id: 'MATCH' }, { id: 'MISMATCH' }] })).toEqual([])
  })

  it('NG 하나에 표시 이름을 붙였으면 그 이름을 지키려고 목록에 남긴다', () => {
    expect(defectsOf({ classes: [{ id: 'OK' }, { id: 'NG', label: '불량' }] })).toEqual([{ id: 'NG', label: '불량' }])
  })
})
