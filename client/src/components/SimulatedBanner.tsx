import { useResource } from '../hooks/useResource'
import { getHealth } from '../lib/api'
import { simulatedNotice } from '../lib/simulated'

/**
 * 모의(mock) 판정원으로 도는 엔진임을 늘 보이는 띠 — 키 없이 뜨는 기본 설정의 판정이 실제 검사처럼 보이지 않게 한다.
 * 서버가 모의 판정원이 없다고 하거나 상태를 읽지 못하면 아무것도 그리지 않는다(상태 표시가 화면을 막지 않는다).
 */
export function SimulatedBanner({ className = '' }: { className?: string }) {
  const health = useResource('health', getHealth, '서버 상태 조회 실패')
  const notice = simulatedNotice(health.data?.simulated)
  if (!notice) return null
  return (
    <p role="status" data-testid="simulated-banner" className={`bg-fuchsia-600 px-3 py-1.5 text-center text-sm font-semibold text-white ${className}`}>
      {notice}
    </p>
  )
}
