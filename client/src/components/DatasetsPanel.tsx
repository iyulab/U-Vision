import { Fragment, useState } from 'react'

import type { RunWithPin } from '../hooks/usePin'
import type { Resource } from '../hooks/useResource'
import { deleteDataset, downloadDataset, exportDataset } from '../lib/api'
import { formatBytes } from '../lib/dataVolume'
import { bulkDeleteText, deleteBlockedReason, selectionPreview, unusedDatasets, usedByText } from '../lib/datasets'
import { shortTime } from '../lib/judges'
import type { DatasetSummaryList, TrainingReadiness } from '../lib/types'
import { StaleNote } from './StaleNote'

/** 이보다 많으면 목록을 접는다(시안 ⑧ 대량) — 최신이 위라 접힌 것은 오래된 것이다. */
const FOLDED = 5

/**
 * 학습 데이터셋(시안 ③) — 확정 라벨에서 뽑은 학습 입력의 사본을 목록으로 본다. 만들기 전에 무엇이 들고 왜 빠지는지 보이고(학습 준비의
 * `selection` — 만든 뒤 manifest 에 남는 것과 같은 값), 서빙 · 되돌리기 대상 · 후보 판의 학습 근거는 지우지 못하게 이유와 함께 막는다.
 * «받기» 는 폴더 그대로의 zip — 엔진 밖에서 학습하는 설치가 쓰는 입력이다.
 */
