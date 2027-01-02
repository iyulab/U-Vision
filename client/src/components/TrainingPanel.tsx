import { useEffect, useEffectEvent, useRef, useState } from 'react'

import type { RunWithPin } from '../hooks/usePin'
import type { Resource } from '../hooks/useResource'
import { abandonTraining, cancelTraining, promoteModel, startTraining } from '../lib/api'
import { tryPromote } from '../lib/models'
import { autoLine, autoStartText, trainingLine, trainingPulse } from '../lib/training'
import type { DatasetSummary, TrainingList } from '../lib/types'
import { ModelAcknowledgeBox } from './ModelAcknowledgeBox'
import { StaleNote } from './StaleNote'

const POLL_MS = 5000

/**
 * 전용 ML 학습 — 관리자가 «학습 시작» 을 누르거나 자동 재학습(서버의 판정, `training.auto`)이 시작하면 서버가 지금의 사람 라벨로
 * 학습기에 학습을 시키고, 끝나면 **후보 판**을 올린다. 후보를 판정에 쓰는 것(승격)은 사람이 따로 정한다. 학습 호출이 꺼져 있으면(기본) 칸이 없다 — 서버가 `enabled` 로 알린다.
 * 진행 중인 동안은 다시 읽는다(서버가 읽을 때 학습기에서 상태를 당겨 오고 완료하면 후보를 등록한다).
 */
