import { useState } from 'react'

import { ApiError, changeAdminPin } from '../lib/api'

/**
 * PIN 변경 — 이 설치의 관리 비밀번호 하나(계정 없음)를 바꾼다. 바꾼 기기는 새 PIN 을 그대로 쓰고, 다른 기기는 다음 관리 동작에서
 * 새 PIN 을 다시 묻는다. 설치 설정(`ADMIN_PIN`)으로 정한 PIN 은 화면에서 바꾸지 않으므로 그 이유만 보인다.
 */
export function PinChangePanel({ changeable, onChanged }: { changeable: boolean; onChanged: (newPin: string) => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  if (!changeable) {
    return (
      <section className="max-w-xl rounded-xl bg-slate-800 p-5" data-testid="pin-change">
        <h2 className="text-lg font-semibold">PIN 변경</h2>
        <p className="mt-2 text-sm text-slate-300">
          이 설치의 PIN 은 서버 설정(<code className="rounded bg-slate-900 px-1">ADMIN_PIN</code>)이 정합니다 — 화면에서 바꾸지
          않습니다. 설치 담당자가 설정을 바꾸고 엔진을 다시 시작합니다.
        </p>
      </section>
    )
  }

  const mismatch = confirm.length > 0 && next !== confirm
  const canSubmit = current.length > 0 && next.trim().length >= 4 && next === confirm && !busy

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setBusy(true)
    setError(null)
    setDone(false)
    try {
      await changeAdminPin(current, next.trim())
      onChanged(next.trim())
      setCurrent('')
      setNext('')
      setConfirm('')
      setDone(true)
    } catch (err) {
      setError(messageFor(err))
    } finally {
      setBusy(false)
    }
  }

  const input =
    'w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none'
  return (
    <form onSubmit={submit} className="max-w-xl space-y-3 rounded-xl bg-slate-800 p-5" data-testid="pin-change">
      <h2 className="text-lg font-semibold">PIN 변경</h2>
      <p className="text-sm text-slate-400">
        PIN 은 이 설치의 관리 비밀번호 하나입니다. 바꾸면 <b>이 기기의 확인은 유지되고, 다른 기기는 다시 입력</b>해야 합니다.
      </p>
      <input type="password" aria-label="현재 PIN" placeholder="현재 PIN" value={current} onChange={(e) => setCurrent(e.target.value)} className={input} />
      <input type="password" aria-label="새 PIN" inputMode="numeric" placeholder="새 PIN (4자 이상)" value={next} onChange={(e) => setNext(e.target.value)} className={input} />
      <input type="password" aria-label="새 PIN 확인" inputMode="numeric" placeholder="새 PIN 한 번 더" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={input} />
      {mismatch && <p className="text-sm text-amber-300">새 PIN 두 칸이 다릅니다.</p>}
      {error && (
        <p className="rounded-lg bg-red-600/90 px-3 py-2 text-sm" role="alert">
          {error}
        </p>
      )}
      {done && <p className="text-sm text-emerald-300">PIN 을 바꿨습니다.</p>}
      <button type="submit" disabled={!canSubmit} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold hover:bg-emerald-500 disabled:opacity-40">
        {busy ? '바꾸는 중…' : '바꾸기'}
      </button>
      <p className="text-xs text-slate-500">PIN 을 3번 연달아 틀리면 1분 동안 어떤 관리 동작도 PIN 을 받지 않습니다(거듭되면 더 길어집니다).</p>
    </form>
  )
}

function messageFor(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return '현재 PIN 이 맞지 않습니다 — 3번 연달아 틀리면 1분 기다려야 합니다.'
    if (err.status === 429) return err.message.replace(/^PIN 변경 실패 \(429\)\s*/, '') || 'PIN 을 여러 번 틀려 잠시 받지 않습니다.'
    if (err.status === 400) return '새 PIN 은 공백 없이 4자 이상이어야 합니다.'
    if (err.status === 409) return '이 설치의 PIN 은 서버 설정이 정합니다 — 화면에서 바꾸지 않습니다.'
  }
  return err instanceof Error ? err.message : 'PIN 변경 실패'
}
