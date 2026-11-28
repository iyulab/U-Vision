import { describe, expect, it } from 'vitest'

import { correctionChoices, recordDateOf } from './quickCorrection'

describe('correctionChoices', () => {
  it('이분 판정 — 판정과 다른 쪽 하나', () => {
    expect(correctionChoices({ verdict: 'OK' }, ['OK', 'NG'])).toEqual(['NG'])
    expect(correctionChoices({ verdict: 'NG' }, ['OK', 'NG'])).toEqual(['OK'])
  })

  it('결과 v2 의 클래스가 라벨이면 그 클래스를 뺀다 — 불량 유형 · 다중 분류', () => {
    expect(correctionChoices({ verdict: 'NG', class_label: 'scratch' }, ['OK', 'scratch', 'no_hole'])).toEqual([
      'OK',
      'no_hole',
    ])
    expect(correctionChoices({ verdict: 'OK', class_label: 'a100' }, ['A100', 'B200'])).toEqual(['B200'])
  })

  it('오투입 확인 — 클래스(MATCH)는 라벨이 아니라 OK/NG 보기로 뺀다', () => {
    expect(correctionChoices({ verdict: 'OK', class_label: 'MATCH' }, ['OK', 'NG'])).toEqual(['NG'])
  })

  it('불량 유형을 나누는 검사를 v1 으로 판정해 유형을 모르는 NG — 어느 유형인지 몰라 아무것도 빼지 않는다', () => {
    expect(correctionChoices({ verdict: 'NG' }, ['OK', 'scratch', 'no_hole'])).toEqual(['OK', 'scratch', 'no_hole'])
  })
})

describe('correctionChoices — 기권', () => {
  it('판정이 없으니 어느 라벨도 빼지 않는다(NG 를 고르면 사람이 NG 로 정한 것)', () => {
    expect(correctionChoices({ verdict: 'NG', abstained: true }, ['OK', 'NG'])).toEqual(['OK', 'NG'])
    expect(correctionChoices({ verdict: 'NG' }, ['OK', 'NG'])).toEqual(['OK'])
  })
})

describe('recordDateOf', () => {
  it('서버가 받은 시각의 UTC 날짜 — 날짜 폴더와 같은 규칙', () => {
    expect(recordDateOf('2026-11-28T23:30:00.0000000Z')).toBe('2026-11-28')
    expect(recordDateOf('2026-11-29T08:30:00+09:00')).toBe('2026-11-28')
  })
})
