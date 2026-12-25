import { useEffect, useState } from 'react'

import type { RunWithPin } from '../hooks/usePin'
import { getEventsStatus, retryDeadEvents } from '../lib/api'
import type { EventsStatus } from '../lib/types'

/**
 * 판정 사건 내보내기(웹훅 · MQTT · OPC UA) 상태 — 받는 곳마다 보내기를 기다리는 · 포기한 사건 수. 받는 곳이 설정되지 않았으면
 * 아무것도 그리지 않는다. 사건이 쌓이고 있다는 것을 서버 파일을 뒤지지 않고 알게 하고, 포기한 사건은 여기서 다시 보낸다.
 */
export function EventsStatusPanel({ runWithPin }: { runWithPin: RunWithPin }) {
  const [status, setStatus] = useState<EventsStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reads, setReads] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getEventsStatus()
      .then((s) => !cancelled && setStatus(s))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : '조회 실패'))
    return () => {
      cancelled = true
    }
  }, [reads])

  async function retry(name: string) {
    setBusy(true)
    setNotice(null)
    try {
      let moved = 0
      const result = await runWithPin(async (pin) => {
        moved = await retryDeadEvents(name, pin)
      })
      if (result === 'ok') {
        setNotice(`${name}: ${moved}건을 다시 보냅니다. 받는 곳이 또 거절하면 «포기» 로 돌아옵니다.`)
        setReads((n) => n + 1)
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '다시 보내기 실패')
    } finally {
      setBusy(false)
    }
  }

  if (error) return <p className="mb-4 text-sm text-red-400">사건 내보내기 상태: {error}</p>
  if (!status?.enabled) return null

  return (
    <section className="mb-6 rounded-xl border border-slate-700 p-4" aria-labelledby="events-status-heading">
      <h2 id="events-status-heading" className="mb-2 text-sm font-semibold text-slate-300">
        판정 사건 내보내기(웹훅 · MQTT)
      </h2>
      <table className="w-full text-sm">
        <thead className="text-left text-slate-400">
          <tr>
            <th className="py-1 font-medium">받는 곳</th>
            <th className="py-1 font-medium">종류</th>
            <th className="py-1 font-medium">대기</th>
            <th className="py-1 font-medium">포기</th>
            <th className="py-1 font-medium">가장 오래된 대기</th>
            <th className="py-1 font-medium">마지막 실패</th>
          </tr>
        </thead>
        <tbody>
          {[
            ...status.webhooks.map((w) => ({ ...w, kind: '웹훅' })),
            ...(status.mqtt ?? []).map((m) => ({ ...m, kind: 'MQTT' })),
            ...(status.opcua ?? []).map((o) => ({ ...o, kind: 'OPC UA' })),
          ].map((w) => (
            <tr key={`${w.kind}:${w.name}`} className="border-t border-slate-800">
              <td className="py-1">{w.name}</td>
              <td className="py-1">{w.kind}</td>
              <td className="py-1">{w.pending}</td>
              <td className={`py-1 ${w.dead > 0 ? 'font-semibold text-red-400' : ''}`}>
                {w.dead}
                {w.dead > 0 && (
                  <button
                    disabled={busy}
                    onClick={() => void retry(w.name)}
                    className="ml-2 rounded bg-slate-700 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-600 disabled:opacity-50"
                  >
                    다시 보내기
                  </button>
                )}
              </td>
              <td className="py-1">
                {w.oldest_pending_at ? new Date(w.oldest_pending_at).toLocaleString('ko-KR') : '—'}
              </td>
              <td className="py-1">{w.last_error ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {notice && (
        <p role="status" className="mt-2 text-sm text-slate-300">
          {notice}
        </p>
      )}
    </section>
  )
}
