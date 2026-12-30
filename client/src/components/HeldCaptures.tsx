import { useEffect, useRef, useState, type ReactNode } from 'react'

import { useResource } from '../hooks/useResource'
import { listUnjudged } from '../lib/api'
import { shortDayText } from '../lib/localDay'
import { judgeHeldCaptures, type JudgeHeldProgress } from '../lib/heldCaptures'

/** 읽지 못한 목록을 다시 읽는 간격. */
const REREAD_MS = 5000

/**
 * 판정하지 못하고 사진만 남은 캡처 — 몇 건이 기다리는지 보이고, 판정원이 돌아온 뒤 사람이 눌러 한꺼번에 판정한다. 날짜와 무관하게
 * 기다리는 것 전부다(고장은 자정을 넘긴다). 기다리는 것이 없고 방금 한 일도 없으면 그리지 않는다.
 */
export function HeldCaptures({
  scenarios,
  onJudged,
  onLook,
  status,
}: {
  /** 대상 시나리오 — 작업 화면의 이력은 지금 시나리오 하나, 하루 요약은 전부. */
  scenarios: { scenario_id: string; name: string }[]
  /** 하나라도 판정됐다 — 둘러싼 화면이 다시 읽는다. */
  onJudged: () => void
  /** 방금 판정된 것 가운데 사람이 볼 것만 연다 — 한 시나리오의 하루씩. 없으면 수만 말한다(둘러싼 목록이 이미 보인다). */
  onLook?: (scenarioId: string, day: string, imageIds: string[]) => void
  /** 판정원이 돌아왔는지 보는 자리 — 관리 화면만 준다(PIN). 기다리는 것이 있을 때 함께 그린다. */
  status?: ReactNode
}) {
  const ids = scenarios.map((s) => s.scenario_id)
  const only = ids.length === 1 ? ids[0] : undefined
  const held = useResource(ids.length === 0 ? null : (only ?? '*'), () => listUnjudged(only), '판정하지 못한 캡처를 읽지 못했습니다')
  // 끊긴 동안 열어 둔 화면도 서버가 돌아오면 스스로 풀린다 — 닫았다 열어야 단추가 나오면 작업자는 모른다.
  const { error: readError, reload } = held
  useEffect(() => {
    if (readError === null) return
    const timer = window.setInterval(() => void reload(), REREAD_MS)
    return () => window.clearInterval(timer)
  }, [readError, reload])
  const [progress, setProgress] = useState<JudgeHeldProgress | null>(null)
  const [running, setRunning] = useState(false)
  const [stopping, setStopping] = useState(false)
  const stop = useRef(false)
  // 화면을 떠나면 보이지 않는 곳에서 계속 돌지 않는다.
  useEffect(() => {
    stop.current = false
    return () => {
      stop.current = true
    }
  }, [])

  async function run() {
    stop.current = false
    setStopping(false)
    setProgress(null)
    setRunning(true)
    const done = await judgeHeldCaptures(ids, setProgress, () => stop.current)
    await held.reload()
    setRunning(false)
    setProgress(done)
    if (done.judged > 0) onJudged()
  }

  const waiting = held.data?.total ?? 0
  if (held.error !== null)
    return (
      <p role="status" className="text-sm text-amber-300">
        {held.error} · 이어서 다시 읽습니다
      </p>
    )
  if (waiting === 0 && progress === null) return null
  const nameOf = (id: string) => scenarios.find((s) => s.scenario_id === id)?.name ?? id
  const first = held.data?.items[0]
  return (
    <section aria-label="판정하지 못한 캡처" data-testid="held-captures" className={`space-y-2 rounded-2xl border p-4 ${waiting > 0 ? 'border-orange-500 bg-orange-950/60' : 'border-emerald-700 bg-emerald-950/50'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-white">
            {waiting > 0 ? (
              <>
                판정하지 못한 캡처 <b>{waiting}</b>건
              </>
            ) : (
              '남은 캡처를 모두 판정했습니다'
            )}
          </h2>
          {waiting > 0 && !running && (
            <p className="text-sm text-slate-300">
              사진은 서버에 남아 있습니다{first && ` — 가장 오래된 것 ${new Date(first.taken_at).toLocaleString('ko-KR')}`}. AI 판정 서버가 돌아왔으면
              눌러서 한꺼번에 판정하세요.
            </p>
          )}
        </div>
        {running ? (
          <button
            onClick={() => {
              stop.current = true
              setStopping(true)
            }}
            disabled={stopping}
            className="min-h-11 rounded-lg bg-slate-700 px-4 text-sm font-medium text-slate-100 hover:bg-slate-600 disabled:opacity-60"
          >
            {stopping ? '하던 것만 마치고 멈춥니다' : '멈추기'}
          </button>
        ) : (
          waiting > 0 && (
            <button onClick={() => void run()} className="min-h-11 rounded-lg bg-emerald-700 px-4 text-sm font-bold text-white hover:bg-emerald-600">
              {waiting}건 다시 판정
            </button>
          )
        )}
      </div>
      {running && (
        <div role="status" className="text-sm text-slate-200">
          판정하는 중 {progress?.done ?? 0} / {progress?.total ?? waiting}
          <progress className="mt-1 block w-full" value={progress?.done ?? 0} max={Math.max(progress?.total ?? waiting, 1)} />
        </div>
      )}
      {!running && progress !== null && <Outcome p={progress} nameOf={nameOf} onLook={onLook} />}
      {waiting > 0 && !running && status}
    </section>
  )
}

function Outcome({
  p,
  nameOf,
  onLook,
}: {
  p: JudgeHeldProgress
  nameOf: (id: string) => string
  onLook?: (scenarioId: string, day: string, imageIds: string[]) => void
}) {
  // 이력은 한 시나리오의 하루를 보인다 — 그 단위로 묶는다.
  const groups = new Map<string, { scenarioId: string; day: string; ids: string[] }>()
  for (const l of p.look) {
    const key = `${l.scenarioId}|${l.day}`
    groups.set(key, { scenarioId: l.scenarioId, day: l.day, ids: [...(groups.get(key)?.ids ?? []), l.imageId] })
  }
  return (
    <div role="status" data-testid="held-outcome" className="space-y-1 text-sm text-slate-200">
      {p.judged > 0 && (
        <p>
          {p.judged}건을 판정했습니다
          {p.look.length > 0 && (
            <>
              {' '}
              — <b className="text-amber-300">사람이 볼 것 {p.look.length}건</b>
            </>
          )}
          .
        </p>
      )}
      {!onLook && p.look.length > 0 && <p className="text-slate-300">이미 «확인함» 을 누른 제품은 아래 목록에 다시 올리지 않습니다 — 오늘 이력에서 봅니다.</p>}
      {onLook && groups.size > 0 && (
        <div className="flex flex-wrap gap-2 py-1">
          {[...groups.values()].map((g) => (
            <button
              key={`${g.scenarioId}|${g.day}`}
              onClick={() => onLook(g.scenarioId, g.day, g.ids)}
              className="min-h-11 rounded-lg bg-amber-700 px-4 font-semibold text-white hover:bg-amber-600"
            >
              {nameOf(g.scenarioId)} {shortDayText(g.day)} {g.ids.length}건 보기
            </button>
          ))}
        </div>
      )}
      {p.refused > 0 && <p className="text-amber-300">{p.refused}건은 지금의 시나리오로 판정할 수 없습니다 — 이력에서 사진을 보고 직접 정하세요.</p>}
      {p.waiting > 0 && p.reasons.length === 0 && (
        <p className="text-amber-300">{p.waiting}건은 이번에도 답을 받지 못했습니다 — 되풀이되면 이력에서 사진을 보고 직접 정하세요.</p>
      )}
      {p.reasons.map((r) => (
        <p key={r.scenarioId} className="text-amber-300">
          {nameOf(r.scenarioId)}: {r.reason} 남은 사진은 그대로 있습니다 — 판정 서버를 확인하고 다시 누르세요.
        </p>
      ))}
      {p.offline && <p className="text-amber-300">서버에 닿지 못해 멈췄습니다 — 연결을 확인하고 다시 누르세요.</p>}
    </div>
  )
}
