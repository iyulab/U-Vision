import { useEffect, useState } from 'react'

import { getResultsSummary } from '../lib/api'
import { addDays, boundsOfLocalDay, shortDayText } from '../lib/localDay'
import { percent } from '../lib/resultSummary'
import { TREND_DAYS, trendDays, type TrendDay } from '../lib/trend'
import type { Scenario, ScenarioResultsSummary } from '../lib/types'
import { termOf } from '../lib/verification'

/**
 * 마지막 날까지 두 주를 시나리오마다 한 줄로 — 날마다 불량 비율(막대) · 검사 수 · 사람이 고친 놓침. 날을 누르면 그날의 요약으로 간다.
 * 두 주의 기록을 모두 읽는 일이라 큰 현장에서는 오래 걸린다 — 열었을 때만, 가까운 날부터 하루씩 읽어 읽은 만큼 보인다.
 * 마지막 날이 바뀌면 부르는 쪽이 `key` 로 새로 세운다.
 */
export function TrendView({ scenarios, last, onPick }: { scenarios: Scenario[]; last: string; onPick: (day: string) => void }) {
  /** 읽은 날마다의 요약 — 마지막 날부터 거슬러. */
  const [pages, setPages] = useState<ScenarioResultsSummary[][]>([])
  const [failed, setFailed] = useState(false)
  const read = pages.length
  useEffect(() => {
    if (failed || read === TREND_DAYS) return
    let cancelled = false
    const { from, to } = boundsOfLocalDay(addDays(last, -read))
    getResultsSummary(from, to).then(
      (r) => {
        if (!cancelled) setPages((all) => [...all, r.scenarios])
      },
      () => {
        if (!cancelled) setFailed(true)
      },
    )
    return () => {
      cancelled = true
    }
  }, [last, read, failed])

  const sums = new Map<string, { scenario_id: string; total: number; hours: ScenarioResultsSummary['hours'] }>()
  for (const s of pages.flat()) {
    const sum = sums.get(s.scenario_id)
    sums.set(s.scenario_id, { scenario_id: s.scenario_id, total: (sum?.total ?? 0) + s.total, hours: [...(sum?.hours ?? []), ...s.hours] })
  }
  const active = [...sums.values()].filter((s) => s.total > 0).sort((a, b) => b.total - a.total)
  const shown = active.map((s) => {
    const scenario = scenarios.find((x) => x.scenario_id === s.scenario_id)
    const classification = scenario?.type === 'classification'
    const showNg = !classification || (scenario?.classes?.some((c) => c.must_catch === true) ?? false)
    return {
      id: s.scenario_id,
      name: scenario?.name ?? s.scenario_id,
      days: trendDays(s.hours, last, read),
      badTerm: showNg ? (classification ? '꼭 잡을 값' : termOf('NG', scenario?.type)) : null,
    }
  })
  // 비율 막대는 모든 시나리오가 한 눈금을 쓴다 — 따로 재면 3% 인 라인이 29% 인 라인만큼 높아 보인다.
  const topRate = Math.max(0, ...shown.filter((s) => s.badTerm !== null).flatMap((s) => s.days.map((d) => d.rate ?? 0)))
  return (
    <>
      {failed ? (
        <div className="space-y-3 text-slate-300">
          <p>
            {read === 0 ? '추세를' : `${shortDayText(addDays(last, -read))}부터 그 앞의 기록을`} 읽지 못했습니다. 검사 기록은 서버에 그대로 있습니다 — 연결을 확인하고 다시 읽으세요.
          </p>
          <button onClick={() => setFailed(false)} className="min-h-11 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-600">
            다시 읽기
          </button>
        </div>
      ) : read < TREND_DAYS ? (
        <p role="status" className="text-slate-400">
          가까운 날부터 읽는 중… {read} / {TREND_DAYS}일
        </p>
      ) : (
        active.length === 0 && <p className="text-slate-400">이 {TREND_DAYS}일에는 검사 기록이 없습니다.</p>
      )}
      {shown.map((s) => (
        <Trend key={s.id} name={s.name} days={s.days} badTerm={s.badTerm} topRate={topRate} onPick={onPick} />
      ))}
    </>
  )
}

function Trend({ name, days, badTerm, topRate, onPick }: { name: string; days: TrendDay[]; badTerm: string | null; topRate: number; onPick: (day: string) => void }) {
  // 비율이 없는 분류는 막대가 검사 수를 말한다.
  const sizeOf = (d: TrendDay) => (badTerm === null ? d.total : (d.rate ?? 0))
  const top = badTerm === null ? Math.max(...days.map(sizeOf)) : topRate
  const missed = days.some((d) => d.missed > 0)
  return (
    <section aria-label={name} className="space-y-2 rounded-2xl border border-slate-700 bg-slate-800/50 p-4">
      <h2 className="break-words font-semibold text-white">{name}</h2>
      <p className="text-xs text-slate-400">
        막대는 날마다 {badTerm === null ? '검사 수' : `${badTerm} 비율`} · 그 아래는 검사한 수{missed && ' · 사람이 고친 놓침'}
      </p>
      <div className="overflow-x-auto">
        <div className="grid min-w-[42rem] grid-cols-[repeat(14,minmax(0,1fr))] gap-1 text-center text-xs">
          {days.map((d) => {
            const said = !d.read ? '아직 읽지 않음' : d.total === 0 ? '검사 없음' : `${d.total}건${badTerm === null ? '' : ` · ${badTerm} ${d.rate === null ? '—' : percent(d.rate)}`}${d.missed > 0 ? ` · 놓침 ${d.missed}건` : ''}`
            return (
              <button
                key={d.day}
                disabled={d.total === 0}
                onClick={() => onPick(d.day)}
                aria-label={`${shortDayText(d.day)} ${said}`}
                title={`${shortDayText(d.day)} ${said}`}
                className="rounded-lg px-0.5 py-1 enabled:hover:bg-slate-700/60"
              >
                <span className="block h-4 text-slate-200">{badTerm !== null && d.rate !== null ? percent(d.rate) : ''}</span>
                <span className="flex h-20 items-end justify-center border-b border-slate-600">
                  <span className={`w-5 rounded-t ${badTerm === null ? 'bg-slate-400' : 'bg-red-500'}`} style={{ height: top === 0 ? 0 : `${(sizeOf(d) / top) * 100}%` }} />
                </span>
                <span className="mt-1 block text-slate-400">
                  {Number(d.day.slice(5, 7))}/{Number(d.day.slice(8))}
                </span>
                <span className="block text-slate-300">{!d.read ? '…' : d.total === 0 ? '—' : d.total.toLocaleString()}</span>
                {missed && <span className="block h-4 text-amber-300">{d.missed > 0 ? `놓침 ${d.missed}` : ''}</span>}
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}
