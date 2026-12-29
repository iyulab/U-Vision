import { useEffect, useEffectEvent, useRef } from 'react'

import { shouldTriggerCapture, type InspectionPhase } from '../lib/capturePolicy'
import type { StillnessState } from '../lib/motion'

/**
 * 연속 자동촬영 코디네이터 — motion 레벨 상태 + 검사 phase 를 조인해 캡처를 발화한다.
 *
 * 무손실 보장: 판정 중에도 멈춘 품목마다 찍는다(`canCaptureNext`). 찍을 수 없는 동안(사진을 뜨는 중 · 차단 게이트 · 대기 상한) 멈춘
 * 품목은 capturedEpisode 를 세우지 않아, 풀릴 때 아직 멈춰 있으면 그때 찍는다. 모션 재개(!isStill)에서 에피소드 게이트를 재무장하면서
 * 품목이 떠났음(`onLeave`)과, 찍지 못하고 지나갔으면 그것도(`onMissed`) 알린다.
 * 정지 에피소드당 정확히 1회 — 다만 그 한 번이 흐림 거부 · 오류로 끝났고 품목이 아직 정지해 있으면 잠시 뒤 다시 찍는다(`RETRY_DELAY_MS`,
 * 에피소드당 `MAX_RETRIES` 번). 안 그러면 정지 직후의 흐린 프레임 하나로 그 품목은 작업자가 손으로 셔터를 누르기 전까지 영영 안 찍힌다.
 */
export const RETRY_DELAY_MS = 2000
export const MAX_RETRIES = 3
/** 멈춘 자리에 제품이 있는지 다시 보는 간격 — 처음 몇 번은 촘촘히(잠깐 멈췄다 가는 품목), 그 뒤로는 느리게(빈 자리가 오래 이어질 때). */
export const LOOK_MS = 200
const LOOK_SLOW_MS = 1000
const QUICK_LOOKS = 5

export interface ContinuousCaptureOptions {
  /** 촬영을 잠시 멈췄다(대기 상한 · 덮인 화면) — 멈췄다 지나간 제품은 찍지 못한 것으로 센다. */
  held?: boolean
  /** 멈췄던 품목이 카메라에서 떠났다(모션 재개) — 찍었든 못 찍었든, 자동 촬영이 꺼져 있었든. */
  onLeave?: () => void
  /** 멈췄는데 앞서 멈췄던 그 제품이다(손만 드나들었다) — `onLeave` 가 센 자리를 앞자리와 잇는다. 촬영은 그대로 한다. */
  onSameItem?: () => void
  /** 멈춘 자리를 본다 — 제품이 있다고 정해졌으면 true(더 보지 않는다). 찍지 못하는 동안에도 부른다. */
  onLook?: () => boolean
  /** 차단 게이트 · 대기 상한 · 덮인 화면 때문에 찍지 못한 채 멈췄다 지나갔다(`onLeave` 뒤에 온다). */
  onMissed?: () => void
  /** 흐림 · 오류로 다시 찍기를 다 썼는데 품목이 그대로다 — 사람이 바로잡아야 한다. */
  onGiveUp?: () => void
}

export function useContinuousCapture(
  motion: StillnessState | null,
  phase: InspectionPhase,
  trigger: () => void,
  enabled: boolean,
  { held = false, onLeave, onSameItem, onLook, onMissed, onGiveUp }: ContinuousCaptureOptions = {},
): void {
  const capturedEpisode = useRef(false)
  const retries = useRef(0)
  /** 이번 정지에서 자동 촬영이 켜진 채 찍지 못하고 있는가 — 그대로 움직이면 놓친 품목이다. */
  const heldBack = useRef(false)
  /** 멈춘 품목이 있었는가 — 처음부터 움직이던 화면을 «떠남» 으로 세지 않는다. */
  const wasStill = useRef(false)
  const isStill = motion?.isStill ?? false
  const sameItem = isStill && motion?.sameItem === true
  const leave = useEffectEvent(() => onLeave?.())
  const same = useEffectEvent(() => onSameItem?.())
  const missed = useEffectEvent(() => onMissed?.())
  const giveUp = useEffectEvent(() => onGiveUp?.())
  const look = useEffectEvent(() => onLook?.() ?? true)

  // 멈춘 자리에 제품이 있는가 — 찍을 수 없는 동안(차단 게이트 · 대기 상한 · 덮인 화면) 지나간 제품도 세야 한다.
  useEffect(() => {
    if (!isStill) return
    let looks = 0
    let timer = 0
    const next = () => {
      timer = window.setTimeout(
        () => {
          looks += 1
          if (!look()) next()
        },
        looks < QUICK_LOOKS ? LOOK_MS : LOOK_SLOW_MS,
      )
    }
    next()
    return () => window.clearTimeout(timer)
  }, [isStill])

  // 촬영보다 먼저 — 다시 찍는 사진이 같은 제품의 것으로 남게.
  useEffect(() => {
    if (sameItem) same()
  }, [sameItem])

  useEffect(() => {
    if (!isStill) {
      if (wasStill.current) leave()
      if (heldBack.current) missed()
      wasStill.current = false
      heldBack.current = false
      capturedEpisode.current = false // 모션 재개 → 다음 품목 위해 재무장
      retries.current = 0
      return
    }
    wasStill.current = true
    if (shouldTriggerCapture({ isStill, capturedEpisode: capturedEpisode.current, phase, enabled, held })) {
      capturedEpisode.current = true
      trigger()
    }
    heldBack.current = enabled && !capturedEpisode.current
  }, [isStill, phase, enabled, trigger, held])

  // 이번 정지에서 찍었는데 흐림 거부 · 오류로 끝났다 — 품목이 그대로면 잠시 뒤 다시 찍는다(움직이면 에피소드가 끝나 다음 품목이다).
  // 의존성은 isStill(불리언) — 감지 상태 객체는 프레임마다 새로 와서, 그걸 쓰면 타이머가 매번 리셋된다.
  useEffect(() => {
    if (!enabled || held || !isStill || !capturedEpisode.current) return
    if (phase !== 'rejected' && phase !== 'error') return
    if (retries.current >= MAX_RETRIES) {
      giveUp()
      return
    }
    const timer = window.setTimeout(() => {
      retries.current += 1
      trigger()
    }, RETRY_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [isStill, phase, enabled, trigger, held])
}
