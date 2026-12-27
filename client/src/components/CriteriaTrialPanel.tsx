import { useEffect, useRef, useState } from 'react'

import type { PinRunResult } from '../hooks/usePin'
import { useResource } from '../hooks/useResource'
import { getCriteria, resultImageUrl, startCriteriaTrial, stopCriteriaTrial } from '../lib/api'
import { countedItems, diffWords, isRight, summaryLine, trialHeadline, trialSides, versionsOf } from '../lib/criteriaTrial'
import { shortTime } from '../lib/judges'
import { ruleText } from '../lib/modelDuel'
import type { CriteriaStatus, CriteriaTrial, CriteriaTrialItem } from '../lib/types'

const POLL_MS = 2000
/** 한 번에 펼치는 사진 수. */
const PAGE = 12
const BUTTON = 'min-h-11 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-600 disabled:opacity-40'

/**
 * 판정 기준 글의 시험과 바꾼 기록(시안 `criteria-trial.html`) — 편집 화면의 글 칸 아래. 답이 있는 사진에 지금 글과 고친 글로 새로 물어 나란히
 * 놓는다. 시험은 권하는 것이지 문이 아니라 저장을 막지 않는다.
 */
export function CriteriaTrialPanel({
  scenarioId,
  saved,
  draft,
  busy,
  nameOf,
  runWithPin,
  onRevert,
}: {
  scenarioId: string
  /** 지금 쓰는(저장된) 글. */
  saved: string
  /** 글 칸에 적힌 글. */
  draft: string
  /** 다른 저장이 도는 중. */
  busy: boolean
  nameOf: (id: string) => string
  runWithPin: (action: (pin: string) => Promise<void>) => Promise<PinRunResult>
  onRevert: (criteria: string) => void
}) {
  const status = useResource(`criteria|${scenarioId}`, () => getCriteria(scenarioId), '판정 기준 조회')
  const { reload } = status
  const data = status.data ?? status.stale?.data
  const running = data?.trial?.state === 'running'
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)

  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => void reload(), POLL_MS)
    return () => clearInterval(timer)
  }, [running, reload])

  // 저장 · 되돌리기로 글이 바뀌면 기록을 다시 읽는다 — 칸은 접지 않고 그대로 둔다.
  const readFor = useRef(saved)
  useEffect(() => {
    if (readFor.current === saved) return
    readFor.current = saved
    void reload()
  }, [saved, reload])

  if (!data) return status.error ? <p className="text-sm text-red-300">{status.error}</p> : null
  if (data.unavailable) return null

  async function ask(action: (pin: string) => Promise<void>) {
    setAsking(true)
    setError(null)
    try {
      if ((await runWithPin(action)) === 'unauthorized') setError('PIN 이 올바르지 않습니다. 다시 시도하세요.')
      await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : '요청 실패')
    } finally {
      setAsking(false)
    }
  }

  const text = draft.trim()
  const changed = text !== saved.trim()
  const trial = data.trial
  // 글을 더 고쳤으면 앞 시험은 다른 글의 결과다 — 돌고 있는 것만은 늘 보인다(멈출 수 있어야 한다).
  const mine = trial && trial.proposed.trim() === text && trial.current.trim() === saved.trim() ? trial : undefined
  const start = () => void ask((pin) => startCriteriaTrial(scenarioId, text, pin))
  const unfinished = mine && (mine.state === 'stopped' || mine.state === 'failed')

  return (
    <section aria-label="판정 기준 시험" className="space-y-3 text-sm text-slate-300">
      {trial && running ? (
        <Running trial={trial} other={!mine} disabled={asking} onStop={() => void ask((pin) => stopCriteriaTrial(scenarioId, pin))} />
      ) : (
        <>
          {unfinished && <Unfinished trial={mine} />}
          <div className="space-y-1">
            <button type="button" onClick={start} disabled={!changed || !text || data.photos === 0 || busy || asking} className={BUTTON}>
              {unfinished ? '이어서 시험' : mine ? '다시 시험' : data.photos > 0 ? `시험하기 — 답이 있는 사진 ${data.photos}장` : '시험하기'}
            </button>
            {!mine && <Before data={data} changed={changed} />}
          </div>
          {mine?.state === 'done' && data.trial_summary && (
            <Result key={mine.started_at} scenarioId={scenarioId} trial={mine} data={data} nameOf={nameOf} />
          )}
        </>
      )}
      {(error ?? status.error) && (
        <p role="alert" className="rounded-lg bg-red-500/15 px-3 py-2 text-red-300">
          {error ?? status.error}
        </p>
      )}
      <History data={data} saved={saved} disabled={busy || asking || running} onRevert={onRevert} />
    </section>
  )
}

