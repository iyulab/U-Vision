import type { Scenario } from './types'

/**
 * 시나리오 목록 사본 — 성공적으로 읽을 때마다 기기에 갱신해 두고, 서버가 안 닿는 채로 앱을 열면 그것으로 촬영만 한다(오프라인 시작,
 * 원장 D-148 ⑥). 서비스 워커가 앱 셸은 이미 서빙하므로 모자란 것은 이 목록뿐이다. 판정은 항상 연결된 뒤 **서버의 현재 설정**으로 한다 —
 * 캡처는 시나리오 id 만 실어 보낸다.
 */
const KEY = 'u-vision.scenario-cache.v1'

export interface ScenarioCache {
  /** 마지막으로 서버에서 읽은 시각(ISO). */
  syncedAt: string
  scenarios: Scenario[]
}

export function saveScenarioCache(scenarios: Scenario[], now: Date = new Date()): void {
  try {
    const cache: ScenarioCache = { syncedAt: now.toISOString(), scenarios }
    localStorage.setItem(KEY, JSON.stringify(cache))
  } catch {
    // 저장 공간이 없거나 막힌 환경 — 사본이 없을 뿐이다(오프라인 시작을 못 할 뿐 온라인 동작은 그대로).
  }
}

/** 저장된 사본. 없거나 모양이 틀리면 null(부분적으로 읽지 않는다). */
export function loadScenarioCache(): ScenarioCache | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const { syncedAt, scenarios } = parsed as Record<string, unknown>
    if (typeof syncedAt !== 'string' || Number.isNaN(Date.parse(syncedAt)) || !Array.isArray(scenarios)) return null
    return { syncedAt, scenarios: scenarios as Scenario[] }
  } catch {
    return null
  }
}

/** «어제 17:40» · «오늘 09:12» · «11월 27일 17:40» — 기기의 현지 날짜 기준. */
export function syncedLabel(iso: string, now: Date = new Date()): string {
  const at = new Date(iso)
  const clock = at.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diffDays = Math.round((day(now) - day(at)) / 86_400_000)
  if (diffDays === 0) return `오늘 ${clock}`
  if (diffDays === 1) return `어제 ${clock}`
  return `${at.getMonth() + 1}월 ${at.getDate()}일 ${clock}`
}
