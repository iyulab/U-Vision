import { ApiError } from './api'
import type { QuestionAnswerInput } from './contract.gen'

/**
 * 풀이자가 고른 것 — 클래스 하나, 또는 «모르겠음»(라벨이 아니라 기권으로 기록된다). `rejectedPredicted` 는 «○○가 맞나요?» 에서
 * «아니다» 를 누른 뒤 «모르겠음» 으로 답했다는 표시다(고른 클래스가 있으면 서버가 예측과 달라서 알기 때문에 싣지 않는다).
 */
export type QuestionPick = { kind: 'class'; id: string } | { kind: 'abstain'; rejectedPredicted?: boolean }

/** 답 제출 본문(snake_case wire). 클래스와 기권은 서로 배타 — 서버도 정확히 하나만 받는다. */
export function answerPayload(
  scenarioId: string,
  questionId: string,
  pick: QuestionPick,
  by: string,
): QuestionAnswerInput {
  const base = { scenario_id: scenarioId, question_id: questionId, by }
  if (pick.kind === 'class') return { ...base, choice: pick.id }
  return { ...base, abstain: true, ...(pick.rejectedPredicted ? { rejected_predicted: true } : {}) }
}

/**
 * «이 사진은 ○○가 맞나요?» 의 조사 — 클래스 이름 끝소리에 받침이 있으면 «이», 없으면 «가». 한글과 숫자는 가리고(영 · 일 · 삼 · 육 · 칠 ·
 * 팔 = 받침 있음), 그 밖의 글자(영문 등)는 읽는 소리를 알 수 없어 «이(가)» 로 둔다 — 틀린 조사를 단정하지 않는다.
 */
export function subjectParticle(name: string): '이' | '가' | '이(가)' {
  const last = name.trimEnd().at(-1)
  if (last === undefined) return '이(가)'
  const code = last.charCodeAt(0)
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 === 0 ? '가' : '이'
  if (last >= '0' && last <= '9') return '0136 78'.includes(last) ? '이' : '가'
  return '이(가)'
}

/** «아니다» 뒤에 고를 클래스 — 예측한 클래스를 뺀 나머지(대소문자를 무시한다). */
export function choicesWithout(choices: readonly string[], predicted: string): string[] {
  return choices.filter((c) => c.toLowerCase() !== predicted.toLowerCase())
}

/**
 * 이 문제는 더 답할 수 없다(이미 답했거나, 그 사이 사진에 라벨이 붙었거나, 문제가 사라짐) — 오류로 멈추지 않고 다음
 * 문제로 넘어가면 된다.
 */
export function isClosedQuestion(e: unknown): boolean {
  return e instanceof ApiError && (e.status === 409 || e.status === 404)
}

/** 작업자에게 보일 오류 문장 — 서버 응답 본문(영문 · 내부 정보 가능)은 보이지 않는다. */
export function questionErrorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 400) return '이 시나리오는 사진 확인 문제를 낼 수 없습니다.'
    if (e.status >= 500) return '서버에서 문제를 처리하지 못했습니다. 잠시 뒤 다시 시도하세요.'
    return '문제를 처리하지 못했습니다.'
  }
  return '서버에 연결할 수 없습니다. 네트워크를 확인하고 다시 시도하세요.'
}

/** 눌렀을 때 쓸 버튼 색 — «정상» 은 초록, 그 밖의 클래스는 주의색, 기권은 중립. 클래스 이름은 대소문자를 무시한다. */
export function choiceTone(id: string): 'ok' | 'defect' {
  return id.toLowerCase() === 'ok' ? 'ok' : 'defect'
}
