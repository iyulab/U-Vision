import { describe, expect, it } from 'vitest'

import {
  agreementOf,
  classNameOf,
  decidedClassOf,
  labelMapOf,
  labelsOf,
  labelToneOf,
  latestOracleOpinion,
  operativeLabel,
  sameClass,
} from './labels'
import type { StoredLabel } from './types'

describe('classNameOf', () => {
  it('대소문자만 다른 값(ML 의 ng)은 선언된 철자 · OK/NG 로 보인다', () => {
    expect(classNameOf({ classes: [{ id: 'OK' }, { id: 'NG' }] })('ng')).toBe('NG')
    expect(classNameOf({ classes: [{ id: 'OK' }, { id: 'Dent' }] })('dent')).toBe('Dent')
    expect(classNameOf(undefined)('ok')).toBe('OK')
  })

  it('표시 이름이 있으면 그 이름(대소문자 무시), 없으면 시나리오 유형의 말', () => {
    const typed = classNameOf({ classes: [{ id: 'OK' }, { id: 'scratch', label: '긁힘' }, { id: 'dent' }] })
    expect(typed('scratch')).toBe('긁힘')
    expect(typed('SCRATCH')).toBe('긁힘')
    expect(typed('dent')).toBe('dent')
    expect(typed('OK')).toBe('OK')
    expect(classNameOf({ type: 'verification' })('NG')).toBe('불일치')
    expect(classNameOf(undefined)('NG')).toBe('NG')
  })
})

describe('labels', () => {
  it('labelsOf: 불량 유형을 선언한 검사는 클래스 id, 그 밖은 OK/NG', () => {
    const classes = [{ id: 'OK', settleable: true }, { id: 'scratch', must_catch: true }, { id: 'dent', must_catch: true }]
    expect(labelsOf({ classes })).toEqual(['OK', 'scratch', 'dent'])
    expect(labelsOf({})).toEqual(['OK', 'NG'])
    expect(labelsOf(undefined)).toEqual(['OK', 'NG'])
    expect(labelsOf({ type: 'verification', classes: [{ id: 'MATCH' }, { id: 'MISMATCH' }] })).toEqual(['OK', 'NG'])
  })

  it('decidedClassOf: 유형이 있으면 class, 없으면 verdict', () => {
    expect(decidedClassOf({ verdict: 'NG', class: 'dent' })).toBe('dent')
    expect(decidedClassOf({ verdict: 'NG' })).toBe('NG')
  })

  it('sameClass ignores case (ML answers lowercase)', () => {
    expect(sameClass('ng', 'NG')).toBe(true)
    expect(sameClass('dent', 'scratch')).toBe(false)
  })

  it('labelMapOf indexes labels by image_id', () => {
    const labels: StoredLabel[] = [
      { image_id: 'a', label: 'OK', timestamp: 't' },
      { image_id: 'b', label: 'NG', timestamp: 't' },
    ]
    const map = labelMapOf(labels)
    expect(map.get('a')?.label).toBe('OK')
    expect(map.get('b')?.label).toBe('NG')
    expect(map.get('c')).toBeUndefined()
  })

  it('agreementOf compares verdict and label generally', () => {
    expect(agreementOf('OK', undefined)).toBe('unlabeled')
    expect(agreementOf('OK', 'OK')).toBe('match')
    expect(agreementOf('OK', 'NG')).toBe('mismatch')
    expect(agreementOf('NG', 'NG')).toBe('match')
    expect(agreementOf('dent', 'scratch')).toBe('mismatch')
  })

  it('latestOracleOpinion extracts latest oracle event, ignores label/audit modes', () => {
    const l: StoredLabel = {
      image_id: 'a',
      label: 'OK',
      timestamp: 't',
      history: [
        { label: 'OK', by: 'dev', at: 't1', mode: 'label' },
        { label: 'NG', by: 'oracle', at: 't2', mode: 'oracle' },
      ],
    }
    expect(latestOracleOpinion(l)).toBe('NG')
  })

  it('latestOracleOpinion is undefined when no oracle event (or no label)', () => {
    expect(latestOracleOpinion(undefined)).toBeUndefined()
    expect(latestOracleOpinion({ image_id: 'a', label: 'NG', timestamp: 't' })).toBeUndefined()
  })
})

describe('labelToneOf', () => {
  it('오투입 확인은 판정원 답 MATCH 도 좋은 쪽이다(결과 표 판정원 칸이 MATCH 를 빨갛게 칠하지 않게)', () => {
    const tone = labelToneOf({ type: 'verification' })
    expect(tone('MATCH')).toBe('ok')
    expect(tone('OK')).toBe('ok')
    expect(tone('MISMATCH')).toBe('ng')
    expect(tone('NG')).toBe('ng')
  })

  it('검사 · 오투입 확인: OK 는 초록, 나머지(불량 유형 · NG · 불일치)는 빨강', () => {
    const tone = labelToneOf({ type: 'inspection', classes: [{ id: 'OK' }, { id: 'scratch' }] })
    expect(tone('OK')).toBe('ok')
    expect(tone('scratch')).toBe('ng')
    expect(labelToneOf(undefined)('NG')).toBe('ng')
  })

  it('다중 분류: 꼭 잡을 값만 빨강 — 클래스 이름으로 선악을 가리지 않는다(대소문자 무시)', () => {
    const tone = labelToneOf({
      type: 'classification',
      classes: [{ id: 'A100' }, { id: 'NG', settleable: true }, { id: 'reject', must_catch: true }],
    })
    expect(tone('A100')).toBe('ok')
    expect(tone('NG')).toBe('ok') // 이름이 NG 여도 꼭 잡을 값이 아니면 빨강이 아니다
    expect(tone('REJECT')).toBe('ng')
    expect(tone('ghost')).toBe('ok')
  })
})

describe('operativeLabel — 거둔 라벨', () => {
  const event = (mode: string, label: string) => ({ label, by: 'dev', at: '2026-11-29T00:00:00Z', mode })
  const sidecar = (history: ReturnType<typeof event>[], label?: string) => ({ image_id: 'a', timestamp: '2026-11-29T00:00:00Z', label, history })

  it('마지막이 거둠이면 효력 있는 라벨이 없다 — 앞선 라벨 · 오라클 소견이 이력에 남아 있어도', () => {
    expect(operativeLabel(sidecar([event('label', 'OK'), event('oracle', 'NG'), event('retract', '')]))).toBeUndefined()
  })

  it('거둔 뒤 다시 붙인 라벨은 효력이 있다', () => {
    expect(operativeLabel(sidecar([event('label', 'OK'), event('retract', ''), event('label', 'NG')]))).toBe('NG')
  })

  it('거둠 뒤의 감사 · 기권 이벤트는 효력을 되살리지 않는다', () => {
    expect(operativeLabel(sidecar([event('label', 'OK'), event('retract', ''), event('abstain', '')]))).toBeUndefined()
  })
})
