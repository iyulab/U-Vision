/**
 * 캡처 정책(순수 로직) — "지금 캡처를 발화할까".
 *
 * 핵심: 촬영은 판정을 기다리지 않는다 — 앞 제품을 판정하는 중(`uploading`)에 멈춘 제품도 찍어 기기 큐에 쌓는다. 기다리면 판정이
 * 제품 간격보다 느릴 때 멈췄다 지나간 제품이 찍히지도 기록되지도 않는다. 찍지 않는 것은 사진을 뜨는 중(곧 끝난다) · 차단 게이트 ·
 * 대기 상한뿐이고, 풀릴 때 품목이 아직 멈춰 있으면 useContinuousCapture 의 effect 재평가로 찍는다.
 */
export type InspectionPhase =
  | 'idle'
  | 'capturing'
  | 'uploading'
  /** 서버에 닿지 못해 캡처를 기기 큐에 남겼다 — 연결이 돌아오면 보낸다. 다음 캡처는 받는다. */
  | 'queued'
  | 'done'
  | 'error'
  | 'rejected'
  | 'unavailable'
  | 'blocked'

/** 작업자가 손으로 찍거나 파일을 고를 수 있는 상태인가 — 지금 품목의 판정이 끝났거나 시작하지 않았다(같은 품목을 거듭 찍지 않게). */
export function isInspectionFree(phase: InspectionPhase): boolean {
  return (
    phase === 'idle' ||
    phase === 'done' ||
    phase === 'error' ||
    phase === 'rejected' ||
    phase === 'unavailable' ||
    phase === 'queued'
  )
}

/** 자동 촬영이 다음 품목을 찍을 수 있는 상태인가 — 앞 품목의 판정을 기다리지 않는다. */
export function canCaptureNext(phase: InspectionPhase): boolean {
  return phase !== 'capturing' && phase !== 'blocked'
}

export interface CaptureDecisionInput {
  /** detector 레벨 신호 — 현재 정지 확정 상태인가. */
  isStill: boolean
  /** 이번 정지 에피소드에서 이미 캡처를 발화했는가(double-fire 방지). */
  capturedEpisode: boolean
  /** 검사 수명주기 단계. */
  phase: InspectionPhase
  /** 자동 모드 활성 여부(수동 모드면 false). */
  enabled: boolean
  /** 판정을 기다리는 캡처가 상한에 닿았는가 — 더 쌓지 않는다. */
  backlogFull?: boolean
}

/** 자동 모드에서 지금 캡처를 발화해야 하는가. */
export function shouldTriggerCapture(i: CaptureDecisionInput): boolean {
  return i.enabled && i.isStill && !i.capturedEpisode && !i.backlogFull && canCaptureNext(i.phase)
}
