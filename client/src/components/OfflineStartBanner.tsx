import { syncedLabel } from '../lib/scenarioCache'

/**
 * 오프라인 시작 — 서버가 안 닿는 채로 앱을 열어 기기에 저장된 시나리오 목록으로 촬영만 하는 동안의 상시 경고(시안
 * `pending-captures-ledger.html` ④, 원장 D-148 ⑥). 이 시간은 «판정 없이 지나가는 시간» 이라 가장 큰 문구가 «지금 찍는 품목의 OK/NG 는
 * 모릅니다» 이다. 연결이 돌아오면 큐와 장부가 이어받는다.
 */
export function OfflineStartBanner({ syncedAt }: { syncedAt: string }) {
  return (
    <div role="status" data-testid="offline-start-banner" className="border-b border-amber-700 bg-amber-950 px-4 py-2 text-sm text-amber-100">
      <b>연결 없음 — 판정 없이 촬영만 합니다.</b> 마지막으로 받은 설정({syncedLabel(syncedAt)})으로 찍어 이 기기에 저장하고, 연결되면 서버가 판정합니다.{' '}
      <b>지금 찍는 품목의 OK/NG 는 모릅니다.</b>
    </div>
  )
}
