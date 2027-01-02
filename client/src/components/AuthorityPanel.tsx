import { useState } from 'react'

import { demoteAuthority, getAuthority, getMetrics, listModels, listScenarioTypes, promoteAuthority, updateScenario } from '../lib/api'
import { changedBy } from '../lib/deviceIdentity'
import type { PinRunResult } from '../hooks/usePin'
import { useResource } from '../hooks/useResource'
import { AUTHORITY_STAGES, checkRow, criteriaLine, evidenceSummary, hasNoDefectClass, givesMlAuthority, needsAcknowledgement, nextStageUp, stageHint, stageLabel, stageName, changedByText, transitionText, unverifiedMark } from '../lib/authority'
import type { AuthorityStage } from '../lib/authority'
import { savedScenarioInput } from '../lib/scenarioInput'
import { typeOf } from '../lib/scenarioTypes'
import type { Scenario } from '../lib/types'
import { AutoReleaseSection } from './AutoReleaseSection'

const CHECK_STATE = {
  met: { text: '충족', style: 'text-emerald-300' },
  missed: { text: '미달', style: 'text-red-300' },
  short: { text: '부족', style: 'text-amber-300' },
  unknown: { text: '아직 모름', style: 'text-slate-400' },
} as const

/**
 * 권한 이양 단계 제어(A1) — 관심사 분리: 대시보드는 격상 *신호*(promotion_eligible), 여기서 *변경*.
 * 격상 = 한 단계 위(수동·PIN) / 격하 = 한 단계 아래(안전쪽·PIN). 자동격하는 서버 inspect 인밴드.
 */
