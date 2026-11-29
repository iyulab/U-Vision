const ROLE_NAMES: Record<string, string> = {
  vlm: 'VLM',
  ml: '전용 모델',
  memory: '사례 기억',
  detector: '검출기',
  training: '학습기',
}

/**
 * 모의(mock) 판정원이 있을 때 화면에 띄울 문구 — 서버 `GET /health` 의 `simulated`(역할 이름들)에서 만든다. 없으면 null.
 * 판정에 답하는 판정원이 모의면 «실제 검사가 아니다» 를 앞세우고, 학습기만 모의면 학습 결과가 실제가 아님을 말한다.
 */
export function simulatedNotice(roles: readonly string[] | null | undefined): string | null {
  if (!roles || roles.length === 0) return null
  const names = roles.map((r) => ROLE_NAMES[r] ?? r).join(' · ')
  const judging = roles.some((r) => r !== 'training')
  return judging
    ? `모의 판정 — 실제 검사가 아닙니다 (모의로 도는 것: ${names})`
    : `모의 학습기 — 학습 결과 · 지표는 실제가 아닙니다 (모의로 도는 것: ${names})`
}
