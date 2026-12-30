import { addDays, localDayOf } from './localDay'
import type { ScenarioResultsSummary } from './types'

/** 추세가 보이는 날수 — 마지막 날을 포함해 두 주. */
export const TREND_DAYS = 14

export interface TrendDay {
  day: string
  total: number
  /** 이 날의 기록을 다 읽었는가 — 아직이면 «검사 없음» 이 아니라 모르는 것이다. */
  read: boolean
  /** 판정이 난 것 — 보류 · 판정 못함은 뺀다. */
  decided: number
  ng: number
  /** OK 로 판정했는데 사람이 불량으로 고친 것. */
  missed: number
  /** 불량 비율(0~1) — 판정이 난 것이 없으면 null. */
  rate: number | null
}

/** 시간 칸을 이 기기의 날로 모은다 — 검사가 없는 날도 자리를 남긴다. `read` 는 마지막 날부터 거슬러 읽은 날수. */
export function trendDays(hours: ScenarioResultsSummary['hours'], last: string, read = TREND_DAYS): TrendDay[] {
  const days = new Map<string, TrendDay>()
  for (let back = TREND_DAYS - 1; back >= 0; back--) {
    const day = addDays(last, -back)
    days.set(day, { day, read: back < read, total: 0, decided: 0, ng: 0, missed: 0, rate: null })
  }
  for (const h of hours) {
    const d = days.get(localDayOf(h.start))
    if (d === undefined) continue
    d.total += h.total
    d.decided += h.total - (h.held ?? 0)
    d.ng += h.ng
    d.missed += h.missed ?? 0
  }
  for (const d of days.values()) d.rate = d.decided === 0 ? null : d.ng / d.decided
  return [...days.values()]
}
