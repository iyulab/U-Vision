import { useState } from 'react'

import { useResource } from '../hooks/useResource'
import { useLocalToday } from '../hooks/useToday'

import { listAuditSample, listResults, putAudit, putLabel, resultImageUrl } from '../lib/api'
import { getDeviceId } from '../lib/deviceIdentity'
import { classNameOf, labelsOf, labelToneOf } from '../lib/labels'
import { localDayOf, utcDatesOfLocalDay } from '../lib/localDay'
import type { Scenario } from '../lib/types'
import { auditResultText } from './auditResultText'
import { DayNav } from './DayNav'

/** 날짜 폴더 하나의 감사 표본 가운데 그 현지 하루의 것 — 제출과 사진은 폴더로 찾으므로 함께 둔다. */
async function sampleOf(scenarioId: string, folder: string, day: string) {
  const ids = await listAuditSample(scenarioId, folder)
  if (ids.length === 0) return []
  const dayOf = new Map((await listResults(scenarioId, folder)).map((r) => [r.image_id, localDayOf(r.timestamp)]))
  return ids.filter((id) => dayOf.get(id) === day).map((imageId) => ({ folder, imageId }))
}

/**
 * 라벨 감사(C1) — 블라인드 재라벨 패스. 직전 라벨을 가린 채 표본 이미지를 다시 판정시켜
 * intra-annotator 일관성을 측정한다. 제출 후에만 직전 라벨/결과를 공개한다(블라인드 보장).
 */