function Before({ data, changed }: { data: CriteriaStatus; changed: boolean }) {
  if (data.photos === 0)
    return (
      <p className="text-xs text-slate-400">
        아직 답이 있는 사진이 없어 시험할 수 없습니다. 운영 화면의 «사진 확인» 에서 답하면 그 사진으로 시험합니다.
      </p>
    )
  if (!changed) return <p className="text-xs text-slate-400">판정 기준을 고치면, 저장하기 전에 답이 있는 사진으로 시험할 수 있습니다.</p>
  return (
    <p className="text-xs text-slate-400">
      사진마다 지금 기준과 새 기준으로 한 번씩, 모델에 {data.photos * 2}번 묻습니다. 라인의 판정이 먼저라 바쁠 때는 더 걸립니다. 판정 기준
      글만 시험하고 다른 칸에서 고친 것은 들어가지 않습니다. 시험하지 않고 저장해도 됩니다.
    </p>
  )
}

function Running({ trial, other, disabled, onStop }: { trial: CriteriaTrial; other: boolean; disabled: boolean; onStop: () => void }) {
  const done = trial.items.length + (trial.skipped ?? 0)
  return (
    <div className="space-y-2 rounded-xl border border-slate-700 bg-slate-900/60 p-3">
      <p role="status">
        {other ? '다른 글을 시험하는 중' : '시험하는 중'} — {trial.planned}장 중 {done}장
      </p>
      <progress max={trial.planned} value={done} aria-label="시험 진행" className="h-2.5 w-full" />
      <p className="text-xs text-slate-400">이 화면을 떠나도 계속됩니다. 끝나면 여기에 결과가 있습니다.</p>
      <button type="button" onClick={onStop} disabled={disabled} className={BUTTON}>
        멈추기
      </button>
    </div>
  )
}

function Unfinished({ trial }: { trial: CriteriaTrial }) {
  return (
    <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3">
      <p data-testid="trial-unfinished" className={trial.state === 'failed' ? 'font-semibold text-red-300' : 'font-semibold text-white'}>
        {trial.state === 'failed' ? trial.items.length > 0 ? `모델 서버가 답하지 않아 ${trial.items.length}장에서 멈췄습니다` : '모델 서버가 답하지 않아 한 장도 견주지 못했습니다' : `${trial.planned}장 중 ${trial.items.length}장에서 멈췄습니다`}
      </p>
      <p className="text-xs text-slate-400">지금까지의 답은 남아 있고 판정 기준은 바뀌지 않았습니다.</p>
    </div>
  )
}

const TONE = { good: 'text-emerald-300', bad: 'text-red-300', plain: 'text-white' }