export function DatasetsPanel({
  scenarioId,
  list,
  readiness,
  nameOf,
  runWithPin,
  onChanged,
}: {
  scenarioId: string
  /** 데이터셋 목록 — 모델 판 칸과 함께 쓰므로 탭이 읽어 넘긴다(판을 등록하면 «쓰인 모델» 이 바뀐다). */
  list: Resource<DatasetSummaryList>
  /** 만들기 전 미리보기의 근거 — 없으면 미리보기 없이 만든다. */
  readiness: TrainingReadiness | null
  nameOf: (id: string) => string
  runWithPin?: RunWithPin
  /** 만들기 · 지우기 뒤 — 목록 · 학습 준비를 다시 읽게 한다. */
  onChanged?: () => void
}) {
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  // «쓰이지 않는 것만» 보기와 그 일괄 지우기 확인 상자.
  const [unusedOnly, setUnusedOnly] = useState(false)
  const [bulkDeleting, setBulkDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function guarded(action: (pin: string) => Promise<void>, changes: boolean): Promise<boolean> {
    if (!runWithPin) return false
    setBusy(true)
    setActionError(null)
    setNotice(null)
    try {
      const result = await runWithPin(action)
      if (result === 'unauthorized') setActionError('PIN 이 올바르지 않습니다.')
      if (result === 'ok' && changes) onChanged?.()
      return result === 'ok'
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '요청 실패')
      return false
    } finally {
      setBusy(false)
    }
  }

  // 다시 읽기가 실패하면 마지막으로 읽은 목록을 흐리게 — 그 위에서는 지우지 않는다(이미 다른 판의 근거가 됐을 수 있다).
  const stale = list.stale
  const frozen = busy || stale !== null
  const all = (list.data ?? stale?.data)?.datasets ?? null
  const unused = all ? unusedDatasets(all) : []
  const datasets = all && unusedOnly ? unused : all
  const shown = datasets && !showAll ? datasets.slice(0, FOLDED) : datasets
  const preview = readiness ? selectionPreview(readiness, nameOf) : null

  return (
    <section aria-label="학습 데이터셋" className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">학습 데이터셋</h2>
          <p className="text-xs text-slate-400">확정 라벨에서 뽑은 학습 입력의 사본입니다. 사진은 복사본이라 지워도 원본 판정 기록은 그대로입니다.</p>
        </div>
        {runWithPin && (
          <button
            type="button"
            disabled={frozen || creating}
            onClick={() => setCreating(true)}
            className="rounded-lg bg-sky-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
          >
            데이터셋 만들기
          </button>
        )}
      </div>

      {/* 라벨 수와 데이터셋 장수가 왜 다른지 — 만들기 상자를 열지 않아도 보인다. */}
      {!creating && preview?.excluded && (
        <p data-testid="dataset-excluded" className="text-xs text-slate-400">
          사람 라벨이 있어도 다음 학습에 들지 않는 사진 — {preview.excluded}
        </p>
      )}

      {creating && runWithPin && (
        <div data-testid="dataset-create-box" className="space-y-2 rounded-lg border border-sky-500/60 bg-sky-950/40 p-3 text-sm">
          {preview ? (
            <>
              <p className="text-sky-100">{preview.included}</p>
              {preview.excluded && <p className="text-slate-300">{preview.excluded}</p>}
              {preview.waiting && <p className="text-amber-200">{preview.waiting}</p>}
              {preview.hardNegatives && <p className="text-slate-300">{preview.hardNegatives}</p>}
              {preview.empty && <p className="text-amber-300">선정된 사진이 없습니다 — 확정 라벨이 쌓인 뒤에 만드세요.</p>}
            </>
          ) : (
            <p className="text-slate-300">선정 미리보기를 읽지 못했습니다 — 만들면 결과가 목록에 보입니다.</p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={frozen || preview?.empty === true}
              onClick={() =>
                void guarded(async (pin) => {
                  const m = await exportDataset(scenarioId, pin)
                  setCreating(false)
                  setNotice(`데이터셋 ${m.export_id} 를 만들었습니다 — ${m.total}장.`)
                }, true)
              }
              className="rounded-lg bg-sky-500 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-50"
            >
              만든다
            </button>
            <button type="button" onClick={() => setCreating(false)} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
              취소
            </button>
          </div>
        </div>
      )}

      {notice && <p className="text-sm text-emerald-300">{notice}</p>}
      {actionError && <p className="text-sm text-red-300">{actionError}</p>}

      {runWithPin && all !== null && unused.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-1 text-slate-300">
            <input type="checkbox" checked={unusedOnly} onChange={(e) => setUnusedOnly(e.target.checked)} />
            쓰이지 않는 것만
          </label>
          {unusedOnly && (
            <button
              type="button"
              disabled={frozen}
              onClick={() => setBulkDeleting(true)}
              className="rounded-lg border border-red-400 px-2 py-1 text-xs font-semibold text-red-300 disabled:opacity-40"
            >
              쓰이지 않는 {unused.length}개 지우기
            </button>
          )}
        </div>
      )}

      {bulkDeleting && runWithPin && (
        <div data-testid="dataset-bulk-delete-box" className="space-y-2 rounded-lg border border-red-500/60 bg-red-950/40 p-3 text-sm">
          <p className="text-red-200">{bulkDeleteText(unused)}</p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={frozen}
              onClick={() => {
                const targets = unused.map((d) => d.export_id)
                setBulkDeleting(false)
                void guarded(async (pin) => {
                  // 한 건씩 — 중간에 실패하면 몇 개를 지운 뒤 멈췄는지 말한다(지운 것은 되돌릴 수 없다).
                  let done = 0
                  for (const id of targets) {
                    try {
                      await deleteDataset(scenarioId, id, pin)
                    } catch (e) {
                      onChanged?.()
                      throw new Error(`${done}개를 지운 뒤 ${id} 에서 멈췄습니다 — ${e instanceof Error ? e.message : '요청 실패'}`, { cause: e })
                    }
                    done++
                  }
                  setUnusedOnly(false)
                  setNotice(`쓰이지 않는 데이터셋 ${done}개를 지웠습니다.`)
                }, true)
              }}
              className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50"
            >
              {unused.length}개 지우기
            </button>
            <button type="button" onClick={() => setBulkDeleting(false)} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
              취소
            </button>
          </div>
        </div>
      )}

      {list.error && stale && <StaleNote error={list.error} at={stale.at} onRetry={() => void list.reload()} />}

      {list.error && !stale ? (
        <div className="flex items-center gap-3 text-sm text-red-300">
          {list.error}
          <button type="button" onClick={() => void list.reload()} className="rounded-lg bg-slate-700 px-3 py-1 text-slate-200">
            다시 읽기
          </button>
        </div>
      ) : datasets === null ? (
        <p className="text-sm text-slate-400">불러오는 중…</p>
      ) : datasets.length === 0 ? (
        <p className="text-sm text-slate-400">아직 데이터셋이 없습니다 — 학습을 시작하거나 «데이터셋 만들기» 로 만듭니다.</p>
      ) : (
        <div className={`overflow-x-auto ${stale ? 'opacity-50' : ''}`}>
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="text-xs text-slate-400">
              <tr>
                <th className="py-1 pr-3 font-normal">id</th>
                <th className="whitespace-nowrap py-1 pr-3 font-normal">만든 때</th>
                <th className="py-1 pr-3 font-normal">장수</th>
                <th className="py-1 pr-3 font-normal">쓰인 모델</th>
                <th className="whitespace-nowrap py-1 pr-3 font-normal">크기</th>
                <th className="py-1 font-normal" />
              </tr>
            </thead>
            <tbody>
              {shown!.map((d) => {
                const blocked = deleteBlockedReason(d)
                // 경고 · 지울 수 없는 이유는 긴 문장이라 행 아래 한 줄로 — 칸 사이에 끼우면 짧은 칸(크기 · 때)이 한 글자씩 접힌다.
                const notes = [
                  ...d.warnings.map((w) => ({ tone: 'text-amber-300', text: w })),
                  ...(blocked ? [{ tone: 'text-slate-400', text: blocked }] : []),
                ]
                return (
                  <Fragment key={d.export_id}>
                    <tr data-testid={`dataset-${d.export_id}`} className="border-t border-slate-700 align-top">
                      <td className="py-2 pr-3 font-mono text-xs">{d.export_id}</td>
                      <td className="whitespace-nowrap py-2 pr-3">{shortTime(d.created_at)}</td>
                      <td className="py-2 pr-3">{d.total}</td>
                      <td className="py-2 pr-3">{usedByText(d)}</td>
                      <td className="whitespace-nowrap py-2 pr-3">{d.size_bytes === undefined ? '—' : formatBytes(d.size_bytes)}</td>
                      <td className="py-2">
                        {runWithPin && (
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={frozen}
                              onClick={() =>
                                void guarded(async (pin) => {
                                  const { blob, fileName } = await downloadDataset(scenarioId, d.export_id, pin)
                                  saveBlob(blob, fileName)
                                }, false)
                              }
                              className="rounded-lg bg-slate-700 px-2 py-1 text-xs font-semibold text-slate-200 disabled:opacity-50"
                            >
                              받기
                            </button>
                            <button
                              type="button"
                              disabled={frozen || blocked !== null}
                              title={blocked ?? undefined}
                              onClick={() => setDeleting(d.export_id)}
                              className="rounded-lg border border-red-400 px-2 py-1 text-xs font-semibold text-red-300 disabled:opacity-40"
                            >
                              지우기
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                    {notes.length > 0 && (
                      <tr data-testid={`dataset-${d.export_id}-notes`}>
                        <td colSpan={6} className="pb-2 text-xs">
                          {notes.map((n) => (
                            <span key={n.text} className={`block ${n.tone}`}>
                              {n.text}
                            </span>
                          ))}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          {datasets.length > FOLDED && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 text-xs text-sky-300 underline">
              {showAll ? '접기' : `오래된 ${datasets.length - FOLDED}개 더 보기`}
            </button>
          )}
        </div>
      )}

      {deleting && runWithPin && (
        <div data-testid="dataset-delete-box" className="space-y-2 rounded-lg border border-red-500/60 bg-red-950/40 p-3 text-sm">
          <p className="text-red-200">
            데이터셋 {deleting} 를 지울까요? 학습 입력의 사본만 지워지고 판정 기록 · 라벨은 그대로입니다. 지운 뒤에는 이 데이터셋으로 배운 지난 판을 같은
            입력으로 다시 학습할 수 없습니다.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={frozen}
              onClick={() => {
                const target = deleting
                setDeleting(null)
                void guarded((pin) => deleteDataset(scenarioId, target, pin), true)
              }}
              className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50"
            >
              지우기
            </button>
            <button type="button" onClick={() => setDeleting(null)} className="rounded-lg bg-slate-700 px-3 py-1.5 font-semibold text-slate-200">
              취소
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

/** 받은 zip 을 브라우저의 저장으로 넘긴다. */
function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
