import type { MlResult } from '../lib/types'

/**
 * 판정 불가의 이유 — 서버가 fail-closed 로 돌려주는 사유(`vlm_unavailable` 등 코드 또는 한국어 문장)를 작업자가 읽는 말로.
 * 모르는 코드는 숨기지 않고 코드를 괄호에 둔다 — «왜 안 되는지» 가 빈 화면이 되지 않게.
 */
export function unavailableReasonText(reason: string | undefined): string {
  switch (reason) {
    case undefined:
    case '':
      return '판정원이 답하지 못했습니다.'
    case 'vlm_unavailable':
      return 'AI 판정 서버(VLM)에 연결하지 못했거나 시간 안에 답이 없었습니다.'
    case 'ml_unavailable':
      return '전용 ML 판정기가 답하지 못했습니다.'
    default:
      return /^[a-z0-9_]+$/.test(reason) ? `판정원이 답하지 못했습니다(${reason}).` : reason
  }
}

/** 판정 불가 뒤에 할 일 — 자동 촬영은 같은 정지에서 다시 찍지 않으므로(`useContinuousCapture`) 제품을 뺐다 올려야 한다. */
export function unavailableNextStep(auto: boolean, held = false): string {
  // 사진이 서버에 남았으면 다시 찍지 않게 한다 — 같은 제품이 두 건이 되고, 판정원이 내려가 있으면 «판정 못함» 만 는다.
  if (held) return '제품을 직접 확인하세요. 사진은 남아 있어 다시 찍지 않아도 됩니다 — 판정 서버가 돌아오면 «확인할 캡처» 에서 판정합니다.'
  return auto
    ? '제품을 직접 확인하세요. 다시 판정하려면 제품을 뺐다가 다시 올리세요.'
    : '제품을 직접 확인하세요. 다시 판정하려면 셔터를 다시 누르세요.'
}

/**
 * 판정 불가 패널 문구 — 답한 쪽의 의견이 있으면 참고로. 판정을 맡은 쪽이 답하지 못했으니 의견은 그 반대쪽의 것이다:
 * 전용 ML 이 못 답한 자리(`ml_unavailable`)의 의견은 이름이 `ml_hint` 여도 VLM 이 낸 것이다.
 */
export function unavailableHintText(mlHint: MlResult | undefined, reason?: string): string | null {
  if (!mlHint) return null
  return `${reason === 'ml_unavailable' ? 'VLM' : 'ML'} 참고 의견: ${mlHint.label.toUpperCase()} (${(mlHint.confidence * 100).toFixed(0)}%)`
}
