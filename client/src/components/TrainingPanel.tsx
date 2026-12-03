import { useEffect, useState } from 'react'

import type { RunWithPin } from '../hooks/usePin'
import { useResource } from '../hooks/useResource'
import { abandonTraining, ApiError, getTraining, promoteModel, startTraining } from '../lib/api'
import { trainingLine, trainingPulse } from '../lib/training'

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
  // 서버가 «ML 이 판정 권한을 가진 단계» 라 확인을 요구한 승격의 판 — 확인하면 알고 올린다는 표시를 붙여 다시 보낸다.
  const [confirming, setConfirming] = useState<string | null>(null)
  // «멈춘 것으로 처리» 확인 상자를 연 학습.
  const [abandoning, setAbandoning] = useState<string | null>(null)
  // 경과 · 응답 없음을 재는 시계 — 다시 읽기와 같은 박자로 움직인다.
  const [now, setNow] = useState(() => Date.now())

  const data = training.data
  const line = data?.enabled ? trainingLine(data.runs) : null
  const active = line?.active === true
  const latest = data?.enabled ? data.runs[0] : undefined
  const pulse = latest ? trainingPulse(latest, now) : null
  const { reload } = training

  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => {
      setNow(Date.now())
      void reload()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [active, reload])

  if (!data?.enabled) return null

  /** `action` 이 `false` 를 돌려주면 바뀐 것이 없다는 뜻이다(서버가 확인을 요구해 멈춤) — 다시 읽지 않는다. */
  async function mutate(action: (pin: string) => Promise<void | boolean>) {
    if (!runWithPin) return
    setBusy(true)
    setActionError(null)
    try {
      let changed = true
      const result = await runWithPin(async (pin) => {
        changed = (await action(pin)) !== false
      })
      if (result === 'unauthorized') setActionError('PIN 이 올바르지 않습니다.')
      if (result === 'ok' && changed) {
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
      <p>
        학습 · {line ? line.text : '아직 학습한 적이 없습니다'}
        {pulse && (
          <span className="text-slate-500">
            {' '}
            · 경과 {pulse.elapsedMin}분 · 학습기 마지막 응답 {pulse.seenAgoMin === null ? '아직 없음' : `${pulse.seenAgoMin}분 전`}
          </span>
        )}
      </p>
      {pulse?.stalled && (
        <div data-testid="training-stalled" className="rounded-lg border border-amber-500/60 bg-amber-950/40 p-3 text-amber-200">
          학습기가 10분 넘게 답하지 않습니다. 학습기가 꺼졌거나 연결이 끊겼을 수 있습니다 — 연결 상태는 «메트릭» 의 판정원 칸에서 봅니다.
        </div>
      )}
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
          {active && latest && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setNow(Date.now())
                  void reload()
                }}
                className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200 disabled:opacity-50"
              >
                다시 묻기
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setAbandoning(latest.run_id)}
                className="rounded-lg border border-red-400 px-3 py-1.5 font-semibold text-red-300 disabled:opacity-50"
              >
                멈춘 것으로 처리
              </button>
            </>
          )}
          {candidate && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void mutate(async (pin) => {
                  try {
                    await promoteModel(scenarioId, candidate, pin)
                  } catch (e) {
                    // 409 = 확인이 필요하다는 서버의 답 — 오류로 띄우지 않고 확인 상자를 연다.
                    if (!(e instanceof ApiError && e.status === 409)) throw e
                    setConfirming(candidate)
                    return false // 아직 아무것도 바뀌지 않았다 — 다시 읽느라 확인 단추를 묶어 두지 않는다
                  }
                })
              }
              className="rounded-lg border border-emerald-500 px-3 py-1.5 font-semibold text-emerald-300 disabled:opacity-50"
            >
              후보 판 {candidate} 승격
            </button>
          )}
        </div>
      )}
      {confirming && runWithPin && (
        <div data-testid="model-acknowledge-box" className="space-y-2 rounded-lg border border-amber-500/60 bg-amber-950/40 p-3">
          <p className="text-amber-200">
            이 시나리오는 지금 전용 모델이 판정 권한을 갖고 있습니다. 판 {confirming} 으로 바꾸면 운영 기록이 없는 판이 다음 판정부터 판정하고, 알고
            바꿨다는 사실이 기록에 남습니다. 바꾸시겠습니까?
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const target = confirming
                setConfirming(null)
                void mutate((pin) => promoteModel(scenarioId, target, pin, undefined, true))
              }}
              className="rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-50"
            >
              알고 승격
            </button>
            <button type="button" onClick={() => setConfirming(null)} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
              취소
            </button>
          </div>
        </div>
      )}
      {active && runWithPin && <p className="text-xs text-slate-500">학습 중에는 새 학습을 시작할 수 없습니다 — 끝나거나 멈춘 것으로 처리한 뒤에 시작합니다.</p>}
      {abandoning && runWithPin && (
        <div data-testid="training-abandon-box" className="space-y-2 rounded-lg border border-red-500/60 bg-red-950/40 p-3">
          <p className="text-red-200">
            이 학습을 멈춘 것으로 처리할까요? 엔진은 이 학습을 더 따라가지 않고 실패로 남기며, 새 학습을 시작할 수 있게 됩니다. 학습기 쪽 작업은 학습기에
            취소 기능이 없어 끝날 때까지 돌 수 있습니다.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const target = abandoning
                setAbandoning(null)
                void mutate(async (pin) => void (await abandonTraining(scenarioId, target, pin)))
              }}
              className="rounded-lg bg-red-500 px-3 py-1.5 font-semibold text-white disabled:opacity-50"
            >
              멈춘 것으로 처리
            </button>
            <button type="button" onClick={() => setAbandoning(null)} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
              취소
            </button>
          </div>
        </div>
      )}
      {belowRecommended && !active && (
        <p className="text-xs text-amber-300">권장 라벨 수에 못 미친 데이터로 학습합니다 — 아래 «학습 준비» 줄을 보세요.</p>
      )}
      {(actionError ?? training.error) && <p className="text-red-300">{actionError ?? training.error}</p>}
    </section>
  )
}
