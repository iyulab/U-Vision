import { useEffect } from 'react'

import { reportTablet } from '../lib/api'
import { getCaptureSender } from '../lib/captureSend'
import { getDeviceId, getDeviceLabel } from '../lib/deviceIdentity'

/** 남은 수가 그대로여도 이만큼마다 알린다 — 관리 화면이 «소식이 끊김» 을 가를 수 있게. */
export const REPORT_EVERY_MS = 60_000
/** 수가 바뀐 뒤 잠깐 모은다 — 한 장 찍고 바로 판정될 때마다 두 번 알리지 않게. */
const SETTLE_MS = 1500
const CAPTURED_KEY = 'uvision.hasCaptured'

function hasCaptured(): boolean {
  try {
    return localStorage.getItem(CAPTURED_KEY) !== null
  } catch {
    return false
  }
}

async function report(): Promise<void> {
  const deviceId = getDeviceId()
  const sender = await getCaptureSender()
  if (!deviceId || !sender) return
  const [waiting, [oldest]] = await Promise.all([sender.count(), sender.peek(1)])
  await reportTablet({ device_id: deviceId, device_label: getDeviceLabel() || undefined, waiting, oldest_captured_at: oldest?.capturedAt })
}

/**
 * 이 기기에 남은 캡처를 서버에 알린다. 한 번이라도 찍은 기기만 — 관리 화면만 여는 PC 가 «소식이 끊긴 태블릿» 으로 보이지 않게.
 * 알리지 못한 것은 버린다: 다음 알림이 같은 사실을 다시 말하고, 그동안의 침묵 자체가 관리 화면에 보인다.
 */
export function useTabletReport(waiting: number): void {
  useEffect(() => {
    if (waiting > 0) {
      try {
        localStorage.setItem(CAPTURED_KEY, '1')
      } catch {
        /* 저장할 수 없는 기기는 남은 것이 있는 동안만 알린다 */
      }
    }
    if (waiting === 0 && !hasCaptured()) return
    const send = () => void report().catch(() => undefined)
    const soon = setTimeout(send, SETTLE_MS)
    const timer = setInterval(send, REPORT_EVERY_MS)
    window.addEventListener('online', send)
    return () => {
      clearTimeout(soon)
      clearInterval(timer)
      window.removeEventListener('online', send)
    }
  }, [waiting])
}
