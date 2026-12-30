import { useEffect, useState, type RefObject } from 'react'

import type { MotionConfig, StillnessState } from '../lib/motion'

const FRAME_INTERVAL_MS = 100 // ~10fps — 정지 감지엔 충분, CPU 절약

type WorkerOut = StillnessState & { type: 'motion'; score: number }

/**
 * 카메라 프레임을 정지감지 worker 로 흘려보내고 모션 상태(레벨)를 구독한다.
 *
 * 100ms 간격으로 video → ImageBitmap → worker(transfer). worker 가 레벨 상태
 * (isStill/stillStreak)를 알리면 구독자가 반환값으로 읽는다. "지금 캡처할까"는
 * useContinuousCapture 가 검사기 free 상태와 조인해 결정한다(여기서는 결정하지 않음).
 *
 * 프레임은 한 번에 하나만 worker 에 맡긴다 — 답이 오기 전에 또 보내면 느린 기기에서는 밀린 프레임이 쌓여, 지나간 정지 신호에 지금 앞에 있는
 * 제품을 찍고(한 제품이 두 건) 갈수록 늦어져 제품을 건너뛴다.
 */
export function useMotionDetection(
  videoRef: RefObject<HTMLVideoElement | null>,
  config: MotionConfig,
  enabled: boolean,
): StillnessState | null {
  const [state, setState] = useState<StillnessState | null>(null)

  useEffect(() => {
    if (!enabled) return

    const worker = new Worker(new URL('../workers/motionWorker.ts', import.meta.url), {
      type: 'module',
    })
    worker.postMessage({ type: 'init', config })
    let busy = false
    worker.onmessage = (e: MessageEvent<WorkerOut>) => {
      busy = false
      setState(e.data)
    }
    worker.onerror = () => {
      busy = false // 이 프레임만 건너뛴다
    }

    async function tick() {
      const video = videoRef.current
      if (!video || video.readyState < 2 || busy) return
      busy = true
      try {
        const bitmap = await createImageBitmap(video)
        worker.postMessage({ type: 'frame', bitmap }, [bitmap])
      } catch {
        busy = false // 프레임 스킵(다음 tick 에서 복구)
      }
    }

    const timer = window.setInterval(() => void tick(), FRAME_INTERVAL_MS)
    return () => {
      window.clearInterval(timer)
      worker.terminate()
      // 이 워커의 마지막 모션 상태를 비운다 — 비활성(수동 모드 등) 뒤 재활성 · 설정 교체 때 stale isStill 로 인한
      // spurious 발화(useContinuousCapture)가 없도록(무손실 경로 보호).
      setState(null)
    }
  }, [enabled, config, videoRef])

  // 비활성으로 바뀐 렌더에서 정리(effect cleanup)가 돌기 전에도 이전 상태를 내보내지 않는다.
  return enabled ? state : null
}
