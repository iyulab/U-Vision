import { useEffect } from 'react'

import { useResource } from '../hooks/useResource'
import { getHealth } from '../lib/api'
import { judgeTroubles } from '../lib/judges'

/**
 * 판정을 내는 AI 서버가 답하지 않거나 느리면 알린다 — PIN 없이 읽히는 상태라, 태블릿에서 기다림이 길어질 때 관리 화면을 연 사람이
 * 까닭을 뒤지지 않게 한다. 괜찮으면 아무것도 그리지 않는다.
 */
export function JudgeTrouble({ everyMs = 15_000 }: { everyMs?: number }) {
  const { data, reload } = useResource('health', getHealth, '서버 상태 조회 실패')
  useEffect(() => {
    const timer = setInterval(() => void reload(), everyMs)
    return () => clearInterval(timer)
  }, [reload, everyMs])
  const troubles = judgeTroubles(data?.judge_calls)
  if (troubles.length === 0) return null
  return (
    <div role="status" data-testid="judge-trouble" className="space-y-1 rounded-2xl border border-amber-500 bg-amber-950/60 p-4 text-sm text-amber-100">
      {troubles.map((t) => (
        <p key={t}>{t}</p>
      ))}
    </div>
  )
}