function Result({ scenarioId, trial, data, nameOf }: { scenarioId: string; trial: CriteriaTrial; data: CriteriaStatus; nameOf: (id: string) => string }) {
  const [all, setAll] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const sum = data.trial_summary
  if (!sum) return null
  const items = countedItems(trial)
  const sides = trialSides(items)
  const head = trialHeadline(trial, sum, sides, data.photos_needed, nameOf)
  // 새로 틀린 것이 위 — 고칠 것은 거기 있다.
  const photos = [...sides.lost, ...sides.gained, ...sides.moved, ...(all ? sides.same : [])]
  const saw = items.filter((i) => i.saw_prediction).length
  const failed = trial.verdict === 'not_passed' ? (trial.rules ?? []).filter((r) => !r.passed) : []

  return (
    <div className="space-y-2 rounded-xl border border-slate-700 bg-slate-900/60 p-3">
      <p data-testid="trial-headline" className={`text-base font-bold ${TONE[head.tone]}`}>
        {head.text}
      </p>
      <p>
        {summaryLine(sum)}
        {sum.proposed_missed > sum.current_missed && head.tone !== 'bad' && <b className="text-red-300"> — 더 놓칩니다</b>}
      </p>
      {head.note && <p>{head.note}</p>}
      {failed.map((rule) => (
        <p key={`${rule.rule}|${rule.class ?? ''}`} className="text-xs text-slate-400">
          {ruleText(rule, { candidate: '새 기준', champion: '지금 기준' }, nameOf)}
        </p>
      ))}
      {saw > 0 && (
        <p className="text-xs text-slate-400">
          정답 가운데 {saw}장은 답한 사람이 모델의 답을 보고 답했습니다. 그만큼 지금 기준에 유리한 시험입니다.
        </p>
      )}
      {trial.skipped ? <p className="text-xs text-slate-400">답을 받지 못한 사진 {trial.skipped}장은 뺐습니다.</p> : null}
      {photos.length > 0 && (
        <ul className="grid grid-cols-2 gap-2">
          {photos.slice(0, shown).map((item) => (
            <Photo key={`${item.date}/${item.image_id}`} scenarioId={scenarioId} item={item} nameOf={nameOf} />
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {photos.length > shown && (
          <button type="button" onClick={() => setShown(shown + PAGE)} className={BUTTON}>
            더 보기 ({photos.length - shown}장 남음)
          </button>
        )}
        {sides.same.length > 0 && (
          <button type="button" aria-pressed={all} onClick={() => setAll(!all)} className={BUTTON}>
            {all ? '바뀐 사진만 보기' : `바뀌지 않은 사진도 보기 (${sides.same.length}장)`}
          </button>
        )}
      </div>
    </div>
  )
}

function Photo({ scenarioId, item, nameOf }: { scenarioId: string; item: CriteriaTrialItem; nameOf: (id: string) => string }) {
  const say = (answer: string | undefined) => (answer === undefined ? '판단 보류' : nameOf(answer))
  return (
    <li className="overflow-hidden rounded-lg border border-slate-700 text-xs">
      <img src={resultImageUrl(scenarioId, item.date, item.image_id)} alt={`정답 ${nameOf(item.truth)}`} loading="lazy" className="aspect-video w-full object-cover" />
      <p className="p-2">
        정답 <b className="text-white">{nameOf(item.truth)}</b>
        <br />
        지금 {say(item.current)} → 새 기준{' '}
        <b className={isRight(item.proposed, item.truth) ? 'text-emerald-300' : 'text-red-300'}>{say(item.proposed)}</b>
      </p>
    </li>
  )
}

function History({ data, saved, disabled, onRevert }: { data: CriteriaStatus; saved: string; disabled: boolean; onRevert: (criteria: string) => void }) {
  const versions = versionsOf(data.changes)
  if (versions.length === 0) return null
  return (
    <details>
      <summary className="flex min-h-11 cursor-pointer items-center text-slate-200">판정 기준을 바꾼 기록 ({data.changes.length})</summary>
      <ol className="space-y-2">
        {versions.map((v, i) => (
          <li key={v.at ?? 'first'} className="space-y-1 rounded-xl border border-slate-700 bg-slate-900/60 p-3">
            <p>
              <b className="text-white">{v.at ? shortTime(v.at) : '처음 글'}</b>
              {i === 0 && ' · 지금 쓰는 기준'}
              {v.change && !v.change.trial && ' · 시험 안 함'}
            </p>
            <p className="whitespace-pre-wrap break-words">
              {v.change
                ? diffWords(v.change.from, v.change.to).map((part, n) =>
                    part.kind === 'added' ? (
                      <ins key={n} className="bg-emerald-800 text-white no-underline">
                        {part.text}
                      </ins>
                    ) : part.kind === 'removed' ? (
                      <del key={n} className="bg-red-900 text-slate-200">
                        {part.text}
                      </del>
                    ) : (
                      <span key={n}>{part.text}</span>
                    ),
                  )
                : v.text || '(비어 있음)'}
            </p>
            {v.change?.trial && <p className="text-xs text-slate-400">시험: {summaryLine(v.change.trial)}</p>}
            {v.text.trim() !== saved.trim() && (
              <button type="button" disabled={disabled} onClick={() => onRevert(v.text)} className={BUTTON}>
                이 글로 되돌리기
              </button>
            )}
          </li>
        ))}
      </ol>
    </details>
  )
}