export function AuthorityPanel({
  scenarios,
  initialScenarioId,
  runWithPin,
  onScenarioChanged,
  onPick,
}: {
  scenarios: Scenario[]
  initialScenarioId: string | null
  runWithPin: (action: (pin: string) => Promise<void>) => Promise<PinRunResult>
  /** 시나리오 설정(스스로 올리기)을 바꾼 뒤 — 목록을 다시 읽어 다음 수정이 옛 값을 되돌려 보내지 않게. */
  onScenarioChanged?: () => Promise<unknown> | void
  /** 시나리오를 고른 뒤 — 다른 탭도 그 시나리오로 열리게. */
  onPick?: (scenarioId: string) => void
}) {
  const [scenarioId, setScenarioId] = useState(initialScenarioId ?? scenarios[0]?.scenario_id ?? '')
  // 유형이 하는 일은 서버의 유형 선언에서 읽는다(유형 이름으로 분기하지 않는다). 사진을 판정하지 않는 유형(스트림 감시)은 권한
  // 사다리가 없다. ML 에 판정 권한을 주는 격상이 되는지는 아래 `ml_authority_blocked`(서버의 판정)를 따른다.
  const types = useResource('scenario-types', listScenarioTypes, '시나리오 유형 조회 실패')
  const scenario = scenarios.find((s) => s.scenario_id === scenarioId)
  const kind = typeOf(types.data, scenario)
  const streamOnly = kind?.takes_photos === false
  const authority = useResource(scenarioId && kind?.takes_photos ? scenarioId : null, () => getAuthority(scenarioId), '권한 단계 로드 실패')
  const auth = authority.data ?? null
  // 격상 근거 — 서버의 창 집계(최근 N일 — N 은 서버가 준 설치 설정값)를 읽기 전용으로 보인다. 격상을 막지는 않는다(확정은 사람).
  const windowDays = auth?.evidence?.window_days ?? null
  const evidence = useResource(
    scenarioId && !streamOnly && windowDays !== null ? `${scenarioId}:${windowDays}` : null,
    () => getMetrics(scenarioId, new Date().toISOString().slice(0, 10), windowDays ?? 1),
    '격상 근거 로드 실패',
  )
  const ev = evidence.data ? evidenceSummary(evidence.data) : null
  const checks = evidence.data?.promotion_checks ?? []
  const noDefectClass = hasNoDefectClass(evidence.data)
  // 변경 실패는 조회 실패와 따로 둔다 — 다시 읽기가 성공해도 방금 거절된 이유가 지워지지 않게.
  const [actionError, setActionError] = useState<string | null>(null)
  const error = actionError ?? authority.error ?? types.error
  const [busy, setBusy] = useState(false)
  /** 단계를 바꾸는 까닭 — 이력에 남는다. */
  const [note, setNote] = useState('')
  // 근거 없는 격상은 «알고 하는가» 를 한 번 더 묻는다 — 서버도 확인 없이는 409 로 거절한다.
  const [confirming, setConfirming] = useState<AuthorityStage | null>(null)

  // 판정을 통째로 맡기려 할 때만 — 등록된 판이 없으면 그 뒤의 촬영이 모두 판정 불가로 끝날 수 있다.
  const models = useResource(confirming === 'ml_primary' ? `models|${scenarioId}` : null, () => listModels(scenarioId), '모델 판 조회 실패')
  const noModel = confirming === 'ml_primary' && models.data !== undefined && !models.data.active_version

  async function mutate(action: (pin: string) => Promise<void>) {
    setBusy(true)
    setActionError(null)
    try {
      const result = await runWithPin(action)
      if (result === 'ok') {
        setNote('')
        await authority.reload()
      }
      else if (result === 'unauthorized') setActionError('PIN 이 올바르지 않습니다.')
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '요청 실패')
    } finally {
      setBusy(false)
    }
  }

  const next = auth ? nextStageUp(auth.stage) : null
  const below = auth ? (AUTHORITY_STAGES[AUTHORITY_STAGES.indexOf(auth.stage) - 1] ?? null) : null
  const why = note.trim() || undefined
  // 판정 권한을 받을 ML 판정원이 없으면(엔진에 ML 이 꺼졌거나 시나리오의 판정 단에 ML 이 없다) 그 단계로는 올릴 수 없다 — 서버가 격상
  // 요청을 409 로 거절하는 것과 같은 판정을 응답에 싣는다(`ml_authority_blocked`). 유형 선언만 보면 ML 이 꺼진 설치를 놓친다.
  const mlBlocked = next !== null && givesMlAuthority(next) ? (auth?.ml_authority_blocked ?? null) : null
  const up = mlBlocked ? null : next
  // 지금 단계로 온 마지막 이동 — 근거 없이 올린 것이면 접힌 이력을 펴지 않아도 보이게 한다.
  const lastMove = auth?.history.filter((h) => h.from !== h.to).at(-1)
  const standingUnverified = lastMove ? unverifiedMark(lastMove) : null
  const release = auth?.auto_release ?? null
  const neverStops = release !== null && release.state !== 'must_catch'

  return (
    <div className="max-w-xl space-y-4">
      <label className="block space-y-1">
        <span className="text-sm text-slate-300">시나리오</span>
        <select
          value={scenarioId}
          onChange={(e) => {
            setScenarioId(e.target.value)
            onPick?.(e.target.value)
            setActionError(null)
            setConfirming(null)
            setNote('')
          }}
          className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white"
        >
          {scenarios.map((s) => (
            <option key={s.scenario_id} value={s.scenario_id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>

      {error && <div className="rounded-lg bg-red-600/90 px-4 py-2 text-sm">{error}</div>}

      {streamOnly && (
        <p data-testid="stream-only" className="rounded-2xl border border-slate-700 bg-slate-800/50 p-5 text-sm text-slate-300">
          이 시나리오는 스트림 감시(monitoring)라 사진을 판정하지 않습니다 — 권한 단계는 사진 판정 시나리오에만 있습니다. 엣지 노드가
          규칙으로 사건을 냅니다(노드 탭).
        </p>
      )}

      {!streamOnly && auth && (
        <div className="space-y-4 rounded-2xl border border-slate-700 bg-slate-800/50 p-5">
          <div>
            <p className="text-xs text-slate-400">현재 권한 단계</p>
            <p className="mt-1 text-lg font-bold text-white">{stageLabel(auth.stage, neverStops)}</p>
            <p data-testid="stage-hint" className="mt-1 text-sm text-slate-300">{stageHint(auth.stage, neverStops)}</p>
            {auth.reason && <p className="mt-1 text-xs text-slate-400">{auth.reason}</p>}
            {lastMove && standingUnverified && (
              <p data-testid="standing-unverified" className="mt-2 rounded bg-amber-500/20 px-2 py-1 text-xs text-amber-300">
                {standingUnverified} · {changedByText(lastMove)} · {new Date(lastMove.at).toLocaleString('ko-KR')}
              </p>
            )}
          </div>

          {(up || auth.stage !== 'shadow') && (
            <label className="block space-y-1">
              <span className="text-xs text-slate-400">단계를 바꾸는 까닭 — 이력에 남습니다(비워도 됩니다)</span>
              <input
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white"
              />
            </label>
          )}

          <div className="flex flex-wrap gap-2">
            {up && (
              <button
                disabled={busy}
                onClick={() => {
                  if (needsAcknowledgement(auth.stage, up, ev?.signal ?? null)) setConfirming(up)
                  else void mutate((pin) => promoteAuthority(scenarioId, up, pin, changedBy(), why))
                }}
                className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-600 disabled:opacity-40"
              >
                «{stageLabel(up, neverStops)}» 단계로 올리기
              </button>
            )}
            {auth.stage !== 'shadow' && (
              <button
                disabled={busy}
                onClick={() => void mutate((pin) => demoteAuthority(scenarioId, pin, changedBy(), why))}
                className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-600 disabled:opacity-40"
              >
                {below ? `«${stageLabel(below, neverStops)}» 단계로 내리기` : '한 단계 내리기'}
              </button>
            )}
          </div>

          {up && (
            <p data-testid="next-stage-hint" className="text-xs text-slate-400">
              올리면 «{stageLabel(up, neverStops)}» — {stageHint(up, neverStops)}
            </p>
          )}

          {mlBlocked && (
            <p data-testid="no-ml-judge" className="text-sm text-slate-400">
              «{stageLabel(next!, neverStops)}» 단계로 올릴 수 없습니다 — {mlBlocked}
            </p>
          )}

          {confirming && (
            <div data-testid="acknowledge-box" className="space-y-3 rounded-xl border border-amber-500/60 bg-amber-950/40 p-4 text-sm">
              <p className="text-amber-200">
                «{stageLabel(confirming, neverStops)}» 단계로 올리는데 격상 신호가 «적격» 이 아닙니다(아래 근거). 올리면 라인이 ML 에 더 의존하고, 근거 없이 올렸다는 사실이
                격상 이력에 남습니다. 알고 올리시겠습니까?
              </p>
              {noModel && (
                <p data-testid="no-model-warning" className="font-semibold text-red-300">
                  이 시나리오에는 쓰는 모델 판이 없습니다. 전용 모델 서버에 따로 올려 둔 모델이 없다면 올린 뒤의 촬영은 모두 «판정 불가» 로 끝납니다.
                </p>
              )}
              <div className="flex gap-2">
                <button
                  disabled={busy}
                  onClick={() => {
                    const target = confirming
                    setConfirming(null)
                    void mutate((pin) => promoteAuthority(scenarioId, target, pin, changedBy(), why, true))
                  }}
                  className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
                >
                  근거 없이 격상 확정
                </button>
                <button
                  onClick={() => setConfirming(null)}
                  className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-600"
                >
                  취소
                </button>
              </div>
            </div>
          )}

          {release && scenario && (
            <AutoReleaseSection
              key={scenarioId}
              scenarioId={scenarioId}
              status={release}
              busy={busy}
              runWithPin={runWithPin}
              onToggle={(on) =>
                void mutate(async (pin) => {
                  await updateScenario(scenarioId, { ...savedScenarioInput(scenario), trust: { ...scenario.trust, auto_release: on } }, pin)
                  await onScenarioChanged?.()
                })
              }
              onReopened={() => void authority.reload()}
            />
          )}

          {ev && (
            <div data-testid="promotion-evidence" className="space-y-2 rounded-xl border border-slate-700 bg-slate-900/60 p-4 text-sm">
              <p className="text-xs text-slate-400">격상 근거 — 최근 {windowDays}일 창 집계(점추정 · 읽기 전용)</p>
              {auth?.evidence && (
                <p data-testid="evidence-criteria" className="text-xs text-slate-400">
                  {criteriaLine(auth.evidence, noDefectClass)}
                </p>
              )}
              {checks.length > 0 && (
                <table data-testid="promotion-checks" className="w-full text-left text-sm">
                  <thead className="text-xs text-slate-400">
                    <tr>
                      <th className="py-1 pr-3 font-normal">기준</th>
                      <th className="py-1 pr-3 font-normal">설정값</th>
                      <th className="py-1 pr-3 font-normal">지금</th>
                      <th className="py-1 font-normal" />
                    </tr>
                  </thead>
                  <tbody>
                    {checks.map((c) => {
                      const row = checkRow(c)
                      return (
                        <tr key={c.rule} data-testid={`check-${c.rule}`} className="border-t border-slate-700">
                          <td className="py-1 pr-3 text-slate-300">{row.name}</td>
                          <td className="whitespace-nowrap py-1 pr-3 font-mono text-slate-400">{row.limit}</td>
                          <td className="whitespace-nowrap py-1 pr-3 font-mono text-slate-200">{row.now}</td>
                          <td className={`whitespace-nowrap py-1 text-xs font-semibold ${CHECK_STATE[row.state].style}`}>{CHECK_STATE[row.state].text}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
              <dl className="space-y-1">
                {ev.rows.map((r) => (
                  <div key={r.label} className="flex justify-between gap-4">
                    <dt className="text-slate-400">{r.label}</dt>
                    <dd className="shrink-0 font-mono text-slate-200">{r.value}</dd>
                  </div>
                ))}
              </dl>
              <p data-testid="promotion-signal" className={ev.signal === 'eligible' ? 'text-emerald-300' : 'text-amber-300'}>
                {ev.signal === 'eligible' && '격상 가능 신호 — 조건 충족(확정은 사람).'}
                {ev.signal === 'unmet' && '격상 조건 미충족 — 재현율 · 오경보율 · 일치율 중 기준에 못 미칩니다. 근거가 약한 채 격상하면 라인이 ML 에 더 의존합니다.'}
                {noDefectClass && '이 시나리오에는 놓치면 안 되는 분류가 없어 격상 신호가 서지 않습니다 — 라벨을 더 모아도 같습니다. 올리려면 위 견줌을 보고 직접 정하세요. 올린 뒤 VLM 이 분명히 더 맞히면 서버가 한 단계 내립니다.'}
                {ev.signal === 'insufficient' && !noDefectClass && '표본 부족 — 신호를 낼 만큼 쌓이지 않았습니다(적격이라는 뜻이 아닙니다). 불량 점수가 붙은 판정이 아직 적으면 이 칸도 비어 있습니다.'}
              </p>
              {ev.basis && ev.signal !== 'eligible' && (
                <p data-testid="promotion-basis-note" className="text-xs text-slate-400">
                  신호는 가장 최근에 답한 모델 판({ev.basis.model.slice(0, 12)})이 점수 매긴 표본만 읽습니다. 모델을 바꿨다면 새 판이 첫 판정을 할 때까지 이전 판의 기록이 보이고, 새 판이 표본을 채울 때까지 신호가 비어 있는 것이 정상이고, 위 창 집계(재현율 · 오경보율)는 옛 판의 표본까지 섞여 있습니다.
                </p>
              )}
            </div>
          )}

          <p className="text-xs text-slate-400">
            격상은 데이터 신호(메트릭 탭의 '격상 가능')를 확인한 뒤 사람이 확정합니다{neverStops && ' — 위 «스스로 올리고 내리기» 를 켠 시나리오만 엔진이 합니다'}. 격하는 ML 열화 시 서버가 자동 수행하기도 합니다.
          </p>

          {auth.history.length === 0 && (
            <p data-testid="no-history" className="text-xs text-slate-400">단계를 바꾼 적이 없습니다.</p>
          )}
          {auth.history.length > 0 && (
            <details className="text-xs text-slate-400">
              <summary className="cursor-pointer">전이 이력 ({auth.history.length})</summary>
              <ul className="mt-2 space-y-1">
                {auth.history
                  .slice()
                  .reverse()
                  .map((h, i) => (
                    <li key={i}>
                      {h.from === h.to ? stageName(h.to) : `${stageName(h.from)} → ${stageName(h.to)}`} · {transitionText(h.mode)} · {changedByText(h)} · {new Date(h.at).toLocaleString('ko-KR')}
                      {h.reason && (
                        <span className={`ml-2 ${h.mode === 'demote-auto' ? 'text-amber-300' : 'text-slate-300'}`}>{h.reason}</span>
                      )}
                      {unverifiedMark(h) && (
                        <span data-testid="unverified-mark" className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">
                          {unverifiedMark(h)}
                        </span>
                      )}
                    </li>
                  ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  )
}
