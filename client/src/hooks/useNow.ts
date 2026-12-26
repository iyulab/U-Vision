import { useEffect, useState } from 'react'

/** 1초마다 현재 시각 — 켜졌을 때만 돈다(흐른 초 · 남은 초를 보이는 곳에서만). */
export function useNow(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [enabled])
  return now
}
