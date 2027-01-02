import { csvOf } from './csvExport'
import { addDays } from './localDay'
import type { ScenarioResultsSummary } from './types'

/** 한 번에 뽑는 가장 긴 기간(일) — 하루씩 모두 읽으므로 끝을 둔다. 석 달(분기)이 든다. */
export const LONGEST_PERIOD = 92

/** 세는 칸 — 더하면 기간의 합계가 되는 것만. */
const COUNTS = ['total', 'ok', 'ng', 'abstained', 'unjudged', 'labeled', 'corrected', 'corrected_to_ng', 'corrected_to_ok', 'pending'] as const
export type PeriodCounts = Record<(typeof COUNTS)[number], number>
export interface PeriodSum extends PeriodCounts {
  scenario_id: string
  classes: ScenarioResultsSummary['classes']
}

/** 두 날 사이의 날수(양 끝 포함) — 서머타임이 끼어도 달력의 날을 센다. */
export const daysBetween = (first: string, last: string): number => Math.round((Date.parse(last) - Date.parse(first)) / 86_400_000) + 1

/** 날마다의 요약을 시나리오마다 더한다 — 검사가 있는 것만, 많은 순. */
export function sumPeriod(pages: ScenarioResultsSummary[][]): PeriodSum[] {
  const sums = new Map<string, PeriodSum>()
  for (const s of pages.flat()) {
    if (s.total === 0) continue
    const sum = sums.get(s.scenario_id)
    if (sum === undefined) {
      sums.set(s.scenario_id, { ...s, classes: s.classes.map((c) => ({ ...c })) })
      continue
    }
    for (const k of COUNTS) sum[k] += s[k]
    for (const c of s.classes) {
      const at = sum.classes.find((x) => x.class === c.class)
      if (at === undefined) sum.classes.push({ ...c })
      else {
        at.total += c.total
        at.ng += c.ng
      }
    }
  }
  return [...sums.values()].sort((a, b) => b.total - a.total)
}

/** 날마다 한 줄의 CSV(이른 날부터) — 검사가 없는 날은 줄이 없다. `pages` 는 마지막 날부터 거슬러 읽은 것. */
export function periodToCsv(pages: ScenarioResultsSummary[][], last: string, nameOf: (id: string) => string): string {
  const rows = pages
    .flatMap((day, back) => day.filter((s) => s.total > 0).map((s) => [addDays(last, -back), s.scenario_id, nameOf(s.scenario_id), ...COUNTS.map((k) => s[k])]))
    .reverse()
  return csvOf([['date', 'scenario_id', 'scenario', ...COUNTS], ...rows])
}
