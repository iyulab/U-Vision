import { useState } from 'react'

import type { RunWithPin } from '../hooks/usePin'
import type { Resource } from '../hooks/useResource'
import { useResource } from '../hooks/useResource'
import { getAuthority, promoteModel, registerModel } from '../lib/api'
import { givesMlAuthority, stageLabel } from '../lib/authority'
import { shortTime } from '../lib/judges'
import { accuracyText, actionText, roleText, tryPromote, versionRows } from '../lib/models'
import { untaughtClasses } from '../lib/modelsNow'
import type { DatasetSummary, ModelList } from '../lib/types'
import { ModelAcknowledgeBox } from './ModelAcknowledgeBox'
import { StaleNote } from './StaleNote'

/** 이보다 많으면 지난 판을 접는다 — 서빙 · 되돌리기 대상 · 후보는 늘 보인다(시안 ⑧). */
const FOLDED = 8

const CHIP: Record<string, string> = {
  serving: 'bg-emerald-500/20 text-emerald-300',
  previous: 'bg-slate-600/40 text-slate-300',
  candidate: 'bg-sky-500/20 text-sky-300',
  past: 'bg-slate-700/40 text-slate-400',
}

/**
 * 모델 판(시안 ⑤) — 서빙 판 하나가 ML 판정원이 쓰는 모델이다. 승격과 되돌리기는 같은 동작(서빙 포인터를 옮긴다)이고, ML 이 판정
 * 권한을 가진 단계에서는 서버가 확인을 요구한다(확인 상자). 학습기가 꺼진 설치는 엔진 밖에서 학습한 모델을 «후보 등록» 으로 올린다 — 모델 자체는
 * ML 서빙 쪽(MLoop)이 갖고 엔진은 이름 · 근거 · 이력만 갖는다. 실패한 학습은 판이 되지 않으므로 이 목록에 없다(학습 칸에 실패로 남는다).
 */
