import { useEffect, useState } from 'react'

import { localDayOf } from '../lib/localDay'

/** 오늘 날짜 `YYYY-MM-DD`(UTC) — 서버의 날짜 폴더(수신 시각 UTC)와 같은 기준. */
export function utcToday(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}

const nextUtcMidnight = (now: Date) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
const nextLocalMidnight = (now: Date) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()

/** 오늘을 상태로 들고, 그 기준의 자정이 지나면 바꾼다 — 밤새 켜 두는 태블릿에서 «오늘» 이 어제에 머물지 않게. */
function useDay(dayOf: (now: Date) => string, nextMidnight: (now: Date) => number): string {
  const [today, setToday] = useState(() => dayOf(new Date()))

  useEffect(() => {
    const now = new Date()
    const timer = setTimeout(() => setToday(dayOf(new Date())), nextMidnight(now) - now.getTime() + 1000)
    return () => clearTimeout(timer)
  }, [today, dayOf, nextMidnight])

  return today
}

/** 오늘(UTC) — 서버의 날짜 폴더를 다루는 관리 화면이 쓴다. */
export const useUtcToday = (): string => useDay(utcToday, nextUtcMidnight)

/** 오늘(기기의 현지 날짜) — 작업자가 보는 화면이 쓴다. */
export const useLocalToday = (): string => useDay(localDayOf, nextLocalMidnight)
