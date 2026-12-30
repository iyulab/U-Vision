import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

/** 카메라 스트림이 끊긴 뒤 다시 잡으려는 간격. */
export const CAMERA_RETRY_MS = 3000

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
    const retryLater = () => {
      if (!cancelled) retry = window.setTimeout(() => setAttempt((a) => a + 1), CAMERA_RETRY_MS)
    }

    async function start() {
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
          for (const track of stream.getVideoTracks()) {
            track.addEventListener('ended', () => {
              if (cancelled) return
              setReady(false)
              setError('카메라 연결이 끊겼습니다 — 다시 연결을 시도합니다')
              retryLater()
            }, { once: true })
          }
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
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [attempt])

  const retry = useCallback(() => setAttempt((a) => a + 1), [])
  return { videoRef, ready, error, retry }
}
