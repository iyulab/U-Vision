import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CAMERA_RETRY_MS, useCamera } from './useCamera'

// 카메라 장치는 바꿔 끼운다 — 트랙의 `ended` 와 다시 잡기만 본다.
class FakeTrack extends EventTarget {
  stop = vi.fn()
}
const makeStream = () => {
  const track = new FakeTrack()
  return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useCamera — 스트림이 끊기면', () => {
  let streams: ReturnType<typeof makeStream>[]
  beforeEach(() => {
    streams = []
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          const next = makeStream()
          streams.push(next)
          return next.stream
        }),
      },
    })
  })

  const mount = async () => {
    const hook = renderHook(() => useCamera())
    hook.result.current.videoRef.current = { play: async () => undefined, srcObject: null } as unknown as HTMLVideoElement
    await waitFor(() => expect(hook.result.current.ready).toBe(true))
    return hook
  }

  it('«카메라 오류» 로 내리고, 간격을 두고 다시 잡아 돌아오면 오류를 걷는다', async () => {
    const hook = await mount()
    expect(streams).toHaveLength(1)

    vi.useFakeTimers()
    act(() => streams[0].track.dispatchEvent(new Event('ended'))) // 케이블이 빠졌다
    expect(hook.result.current.ready).toBe(false)
    expect(hook.result.current.error).toContain('끊겼')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CAMERA_RETRY_MS)
    })
    vi.useRealTimers()
    await waitFor(() => expect(hook.result.current.ready).toBe(true))
    expect(streams).toHaveLength(2) // 새 스트림을 잡았다
    expect(hook.result.current.error).toBeNull()
  })
})