export function LabelAudit({
  scenarios,
  initialScenarioId,
  onPick,
}: {
  scenarios: Scenario[]
  initialScenarioId: string | null
  /** 시나리오를 고른 뒤 — 다른 탭도 그 시나리오로 열리게. */
  onPick?: (scenarioId: string) => void
}) {
  const [scenarioId, setScenarioId] = useState(
    () => initialScenarioId ?? scenarios[0]?.scenario_id ?? '',
  )
  const scenario = scenarios.find((s) => s.scenario_id === scenarioId)
  const nameOf = classNameOf(scenario)
  const toneOf = labelToneOf(scenario)
  const today = useLocalToday()
  const [date, setDate] = useState(today)
  const sample = useResource(
    scenarioId && date ? `${scenarioId}|${date}` : null,
    async () => (await Promise.all(utcDatesOfLocalDay(date).map((folder) => sampleOf(scenarioId, folder, date)))).flat(),
    '감사 표본 로드 실패',
  )
  const queue = sample.data ?? []
  const [idx, setIdx] = useState(0)
  const [skipped, setSkipped] = useState(0)
  const [result, setResult] = useState<{ status: string; prior_label: string; answer: string; settled?: string } | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const error = submitError ?? sample.error
  const [busy, setBusy] = useState(false)

  // 시나리오 · 날짜를 바꾸면 새 표본의 처음부터 — 진행 위치와 직전 제출 결과는 이전 표본의 것이다.
  function changeView(next: { scenarioId?: string; date?: string }) {
    if (next.scenarioId !== undefined) {
      setScenarioId(next.scenarioId)
      onPick?.(next.scenarioId)
    }
    if (next.date !== undefined) setDate(next.date)
    setIdx(0)
    setSkipped(0)
    setResult(null)
    setSubmitError(null)
  }

  const current = queue[idx]

  async function submit(label: string) {
    if (!current || busy) return
    setBusy(true)
    setSubmitError(null)
    try {
      const out = await putAudit(scenarioId, current.folder, current.imageId, label, getDeviceId())
      setResult({ ...out, answer: label }) // 제출 후에야 직전 라벨/결과 공개(블라인드)
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : '감사 제출 실패')
    } finally {
      setBusy(false)
    }
  }

  /** 갈린 답을 그 자리에서 정한다 — 직전 라벨이 이미 공개된 뒤라 감사를 흐리지 않는다. */
  async function settle(label: string) {
    if (!current || !result || busy) return
    setBusy(true)
    setSubmitError(null)
    try {
      await putLabel(scenarioId, current.folder, current.imageId, label, getDeviceId(), 'results', result.prior_label)
      setResult({ ...result, settled: label })
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : '라벨 저장 실패')
    } finally {
      setBusy(false)
    }
  }

  function next() {
    setResult(null)
    setIdx((i) => i + 1)
  }

  // 사진으로 가를 수 없으면 답을 지어내지 않고 넘어간다 — 아무것도 저장하지 않으므로 다음에 이 표본을 열면 다시 나온다.
  function skip() {
    setSubmitError(null)
    setSkipped((n) => n + 1)
    setIdx((i) => i + 1)
  }

  if (scenarios.length === 0) return <p className="text-slate-400">시나리오가 없습니다.</p>

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <label className="space-y-1">
          <span className="block text-xs text-slate-400">시나리오</span>
          <select
            value={scenarioId}
            onChange={(e) => changeView({ scenarioId: e.target.value })}
            className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white"
          >
            {scenarios.map((s) => (
              <option key={s.scenario_id} value={s.scenario_id} className="bg-slate-800">
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <div className="space-y-1">
          <span className="block text-xs text-slate-400">날짜</span>
          <DayNav day={date} today={today} onChange={(day) => changeView({ date: day })} />
        </div>
      </div>

      {error && <div className="rounded-lg bg-red-600/90 px-4 py-2 text-sm">{error}</div>}

      {sample.loading ? (
        <p className="text-slate-400">불러오는 중…</p>
      ) : queue.length === 0 ? (
        <p className="text-slate-400">감사할 표본이 없습니다(라벨 부족 또는 전부 감사됨).</p>
      ) : idx >= queue.length ? (
        <p className="text-emerald-400">
          감사 완료 — {queue.length - skipped}건.
          {skipped > 0 && <span className="text-slate-400"> 건너뛴 {skipped}건은 저장하지 않았고 다음에 다시 나옵니다.</span>}
        </p>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-slate-400">
            {idx + 1} / {queue.length} · 직전 라벨을 보지 말고 다시 판정하세요(블라인드).
          </p>
          <img
            src={resultImageUrl(scenarioId, current.folder, current.imageId)}
            alt="감사 대상"
            className="max-h-96 w-full rounded-lg bg-black object-contain"
          />
          {result ? (
            <div className="space-y-2">
              <p className={auditResultText(result.status).ok ? 'text-emerald-400' : 'text-amber-400'}>
                {auditResultText(result.status).text} · 직전 라벨: {nameOf(result.prior_label)}
              </p>
              {result.settled !== undefined ? (
                <p className="text-sm text-emerald-400">«{nameOf(result.settled)}» 로 정했습니다.</p>
              ) : (
                result.status === 'conflicted' && (
                  <div className="space-y-2">
                    <p className="text-sm text-slate-300">
                      어느 쪽이 맞나요? 정할 때까지 이 사진은 학습에 쓰지 않습니다. 모르겠으면 «다음» 으로 넘어가고, 나중에 «결과 조회» 의 «라벨 갈림» 에서 정합니다.
                    </p>
                    <div className="flex flex-wrap gap-3">
                      {[result.prior_label, result.answer].map((l, i) => (
                        <button
                          key={l}
                          disabled={busy}
                          onClick={() => void settle(l)}
                          className="min-h-11 rounded-lg border border-slate-500 px-4 font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
                        >
                          {i === 0 ? '직전' : '방금'} 답 «{nameOf(l)}» 가 맞다
                        </button>
                      ))}
                    </div>
                  </div>
                )
              )}
              <button
                onClick={next}
                className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-white hover:bg-slate-600"
              >
                다음
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-3">
              {labelsOf(scenario).map((l) => (
                <button
                  key={l}
                  disabled={busy}
                  onClick={() => submit(l)}
                  className={`rounded-lg px-6 py-3 text-lg font-bold text-white disabled:opacity-50 ${
                    toneOf(l) === 'ok' ? 'bg-emerald-700 hover:bg-emerald-600' : 'bg-red-600 hover:bg-red-500'
                  }`}
                >
                  {nameOf(l)}
                </button>
              ))}
              <button
                disabled={busy}
                onClick={skip}
                className="rounded-lg bg-slate-700 px-4 py-3 text-sm font-medium text-slate-200 hover:bg-slate-600 disabled:opacity-50"
              >
                건너뛰기
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
