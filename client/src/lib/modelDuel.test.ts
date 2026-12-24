import { describe, expect, it } from 'vitest'

import { bySide, duelWaitText, ruleText } from './modelDuel'
import type { DuelItem, ModelDuel, ModelDuelStatus } from './types'

const item = (truth: string, candidate: string, champion: string): DuelItem => ({ date: '2026-12-01', image_id: `${truth}${candidate}${champion}`, truth, candidate, champion })
const duel = { candidate: 'v2', champion: 'v1' } as ModelDuel
const status = (over: Partial<ModelDuelStatus>): ModelDuelStatus => ({ state: 'waiting', candidate: 'v2', champion: 'v1', photos: 19, photos_needed: 30, ...over })
const same = (id: string) => id

describe('bySide', () => {
  it('사진마다 한 갈래에만 들고, 대소문자가 다른 같은 답은 맞힌 것이다', () => {
    const sides = bySide([item('NG', 'ng', 'OK'), item('NG', 'OK', 'NG'), item('OK', 'NG', 'NG'), item('OK', 'OK', 'ok')])
    expect([sides.candidate.length, sides.champion.length, sides.none.length, sides.both.length]).toEqual([1, 1, 1, 1])
  })
})

describe('ruleText', () => {
  it('값과 허용을 함께 말하고, 위 끝이 0 이하면 «분명함» 이라 한다', () => {
    expect(ruleText({ rule: 'error_margin', passed: false, value: 0.0914, limit: 0.02 }, duel, same)).toContain('많아야 9.1%p — 허용 2%p')
    expect(ruleText({ rule: 'error_margin', passed: true, value: 0, limit: 0.02 }, duel, same)).toContain('높지 않은 것이 분명함')
  })

  it('놓치면 안 되는 클래스는 화면 이름으로', () => {
    expect(ruleText({ rule: 'must_catch', passed: true, value: 19, limit: 18, class: 'dent', photos: 20 }, duel, () => '찍힘')).toBe(
      '놓치면 안 되는 «찍힘» 20장 중 v2 19장, v1 18장 잡음',
    )
  })
})

describe('duelWaitText', () => {
  it('모자란 장수와 시험지에 없는 클래스를 말한다', () => {
    expect(duelWaitText(status({}), same)).toContain('19 / 30장 — 11장 모자랍니다')
    const missing = duelWaitText(status({ photos: 34, missing_classes: ['NG'] }), same)
    expect(missing).toContain('«NG» 사진이 시험지에 한 장도 없습니다')
    expect(missing).not.toContain('모자랍니다')
  })

  it('실패는 까닭을 보이고, 겨루지 않는 설치와 끝난 겨루기는 줄이 없다', () => {
    expect(duelWaitText(status({ state: 'failed', last_attempt: { candidate: 'v2', champion: 'v1', at: '', detail: 'connection refused' } }), same)).toContain('connection refused')
    expect(duelWaitText(status({ state: 'off' }), same)).toBeNull()
    expect(duelWaitText(status({ state: 'decided' }), same)).toBeNull()
  })
})
