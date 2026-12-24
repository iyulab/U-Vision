import { useEffect, useState } from 'react'

import type { Resource } from '../hooks/useResource'
import { resultImageUrl } from '../lib/api'
import { shortTime } from '../lib/judges'
import { bySide, DUEL_SIDES, duelWaitText, ruleText, type DuelSide } from '../lib/modelDuel'
import type { ModelDuel, ModelDuelStatus } from '../lib/types'
import { StaleNote } from './StaleNote'

/** 이보다 많으면 한 장에 점 하나 대신 비율 막대(시안 S8). */
const MAX_DOTS = 400
/** 한 번에 펼치는 사진 수. */
const PAGE = 12
/** 겨루기는 엔진의 점검이 돌린다 — 기다리는 동안만 다시 읽는다. */
const POLL_MS = 30_000

const COLOR: Record<DuelSide, string> = { candidate: 'bg-sky-400', champion: 'bg-amber-400', none: 'bg-red-400', both: 'bg-slate-500' }

/**
 * 겨루기(시안 `auto-flywheel.html` F3 · F4 · S5 · S7) — 새 판과 쓰는 판이 배운 적 없는 같은 사진에 낸 답과 판결의 이유. 판결은 서버가 내고
 * 이 칸은 옮기기만 한다. 이겨도 승격은 사람이 하므로 단추가 없다(승격은 «학습» · «모델 판» 칸에).
 */
export function ModelDuelPanel({
  scenarioId,
  duel: status,
  activeVersion,
  nameOf,
}: {
  scenarioId: string
  duel: Resource<ModelDuelStatus>
  /** 지금 쓰는 판 — 이긴 판이 이미 쓰이는지 가른다. */
  activeVersion: string | undefined
  nameOf: (id: string) => string
}) {
  const stale = status.stale
  const data = status.data ?? stale?.data
  const waiting = data?.state === 'ready' || data?.state === 'failed'
  const { reload } = status
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void reload(), POLL_MS)
    return () => clearInterval(timer)
  }, [waiting, reload])

  if (!data) return status.error ? <p className="rounded-lg bg-red-500/15 px-4 py-2 text-sm text-red-300">겨루기 · {status.error}</p> : null
  const wait = duelWaitText(data, nameOf)
  if (!wait && !data.duel) return null

  return (
    <section
      aria-label="모델 겨루기"
      className={`space-y-3 rounded-2xl border border-slate-700 bg-slate-800/50 p-4 text-sm text-slate-300 ${stale ? 'opacity-60' : ''}`}
    >
      {wait && (
        <p data-testid="duel-wait" className={data.state === 'failed' ? 'text-amber-300' : 'text-slate-400'}>
          겨루기 · {wait}
        </p>
      )}
      {data.duel && (
        <Result key={`${data.duel.candidate}|${data.duel.champion}`} scenarioId={scenarioId} duel={data.duel} activeVersion={activeVersion} nameOf={nameOf} />
      )}
      {status.error && stale && <StaleNote error={status.error} at={stale.at} onRetry={() => void reload()} />}
    </section>
  )
}

