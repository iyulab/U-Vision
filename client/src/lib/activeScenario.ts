import type { Scenario } from './types'

/**
 * 운영 화면의 활성 시나리오 선택을 localStorage 에 보존한다.
 *
 * ⚠️ **id 문자열만** 저장한다(시나리오 객체 아님) — 객체는 관리자가 수정하는 순간 stale 된다.
 * 표시용 객체는 항상 live 목록에서 해석한다.
 */
const KEY = 'uvision.activeScenarioId'

export function getStoredScenarioId(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null // private 모드 등 localStorage 불가 — graceful
  }
}

export function setStoredScenarioId(id: string): void {
  try {
    localStorage.setItem(KEY, id)
  } catch {
    /* 저장 실패는 무시 — 세션 내 선택은 호출부 state 가 유지 */
  }
}

export function clearStoredScenarioId(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* noop */
  }
}

/**
 * 작업자 화면에서 고를 수 있는 시나리오 — 스트림 감시(`monitoring`)는 사진 한 장을 판정하지 않고 엣지 노드가 규칙으로 사건을 내므로
 * 촬영 화면의 선택지가 아니다(`/inspect` 도 400). 관리 콘솔의 시나리오 목록에는 그대로 보인다.
 */
export function operableScenarios(scenarios: Scenario[]): Scenario[] {
  return scenarios.filter((s) => s.type !== 'monitoring')
}

/**
 * 저장된 id 를 live 목록과 대조해 활성 시나리오를 해석한다(부수효과 없음).
 * - 저장 id 가 목록에 있으면 그것
 * - 고른 적이 없으면(최초 실행) 하나뿐일 때만 그것, 둘 이상이면 null — 고르기 전에 찍으면 다른 기준의 판정이 기록에 남는다
 * - 고른 것이 목록에 없으면(삭제됨) null — 다른 기준으로 말없이 판정하지 않게 호출부가 다시 고르게 한다
 */
export function resolveActiveScenario(
  scenarios: Scenario[],
  storedId: string | null,
): Scenario | null {
  if (storedId === null) return scenarios.length === 1 ? scenarios[0] : null
  return scenarios.find((s) => s.scenario_id === storedId) ?? null
}
