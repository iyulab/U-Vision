import type { Scenario, ScenarioTypeInfo } from './types'

/**
 * 시나리오의 유형 선언 — 서버의 `GET /scenario-types` 에서 고른다. 목록을 아직 못 읽었거나 선언에 없는 유형이면 null
 * (부르는 쪽은 그동안 그 유형에만 있는 칸을 그리지 않는다). 유형이 비어 있으면 검사(서버와 같은 기본값).
 */
export function typeOf(types: ScenarioTypeInfo[] | null | undefined, scenario: Scenario | undefined): ScenarioTypeInfo | null {
  if (!types || !scenario) return null
  const type = scenario.type ?? 'inspection'
  return types.find((t) => t.type === type) ?? null
}