export function ModelVersionsPanel({
  scenarioId,
  models,
  datasets,
  classes = [],
  nameOf = (id) => id,
  runWithPin,
  onChanged,
}: {
  scenarioId: string
  /** 모델 판 목록 — 학습 칸의 후보 승격도 같은 포인터를 옮기므로 탭이 읽어 넘긴다. */
  models: Resource<ModelList>
  /** 근거 데이터셋의 장수와 후보 등록의 데이터셋 고르기 — 탭이 읽은 목록. */
  datasets: DatasetSummary[] | undefined
  /** 시나리오가 지금 선언한 클래스 — 판이 배우지 않은 것을 보인다. */
  classes?: readonly { id: string }[]
  nameOf?: (id: string) => string
  runWithPin?: RunWithPin
  /** 승격 · 등록 뒤 — 목록 · 데이터셋 «쓰인 모델» · 학습 준비를 다시 읽게 한다. */
  onChanged?: () => void
}) {
  const authority = useResource(`authority|${scenarioId}`, () => getAuthority(scenarioId), '권한 단계 조회 실패')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [registering, setRegistering] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  /** `action` 이 `false` 를 돌려주면 바뀐 것이 없다(서버가 확인을 요구해 멈춤) — 다시 읽지 않는다. */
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
      if (result === 'ok' && changed) onChanged?.()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '요청 실패')
    } finally {
      setBusy(false)
    }
  }

  // 다시 읽기가 실패하면 마지막으로 읽은 목록을 흐리게 — 그 위에서는 바꾸지 않는다(지금 서버의 판이 아닐 수 있다).
  const stale = models.stale
  const frozen = busy || stale !== null
  const list = models.data ?? stale?.data
  const rows = list ? versionRows(list) : null
  const shown = rows && !showAll ? rows.filter((r, i) => r.role !== 'past' || i < FOLDED) : rows
  const folded = rows && shown ? rows.length - shown.length : 0
  const totals = new Map((datasets ?? []).map((d) => [d.export_id, d.total]))
  const stage = authority.data?.stage

  return (
    <section aria-label="모델 판" className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">모델 판</h2>
          <p className="text-xs text-slate-400">서빙 판 하나가 전용 ML 판정원이 쓰는 모델입니다. 판을 바꾸면 다음 판정부터 바뀝니다.</p>
        </div>
        {runWithPin && (
          <button
            type="button"
            disabled={frozen || registering}
            onClick={() => setRegistering(true)}
            className="rounded-lg bg-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-200 disabled:opacity-50"
          >
            후보 등록
          </button>
        )}
      </div>

      {stage && (
        <p
          data-testid="model-authority-banner"
          className={`rounded-lg px-3 py-2 text-sm ${givesMlAuthority(stage) ? 'bg-amber-500/15 text-amber-200' : 'bg-slate-800/60 text-slate-300'}`}
        >
          {givesMlAuthority(stage)
            ? `권한 단계 ${stageLabel(stage)} — 전용 모델이 판정 권한을 가진 단계라 판을 바꾸면 판정 기준이 바뀝니다. 바꿀 때 확인이 한 번 더 뜹니다.`
            : `권한 단계 ${stageLabel(stage)} — 전용 모델의 답이 판정을 정하지 않는 단계라 판을 바꿔도 판정은 그대로입니다.`}
        </p>
      )}

      {registering && runWithPin && (
        <RegisterForm
          datasets={datasets ?? []}
          busy={frozen}
          onCancel={() => setRegistering(false)}
          onSubmit={(input) =>
            void mutate(async (pin) => {
              await registerModel(scenarioId, input, pin)
              setRegistering(false)
            })
          }
        />
      )}

      {confirming && runWithPin && (
        <ModelAcknowledgeBox
          version={confirming}
          serving={
            list?.active_version && list.judgments
              ? { version: list.active_version, judgments: list.judgments[list.active_version] ?? 0 }
              : undefined
          }
          targetJudgments={list?.judgments?.[confirming]}
          busy={busy}
          onConfirm={() => {
            const target = confirming
            setConfirming(null)
            void mutate((pin) => promoteModel(scenarioId, target, pin, undefined, true))
          }}
          onCancel={() => setConfirming(null)}
        />
      )}

      {actionError && <p className="text-sm text-red-300">{actionError}</p>}

      {models.error && stale && <StaleNote error={models.error} at={stale.at} onRetry={() => void models.reload()} />}

      {models.error && !stale ? (
        <div className="flex items-center gap-3 text-sm text-red-300">
          {models.error}
          <button type="button" onClick={() => void models.reload()} className="rounded-lg bg-slate-700 px-3 py-1 text-slate-200">
            다시 읽기
          </button>
        </div>
      ) : !rows ? (
        <p className="text-sm text-slate-400">불러오는 중…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-400">아직 등록된 판이 없습니다 — 학습이 끝나면 후보 판이 여기에 올라옵니다(학습기가 없으면 «후보 등록»).</p>
      ) : (
        <div className={`overflow-x-auto ${stale ? 'opacity-50' : ''}`}>
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead className="text-xs text-slate-400">
              <tr>
                <th className="py-1 pr-3 font-normal">판</th>
                <th className="py-1 pr-3 font-normal">상태</th>
                <th className="py-1 pr-3 font-normal">만든 때</th>
                <th className="py-1 pr-3 font-normal">학습 근거</th>
                <th className="py-1 pr-3 font-normal">정확도(학습기 보고)</th>
                <th
                  className="whitespace-nowrap py-1 pr-3 font-normal"
                  title="ML 이 이 판으로 답한 판정 수 — 보존 삭제로 지운 날과, 이 기록을 남기기 전의 판정은 세지 않습니다"
                >
                  서빙 중 판정
                </th>
                <th className="py-1 font-normal" />
              </tr>
            </thead>
            <tbody>
              {shown!.map(({ version: v, role }) => {
                const action = actionText(role)
                const count = v.export_id ? totals.get(v.export_id) : undefined
                const unknown = role === 'past' ? [] : untaughtClasses(v, classes)
                return (
                  <tr key={v.version} data-testid={`model-${v.version}`} className="border-t border-slate-700 align-top">
                    <td className="py-2 pr-3 font-semibold">
                      {v.version}
                      <span className="block text-xs font-normal text-slate-400">{v.model_name}</span>
                    </td>
                    <td className="py-2 pr-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs ${CHIP[role] ?? CHIP.past}`}>{roleText(role)}</span>
                      {role === 'serving' && list?.acknowledged_unverified && (
                        <span className="mt-1 block text-xs text-amber-300">운영 기록 없이 알고 승격한 판</span>
                      )}
                    </td>
                    <td className="py-2 pr-3">{shortTime(v.created_at)}</td>
                    <td className="py-2 pr-3">
                      {v.export_id ? (
                        <>
                          <code className="text-xs">{v.export_id}</code>
                          {count !== undefined && <span className="text-slate-400"> {count}장</span>}
                        </>
                      ) : (
                        <span className="text-slate-400">기록 없음</span>
                      )}
                      {unknown.length > 0 && <span className="block text-xs text-amber-200">모르는 클래스 {unknown.map((c) => nameOf(c.id)).join(' · ')}</span>}
                    </td>
                    <td className="py-2 pr-3">{accuracyText(v.metrics)}</td>
                    {/* 옛 서버(칸 없음)는 «—» — 0 과 «모른다» 를 가른다. */}
                    <td className="py-2 pr-3">{list?.judgments ? `${(list.judgments[v.version] ?? 0).toLocaleString()}건` : '—'}</td>
                    <td className="py-2">
                      {role === 'serving' ? (
                        <span className="text-xs text-slate-400">서빙 중</span>
                      ) : (
                        runWithPin &&
                        action && (
                          <button
                            type="button"
                            disabled={frozen}
                            onClick={() =>
                              void mutate(async (pin) => {
                                if ((await tryPromote(scenarioId, v.version, pin)) === 'done') return
                                setConfirming(v.version)
                                return false
                              })
                            }
                            className={`rounded-lg px-2 py-1 text-xs font-semibold disabled:opacity-50 ${
                              role === 'candidate' ? 'bg-emerald-700 text-white' : 'border border-slate-500 text-slate-200'
                            }`}
                          >
                            {action}
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {(folded > 0 || showAll) && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 text-xs text-sky-300 underline">
              {showAll ? '접기' : `지난 판 ${folded}개 더 보기`}
            </button>
          )}
        </div>
      )}
      <p className="text-xs text-slate-400">승격과 되돌리기는 같은 동작입니다(서빙 판을 옮깁니다). 실패한 학습은 판이 되지 않아 위 «학습» 칸에 남습니다.</p>
      <p className="text-xs text-slate-400">
        정확도는 학습기가 보고한 값이고, 몇 장으로 쟀는지는 알려 오지 않습니다. 현장 사진에서 틀린 것은 «결과 조회» 의 «전용 모델이 틀림» 으로 봅니다.
      </p>
    </section>
  )
}

/**
 * 후보 등록 — 엔진 밖에서 학습해 ML 서빙(MLoop)에 올린 모델을 이름으로 등록한다. 등록은 서빙을 바꾸지 않는다.
 * 모델 파일을 받지 않는 이유: 모델은 ML 서빙 쪽이 갖고 엔진은 참조 · 이력만 갖는다(엔진이 모델 파일을 들고 있으면 두 곳이 정본이 된다).
 */
function RegisterForm({
  datasets,
  busy,
  onSubmit,
  onCancel,
}: {
  datasets: DatasetSummary[]
  busy: boolean
  onSubmit: (input: { model_name: string; export_id?: string; experiment?: string; metrics?: Record<string, number>; note?: string }) => void
  onCancel: () => void
}) {
  const [modelName, setModelName] = useState('')
  const [exportId, setExportId] = useState('')
  const [experiment, setExperiment] = useState('')
  const [accuracy, setAccuracy] = useState('')
  const [note, setNote] = useState('')
  const accuracyValue = accuracy.trim() === '' ? undefined : Number(accuracy)
  const accuracyBad = accuracyValue !== undefined && !(accuracyValue >= 0 && accuracyValue <= 1)
  const field = 'w-full rounded-lg border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-white'

  return (
    <form
      data-testid="model-register-form"
      className="space-y-2 rounded-lg border border-slate-600 bg-slate-900/50 p-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit({
          model_name: modelName.trim(),
          export_id: exportId || undefined,
          experiment: experiment.trim() || undefined,
          metrics: accuracyValue === undefined ? undefined : { accuracy: accuracyValue },
          note: note.trim() || undefined,
        })
      }}
    >
      <p className="text-slate-300">
        엔진 밖에서 학습해 ML 서빙(MLoop)에 올린 모델을 후보로 등록합니다. 모델 파일은 ML 서빙 쪽에 두고 여기서는 이름으로 가리킵니다. 등록만으로는
        판정이 바뀌지 않습니다.
      </p>
      <label className="block">
        <span className="text-xs text-slate-400">ML 서빙의 모델 이름 (필수)</span>
        <input aria-label="모델 이름" value={modelName} onChange={(e) => setModelName(e.target.value)} className={field} />
      </label>
      <label className="block">
        <span className="text-xs text-slate-400">학습 근거 데이터셋</span>
        <select aria-label="학습 근거 데이터셋" value={exportId} onChange={(e) => setExportId(e.target.value)} className={field}>
          <option value="">기록하지 않음</option>
          {datasets.map((d) => (
            <option key={d.export_id} value={d.export_id}>
              {d.export_id} ({d.total}장)
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="text-xs text-slate-400">실험 id (있으면)</span>
          <input aria-label="실험 id" value={experiment} onChange={(e) => setExperiment(e.target.value)} className={field} />
        </label>
        <label className="block">
          <span className="text-xs text-slate-400">정확도 (0 ~ 1, 있으면)</span>
          <input aria-label="정확도" inputMode="decimal" value={accuracy} onChange={(e) => setAccuracy(e.target.value)} className={field} />
        </label>
      </div>
      <label className="block">
        <span className="text-xs text-slate-400">메모</span>
        <input aria-label="메모" value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>
      {accuracyBad && <p className="text-xs text-red-300">정확도는 0 에서 1 사이 숫자입니다.</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy || modelName.trim() === '' || accuracyBad}
          className="rounded-lg bg-sky-500 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-50"
        >
          등록
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
          취소
        </button>
      </div>
    </form>
  )
}
