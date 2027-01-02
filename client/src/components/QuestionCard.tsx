import { useState } from 'react'

import { useQuestionQueue, type QuestionQueue } from '../hooks/useQuestionQueue'
import { questionImageUrl } from '../lib/api'
import { getDeviceId } from '../lib/deviceIdentity'
import { isClassification } from '../lib/classification'
import { classNameOf } from '../lib/labels'
import { classColorOf } from '../lib/labelColors'
import { choicesWithout, choiceTone, subjectParticle } from '../lib/question'
import type { Question, Scenario } from '../lib/types'

const TONE = {
  ok: 'bg-emerald-700 hover:bg-emerald-600',
  defect: 'bg-rose-600 hover:bg-rose-500',
} as const

const ABSTAIN_BUTTON =
  'min-h-14 rounded-xl bg-slate-700 px-4 text-base font-medium text-slate-100 hover:bg-slate-600 disabled:opacity-50'

/**
 * 한 번에 한 사진 — «이 사진은 무엇인가요?»(`single`) 또는 «이 사진은 ○○가 맞나요?»(`confirm`, 선별에서 판정원이 클래스를 낸 사진)를
 * 푼다. 엄지로 누르는 큰 버튼만 둔다. 어떤 이유로 이 사진이 골라졌는지 · 어느 판정원이 그 클래스를 골랐는지는 보이지 않는다(고른
 * 방식이 답에 영향을 주지 않게). 카메라 위에 덮는 화면이라 카메라는 계속 살아 있다.
 */
export function QuestionCard({
  scenario,
  exam = false,
}: {
  scenario: Scenario
  /** 시험지를 채우러 왔다 — 시험지로 뗀 사진만 나온다. */
  exam?: boolean
}) {
  const queue = useQuestionQueue(scenario.scenario_id, getDeviceId(), exam)
  const { view } = queue

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <p className="text-sm text-slate-400">
        이번에 푼 사진 <span className="font-semibold text-slate-200">{queue.solved}</span>장 · 확실하지 않으면 «모르겠음»
        을 누르세요.
        {exam && ' 시험지로 뗀 사진만 나옵니다 — 답한 만큼 시험지가 늘고, «모르겠음» 은 들지 않습니다.'}
      </p>

      {view.phase === 'loading' && <p className="py-16 text-center text-slate-400">불러오는 중…</p>}

      {view.phase === 'empty' && (
        <div className="space-y-3 py-16 text-center">
          <p className="text-lg text-slate-200">{exam ? '시험지로 뗀 사진을 다 풀었습니다.' : '지금은 확인할 사진이 없습니다.'}</p>
          <p className="text-sm text-slate-400">
            {exam ? '찍는 사진의 일부만 시험지로 떼므로, 검사가 더 쌓여야 새로 생깁니다.' : '검사가 쌓이면 다시 오세요.'}
          </p>
          <button
            onClick={queue.retry}
            className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-600"
          >
            다시 확인
          </button>
        </div>
      )}

      {view.phase === 'error' && (
        <div className="space-y-3 py-16 text-center" role="alert">
          <p className="text-slate-200">{view.message}</p>
          <button
            onClick={queue.retry}
            className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-600"
          >
            다시 시도
          </button>
        </div>
      )}

      {/* key = 문제 — 문제가 바뀌면 «아니다» 단계가 처음으로 돌아간다(effect 로 상태를 되돌리지 않는다). */}
      {view.phase === 'ready' && <QuestionBody key={view.question.question_id} question={view.question} scenario={scenario} queue={queue} />}
    </div>
  )
}

