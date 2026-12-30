import { useEffect } from 'react'

import { useResource } from '../hooks/useResource'
import { listTablets } from '../lib/api'
import { summarizeTablets } from '../lib/tablets'

/** 태블릿에 남은 캡처 — 고장이나 끊김 뒤에 «밀린 것이 다 들어왔나» 를 태블릿마다 가서 보지 않게 한다. 알려진 기기가 없으면 그리지 않는다. */
export function TabletQueues({ everyMs = 15_000 }: { everyMs?: number }) {
  const { data, reload } = useResource('tablets', listTablets, '태블릿 상태 조회 실패')
  useEffect(() => {
    const timer = setInterval(() => void reload(), everyMs)
    return () => clearInterval(timer)
  }, [reload, everyMs])
  const { lines, clear } = summarizeTablets(data ?? [])
  if (lines.length === 0 && clear === 0) return null
  return (
    <div role="status" data-testid="tablet-queues" className={`space-y-1 rounded-2xl border p-4 text-sm ${lines.some((l) => l.kind === 'wait') ? 'border-amber-500 bg-amber-950/60 text-amber-100' : 'border-slate-700 bg-slate-800 text-slate-300'}`}>
      {lines.map((l) => (
        <p key={l.id}>{l.text}</p>
      ))}
      {clear > 0 && <p className="text-slate-300">{lines.length > 0 ? '다른 ' : ''}태블릿 {clear}대에는 남은 검사가 없습니다.</p>}
    </div>
  )
}
