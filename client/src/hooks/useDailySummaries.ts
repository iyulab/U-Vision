import { useEffect, useState } from 'react'

import { getResultsSummary } from '../lib/api'
import { addDays, boundsOfLocalDay } from '../lib/localDay'
import type { ScenarioResultsSummary } from '../lib/types'

/**
 * 마지막 날부터 거슬러 `count` 일의 요약을 하루씩 — 기록을 모두 읽는 일이라 큰 현장에서는 오래 걸린다. 읽은 만큼 먼저 보이고,
 * 읽지 못하면 그 날에서 멈춘다(`retry` 가 거기서 잇는다). 마지막 날이나 날수가 바뀌면 부르는 쪽이 `key` 로 새로 세운다.
 */
export function useDailySummaries(last: string, count: number) {
  /** 읽은 날마다의 요약 — 마지막 날부터 거슬러. */
  const [pages, setPages] = useState<ScenarioResultsSummary[][]>([])
  const [failed, setFailed] = useState(false)
  const read = pages.length
  useEffect(() => {
    if (failed || read === count) return
    let cancelled = false
    const { from, to } = boundsOfLocalDay(addDays(last, -read))
    getResultsSummary(from, to).then(
      (r) => {
        if (!cancelled) setPages((all) => [...all, r.scenarios])
      },
      () => {
        if (!cancelled) setFailed(true)
      },
    )
    return () => {
      cancelled = true
    }
  }, [last, count, read, failed])
  return { pages, failed, retry: () => setFailed(false) }
}
