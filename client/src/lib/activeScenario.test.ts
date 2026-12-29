import { describe, expect, it } from 'vitest'
import { operableScenarios, resolveActiveScenario } from './activeScenario'
import type { Scenario } from './types'

const scenario = (id: string, type?: string) => ({ scenario_id: id, name: id, type }) as Scenario

describe('operableScenarios', () => {
  it('hides stream-monitoring scenarios from the capture screen but keeps everything else', () => {
    const list = [scenario('a'), scenario('watch', 'monitoring'), scenario('b', 'counting'), scenario('c', 'verification')]
    expect(operableScenarios(list).map((s) => s.scenario_id)).toEqual(['a', 'b', 'c'])
  })

  it('never lets a monitoring scenario become the active one, even if it was stored', () => {
    const list = operableScenarios([scenario('watch', 'monitoring'), scenario('a')])
    expect(resolveActiveScenario(list, 'watch')).toBeNull()
    expect(resolveActiveScenario(operableScenarios([scenario('watch', 'monitoring')]), 'watch')).toBeNull()
  })
})

describe('resolveActiveScenario', () => {
  it('고른 적이 없으면 하나뿐일 때만 저절로 쓰고, 둘 이상이면 사람이 고른다', () => {
    expect(resolveActiveScenario([scenario('a')], null)?.scenario_id).toBe('a')
    expect(resolveActiveScenario([scenario('a'), scenario('b')], null)).toBeNull()
    expect(resolveActiveScenario([], null)).toBeNull()
  })

  it('고른 것이 지워졌으면 다른 것으로 넘어가지 않는다', () => {
    const list = [scenario('a'), scenario('b')]
    expect(resolveActiveScenario(list, 'b')?.scenario_id).toBe('b')
    expect(resolveActiveScenario(list, 'gone')).toBeNull()
  })
})
