import { DetectionUnavailableError, judgeHeld, listUnjudged, NetworkError } from './api'
import { unavailableReasonText } from '../components/unavailablePanel'
import type { UnjudgedCapture } from './types'

/** 한 시나리오에서 이만큼 이어서 판정하지 못하면 그 시나리오는 멈춘다 — 한 장이 유난히 안 되는 것과 판정원이 아직 내려가 있는 것을 가른다. */
export const GIVE_UP_AFTER = 3

export interface JudgeHeldProgress {
  /** 이번에 판정할 것으로 읽힌 수(실행하며 늘 수 있다 — 도는 사이에도 쌓인다). */
  total: number
  /** 손을 댄 수 — 판정됐거나 이번에는 못 한 것. */
  done: number
  judged: number
  /** 판정된 것 가운데 사람이 볼 것 — 자동 판정이 괜찮다고 하지 않았거나 확인을 기다린다. */
  attention: number
  /** 다시 시도해도 풀리지 않는 거절(시나리오가 바뀌었다 …) — 사람이 정해야 한다. */
  refused: number
  /** 판정원 · 서버가 아직 답하지 못해 그대로 남은 수. */
  waiting: number
  /** 끝내 판정하지 못하고 넘어간 시나리오와 그 까닭. */
  reasons: { scenarioId: string; reason: string }[]
  /** 서버에 닿지 못해 전부 멈췄다. */
  offline: boolean
}

const NOTHING: JudgeHeldProgress = { total: 0, done: 0, judged: 0, attention: 0, refused: 0, waiting: 0, reasons: [], offline: false }

/**
 * 판정하지 못하고 남은 캡처를 먼저 받은 것부터 한 장씩 판정한다. 한 장씩인 까닭 — 지금 찍고 있는 제품의 판정이 같은 판정원을 쓴다.
 * 서버가 레코드마다 한 번만 판정하므로 중간에 멈추거나 두 곳에서 함께 눌러도 두 번 판정되지 않는다. 시나리오마다 따로 읽는다 —
 * 한 시나리오의 판정원이 내려가 있어도 다른 시나리오는 끝까지 간다.
 */
export async function judgeHeldCaptures(
  scenarioIds: string[],
  onProgress: (p: JudgeHeldProgress) => void,
  stopped: () => boolean,
): Promise<JudgeHeldProgress> {
  let p = NOTHING
  const report = (change: Partial<JudgeHeldProgress>) => {
    p = { ...p, ...change }
    onProgress(p)
  }
  for (const scenarioId of scenarioIds) {
    const tried = new Set<string>()
    let failedInARow = 0
    let giveUp = false
    let why = ''
    while (!giveUp && !stopped()) {
      let page: UnjudgedCapture[]
      try {
        const list = await listUnjudged(scenarioId)
        page = list.items.filter((i) => !tried.has(i.image_id))
        // 이번에 못 한 것도 목록에 남아 있다 — 손대지 않은 것만 더한다.
        if (tried.size === 0) report({ total: p.total + list.total })
        else if (page.length > 0) report({ total: Math.max(p.total, p.done + page.length) })
      } catch (e) {
        report({ offline: e instanceof TypeError, reasons: [...p.reasons, { scenarioId, reason: e instanceof Error ? e.message : '목록을 읽지 못했습니다' }] })
        if (e instanceof TypeError) return p
        break
      }
      if (page.length === 0) break
      for (const item of page) {
        if (stopped()) return p
        tried.add(item.image_id)
        try {
          const result = await judgeHeld(item)
          failedInARow = 0
          report({ done: p.done + 1, judged: p.judged + 1, attention: p.attention + (needsLook(result) ? 1 : 0) })
        } catch (e) {
          if (e instanceof NetworkError) {
            report({ offline: true })
            return p
          }
          const refused = !(e instanceof DetectionUnavailableError) && isRefusal(e)
          if (refused) {
            failedInARow = 0
            report({ done: p.done + 1, refused: p.refused + 1 })
            continue
          }
          report({ done: p.done + 1, waiting: p.waiting + 1 })
          why = e instanceof DetectionUnavailableError ? unavailableReasonText(e.reason) : e instanceof Error ? e.message : '판정 실패'
          if (++failedInARow < GIVE_UP_AFTER) continue
          giveUp = true
          break
        }
      }
    }
    // 마지막까지 답을 받지 못했으면 까닭을 남긴다 — 남은 것이 몇 장뿐이라 멈출 만큼 이어지지 않았어도 같다.
    if (failedInARow > 0) report({ reasons: [...p.reasons, { scenarioId, reason: why }] })
  }
  return p
}

const isRefusal = (e: unknown) => typeof (e as { status?: unknown } | null)?.status === 'number' && (e as { status: number }).status < 500

/** 자동 판정이 괜찮다고 하지 않았거나 사람 확인을 기다리는가. 다중 분류는 서버가 준 OK/NG 보기로 읽는다. */
export function needsLook(r: Awaited<ReturnType<typeof judgeHeld>>): boolean {
  if (r.abstained || r.requires_review || r.posture === 'review_block' || r.alert !== undefined) return true
  return r.verdict !== undefined ? r.verdict === 'NG' : r.class !== 'OK' && r.class !== 'MATCH'
}
