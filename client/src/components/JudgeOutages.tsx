import { useResource } from '../hooks/useResource'
import { listJudgeOutages } from '../lib/api'
import { boundsOfLocalDay } from '../lib/localDay'
import { outageLines } from '../lib/outages'

const SHOWN = 5

/** 그날 판정 서버가 멈췄던 구간 — 밤사이 고장을 아침에 연 사람이 «언제부터 언제까지» 를 안다. 없었으면 그리지 않는다. */
export function JudgeOutages({ day, judged = 0 }: { day: string; /** 다시 판정한 횟수 — 판정되면 멈춤이 끝나므로 다시 읽는다. */ judged?: number }) {
  const { data } = useResource(
    `${day}#${judged}`,
    () => {
      const { from, to } = boundsOfLocalDay(day)
      return listJudgeOutages(from, to)
    },
    '고장 이력 조회 실패',
  )
  const lines = outageLines(data ?? [], day)
  if (lines.length === 0) return null
  return (
    <section aria-label="판정 서버가 멈췄던 때" data-testid="judge-outages" className="space-y-1 rounded-2xl border border-slate-700 bg-slate-800 p-4 text-sm text-slate-200">
      <h3 className="font-medium">이날 판정 서버가 멈췄던 때 {lines.length}번</h3>
      <ul className="space-y-1">
        {lines.slice(-SHOWN).map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      {lines.length > SHOWN && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 text-slate-300">앞선 {lines.length - SHOWN}번 보기</summary>
          <ul className="space-y-1">
            {lines.slice(0, -SHOWN).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
