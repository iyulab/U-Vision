import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

/** 카메라 스트림이 끊긴 뒤 다시 잡으려는 간격. */
export const CAMERA_RETRY_MS = 3000
/** 그림이 흐르고 있는지 보는 간격. */
export const CAMERA_WATCH_MS = 1000
/** 멈춘 그림을 다시 틀어 보고 이만큼 이어서 안 되면 처음부터 다시 연결한다. */
const STALLED_LOOKS = 3

export interface CameraState {
  videoRef: RefObject<HTMLVideoElement | null>
  ready: boolean
  error: string | null
  /** 처음부터 다시 연결한다 — 권한을 허용한 뒤 작업자가 누른다. */
  retry: () => void
}

/** 카메라를 못 연 까닭과 할 일 — 브라우저의 영어 문구 대신. 모르는 오류는 원문을 붙인다. */
export function cameraErrorText(e: unknown): string {
  const name = e instanceof Error ? e.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return '카메라 권한이 꺼져 있습니다 — 주소창 옆 사이트 설정에서 카메라를 «허용» 으로 바꾸고 다시 시도하세요'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '카메라를 찾지 못했습니다 — 연결을 확인하고 다시 시도하세요'
  if (name === 'NotReadableError' || name === 'AbortError') return '카메라를 열지 못했습니다 — 다른 앱이 쓰고 있으면 닫고 다시 시도하세요'
  return `카메라를 열지 못했습니다${e instanceof Error && e.message ? ` (${e.message})` : ''}`
}

/**
 * 후면 카메라 스트림을 video 엘리먼트에 연결한다.
 *
 * secure context(HTTPS/localhost) 필수. iOS Safari 는 라우트 이동 시 권한을
 * 재요청하는 버그가 있으므로(아키텍처 원칙: 단일뷰 SPA) 이 훅은 앱 수명 동안
 * 한 번만 마운트되는 것을 전제로 한다.
 *
 * 스트림이 중간에 끊기면(케이블 · 다른 앱이 카메라를 가져감) 트랙의 `ended` 로 알아채 «카메라 오류» 로 내리고 다시 잡는다 —
 * 안 그러면 화면은 마지막 프레임에서 얼어붙은 채 «움직임 감지 중» 을 계속 말한다.
 *
 * 끊기지 않고 멈추기만 하는 일도 있다 — 절전에서 깬 브라우저는 영상을 일시정지로 남기고, 다른 앱이 카메라를 쓰면 트랙이 `muted` 가 된다.
 * 그동안 찍으면 지나간 제품의 사진이 지금 제품의 판정이 되므로, 흐르지 않으면 `ready` 를 내리고 다시 튼다.
 */
export function useCamera(): CameraState {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 끊긴 뒤 다시 잡기 시도 횟수 — 값이 바뀌면 아래 effect 가 처음부터 다시 연결한다. */
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let stream: MediaStream | null = null
    let cancelled = false
    let retry: number | undefined
    let unwatch = () => {}
    const retryLater = () => {
      if (!cancelled) retry = window.setTimeout(() => setAttempt((a) => a + 1), CAMERA_RETRY_MS)
    }

    /** 그림이 흐르는지 지켜본다 — 이벤트가 오면 바로, 놓친 이벤트는 간격마다. 그만두는 함수를 돌려준다. */
    function watch(video: HTMLVideoElement, tracks: MediaStreamTrack[]) {
      let stalled = 0
      const look = () => {
        if (tracks.some((t) => t.readyState === 'ended')) {
          stop()
          setReady(false)
          setError('카메라 연결이 끊겼습니다 — 다시 연결을 시도합니다')
          retryLater()
          return
        }
        if (!video.paused && !tracks.some((t) => t.muted)) {
          if (stalled === 0) return
          stalled = 0
          setError(null)
          setReady(true)
          return
        }
        setReady(false)
        setError('카메라 화면이 멈췄습니다 — 다시 켜는 중입니다')
        stalled = document.hidden ? 1 : stalled + 1 // 가려진 동안은 브라우저가 멈춰 둔다 — 돌아온 뒤부터 센다
        if (stalled > STALLED_LOOKS) {
          stop()
          setAttempt((a) => a + 1)
          return
        }
        video.play().catch(() => undefined) // 다음에 볼 때 흐르는지로 정한다
      }
      const timer = window.setInterval(look, CAMERA_WATCH_MS)
      const stop = () => {
        window.clearInterval(timer)
        video.removeEventListener('pause', look)
        document.removeEventListener('visibilitychange', look)
        for (const track of tracks) for (const type of ['ended', 'mute']) track.removeEventListener(type, look)
      }
      video.addEventListener('pause', look)
      document.addEventListener('visibilitychange', look)
      for (const track of tracks) for (const type of ['ended', 'mute']) track.addEventListener(type, look)
      return stop
    }

    async function start() {
      // http 로 열면 브라우저가 카메라 기능을 아예 주지 않는다 — 다시 시도해도 같으니 주소를 말하고 멈춘다.
      if (navigator.mediaDevices === undefined) {
        setError('이 주소로는 카메라를 쓸 수 없습니다 — https:// 로 시작하는 주소로 여세요')
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        })
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play()
          setError(null)
          setReady(true)
          unwatch = watch(video, stream.getVideoTracks())
        }
      } catch (e) {
        setError(cameraErrorText(e))
        // 거부된 권한은 사람이 풀어야 한다. 그 밖은 돌아올 때까지 계속 다시 시도한다 — 막 켠 태블릿은 화면이 카메라보다 먼저 뜨기도 한다.
        const denied = e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
        if (!denied) retryLater()
      }
    }

    void start()
    return () => {
      cancelled = true
      window.clearTimeout(retry)
      unwatch()
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [attempt])

  const retry = useCallback(() => setAttempt((a) => a + 1), [])
  return { videoRef, ready, error, retry }
}
