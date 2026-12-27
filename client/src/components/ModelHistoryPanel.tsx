import { useState } from 'react'

import { useResource, type Resource } from '../hooks/useResource'
import { getModelDuelResult } from '../lib/api'
import { shortTime } from '../lib/judges'
import { groupOf, historyText, ruleRows, whoOf, type HistoryGroup } from '../lib/modelHistory'
import type { ModelDuelRef, ModelHistory, ModelHistoryEvent } from '../lib/types'
import { DuelResult } from './ModelDuelPanel'
import { StaleNote } from './StaleNote'

const DOT: Record<string, string> = {
  swapped: 'bg-emerald-400',
  kept: 'bg-emerald-400',
  promoted: 'bg-emerald-400',
  duel_passed: 'bg-emerald-400',
  rolled_back: 'bg-red-400',
  train_failed: 'bg-red-400',
  train_not_started: 'bg-red-400',
  duel_lost: 'bg-amber-400',
  held: 'bg-amber-400',
}
/** 접었을 때 · 한 번에 더 펼치는 수. */
const FIRST = 6
const MORE = 30

const keyOf = (e: ModelHistoryEvent) => [e.at, e.kind, e.run_id, e.version].join('|')

/** 지금까지 한 일과 스스로 움직이는 규칙(시안 `auto-flywheel.html` F8 · F9 · S8). */
export function ModelHistoryPanel({
  scenarioId,
  history,
  photosOf,
  nameOf,
}: {
  scenarioId: string
  history: Resource<ModelHistory>
  /** 데이터셋 id → 장수(지웠으면 undefined). */
  photosOf: (exportId: string) => number | undefined
  nameOf: (id: string) => string
}) {
  const [group, setGroup] = useState<HistoryGroup | null>(null)
  const [shown, setShown] = useState(FIRST)
  const [open, setOpen] = useState<string | null>(null)
  const stale = history.stale
  const data = history.data ?? stale?.data
  if (!data) return history.error ? <p className="rounded-lg bg-red-500/15 px-4 py-2 text-sm text-red-300">지금까지 한 일 · {history.error}</p> : null

  const groups = [...new Set(data.events.map((e) => groupOf(e.kind)))].filter((g): g is HistoryGroup => g !== null)
  const picked = group && groups.includes(group) ? group : null
  const events = picked ? data.events.filter((e) => groupOf(e.kind) === picked) : data.events
  const left = events.length - shown

  return (
    <>
      <section aria-label="지금까지 한 일" className={`space-y-3 rounded-2xl border border-slate-700 bg-slate-800/50 p-4 text-sm text-slate-300 ${stale ? 'opacity-60' : ''}`}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-white">지금까지 한 일</h2>
          <span data-testid="history-count" className="text-xs text-slate-400">
            {events.length.toLocaleString()}건
          </span>
          {groups.length > 1 && (
            <label className="ml-auto flex items-center gap-2 text-xs text-slate-400">
              종류
              <select
                value={picked ?? ''}
                onChange={(e) => {
                  setGroup((e.target.value || null) as HistoryGroup | null)
                  setShown(FIRST)
                }}
                className="rounded-lg border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-white"
              >
                <option value="">전부</option>
                {groups.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        {events.length === 0 && <p className="text-slate-400">아직 없습니다. 첫 모델을 배우면 여기에 남습니다.</p>}
        <ul className="space-y-2">
          {events.slice(0, shown).map((e) => {
            const key = keyOf(e)
            const text = historyText(e, photosOf, nameOf)
            return (
              <li key={key} className="space-y-3">
                <div className="flex gap-2">
                  <i className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[e.kind] ?? 'bg-slate-400'}`} />
                  <span className="min-w-0 flex-1">
                    {text}
                    <span className="block text-xs text-slate-400">
                      {shortTime(e.at)} · {whoOf(e)}
                    </span>
                  </span>
                  {e.proof && (
                    <button
                      type="button"
                      aria-expanded={open === key}
                      onClick={() => setOpen(open === key ? null : key)}
                      className="shrink-0 self-start rounded-lg bg-slate-700 px-3 py-1 text-xs font-semibold text-slate-200"
                    >
                      {open === key ? '접기' : '근거'}
                    </button>
                  )}
                </div>
                {open === key && e.proof && <Proof scenarioId={scenarioId} proof={e.proof} verdict={text} nameOf={nameOf} />}
              </li>
            )
          })}
        </ul>
        {left > 0 && (
          <button type="button" onClick={() => setShown(shown + MORE)} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
            더 보기 ({left.toLocaleString()}건)
          </button>
        )}
        {history.error && stale && <StaleNote error={history.error} at={stale.at} onRetry={() => void history.reload()} />}
      </section>

      <details className={`rounded-2xl border border-slate-700 bg-slate-800/50 p-4 text-sm text-slate-300 ${stale ? 'opacity-60' : ''}`}>
        <summary className="cursor-pointer text-base font-semibold text-white">스스로 움직이는 규칙</summary>
        <table className="mt-3 w-full text-left">
          <thead className="text-xs text-slate-400">
            <tr>
              <th className="py-1 pr-3 font-normal">규칙</th>
              <th className="py-1 pr-3 font-normal">지금 값</th>
              <th className="py-1 font-normal">바꾸는 곳</th>
            </tr>
          </thead>
          <tbody>
            {ruleRows(data.rules).map((row) => (
              <tr key={row.name} className="border-t border-slate-700 align-top">
                <td className="py-1.5 pr-3">{row.name}</td>
                <td className="py-1.5 pr-3 font-semibold whitespace-nowrap text-white">{row.value}</td>
                <td className="py-1.5 text-xs break-words text-slate-400">{row.where}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-slate-400">설치 설정은 UVision:Training 아래의 이름입니다.</p>
      </details>
    </>
  )
}

function Proof({ scenarioId, proof, verdict, nameOf }: { scenarioId: string; proof: ModelDuelRef; verdict: string; nameOf: (id: string) => string }) {
  const { candidate, champion, watch } = proof
  const result = useResource(`${scenarioId}|${candidate}|${champion}|${watch}`, () => getModelDuelResult(scenarioId, candidate, champion, watch), '근거 조회 실패')
  if (!result.data) return <p className={`pl-4 text-xs ${result.error ? 'text-red-300' : 'text-slate-400'}`}>{result.error ?? '읽는 중'}</p>
  return (
    <div data-testid="history-proof" className="space-y-3 rounded-lg border border-slate-700 p-3">
      <DuelResult scenarioId={scenarioId} duel={result.data} afterSwap={watch} verdict={verdict} nameOf={nameOf} />
    </div>
  )
}
