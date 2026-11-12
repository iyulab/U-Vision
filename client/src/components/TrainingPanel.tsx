import { useEffect, useState } from 'react'

import type { RunWithPin } from '../hooks/usePin'
import { useResource } from '../hooks/useResource'
import { getTraining, promoteModel, startTraining } from '../lib/api'
import { trainingLine } from '../lib/training'

const POLL_MS = 5000

/**
 * 전용 ML 학습 — 관리자가 «학습 시작» 을 누르면 서버가 지금의 사람 라벨로 학습기에 학습을 시키고, 끝나면 **후보 판**을 올린다.
 * 후보를 판정에 쓰는 것(승격)은 사람이 따로 정한다. 학습 호출이 꺼져 있으면(기본) 칸이 없다 — 서버가 `enabled` 로 알린다.
 * 진행 중인 동안은 다시 읽는다(서버가 읽을 때 학습기에서 상태를 당겨 오고 완료하면 후보를 등록한다).
 */
export function TrainingPanel({
  scenarioId,
  activeVersion,
  belowRecommended = false,
  runWithPin,
  onChanged,
}: {
  scenarioId: string
  /** 지금 판정에 쓰는 판(없으면 undefined) — 후보가 이미 그 판이면 승격 단추를 보이지 않는다. */
  activeVersion: string | undefined
  /** 학습 준비 신호가 «아직 권장 라벨 수에 못 미친다» 고 할 때 — 시작은 막지 않고(관리자가 정한다) 그 사실만 알린다. */
  belowRecommended?: boolean
  /** 없으면 읽기 전용(단추 없음). */
  runWithPin?: RunWithPin
  /** 학습 · 승격이 끝난 뒤 — 학습 준비 줄 같은 이웃 읽기를 다시 읽게 한다. */
  onChanged?: () => void
}) {
  const training = useResource(scenarioId, () => getTraining(scenarioId), '학습 상태 조회 실패')
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const data = training.data
  const line = data?.enabled ? trainingLine(data.runs) : null
  const active = line?.active === true
  const { reload } = training

  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => void reload(), POLL_MS)
    return () => clearInterval(timer)
  }, [active, reload])

  if (!data?.enabled) return null

  async function mutate(action: (pin: string) => Promise<void>) {
    if (!runWithPin) return
    setBusy(true)
    setActionError(null)
    try {
      const result = await runWithPin(action)
      if (result === 'unauthorized') setActionError('PIN 이 올바르지 않습니다.')
      if (result === 'ok') {
        await reload()
        onChanged?.()
      }
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '요청 실패')
    } finally {
      setBusy(false)
    }
  }

  const candidate = line?.candidate && line.candidate !== activeVersion ? line.candidate : null
  const tone =
    line?.tone === 'failed' ? 'bg-red-500/15 text-red-300' : line?.tone === 'done' ? 'bg-slate-800/60 text-slate-300' : 'bg-slate-800/60 text-slate-400'

  return (
    <section aria-label="전용 모델 학습" className={`space-y-2 rounded-lg px-4 py-3 text-sm ${tone}`}>
      <p>학습 · {line ? line.text : '아직 학습한 적이 없습니다'}</p>
      {runWithPin && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || active}
            onClick={() => void mutate(async (pin) => void (await startTraining(scenarioId, pin)))}
            className="rounded-lg bg-sky-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50"
          >
            학습 시작
          </button>
          {candidate && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void mutate((pin) => promoteModel(scenarioId, candidate, pin))}
              className="rounded-lg border border-emerald-500 px-3 py-1.5 font-semibold text-emerald-300 disabled:opacity-50"
            >
              후보 판 {candidate} 승격
            </button>
          )}
        </div>
      )}
      {belowRecommended && !active && (
        <p className="text-xs text-amber-300">권장 라벨 수에 못 미친 데이터로 학습합니다 — 아래 «학습 준비» 줄을 보세요.</p>
      )}
      {(actionError ?? training.error) && <p className="text-red-300">{actionError ?? training.error}</p>}
    </section>
  )
}
