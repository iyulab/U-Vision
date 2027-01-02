/// <reference lib="webworker" />
/**
 * 정지 감지 Web Worker.
 *
 * 메인 스레드가 카메라 프레임을 ImageBitmap 으로 전송(transfer)하면,
 * 이 worker 가 OffscreenCanvas 에 다운스케일해 그리고 직전 프레임과 diff 하여
 * 모션 점수를 구한다. 무거운 픽셀 순회를 메인 스레드(UI/카메라)에서 분리한다.
 *
 * 멈출 때 앞서 멈췄던 그 제품인지도 함께 답한다(`SameItemTracker`).
 *
 * 메시지 프로토콜:
 *   ← { type: 'init', config: MotionConfig }
 *   ← { type: 'frame', bitmap: ImageBitmap }   // bitmap 은 transfer
 *   ← { type: 'reset' }
 *   → { type: 'motion', score, isStill, stillStreak, sameItem }
 */

import {
  localMotion,
  motionScore,
  StillnessDetector,
  type MotionConfig,
  type StillnessState,
} from '../lib/motion'
import { SameItemTracker } from '../lib/sameItem'

type InMessage =
  | { type: 'init'; config: MotionConfig }
  | { type: 'frame'; bitmap: ImageBitmap }
  | { type: 'reset' }

interface OutMessage extends StillnessState {
  type: 'motion'
  score: number
}

let config: MotionConfig | null = null
let detector: StillnessDetector | null = null
let tracker = new SameItemTracker()
let sameItem = false
/** 한 프레임을 작게 줄인 두 벌 — `sharp` 로 움직임의 크기를, `smooth`(고르게 평균 낸 것)로 조명 변화인지를 본다(`motionScore`). */
interface Sample {
  sharp: Uint8ClampedArray
  smooth: Uint8ClampedArray
}

let sharpCtx: OffscreenCanvasRenderingContext2D | null = null
let smoothCtx: OffscreenCanvasRenderingContext2D | null = null
let prev: Sample | null = null

function makeContext(w: number, h: number, quality: ImageSmoothingQuality): OffscreenCanvasRenderingContext2D {
  const context = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('motionWorker: 2D 컨텍스트 획득 실패')
  context.imageSmoothingQuality = quality
  return context
}

function sample(bitmap: ImageBitmap, width: number): Sample {
  const height = Math.max(1, Math.round((bitmap.height / bitmap.width) * width))
  if (!sharpCtx || !smoothCtx || sharpCtx.canvas.width !== width || sharpCtx.canvas.height !== height) {
    sharpCtx = makeContext(width, height, 'low')
    smoothCtx = makeContext(width, height, 'high')
    tracker = new SameItemTracker()
    prev = null // 크기가 바뀌면 이전 프레임 무효
  }
  const read = (context: OffscreenCanvasRenderingContext2D) => {
    context.drawImage(bitmap, 0, 0, width, height)
    return context.getImageData(0, 0, width, height).data
  }
  return { sharp: read(sharpCtx), smooth: read(smoothCtx) }
}

self.onmessage = (e: MessageEvent<InMessage>) => {
  const msg = e.data

  if (msg.type === 'init') {
    config = msg.config
    detector = new StillnessDetector(config)
    tracker = new SameItemTracker()
    sharpCtx = null
    smoothCtx = null
    prev = null
    return
  }

  if (msg.type === 'reset') {
    detector?.reset()
    tracker = new SameItemTracker()
    prev = null
    return
  }

  if (msg.type === 'frame') {
    const bitmap = msg.bitmap
    try {
      if (!config || !detector) return
      const curr = sample(bitmap, config.downscaleWidth)

      // 첫 프레임은 비교 대상이 없으므로 강제 모션(정지 streak 0 유지).
      const score = prev
        ? motionScore(prev.sharp, curr.sharp, { prev: prev.smooth, curr: curr.smooth })
        : Number.MAX_SAFE_INTEGER
      const local = prev ? localMotion(prev.smooth, curr.smooth, config.downscaleWidth) : 0
      prev = curr

      const state = detector.push(score, local)
      sameItem = tracker.push(curr.smooth, state.isStill) ?? (state.isStill && sameItem)
      const out: OutMessage = { type: 'motion', score, ...state, sameItem }
      self.postMessage(out)
    } finally {
      bitmap.close() // transfer 받은 bitmap 자원 해제
    }
  }
}
