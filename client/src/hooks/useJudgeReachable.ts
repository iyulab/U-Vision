import { useEffect, useState } from 'react'

import { getHealth } from '../lib/api'

const EVERY_MS = 15_000

/**
 * 끊겼던 판정 서버에 엔진이 다시 닿았는가 — 판정받지 못한 캡처가 남아 있고 판정원이 아직 답하지 않은 동안(`waiting`)만 묻는다. 새로 찍어 보지
 * 않아도 다시 판정할 때를 알게 한다. 닿는다고 판정이 되는 것은 아니라 «답한다» 와 가른다.
 */
export function useJudgeReachable(waiting: boolean, everyMs = EVERY_MS): boolean {
  const [reachable, setReachable] = useState(false)
  useEffect(() => {
    if (!waiting) return
    let cancelled = false
    const ask = async () => {
      try {
        const vlm = (await getHealth()).judge_calls?.find((j) => j.role === 'vlm')
        if (!cancelled) setReachable(vlm?.reachable_at !== undefined)
      } catch {
        if (!cancelled) setReachable(false) // 엔진에 닿지 못했다 — 판정 서버의 상태는 모른다
      }
    }
    void ask()
    const timer = window.setInterval(() => void ask(), everyMs)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      setReachable(false) // 다음에 다시 기다릴 때 지난 답이 비치지 않게
    }
  }, [waiting, everyMs])
  return waiting && reachable
}