function QuestionBody({ question, scenario, queue }: { question: Question; scenario: Scenario; queue: QuestionQueue }) {
  const nameOf = classNameOf(scenario)
  const classes = scenario.classes ?? []
  const colored = isClassification(scenario)
  // «아니다» 를 누른 뒤의 선택 단계 — 확인형에서만 쓴다.
  const [rejected, setRejected] = useState(false)
  const [enlarged, setEnlarged] = useState(false)
  const predicted = question.form === 'confirm' ? (question.predicted_class ?? null) : null

  const classButton = (id: string) => {
    const color = colored ? classColorOf(classes, id) : undefined
    return (
      <button
        key={id}
        disabled={queue.busy}
        onClick={() => void queue.answer({ kind: 'class', id })}
        className={`min-h-16 rounded-xl px-4 text-lg font-semibold leading-tight text-white disabled:opacity-50 ${color ? '' : TONE[choiceTone(id)]}`}
        style={color ? { backgroundColor: color } : undefined}
      >
        {nameOf(id)}
      </button>
    )
  }

  // «아니다» 뒤 선택 단계는 사진을 줄여(선택지에 자리를 준다) — 클래스가 많아도 «모르겠음» 이 화면 안에 남는다.
  // 작은 흠은 줄인 사진에서 보이지 않는다 — 누르면 화면 가득 본다.
  const src = questionImageUrl(question.scenario_id, question.question_id)
  const photo = (compact: boolean) => (
    <>
      <button type="button" aria-label="사진 크게 보기" onClick={() => setEnlarged(true)} className="relative block w-full">
        <img src={src} alt="확인할 사진" className={`${compact ? 'max-h-[30vh]' : 'max-h-[60vh]'} w-full rounded-lg bg-black object-contain`} />
        <span className="absolute bottom-2 right-2 rounded bg-black/70 px-2 py-1 text-xs text-slate-200">크게 보기</span>
      </button>
      {enlarged && (
        <button type="button" aria-label="사진 닫기" onClick={() => setEnlarged(false)} className="fixed inset-0 z-50 bg-black">
          <img src={src} alt="크게 본 사진" className="h-full w-full object-contain" />
          <span className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded bg-black/70 px-3 py-2 text-sm text-slate-200">누르면 닫힙니다</span>
        </button>
      )}
    </>
  )
  const referredNote = question.reason === 'referred' && (
    <p className="text-center text-sm text-sky-300">다른 작업자가 판단하기 어려워 넘긴 사진입니다.</p>
  )
  const error = queue.answerError && (
    <p className="text-center text-sm text-rose-300" role="alert">
      {queue.answerError}
    </p>
  )

  if (predicted !== null && !rejected) {
    const name = nameOf(predicted)
    const color = classColorOf(classes, predicted)
    return (
      <>
        {photo(false)}
        <h2 className="text-center text-base font-semibold">
          이 사진은{' '}
          <span
            className={`inline-block rounded-full px-3 py-0.5 text-white ${color ? '' : 'bg-slate-600'}`}
            style={color ? { backgroundColor: color } : undefined}
          >
            {name}
          </span>
          {subjectParticle(name)} 맞나요?
        </h2>
        {error}
        <div className="grid grid-cols-2 gap-3">
          <button
            disabled={queue.busy}
            onClick={() => void queue.answer({ kind: 'class', id: predicted })}
            className="min-h-16 rounded-xl bg-emerald-700 px-4 text-lg font-bold text-white hover:bg-emerald-600 disabled:opacity-50"
          >
            맞다
          </button>
          <button
            disabled={queue.busy}
            onClick={() => setRejected(true)}
            className="min-h-16 rounded-xl bg-red-900 px-4 text-lg font-bold text-white hover:bg-red-800 disabled:opacity-50"
          >
            아니다
          </button>
        </div>
        <button disabled={queue.busy} onClick={() => void queue.answer({ kind: 'abstain' })} className={ABSTAIN_BUTTON}>
          모르겠음
        </button>
      </>
    )
  }

  const others = predicted !== null ? choicesWithout(question.choices, predicted) : question.choices
  return (
    <>
      {predicted !== null && (
        <button onClick={() => setRejected(false)} className="self-start text-sm text-slate-400 hover:text-slate-200">
          ← 다시 보기 («{nameOf(predicted)}{subjectParticle(nameOf(predicted))} 맞나요?»로)
        </button>
      )}
      {photo(true)}
      <h2 className="text-center text-base font-semibold">
        {predicted !== null ? '그럼 이 사진은 무엇인가요?' : '이 사진은 무엇인가요?'}
      </h2>
      {referredNote}
      {error}
      {/* 클래스가 많으면 선택지 영역만 스크롤 — «모르겠음» 은 아래에 고정이라 엄지가 닿는 자리가 바뀌지 않는다. */}
      <div className="max-h-[40vh] overflow-y-auto">
        <div className="grid grid-cols-2 gap-3">{others.map(classButton)}</div>
      </div>
      <div className="sticky bottom-0 bg-slate-900 pb-2 pt-1">
        <button
          disabled={queue.busy}
          onClick={() => void queue.answer({ kind: 'abstain', rejectedPredicted: predicted !== null })}
          className={`${ABSTAIN_BUTTON} w-full`}
        >
          모르겠음
        </button>
      </div>
    </>
  )
}
