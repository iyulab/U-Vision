import { listLabels, listResults, listSources } from './api'
import { localDayOf } from './localDay'
import { takenAt } from './resultFilter'

/**
 * 한 화면의 결과 — 현지 하루에 걸친 폴더들에서 그 하루만 거른 것, 찍은 시각의 늦은 것부터. 라벨 · 사진 · 근거는 레코드가 든 폴더로
 * 찾아야 하므로 어느 폴더의 것인지 함께 둔다.
 */
export async function loadResults(scenarioId: string, dates: string[], localDay: string) {
  const folders = await Promise.all(dates.map((d) => listResults(scenarioId, d)))
  const dateOf = new Map<string, string>()
  const results = folders.flatMap((items, i) =>
    items.filter((r) => {
      if (localDayOf(r.timestamp) !== localDay) return false
      dateOf.set(r.image_id, dates[i])
      return true
    }),
  )
  results.sort((a, b) => takenAt(b).getTime() - takenAt(a).getTime())
  return { results, dateOf }
}

/** 그 폴더들의 사람 라벨. */
export const loadLabels = async (scenarioId: string, dates: string[]) =>
  (await Promise.all(dates.map((d) => listLabels(scenarioId, d)))).flat()

/** 그 폴더들의 판정원별 답. */
export const loadSources = async (scenarioId: string, dates: string[]) =>
  (await Promise.all(dates.map((d) => listSources(scenarioId, d)))).flat()
