import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { DEFAULT_MOTION_CONFIG } from '../lib/motion'
import { useMotionDetection } from './useMotionDetection'

class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  frames = 0
  postMessage(m: { type: string }) {
    if (m.type === 'frame') this.frames += 1
  }
  terminate() {}
}

let worker: FakeWorker
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('Worker', function () {
    worker = new FakeWorker()
    return worker
  })
  vi.stubGlobal('createImageBitmap', async () => ({}))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const video = { current: { readyState: 4 } as HTMLVideoElement }
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

it('움직임 계산이 느리면 프레임을 쌓지 않는다 — 앞 프레임의 답이 와야 지금 프레임을 보낸다', async () => {
  const hook = renderHook(() => useMotionDetection(video, DEFAULT_MOTION_CONFIG, true))
  await pass(1000)
  expect(worker.frames).toBe(1)

  act(() => worker.onmessage?.({ data: { type: 'motion', score: 1, isStill: true, stillStreak: 8 } }))
  expect(hook.result.current?.isStill).toBe(true)
  await pass(1000)
  expect(worker.frames).toBe(2)
})

it('한 프레임의 계산이 실패해도 멈추지 않는다', async () => {
  renderHook(() => useMotionDetection(video, DEFAULT_MOTION_CONFIG, true))
  await pass(100)
  worker.onerror?.()
  await pass(100)
  expect(worker.frames).toBe(2)
})
