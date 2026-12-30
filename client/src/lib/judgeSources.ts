import type { InspectResult, JudgeAnswer, JudgeSources, LabelEvent, VlmOpinion } from './types'

/**
 * 판정원별 근거의 표시 규칙 — 숫자는 단마다 뜻이 다르다: VLM 은 스스로 말한 확신(보정되지 않은 값),
 * 전용 모델은 확률, 기억은 최근접 거리. 화면은 이 함수들로만 숫자에 이름을 붙인다(운영 배지와 결과 표가 같은 말을 쓴다).
 */

/** 수치 한 개를 뜻과 함께 — 뜻을 모르면(옛 기록) 숫자만. */
export function scoreText(score: number | undefined, kind: string | undefined): string | null {
  if (score === undefined || score === null) return null
  const n = score.toFixed(2)
  switch (kind) {
    case 'self_report':
      return `AI 자기평가 ${n}`
    case 'probability':
      return `확률 ${n}`
    case 'distance':
      return `거리 ${n}`
    default:
      return n
  }
}

/** 판정원 열의 제목. */
export function judgeTitle(tier: string, kind?: string): string {
  if (tier === 'memory') return '기억'
  if (tier === 'match') return '대조'
  if (tier === 'detector') return '검출기' // 계수 — 종류는 ml 이지만 전용 분류 모델이 아니다
  if (tier === 'ml' || kind === 'ml') return '전용 모델'
  if (tier === 'vlm' || kind === 'vlm') return 'VLM'
  return tier
}

/**
 * 운영 배지의 근거 한 줄 — 결과 v2 로 판정해 실제로 답을 쓴 판정원을 알 때만. v1 로 판정한 화면은 판정원을 모르므로 출처를
 * 지어내지 않고 null(배지는 «확신» 만 숫자로 보인다).
 */
export function badgeSourceLine(
  result: Pick<InspectResult, 'settled_by' | 'confidence'>,
): { who: string; score: string; uncalibrated: boolean } | null {
  const kind = result.settled_by?.kind
  // 계수의 검출기 — 수치는 판정의 확률이 아니라 센 상자 가운데 가장 낮은 점수다(가장 약한 근거).
  if (result.settled_by?.tier === 'detector')
    return { who: '검출기', score: `가장 약한 상자 ${result.confidence.toFixed(2)}`, uncalibrated: false }
  if (kind === 'vlm') return { who: 'VLM', score: scoreText(result.confidence, 'self_report')!, uncalibrated: true }
  if (kind === 'ml') return { who: '전용 모델', score: scoreText(result.confidence, 'probability')!, uncalibrated: false }
  return null
}

/** 전용 모델이 판정했을 때 VLM 은 무엇이라 했나 — 전용 모델은 이유를 말하지 못하므로 사람이 견줄 말은 이것뿐이다. */
export function vlmOpinionText(vlm: VlmOpinion, nameOf: (value: string) => string = (v) => v): string {
  const said = vlm.abstained || vlm.class === undefined ? 'VLM 은 모르겠다고 답했습니다' : `VLM 의 답: ${nameOf(vlm.class)}`
  return vlm.findings ? `${said} — ${vlm.findings}` : said
}

/** 함께 물은 판정원이 답하지 못해 하나가 혼자 정했다 — 교차 확인이 없었던 판정을 있었던 것처럼 보이지 않게. */
export const unansweredText = (unanswered: string): string =>
  unanswered === 'ml'
    ? '교차 확인 없음 — 전용 모델이 답하지 못해 VLM 혼자 판정했습니다'
    : '교차 확인 없음 — VLM 이 답하지 못해 전용 모델 혼자 판정했습니다'

/** 결과 표의 판정원 열 — 그 날 근거에 나온 단을 단 순서(아래 단 먼저)대로. 꺼진 판정원은 나오지 않는다. */
export function judgeColumns(sources: Iterable<JudgeSources>): { tier: string; kind: string }[] {
  const order: { tier: string; kind: string }[] = []
  for (const s of sources)
    s.judges.forEach((j, i) => {
      if (order.some((o) => o.tier === j.tier)) return
      // 앞 판정에 없던 단은 그 판정에서 앞에 선 단 바로 뒤에 — 단 순서를 지킨다.
      const before = i > 0 ? order.findIndex((o) => o.tier === s.judges[i - 1].tier) : -1
      order.splice(before + 1, 0, { tier: j.tier, kind: j.kind })
    })
  return order
}

export type JudgeCell =
  | { state: 'no_record' }
  | { state: 'not_asked' }
  | { state: 'abstained'; detail?: string }
  | { state: 'decided' | 'observed'; cls?: string; score: string | null }

/** 판정 한 건 · 판정원 하나의 칸 — 실제로 답을 쓴 단이면 «확정», 답만 했으면 «관찰», 기권, 묻지 않음, 장부 없음. */
export function judgeCell(source: JudgeSources | undefined, tier: string): JudgeCell {
  if (!source) return { state: 'no_record' }
  const answer: JudgeAnswer | undefined = source.judges.find((j) => j.tier === tier)
  if (!answer) return { state: 'not_asked' }
  if (answer.outcome === 'abstained')
    return answer.detail ? { state: 'abstained', detail: answer.detail } : { state: 'abstained' }
  const decided = source.operative !== undefined && (answer.tier === source.operative || answer.kind === source.operative)
  return {
    state: decided ? 'decided' : 'observed',
    ...(answer.class !== undefined ? { cls: answer.class } : {}),
    score: scoreText(answer.score, answer.score_kind),
  }
}

/** 사람 라벨이 들어온 통로 — 운영 화면 즉시 보정은 평가에 쓰이지 않는다는 표지를 함께. */
export function channelText(event: Pick<LabelEvent, 'via'> | undefined): string | null {
  switch (event?.via) {
    case 'operator':
      return '작업 화면에서 고침 · 학습에만 씀'
    case 'results':
      return '결과 조회에서 정함'
    case 'question':
      return '문제 큐'
    default:
      return null
  }
}
