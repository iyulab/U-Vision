import { listLabels, listResults, listScenarios, listUnjudged } from './api'
import { classNameOf, operativeLabel } from './labels'
import { entryFromResult, type LedgerEntry } from './pendingLedger'
import { recordDateOf } from './quickCorrection'
import type { InspectResult, Scenario, StoredResult } from './types'

/** 장부의 «판정 못함» 가운데 그 뒤 서버에서 끝난 것. */
export interface CaughtUp {
  /** 볼 것으로 밝혀졌다(NG · 검토 대기 · 경보 · 기권) — 같은 자리의 항목을 바꾼다. */
  changed: LedgerEntry[]
  /** 확인할 것이 없어졌다(OK 로 판정됐거나 사람이 이미 정했다) — 장부에서 내린다. */
  settled: string[]
}

type Held = LedgerEntry & { imageId: string; serverTimestamp: string }

/** 서버에 사진이 남아 있어 나중에 판정될 수 있는 «판정 못함». */
export const isHeld = (e: LedgerEntry): e is Held =>
  e.kind === 'unjudged' && e.acknowledgedAt === undefined && e.imageId !== undefined && e.serverTimestamp !== undefined

/**
 * 판정하지 못해 장부에 남은 캡처가 그 뒤 판정됐는지 서버에 묻는다. 다시 판정은 관리 화면이나 다른 기기에서 누르므로, 묻지 않으면 찍은
 * 태블릿은 불량으로 밝혀진 것도 모른 채 «판정 못함» 만 보인다. 판정을 부르지 않는다 — 기다리는 목록과 기록만 읽는다.
 */
export async function catchUp(entries: LedgerEntry[], now: () => string = () => new Date().toISOString()): Promise<CaughtUp> {
  const out: CaughtUp = { changed: [], settled: [] }
  const byScenario = groupBy(entries.filter(isHeld), (e) => e.scenarioId)
  let scenarios: Scenario[] | null = null
  for (const [scenarioId, held] of byScenario) {
    const waiting = await listUnjudged(scenarioId)
    const still = new Set(waiting.items.map((i) => i.image_id))
    // 목록이 잘렸으면 거기 없는 것이 «끝났다» 는 뜻은 아니다 — 기록이 말해 준다(아래에서 `unjudged` 로 가른다).
    const gone = held.filter((e) => !still.has(e.imageId))
    for (const [date, group] of groupBy(gone, (e) => recordDateOf(e.serverTimestamp))) {
      const [records, labels] = await Promise.all([listResults(scenarioId, date), listLabels(scenarioId, date)])
      const recordOf = new Map(records.map((r) => [r.image_id, r]))
      const decided = new Set(labels.filter((l) => operativeLabel(l)).map((l) => l.image_id))
      for (const e of group) {
        const record = recordOf.get(e.imageId)
        if (record === undefined) continue // 기록이 지워졌다 — 이 항목이 유일한 흔적이다
        if (decided.has(e.imageId)) out.settled.push(e.id)
        else if (!record.unjudged) {
          scenarios ??= await listScenarios()
          const entry = entryFromResult(e.id, e.capturedAt, scenarioId, toResult(record, scenarios.find((s) => s.scenario_id === scenarioId)), now(), e.thumb)
          if (entry === null) out.settled.push(e.id)
          else out.changed.push({ ...entry, judgedLater: true })
        }
      }
    }
  }
  return out
}

function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item])
  return groups
}

/** 기록을 장부가 읽는 결과로 — 이름은 시나리오가 붙인 것. */
function toResult(r: StoredResult, scenario: Scenario | undefined): InspectResult {
  const { alert, ...rest } = r
  return {
    ...rest,
    ...(alert === 'notice' || alert === 'stop' ? { alert } : {}),
    abstained: r.abstained === true,
    class_name: classNameOf(scenario)(r.class ?? r.verdict),
  }
}
