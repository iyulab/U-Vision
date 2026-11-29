import { useEffect } from 'react'

import { useResource } from '../hooks/useResource'
import { getHealth } from '../lib/api'
import { simulatedNotice } from '../lib/simulated'

/**
 * 모의(mock) 판정원으로 도는 엔진임을 늘 보이는 띠 — 키 없이 뜨는 기본 설정의 판정이 실제 검사처럼 보이지 않게 한다.
 * 서버가 모의 판정원이 없다고 하면 아무것도 그리지 않는다. 상태를 읽지 못했으면 읽힐 때까지 다시 묻는다 — 서버가 잠깐 닿지 않은 채
 * 화면을 열었다고 그 뒤 내내 띠 없이 모의 판정이 실제처럼 보이면 안 된다(상태 표시가 화면을 막지는 않는다 — 그동안은 그리지 않을 뿐).
 */
export function SimulatedBanner({ className = '', retryMs = 10_000 }: { className?: string; retryMs?: number }) {
  const health = useResource('health', getHealth, '서버 상태 조회 실패')
  const { error, reload } = health

  useEffect(() => {
    if (error === null) return
    // 읽힐 때까지 되풀이한다 — 같은 오류가 이어지면 값이 바뀌지 않아 effect 가 다시 돌지 않으므로, 한 번짜리 타이머로는 두 번째에서 멈춘다.
    const timer = setInterval(() => void reload(), retryMs)
    return () => clearInterval(timer)
  }, [error, reload, retryMs])

  const notice = simulatedNotice(health.data?.simulated)
  if (!notice) return null
  return (
    <p role="status" data-testid="simulated-banner" className={`bg-fuchsia-600 px-3 py-1.5 text-center text-sm font-semibold text-white ${className}`}>
      {notice}
    </p>
  )
}
