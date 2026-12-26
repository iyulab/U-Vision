import { useState } from 'react'

import { deleteLabel, putLabel } from '../lib/api'
import { getDeviceId } from '../lib/deviceIdentity'
import { correctionChoices, recordDateOf } from '../lib/quickCorrection'
import type { InspectResult } from '../lib/types'

type State =
  | { kind: 'idle' }
  | { kind: 'picking' }
  | { kind: 'saving'; label: string }
  | { kind: 'saved'; label: string }
  | { kind: 'failed'; label: string; reason: string }

/**
 * 운영 화면 즉시 보정 — 직전 판정 카드에서 «아니요, 실은 ○○». 다음 촬영이 오면 사라진다(부모가 판정마다
 * `key` 로 새로 그린다). 보정은 판정 레코드를 바꾸지 않고 사람 라벨로 쌓이며(통로 `operator`), 서버가 학습용 흐름으로 둬
 * 성능 평가에는 쓰이지 않는다 — 작업자가 알아챈 것만 고치는 선택 편향이라서. 흐름을 막지 않는다.
 */
export function QuickCorrection({
  scenarioId,
  result,
  labels,
  nameOf,
}: {
  scenarioId: string
  result: InspectResult
  /** 시나리오가 받는 라벨(`labelsOf`). */
  labels: string[]
  /** 라벨 값 → 표시 이름(`classNameOf`). */
  nameOf: (value: string) => string
}) {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const choices = correctionChoices(result, labels)
  if (choices.length === 0) return null
  const date = recordDateOf(result.timestamp)

  async function save(label: string) {
    setState({ kind: 'saving', label })
    try {
      await putLabel(scenarioId, date, result.image_id, label, getDeviceId(), 'operator')
      setState({ kind: 'saved', label })
    } catch (e) {
      setState({ kind: 'failed', label, reason: e instanceof Error ? e.message : '요청 실패' })
    }
  }

  async function undo() {
    try {
      await deleteLabel(scenarioId, date, result.image_id, getDeviceId())
      setState({ kind: 'idle' })
    } catch (e) {
      setState({ kind: 'failed', label: state.kind === 'saved' ? state.label : '', reason: e instanceof Error ? e.message : '요청 실패' })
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
            {result.abstained ? '정하기' : '아니요, 실은…'}
          </button>
        </div>
      )
    case 'picking':
      return (
        <div className={box} data-testid="quick-correction">
          <div>{result.abstained ? '무엇인가요?' : '실은 무엇인가요?'} (다음 촬영 전까지)</div>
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
            <button onClick={() => setState({ kind: 'idle' })} className="min-h-11 rounded-full bg-slate-800 px-4 py-1 text-slate-300">
              취소
            </button>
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
          {result.abstained ? '정했습니다' : '고쳤습니다'}: <b>{nameOf(state.label)}</b> — 학습에 쓰이고, 성능 평가에는 쓰이지 않습니다 ·{' '}
          <button onClick={() => void undo()} className="min-h-11 min-w-11 px-2 font-semibold underline">
            되돌리기
          </button>
        </div>
      )
    case 'failed':
      return (
        <div className={`${box} border-amber-600`} data-testid="quick-correction">
          저장하지 못했습니다 — {state.reason}{' '}
          <button
            onClick={() => (state.label ? void save(state.label) : setState({ kind: 'idle' }))}
            className="ml-1 min-h-11 min-w-11 rounded-full bg-slate-700 px-4 py-1 font-semibold"
          >
            다시
          </button>
        </div>
      )
  }
}
