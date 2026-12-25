import { useState } from 'react'

import type { RunWithPin } from '../hooks/usePin'
import type { Resource } from '../hooks/useResource'
import { holdModelSwap } from '../lib/api'
import { shortTime } from '../lib/judges'
import { eventBy, eventText, swapText } from '../lib/modelSwap'
import type { ModelSwapStatus } from '../lib/types'
import { DuelResult } from './ModelDuelPanel'
import { StaleNote } from './StaleNote'

const TONE = { calm: 'bg-slate-700/40 text-slate-200', go: 'bg-emerald-500/15 text-emerald-300', warn: 'bg-amber-500/15 text-amber-200' }
const DOT: Record<string, string> = { swapped: 'bg-emerald-400', kept: 'bg-emerald-400', rolled_back: 'bg-red-400', held: 'bg-amber-400', reopened: 'bg-slate-400' }
/** 접었을 때 보이는 «한 일» 수. */
const RECENT = 5

/**
 * 모델 교체(시안 `auto-flywheel.html` F5 · F6 · F7) — 이긴 판으로 스스로 바꾸기, 바꾼 뒤 앞 판과 견주며 지켜보기, 되돌림이 잇따르면 멈추기.
 * 멈추고 다시 여는 것만 사람의 단추이고(PIN + 메모), 나머지는 서버가 한 일을 옮긴다.
 */
export function ModelSwapPanel({
  scenarioId,
  swap,
  nameOf,
  runWithPin,
  onChanged,
}: {
  scenarioId: string
  swap: Resource<ModelSwapStatus>
  nameOf: (id: string) => string
  runWithPin?: RunWithPin
  onChanged?: () => void
}) {
  const [asking, setAsking] = useState(false)
  const [all, setAll] = useState(false)
  const stale = swap.stale
  const data = swap.data ?? stale?.data
  if (!data) return swap.error ? <p className="rounded-lg bg-red-500/15 px-4 py-2 text-sm text-red-300">모델 교체 · {swap.error}</p> : null
  const line = swapText(data)
  if (!line) return null
  const held = data.mode === 'held'
  const events = all ? data.events : data.events.slice(0, RECENT)

  return (
    <section
      aria-label="모델 교체"
      className={`space-y-3 rounded-2xl border border-slate-700 bg-slate-800/50 p-4 text-sm text-slate-300 ${stale ? 'opacity-60' : ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-white">모델 교체</h2>
        {runWithPin && (held || data.mode === 'auto') && !asking && (
          <button
            type="button"
            disabled={stale !== null}
            onClick={() => setAsking(true)}
            className={`rounded-lg px-3 py-1.5 font-semibold disabled:opacity-50 ${held ? 'bg-sky-600 text-white' : 'bg-slate-700 text-slate-200'}`}
          >
            {held ? '교체 다시 열기' : '교체 멈추기'}
          </button>
        )}
      </div>

      <p data-testid="swap-now" className={`rounded-lg px-3 py-2 font-semibold ${TONE[line.tone]}`}>
        {line.text}
      </p>
      {data.hold && (
        <p className="text-xs text-slate-400">
          {shortTime(data.hold.at)}
          {data.hold.auto ? ' · 다시 열기 전에 조명 · 카메라 · 라벨 기준이 바뀌었는지 먼저 보세요.' : ` · ${data.hold.by || '관리자'} — ${data.hold.note}`}
        </p>
      )}
      {data.watch?.last_error && !data.watch.outcome && (
        <p className="text-xs text-amber-300">마지막 점검에서 두 판을 견주지 못했습니다 — {data.watch.last_error}. 다음 점검에서 다시 합니다.</p>
      )}

      {asking && runWithPin && (
        <HoldForm
          reopen={held}
          onCancel={() => setAsking(false)}
          onSubmit={async (note) => {
            const result = await runWithPin((pin) => holdModelSwap(scenarioId, !held, note, pin))
            if (result === 'unauthorized') throw new Error('PIN 이 올바르지 않습니다.')
            if (result !== 'ok') return
            setAsking(false)
            onChanged?.()
          }}
        />
      )}

      {data.live && data.watch && (
        <details key={`${data.live.candidate}|${data.live.champion}`} className="rounded-lg border border-slate-700 p-3" open={data.watch.outcome === 'rolled_back'}>
          <summary className="cursor-pointer font-semibold text-slate-200">
            바꾼 뒤 지켜보기 — {data.live.candidate} 와 {data.live.champion}
          </summary>
          <div className="mt-3 space-y-3">
            <DuelResult scenarioId={scenarioId} duel={data.live} watch={data.watch} nameOf={nameOf} />
          </div>
        </details>
      )}

      {events.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-slate-400">지금까지 한 일</h3>
          <ul className="space-y-1.5">
            {events.map((e) => (
              <li key={`${e.at}|${e.kind}`} className="flex gap-2">
                <i className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[e.kind] ?? 'bg-slate-500'}`} />
                <span className="min-w-0">
                  {eventText(e)}
                  <span className="block text-xs text-slate-500">
                    {shortTime(e.at)} · {eventBy(e)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {data.events.length > events.length && (
            <button type="button" onClick={() => setAll(true)} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
              더 보기 ({data.events.length - events.length}건)
            </button>
          )}
        </div>
      )}
      {swap.error && stale && <StaleNote error={swap.error} at={stale.at} onRetry={() => void swap.reload()} />}
    </section>
  )
}

function HoldForm({ reopen, onCancel, onSubmit }: { reopen: boolean; onCancel: () => void; onSubmit: (note: string) => Promise<void> }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <form
      className="space-y-3 rounded-lg border border-slate-600 bg-slate-900/50 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        setBusy(true)
        setError(null)
        onSubmit(note.trim())
          .catch((err: unknown) => setError(err instanceof Error ? err.message : '요청 실패'))
          .finally(() => setBusy(false))
      }}
    >
      <p>
        {reopen
          ? '다음에 이기는 판부터 다시 스스로 바꿉니다. 멈춘 동안 이긴 판은 관리자가 승격합니다. 되돌림 횟수는 0 부터 다시 셉니다.'
          : '배우고 겨루는 일은 계속하고, 이긴 판이 나와도 바꾸지 않습니다. 나빠지면 되돌리는 일은 멈추지 않습니다.'}
      </p>
      <label className="block space-y-1">
        <span className="text-xs text-slate-400">{reopen ? '무엇을 확인했나요' : '왜 멈추나요'}</span>
        <textarea
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={reopen ? '예: 조명을 바꾼 날부터라 라벨 기준을 다시 맞춤' : '예: 이번 주 조명 공사'}
          className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-white"
        />
      </label>
      {error && <p className="text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !note.trim()} className="rounded-lg bg-sky-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50">
          {reopen ? '다시 열기' : '멈추기'}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
          그만두기
        </button>
      </div>
    </form>
  )
}
