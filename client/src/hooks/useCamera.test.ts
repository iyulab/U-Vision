import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CAMERA_RETRY_MS, CAMERA_WATCH_MS, cameraErrorText, useCamera } from './useCamera'

// 카메라 장치는 바꿔 끼운다 — 트랙 · 영상의 상태와 다시 잡기만 본다.
class FakeTrack extends EventTarget {
  stop = vi.fn()
  readyState = 'live'
  muted = false
}
class FakeVideo extends EventTarget {
  srcObject: unknown = null
  paused = true
  play = vi.fn(async () => void (this.paused = false))
}
const fakeVideo = () => new FakeVideo() as unknown as HTMLVideoElement
const makeStream = () => {
  const track = new FakeTrack()
  return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useCamera — 권한이 꺼져 있으면', () => {
  it('할 일을 우리말로 말하고, 되풀이해 묻지 않으며, 허용한 뒤 «다시 시도» 로 열린다', async () => {
    const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })
    const getUserMedia = vi.fn().mockRejectedValue(denied)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    const hook = renderHook(() => useCamera())
    hook.result.current.videoRef.current = fakeVideo()
    await waitFor(() => expect(hook.result.current.error).toBe(cameraErrorText(denied)))
    expect(hook.result.current.error).toContain('허용')

    getUserMedia.mockResolvedValue(makeStream().stream)
    act(() => hook.result.current.retry())
    await waitFor(() => expect(hook.result.current.ready).toBe(true))
    expect(hook.result.current.error).toBeNull()
    expect(getUserMedia).toHaveBeenCalledTimes(2)
  })
})

describe('useCamera — http 로 열면', () => {
  it('프로그램 오류 글 대신 https 주소로 열라고 한다', async () => {
    vi.stubGlobal('navigator', {})
    const hook = renderHook(() => useCamera())
    await waitFor(() => expect(hook.result.current.error).toContain('https://'))
  })
})

describe('useCamera — 처음에 카메라가 없으면', () => {
  it('화면이 카메라보다 먼저 떴을 뿐이면 누르지 않아도 스스로 열린다', async () => {
    vi.useFakeTimers()
    const missing = Object.assign(new Error('none'), { name: 'NotFoundError' })
    const getUserMedia = vi.fn().mockRejectedValueOnce(missing).mockRejectedValueOnce(missing).mockResolvedValue(makeStream().stream)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    const hook = renderHook(() => useCamera())
    hook.result.current.videoRef.current = fakeVideo()
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
    expect(hook.result.current.error).toBe(cameraErrorText(missing))

    for (let i = 0; i < 2; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(CAMERA_RETRY_MS)))
    expect(hook.result.current.ready).toBe(true)
    expect(hook.result.current.error).toBeNull()
  })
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
    hook.result.current.videoRef.current = fakeVideo()
    await waitFor(() => expect(hook.result.current.ready).toBe(true))
    return hook
  }

  it('«카메라 오류» 로 내리고, 간격을 두고 다시 잡아 돌아오면 오류를 걷는다', async () => {
    const hook = await mount()
    expect(streams).toHaveLength(1)

    vi.useFakeTimers()
    streams[0].track.readyState = 'ended'
    act(() => void streams[0].track.dispatchEvent(new Event('ended'))) // 케이블이 빠졌다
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

  const mountWithFakeTimers = async () => {
    vi.useFakeTimers()
    const video = new FakeVideo()
    const hook = renderHook(() => useCamera())
    hook.result.current.videoRef.current = video as unknown as HTMLVideoElement
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
    expect(hook.result.current.ready).toBe(true)
    return { hook, video }
  }

  it('절전에서 깨어 영상이 멈춰 있으면 찍지 못하게 내리고, 다시 틀어 흐르면 올린다', async () => {
    const { hook, video } = await mountWithFakeTimers()
    video.paused = true
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(hook.result.current.ready).toBe(false)
    expect(hook.result.current.error).toContain('멈췄습니다')

    await act(async () => void (await vi.advanceTimersByTimeAsync(CAMERA_WATCH_MS)))
    expect(hook.result.current.ready).toBe(true)
    expect(hook.result.current.error).toBeNull()
    expect(streams).toHaveLength(1) // 같은 스트림이 다시 흐른다
  })

  it('다른 앱이 카메라를 가져가(muted) 다시 틀어도 흐르지 않으면 처음부터 다시 연결한다', async () => {
    const { hook } = await mountWithFakeTimers()
    streams[0].track.muted = true
    act(() => void streams[0].track.dispatchEvent(new Event('mute')))
    expect(hook.result.current.ready).toBe(false)

    await act(async () => void (await vi.advanceTimersByTimeAsync(3 * CAMERA_WATCH_MS)))
    expect(streams).toHaveLength(2)
    expect(streams[0].track.stop).toHaveBeenCalled()
    expect(hook.result.current.ready).toBe(true)
    expect(hook.result.current.error).toBeNull()
  })
})