export function TrainingPanel({
  scenarioId,
  training,
  activeVersion,
  belowRecommended = false,
  runWithPin,
  onChanged,
  datasets,
  freshCount,
  nameOf,
}: {
  scenarioId: string
  /** 학습 기록 — 탭이 읽어 넘긴다(맨 위 «지금» 칸과 함께 쓴다). 진행 중이면 이 칸이 주기로 다시 읽는다. */
  training: Resource<TrainingList>
  /** 지금 판정에 쓰는 판(없으면 undefined) — 후보가 이미 그 판이면 승격 단추를 보이지 않는다. */
  activeVersion: string | undefined
  /** 학습 준비 신호가 «아직 권장 라벨 수에 못 미친다» 고 할 때 — 시작은 막지 않고(관리자가 정한다) 그 사실만 알린다. */
  belowRecommended?: boolean
  /** 없으면 읽기 전용(단추 없음). */
  runWithPin?: RunWithPin
  /** 학습 · 승격이 끝난 뒤 — 학습 준비 줄 같은 이웃 읽기를 다시 읽게 한다. */
  onChanged?: () => void
  /** 학습에 고를 수 있는 기존 데이터셋(없거나 비면 «지금 선정해서 새로 만들기» 하나뿐). */
  datasets?: DatasetSummary[]
  /** 지금 선정하면 몇 장인가(학습 준비의 선정 미리보기와 같은 수) — 모르면 null. */
  freshCount?: number | null
  nameOf?: (id: string) => string
}) {
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // 서버가 «ML 이 판정 권한을 가진 단계» 라 확인을 요구한 승격의 판 — 확인하면 알고 올린다는 표시를 붙여 다시 보낸다.
  const [confirming, setConfirming] = useState<string | null>(null)
  // «멈춘 것으로 처리» 확인 상자를 연 학습.
  const [abandoning, setAbandoning] = useState<string | null>(null)
  // «학습 취소» 확인 상자를 연 학습.
  const [cancelling, setCancelling] = useState<string | null>(null)
  // 학습할 데이터셋 — '' 는 «지금 선정해서 새로 만들기»(서버가 export 를 새로 만든다). 목록에서 사라진 것을 골라 두었으면 새로 만들기로 본다.
  const [exportId, setExportId] = useState('')
  const chosen = datasets?.find((d) => d.export_id === exportId)

  // 다시 읽기가 실패하면 마지막으로 읽은 기록을 흐리게 — 그 위에서는 시작 · 승격 · 멈춤 처리를 하지 않는다.
  const stale = training.stale
  const data = training.data ?? stale?.data
  const line = data?.enabled ? trainingLine(data.runs) : null
  const active = line?.active === true
  const latest = data?.enabled ? data.runs[0] : undefined
  // 경과 · 응답 없음은 서버가 목록을 읽은 시각에 견준다(기기 시계가 틀려도 같다) — 진행 중이면 5초마다 다시 읽는다.
  const serverNow = data?.checked_at ? Date.parse(data.checked_at) : null
  const pulse = latest && serverNow !== null ? trainingPulse(latest, serverNow) : null
  const auto = data?.enabled ? autoLine(data.auto) : null
  const startedBy = latest ? autoStartText(latest, nameOf) : null
  const { reload } = training

  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => void reload(), POLL_MS)
    return () => clearInterval(timer)
  }, [active, reload])

  // 학습이 끝나면(진행 중 → 아님) 후보 판이 레지스트리에 올라왔다 — 모델 판 · 데이터셋 «쓰인 모델» 같은 이웃 읽기를 다시 읽게 한다.
  // 시작은 `mutate` 가 알리지만 끝은 이 칸의 주기 읽기만 본다.
  const announceFinished = useEffectEvent(() => onChanged?.())
  const wasActive = useRef(active)
  useEffect(() => {
    if (wasActive.current && !active) announceFinished()
    wasActive.current = active
  }, [active])

  if (!data?.enabled) return null
  const frozen = busy || stale !== null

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
    <section aria-label="전용 모델 학습" className={`space-y-2 rounded-lg px-4 py-3 text-sm ${tone} ${stale ? 'opacity-60' : ''}`}>
      <p>
        학습 · {line ? line.text : '아직 학습한 적이 없습니다'}
        {pulse && (
          <span className="text-slate-400">
            {' '}
            · 경과 {pulse.elapsedMin}분 · 학습기 마지막 응답 {pulse.seenAgoMin === null ? '아직 없음' : `${pulse.seenAgoMin}분 전`}
          </span>
        )}
      </p>
      {startedBy && (
        <p data-testid="training-auto-start" className="text-xs text-sky-300">
          {startedBy}
        </p>
      )}
      {auto && (
        <p data-testid="training-auto" className={`text-xs ${auto.tone === 'warn' ? 'text-amber-300' : 'text-slate-400'}`}>
          {auto.text}
        </p>
      )}
      {pulse?.stalled && (
        <div data-testid="training-stalled" className="rounded-lg border border-amber-500/60 bg-amber-950/40 p-3 text-amber-200">
          학습기가 10분 넘게 답하지 않습니다. 학습기가 꺼졌거나 연결이 끊겼을 수 있습니다 — 연결 상태는 이 탭 위의 «판정원 연결 상태» 에서 봅니다.
        </div>
      )}
      {runWithPin && !active && (
        <div className="space-y-1">
          <label className="flex flex-wrap items-center gap-2">
            <span className="text-slate-400">학습할 데이터셋</span>
            <select
              aria-label="학습할 데이터셋"
              value={chosen ? chosen.export_id : ''}
              onChange={(e) => setExportId(e.target.value)}
              className="rounded-lg border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-white"
            >
              <option value="">지금 선정해서 새로 만들기{typeof freshCount === 'number' ? ` (${freshCount}장)` : ''}</option>
              {datasets?.map((d) => (
                <option key={d.export_id} value={d.export_id}>
                  {d.export_id} ({d.total}장)
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs text-slate-400">
            {chosen ? `${chosen.export_id} (${chosen.total}장) 로 학습합니다.` : '지금의 사람 라벨로 데이터셋을 새로 만들어 학습합니다.'} 끝나면 후보 판이 아래 «모델 판» 목록에
            올라오고, 서빙에는 아직 쓰이지 않습니다.
          </p>
        </div>
      )}
      {line?.tone === 'failed' && runWithPin && (
        <button
          type="button"
          onClick={() => document.querySelector('section[aria-label="판정원 연결 상태"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          className="text-xs text-sky-300 underline"
        >
          학습기 연결 상태 보기
        </button>
      )}
      {runWithPin && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={frozen || active}
            onClick={() => void mutate(async (pin) => void (await startTraining(scenarioId, pin, undefined, chosen?.export_id)))}
            className="rounded-lg bg-sky-700 px-3 py-1.5 font-semibold text-white disabled:opacity-50"
          >
            학습 시작
          </button>
          {active && latest && (
            <>
              <button
                type="button"
                disabled={frozen}
                onClick={() => void reload()}
                className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200 disabled:opacity-50"
              >
                다시 묻기
              </button>
              {!latest.cancel_requested_at && (
                <button
                  type="button"
                  disabled={frozen}
                  onClick={() => {
                    setAbandoning(null)
                    setCancelling(latest.run_id)
                  }}
                  className="rounded-lg border border-red-400 px-3 py-1.5 font-semibold text-red-300 disabled:opacity-50"
                >
                  학습 취소
                </button>
              )}
              <button
                type="button"
                disabled={frozen}
                onClick={() => {
                  setCancelling(null)
                  setAbandoning(latest.run_id)
                }}
                className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200 disabled:opacity-50"
              >
                멈춘 것으로 처리
              </button>
            </>
          )}
          {candidate && (
            <button
              type="button"
              disabled={frozen}
              onClick={() =>
                void mutate(async (pin) => {
                  if ((await tryPromote(scenarioId, candidate, pin)) === 'done') return
                  setConfirming(candidate)
                  return false // 아직 아무것도 바뀌지 않았다 — 다시 읽느라 확인 단추를 묶어 두지 않는다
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
        <ModelAcknowledgeBox
          version={confirming}
          busy={busy}
          onConfirm={() => {
            const target = confirming
            setConfirming(null)
            void mutate((pin) => promoteModel(scenarioId, target, pin, undefined, true))
          }}
          onCancel={() => setConfirming(null)}
        />
      )}
      {active && runWithPin && <p className="text-xs text-slate-400">학습 중에는 새 학습을 시작할 수 없습니다 — 끝나거나 취소한 뒤에 시작합니다.</p>}
      {cancelling && active && runWithPin && (
        <div data-testid="training-cancel-box" className="space-y-2 rounded-lg border border-red-500/60 bg-red-950/40 p-3">
          <p className="text-red-200">이 학습을 취소할까요? 이미 쓴 시간은 돌아오지 않고, 데이터셋은 남습니다. 후보 판은 만들어지지 않습니다.</p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={frozen}
              onClick={() => {
                const target = cancelling
                setCancelling(null)
                void mutate(async (pin) => void (await cancelTraining(scenarioId, target, pin)))
              }}
              className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50"
            >
              취소한다
            </button>
            <button type="button" onClick={() => setCancelling(null)} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
              계속 학습
            </button>
          </div>
        </div>
      )}
      {abandoning && runWithPin && (
        <div data-testid="training-abandon-box" className="space-y-2 rounded-lg border border-red-500/60 bg-red-950/40 p-3">
          <p className="text-red-200">
            이 학습을 멈춘 것으로 처리할까요? 엔진은 이 학습을 더 따라가지 않고 실패로 남기며, 새 학습을 시작할 수 있게 됩니다. 학습기 쪽 작업은 멈추지
            않아 끝날 때까지 돌 수 있습니다 — 학습기가 답하면 «학습 취소» 를 쓰세요.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={frozen}
              onClick={() => {
                const target = abandoning
                setAbandoning(null)
                void mutate(async (pin) => void (await abandonTraining(scenarioId, target, pin)))
              }}
              className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50"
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
        <p className="text-xs text-amber-300">권장 라벨 수에 못 미친 데이터로 학습합니다 — 맨 위 «라벨» 칸을 보세요.</p>
      )}
      {training.error && stale && <StaleNote error={training.error} at={stale.at} onRetry={() => void reload()} />}
      {(actionError ?? (stale ? null : training.error)) && <p className="text-red-300">{actionError ?? training.error}</p>}
    </section>
  )
}
