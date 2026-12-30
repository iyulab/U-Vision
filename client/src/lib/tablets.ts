import { shortTime } from './judges'
import type { TabletState } from './types'

/** 이만큼 조용하면 꺼졌거나 끊긴 것으로 본다 — 기기는 1분마다 알린다(`REPORT_EVERY_MS`). */
export const QUIET_AFTER_S = 180
/** 남은 것 없이 이보다 오래 조용한 기기는 말하지 않는다 — 쓰지 않는 태블릿이 날마다 보이지 않게. */
const FORGET_IDLE_AFTER_S = 24 * 3600

export interface TabletLine {
  id: string
  text: string
  /** wait = 남은 캡처가 있다 · quiet = 소식이 없어 모른다. */
  kind: 'wait' | 'quiet'
}

export interface TabletSummary {
  lines: TabletLine[]
  /** 지금 이어져 있고 남은 것이 없는 기기 수. */
  clear: number
}

const nameOf = (t: TabletState) => t.device_label || `이름 없는 태블릿(${t.device_id.slice(0, 4)})`

/** 태블릿에 남은 캡처를 한 대에 한 줄로 — 남은 것이 있거나 소식이 끊긴 기기만. */
export function summarizeTablets(tablets: TabletState[]): TabletSummary {
  const lines: TabletLine[] = []
  let clear = 0
  for (const t of tablets) {
    const quiet = t.seconds_since > QUIET_AFTER_S
    const oldest = t.oldest_captured_at ? ` 가장 먼저 찍은 것은 ${shortTime(t.oldest_captured_at)}.` : ''
    if (t.waiting > 0 && quiet)
      lines.push({ id: t.device_id, kind: 'wait', text: `${nameOf(t)} — ${shortTime(t.reported_at)} 뒤로 소식이 없습니다. 그때 판정받지 못한 검사 ${t.waiting}건이 남아 있었습니다.${oldest} 태블릿을 켜고 연결하면 저절로 보냅니다.` })
    else if (t.waiting > 0)
      lines.push({ id: t.device_id, kind: 'wait', text: `${nameOf(t)} — 판정을 기다리는 검사 ${t.waiting}건이 태블릿에 있습니다.${oldest}` })
    else if (!quiet) clear++
    else if (t.seconds_since <= FORGET_IDLE_AFTER_S)
      lines.push({ id: t.device_id, kind: 'quiet', text: `${nameOf(t)} — ${shortTime(t.reported_at)} 뒤로 소식이 없습니다(꺼졌거나 연결이 끊김). 그 뒤에 찍은 것이 있으면 다시 연결될 때 들어옵니다.` })
  }
  return { lines, clear }
}
