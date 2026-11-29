import { useEffect, useRef } from 'react'

import { shouldTriggerCapture, type InspectionPhase } from '../lib/capturePolicy'
import type { StillnessState } from '../lib/motion'

/**
 * 연속 자동촬영 코디네이터 — motion 레벨 상태 + 검사 phase 를 조인해 캡처를 발화한다.
 *
 * 무손실 보장: in-flight 중 정지 확정 시 발화하지 않고 capturedEpisode 도 세우지 않는다.
 * 검사기가 free 로 바뀌면 phase 변화로 effect 가 재평가되어, 품목이 여전히 정지 상태면
 * 그때 발화한다(pull-on-free). 모션 재개(!isStill)에서 에피소드 게이트를 재무장한다.
 * 정지 에피소드당 정확히 1회 — 다만 그 한 번이 흐림 거부 · 오류로 끝났고 품목이 아직 정지해 있으면 잠시 뒤 다시 찍는다(`RETRY_DELAY_MS`,
 * 에피소드당 `MAX_RETRIES` 번). 안 그러면 정지 직후의 흐린 프레임 하나로 그 품목은 작업자가 손으로 셔터를 누르기 전까지 영영 안 찍힌다.
 */
export const RETRY_DELAY_MS = 2000
export const MAX_RETRIES = 3
export function useContinuousCapture(
  motion: StillnessState | null,
  phase: InspectionPhase,
  trigger: () => void,
  enabled: boolean,
): void {
  const capturedEpisode = useRef(false)
  const retries = useRef(0)
  const isStill = motion?.isStill ?? false

  useEffect(() => {
    if (!isStill) {
      capturedEpisode.current = false // 모션 재개 → 다음 품목 위해 재무장
      retries.current = 0
      return
    }
    if (shouldTriggerCapture({ isStill, capturedEpisode: capturedEpisode.current, phase, enabled })) {
      capturedEpisode.current = true
      trigger()
    }
  }, [isStill, phase, enabled, trigger])

  // 이번 정지에서 찍었는데 흐림 거부 · 오류로 끝났다 — 품목이 그대로면 잠시 뒤 다시 찍는다(움직이면 에피소드가 끝나 다음 품목이다).
  // 의존성은 isStill(불리언) — 감지 상태 객체는 프레임마다 새로 와서, 그걸 쓰면 타이머가 매번 리셋된다.
  useEffect(() => {
    if (!enabled || !isStill || !capturedEpisode.current) return
    if (phase !== 'rejected' && phase !== 'error') return
    if (retries.current >= MAX_RETRIES) return
    const timer = window.setTimeout(() => {
      retries.current += 1
      trigger()
    }, RETRY_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [isStill, phase, enabled, trigger])
}
