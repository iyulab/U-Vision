import { useState } from 'react'

import { deleteLabel, LabelConflictError, putLabel } from '../lib/api'
import { getDeviceId } from '../lib/deviceIdentity'
import { correctionChoices, recordDateOf } from '../lib/quickCorrection'
import type { InspectResult } from '../lib/types'

type State =
  | { kind: 'idle' }
  | { kind: 'picking' }
  | { kind: 'saving' }
  /** `before` = 덮어쓴 라벨(없었으면 빈 문자열) — 되돌리기는 그 라벨로 돌린다. */
  | { kind: 'saved'; label: string; before: string }
  /** 이미 다른 라벨이 있다 — 덮어쓸지 사람이 정한다. */
  | { kind: 'taken'; label: string; current: string; at: string }
  /** 되돌리려는데 그 사이 다른 곳에서 바뀌었다 — 건드리지 않는다. */
  | { kind: 'moved'; current: string }
  | { kind: 'failed'; undoing: boolean; reason: string; retry: () => void }

/**
 * 운영 화면 즉시 보정 — 직전 판정 카드에서 «네, 고치기» → 다른 답. 다음 촬영이 오면 사라진다(부모가 판정마다
 * `key` 로 새로 그린다). 보정은 판정 레코드를 바꾸지 않고 사람 라벨로 쌓이며(통로 `operator`), 서버가 학습용 흐름으로 둬
 * 성능 평가에는 쓰이지 않는다 — 작업자가 알아챈 것만 고치는 선택 편향이라서. 흐름을 막지 않는다.
 */
