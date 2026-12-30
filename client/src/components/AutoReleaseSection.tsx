import { useState } from 'react'

import type { RunWithPin } from '../hooks/usePin'
import { reopenAuthority } from '../lib/api'
import { changedBy } from '../lib/deviceIdentity'
import { autoReleaseProgress, autoReleaseText } from '../lib/authority'
import type { AutoReleaseStatus } from '../lib/types'

const TONE = { calm: 'bg-slate-700/40 text-slate-200', go: 'bg-emerald-500/15 text-emerald-300', warn: 'bg-amber-500/15 text-amber-200' }

/**
 * 스스로 올리고 내리기 — 놓치면 안 되는 분류가 없는 선별에서 시험 사진 성적만으로 단계를 옮긴다. 켜고 끄는 것과 멈춘 뒤 다시 여는 것만 사람의
 * 일이다(PIN). 켜기는 사람 승인 없이 판정이 넘어간다는 뜻이라 한 번 더 묻는다.
 */
export function AutoReleaseSection({
  scenarioId,
  status,
  busy,
  runWithPin,
  onToggle,
  onReopened,
}: {
  scenarioId: string
  status: AutoReleaseStatus
  busy: boolean
  runWithPin: RunWithPin
  onToggle: (on: boolean) => void
  onReopened: () => void
}) {
  const [asking, setAsking] = useState<'on' | 'reopen' | null>(null)
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const line = autoReleaseText(status)
  const progress = autoReleaseProgress(status)
  const off = status.state === 'off'
  const stopped = status.state === 'held' || status.state === 'person'

  async function reopen() {
    setSending(true)
    setError(null)
    try {
      const result = await runWithPin((pin) => reopenAuthority(scenarioId, note.trim(), pin, changedBy()))
      if (result === 'unauthorized') setError('PIN 이 올바르지 않습니다.')
      if (result !== 'ok') return
      setAsking(null)
      setNote('')
      onReopened()
    } catch (e) {
      setError(e instanceof Error ? e.message : '요청 실패')
    } finally {
      setSending(false)
    }
  }

  return (
    <section aria-label="스스로 올리고 내리기" className="space-y-3 rounded-xl border border-slate-700 bg-slate-900/60 p-4 text-sm text-slate-300">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-white">스스로 올리고 내리기</h3>
        {status.state !== 'must_catch' && asking === null && (
          <div className="flex gap-2">
            {stopped && (
              <button type="button" disabled={busy} onClick={() => setAsking('reopen')} className="rounded-lg bg-sky-700 px-3 py-1.5 font-semibold text-white disabled:opacity-50">
                다시 열기
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => (off ? setAsking('on') : onToggle(false))}
              className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200 disabled:opacity-50"
            >
              {off ? '켜기' : '끄기'}
            </button>
          </div>
        )}
      </div>
      <p data-testid="auto-release-now" className={`rounded-lg px-3 py-2 font-semibold ${TONE[line.tone]}`}>
        {line.text}
      </p>
      {progress && (
        <p data-testid="auto-release-progress" className="text-xs text-slate-400">
          {progress}
        </p>
      )}

      {asking === 'on' && (
        <div className="space-y-3 rounded-lg border border-amber-500/60 bg-amber-950/40 p-3">
          <p className="text-amber-200">
            켜면 사람의 승인 없이 판정 권한이 옮겨 갑니다. 시험 사진에서 전용 모델이 VLM 보다 분명히 더 맞히면 한 단계 올리고, 분명히 더 틀리면 한 단계
            내립니다. 단계마다 새 시험 사진으로 다시 보고, 90일 안에 두 번 내려가면 멈추고 사람을 기다립니다.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setAsking(null)
                onToggle(true)
              }}
              className="rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-50"
            >
              알고 켜기
            </button>
            <button type="button" onClick={() => setAsking(null)} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
              그만두기
            </button>
          </div>
        </div>
      )}

      {asking === 'reopen' && stopped && (
        <form
          className="space-y-3 rounded-lg border border-slate-600 p-3"
          onSubmit={(e) => {
            e.preventDefault()
            void reopen()
          }}
        >
          <p>다음 견줌부터 다시 스스로 올립니다. 내려간 횟수는 0 부터 다시 셉니다. 먼저 조명 · 카메라 · 라벨 기준이 바뀌었는지 보세요.</p>
          <label className="block space-y-1">
            <span className="text-xs text-slate-400">무엇을 확인했나요</span>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="예: 조명을 바꾼 날부터라 라벨 기준을 다시 맞춤"
              className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-white"
            />
          </label>
          {error && <p className="text-red-300">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={sending || !note.trim()} className="rounded-lg bg-sky-700 px-3 py-1.5 font-semibold text-white disabled:opacity-50">
              다시 열기
            </button>
            <button type="button" onClick={() => setAsking(null)} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
              그만두기
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
