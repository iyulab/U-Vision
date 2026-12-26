import type { InspectResult } from '../lib/types'

/**
 * 검토 필요 밴드 문구(③.5 A2 ReviewHold) — requires_review 면 비차단 '검토 필요',
 * 대조 단과 맞서면 그 사실을, ML 불일치면 ML 의견을 부가. 정상 자동확정이면 null.
 */
/**
 * 확인 전까지 멈춘 화면(`review_block`)의 제목과 할 일 — 멈춘 원인마다 다르게 말한다. 원인을 모르는데 «불일치» 라고 하면 작업자가
 * 엉뚱한 것을 확인한다(기권 · 코드 대조 · 개수 흔들림도 같은 자세로 멈춘다).
 */
export function blockReasonText(result: InspectResult | null): { title: string; detail: string } {
  if (result?.abstained)
    return {
      title: '⚠ 판단 보류 — 사람이 정해 주세요',
      detail: '판정원이 이 사진을 판단하지 못했습니다. 품목을 직접 확인하고 무엇인지 정한 뒤 계속하세요.',
    }
  if (result?.contested_by?.some((c) => c.tier === 'match'))
    return { title: '🔍 검토 필요 — 확인 후 진행', detail: '읽은 코드가 기대 품번과 다릅니다. 품목을 확인·분리한 뒤 계속하세요.' }
  if (result?.ml && result.agreement === false)
    return { title: '🔍 검토 필요 — 확인 후 진행', detail: 'VLM·ML 판정이 불일치합니다. 품목을 확인·분리한 뒤 계속하세요.' }
  return { title: '🔍 검토 필요 — 확인 후 진행', detail: '자동 판정을 그대로 믿기 어렵습니다. 품목을 확인·분리한 뒤 계속하세요.' }
}

export function reviewBandText(result: InspectResult): string | null {
  if (result.requires_review !== true) return null
  // 대조 단이 잡은 불일치를 위 단이 뒤집음 — 무엇과 맞서는지 보여야 작업자가 확인할 수 있다.
  if (result.contested_by?.some((c) => c.tier === 'match'))
    return '🔍 검토 필요 · 읽은 코드가 기대 품번과 다릅니다'
  // 기권이면 전용 모델의 답이 사람이 볼 유일한 의견이다(판정은 아니다).
  if (result.ml && (result.agreement === false || result.abstained))
    return `🔍 검토 필요 · ML 의견: ${result.ml.label.toUpperCase()}`
  if (result.unlisted_anomaly) return `🔍 기준에 없는 이상 · ${result.unlisted_anomaly}`
  return '🔍 검토 필요'
}