export function QuickCorrection({
  scenarioId,
  result,
  labels,
  nameOf,
  onLabel,
  decide = false,
}: {
  scenarioId: string
  result: InspectResult
  /** 시나리오가 받는 라벨(`labelsOf`). */
  labels: string[]
  /** 라벨 값 → 표시 이름(`classNameOf`). */
  nameOf: (value: string) => string
  /** 라벨이 저장되거나(그 값) 지워졌다(null) — 화면의 다른 자리가 고친 것을 함께 보인다. */
  onLabel?: (imageId: string, label: string | null) => void
  /** 확인을 기다리며 멈춘 자리 — 고치기가 아니라 정하기다. 판정과 같은 답도 고를 수 있고(그래야 검토가 끝난다) 고르기부터 펼친다. */
  decide?: boolean
}) {
  const rest: State = decide ? { kind: 'picking' } : { kind: 'idle' }
  const deciding = decide || result.abstained === true
  const [state, setState] = useState<State>(rest)
  const choices = decide ? labels : correctionChoices(result, labels)
  if (choices.length === 0) return null
  const date = recordDateOf(result.timestamp)

  const reasonOf = (e: unknown) => (e instanceof Error ? e.message : '요청 실패')

  async function save(label: string, seen = '') {
    setState({ kind: 'saving' })
    try {
      await putLabel(scenarioId, date, result.image_id, label, getDeviceId(), 'operator', seen)
      setState({ kind: 'saved', label, before: seen })
      onLabel?.(result.image_id, label)
    } catch (e) {
      if (e instanceof LabelConflictError) setState({ kind: 'taken', label, current: e.currentLabel, at: e.changedAt })
      else setState({ kind: 'failed', undoing: false, reason: reasonOf(e), retry: () => void save(label, seen) })
    }
  }

  async function undo(label: string, before: string) {
    setState({ kind: 'saving' })
    try {
      if (before) await putLabel(scenarioId, date, result.image_id, before, getDeviceId(), 'operator', label)
      else await deleteLabel(scenarioId, date, result.image_id, getDeviceId(), label)
      setState(rest)
      onLabel?.(result.image_id, before || null)
    } catch (e) {
      if (e instanceof LabelConflictError) setState({ kind: 'moved', current: e.currentLabel })
      else setState({ kind: 'failed', undoing: true, reason: reasonOf(e), retry: () => void undo(label, before) })
    }
  }

  const box = 'rounded-2xl border border-slate-600 bg-slate-900/90 px-4 py-2 text-sm text-white backdrop-blur'
  switch (state.kind) {
    case 'idle':
      return (
        <div className={`${box} flex items-center gap-2 rounded-full`} data-testid="quick-correction">
          {/* 기권은 고칠 판정이 없다 — 사람이 처음으로 정한다. */}
          {result.abstained ? '판정원이 모릅니다 — 무엇인가요?' : '판정이 틀렸나요?'}
          <button
            onClick={() => setState({ kind: 'picking' })}
            className="min-h-11 min-w-11 rounded-full bg-slate-700 px-4 py-1 font-semibold hover:bg-slate-600"
          >
            {result.abstained ? '정하기' : '네, 고치기'}
          </button>
        </div>
      )
    case 'picking':
      return (
        <div className={box} data-testid="quick-correction">
          <div>{decide ? '확인해 보니 무엇인가요? (정하지 않고 넘기면 검토 대기로 남습니다)' : `${deciding ? '무엇인가요?' : '실은 무엇인가요?'} (다음 촬영 전까지)`}</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {choices.map((value) => (
              <button
                key={value}
                onClick={() => void save(value)}
                className="min-h-11 min-w-11 rounded-full bg-slate-700 px-4 py-1 font-semibold hover:bg-slate-600"
              >
                {nameOf(value)}
              </button>
            ))}
            {!decide && (
              <button onClick={() => setState(rest)} className="min-h-11 rounded-full bg-slate-800 px-4 py-1 text-slate-300">
                취소
              </button>
            )}
          </div>
        </div>
      )
    case 'saving':
      return (
        <div className={box} data-testid="quick-correction">
          저장 중…
        </div>
      )
    case 'saved':
      return (
        <div className={`${box} border-emerald-700 bg-emerald-900/90`} data-testid="quick-correction">
          {deciding ? '정했습니다' : '고쳤습니다'}: <b>{nameOf(state.label)}</b> — 학습에 쓰이고, 성능 평가에는 쓰이지 않습니다 ·{' '}
          <button onClick={() => void undo(state.label, state.before)} className="min-h-11 min-w-11 px-2 font-semibold underline">
            되돌리기
          </button>
        </div>
      )
    case 'taken':
      return (
        <div role="alert" className={`${box} border-amber-600`} data-testid="quick-correction">
          {state.current === '' ? (
            <>그 사이 라벨이 지워졌습니다.</>
          ) : (
            <>
              이미 <b>{nameOf(state.current)}</b> 로 적혀 있습니다({new Date(state.at).toLocaleTimeString('ko-KR')}).
            </>
          )}{' '}
          <b>{nameOf(state.label)}</b> 로 바꿀까요?
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <button
              onClick={() => void save(state.label, state.current)}
              className="min-h-11 rounded-full bg-amber-700 px-4 py-1 font-semibold hover:bg-amber-600"
            >
              바꾸기
            </button>
            <button onClick={() => setState(rest)} className="min-h-11 rounded-full bg-slate-700 px-4 py-1 font-semibold">
              그대로 두기
            </button>
          </div>
        </div>
      )
    case 'moved':
      return (
        <div role="alert" className={`${box} border-amber-600`} data-testid="quick-correction">
          되돌리지 않았습니다 — 그 사이 다른 곳에서 {state.current ? <b>{nameOf(state.current)}</b> : '라벨 없음'} 으로 바뀌었습니다{' '}
          <button onClick={() => setState(rest)} className="min-h-11 min-w-11 px-2 font-semibold underline">
            닫기
          </button>
        </div>
      )
    case 'failed':
      return (
        <div className={`${box} border-amber-600`} data-testid="quick-correction">
          {state.undoing ? '되돌리지' : '저장하지'} 못했습니다 — {state.reason}{' '}
          <button
            onClick={state.retry}
            className="ml-1 min-h-11 min-w-11 rounded-full bg-slate-700 px-4 py-1 font-semibold"
          >
            다시
          </button>
        </div>
      )
  }
}