function Result({ scenarioId, duel, activeVersion, nameOf }: { scenarioId: string; duel: ModelDuel; activeVersion: string | undefined; nameOf: (id: string) => string }) {
  const [picked, setPicked] = useState<DuelSide | null>(null)
  const [shown, setShown] = useState(PAGE)
  const sides = bySide(duel.items)
  const label: Record<DuelSide, string> = {
    candidate: `${duel.candidate}만 맞힘`,
    champion: `${duel.champion}만 맞힘`,
    none: '둘 다 틀림',
    both: '둘 다 맞힘',
  }
  const dim = (side: DuelSide) => (picked && picked !== side ? 'opacity-20' : '')
  const photos = picked ? sides[picked] : []

  return (
    <>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-white">
          겨루기 — {duel.candidate} 와 {duel.champion}
        </h3>
        <span className="text-xs text-slate-500">{shortTime(duel.at)}</span>
      </header>
      <p className="text-xs text-slate-400">
        두 모델에게 같은 시험지 {duel.photos.toLocaleString()}장을 물었습니다.{duel.photos <= MAX_DOTS ? ' 점 하나가 사진 한 장입니다.' : ''}
      </p>

      <div className="grid gap-5 md:grid-cols-2">
        <div className="min-w-0 space-y-3">
          {duel.photos > MAX_DOTS ? (
            <div role="img" aria-label="갈래별 비율" className="flex h-8 overflow-hidden rounded-lg">
              {DUEL_SIDES.map((side) => (
                <i key={side} style={{ flexGrow: sides[side].length }} className={`${COLOR[side]} ${dim(side)}`} />
              ))}
            </div>
          ) : (
            <div role="img" aria-label={`시험지 ${duel.photos}장을 한 장에 점 하나로`} className="flex flex-wrap gap-1">
              {DUEL_SIDES.flatMap((side) =>
                sides[side].map((item) => <i key={`${item.date}/${item.image_id}`} className={`h-3 w-3 rounded-full ${COLOR[side]} ${dim(side)}`} />),
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {DUEL_SIDES.map((side) => (
              <button
                key={side}
                type="button"
                aria-pressed={picked === side}
                disabled={sides[side].length === 0}
                onClick={() => {
                  setPicked(picked === side ? null : side)
                  setShown(PAGE)
                }}
                className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 disabled:opacity-50 ${picked === side ? 'border-slate-300 bg-slate-700' : 'border-slate-600'}`}
              >
                <i className={`h-3 w-3 rounded-full ${COLOR[side]}`} />
                {label[side]} <b className="text-white">{sides[side].length.toLocaleString()}</b>
              </button>
            ))}
          </div>
        </div>

        <div className="min-w-0 space-y-2">
          <Wrong color={COLOR.candidate} version={duel.candidate} role="새 모델" wrong={duel.candidate_wrong} />
          <Wrong color={COLOR.champion} version={duel.champion} role="쓰던 모델" wrong={duel.champion_wrong} />
          <ul className="space-y-1 border-t border-slate-700 pt-2 text-xs">
            {duel.rules.map((rule) => (
              <li key={`${rule.rule}|${rule.class ?? ''}`} className="flex gap-2">
                <span className={`shrink-0 ${rule.passed ? 'text-emerald-300' : 'text-red-300'}`}>{rule.passed ? '통과' : '탈락'}</span>
                <span>{ruleText(rule, duel, nameOf)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <p data-testid="duel-verdict" className={`rounded-lg px-3 py-2 font-semibold ${duel.passed ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-700/50 text-slate-200'}`}>
        {verdict(duel, activeVersion)}
      </p>
      {(duel.unknown_training_data || duel.learned || duel.skipped) && (
        <div className="space-y-1 text-xs text-slate-400">
          {duel.unknown_training_data && (
            <p className="text-amber-300">
              {duel.unknown_training_data.join(' · ')} — 무엇으로 학습했는지 기록이 없습니다. 이 시험지를 이미 배웠다면 점수가 실제보다 좋게 나왔을 수 있습니다.
            </p>
          )}
          {duel.learned ? <p>둘 중 한 모델이 학습에 쓴 사진 {duel.learned}장은 뺐습니다.</p> : null}
          {duel.skipped ? <p>둘 중 한 모델이 읽지 못한 사진 {duel.skipped}장은 뺐습니다.</p> : null}
        </div>
      )}

      {photos.length > 0 && (
        <div className="space-y-2">
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {photos.slice(0, shown).map((item) => (
              <li key={`${item.date}/${item.image_id}`} className="overflow-hidden rounded-lg border border-slate-700 bg-slate-900/60 text-xs">
                <img src={resultImageUrl(scenarioId, item.date, item.image_id)} alt={`정답 ${nameOf(item.truth)}`} loading="lazy" className="aspect-video w-full object-cover" />
                <p className="p-2">
                  정답 <b className="text-white">{nameOf(item.truth)}</b>
                  <br />
                  {duel.candidate} {item.candidate ? nameOf(item.candidate) : '답 없음'}
                  <br />
                  {duel.champion} {item.champion ? nameOf(item.champion) : '답 없음'}
                </p>
              </li>
            ))}
          </ul>
          {photos.length > shown && (
            <button type="button" onClick={() => setShown(shown + PAGE)} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
              더 보기 ({(photos.length - shown).toLocaleString()}장 남음)
            </button>
          )}
        </div>
      )}
    </>
  )
}

function Wrong({ color, version, role, wrong }: { color: string; version: string; role: string; wrong: number }) {
  return (
    <p className="flex items-baseline gap-2">
      <i className={`h-3 w-3 self-center rounded-full ${color}`} />
      <b className="text-white">{version}</b>
      <span className="text-slate-400">{role}</span>
      <span className="ml-auto">
        <b className="text-xl text-white">{wrong.toLocaleString()}</b>장 틀림
      </span>
    </p>
  )
}

function verdict(duel: ModelDuel, activeVersion: string | undefined): string {
  if (activeVersion === duel.candidate) return duel.passed ? `통과한 ${duel.candidate} 를 지금 쓰고 있습니다.` : `탈락한 ${duel.candidate} 를 지금 쓰고 있습니다 — 관리자가 승격했습니다.`
  return duel.passed
    ? `${duel.candidate} 통과 — 쓰는 모델은 그대로이고, 바꾸려면 관리자가 승격합니다.`
    : `${duel.candidate} 탈락 — ${duel.champion} 를 그대로 두는 것을 권합니다. ${duel.candidate} 는 목록에 남습니다.`
}
