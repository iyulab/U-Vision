import { shortTime } from './judges'
import { localDayOf } from './localDay'
import type { JudgeOutage } from './types'

/** 마지막 실패와 다시 답한 때가 이보다 벌어지면 둘을 따로 말한다 — 그 사이에 언제 돌아왔는지는 모른다. */
const GAP_MS = 5 * 60_000

/** 그날 판정 서버가 답하지 못한 구간을 한 줄씩. 그날 안의 시각은 `HH:mm`, 다른 날이면 날짜를 붙인다. */
export function outageLines(outages: JudgeOutage[], day: string): string[] {
  const at = (iso: string) => (localDayOf(iso) === day ? shortTime(iso).slice(-5) : shortTime(iso))
  return outages.map((o) => {
    const who = o.role === 'ml' ? '전용 모델 서버' : 'AI 판정 서버'
    const last = at(o.last_failed_at)
    if (!o.ended_at) {
      const reached = o.reachable_at ? ` ${at(o.reachable_at)}에 다시 닿았지만 아직 판정해 보지 않았습니다.` : ''
      return `${who} — ${at(o.started_at)}부터 답하지 않음(실패 ${o.failures}건, 마지막 ${last}).${reached || ' 아직 다시 답한 적이 없습니다.'}`
    }
    const gap = Date.parse(o.ended_at) - Date.parse(o.last_failed_at) > GAP_MS
    if (at(o.started_at) === at(o.ended_at)) return `${who} — ${at(o.started_at)}에 잠깐 답하지 않음(실패 ${o.failures}건).`
    return gap
      ? `${who} — ${at(o.started_at)}부터 답하지 않음(실패 ${o.failures}건, 마지막 ${last}). 그 뒤 처음 답한 때는 ${at(o.ended_at)}입니다.`
      : `${who} — ${at(o.started_at)} ~ ${at(o.ended_at)} 답하지 않음(실패 ${o.failures}건).`
  })
}
