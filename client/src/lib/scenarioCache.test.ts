import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { loadScenarioCache, saveScenarioCache, syncedLabel } from './scenarioCache'
import type { Scenario } from './types'

const scenario = { scenario_id: 'flange', name: '플랜지 외관 검사' } as Scenario

beforeEach(() => localStorage.clear())
afterEach(() => localStorage.clear())

describe('scenarioCache — 오프라인 시작용 목록 사본', () => {
  it('성공적으로 읽은 목록과 동기 시각을 저장하고 그대로 돌려준다', () => {
    saveScenarioCache([scenario], new Date('2026-11-28T08:40:00Z'))
    expect(loadScenarioCache()).toEqual({ syncedAt: '2026-11-28T08:40:00.000Z', scenarios: [scenario] })
  })

  it('저장된 것이 없으면 null', () => {
    expect(loadScenarioCache()).toBeNull()
  })

  it('깨졌거나 모양이 틀린 사본은 부분적으로 읽지 않고 null', () => {
    localStorage.setItem('u-vision.scenario-cache.v1', '{ 깨짐')
    expect(loadScenarioCache()).toBeNull()
    localStorage.setItem('u-vision.scenario-cache.v1', JSON.stringify({ syncedAt: '아님', scenarios: [] }))
    expect(loadScenarioCache()).toBeNull()
    localStorage.setItem('u-vision.scenario-cache.v1', JSON.stringify({ syncedAt: '2026-11-28T08:40:00Z', scenarios: '목록 아님' }))
    expect(loadScenarioCache()).toBeNull()
  })

  it('다시 저장하면 이전 목록을 덮는다(서버 목록이 정본)', () => {
    saveScenarioCache([scenario], new Date('2026-11-28T08:40:00Z'))
    saveScenarioCache([], new Date('2026-11-29T08:40:00Z'))
    expect(loadScenarioCache()?.scenarios).toEqual([])
  })
})

describe('syncedLabel', () => {
  const now = new Date(2026, 10, 29, 10, 0, 0) // 기기의 현지 날짜 기준
  it('오늘 · 어제 · 그 전', () => {
    expect(syncedLabel(new Date(2026, 10, 29, 9, 12).toISOString(), now)).toBe('오늘 09:12')
    expect(syncedLabel(new Date(2026, 10, 28, 17, 40).toISOString(), now)).toBe('어제 17:40')
    expect(syncedLabel(new Date(2026, 10, 27, 17, 40).toISOString(), now)).toBe('11월 27일 17:40')
  })
})
