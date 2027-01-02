import { useState } from 'react'

import { useDailySummaries } from '../hooks/useDailySummaries'
import { csvFileName, downloadCsv, resultsToCsv } from '../lib/csvExport'
import { classNameOf, labelMapOf } from '../lib/labels'
import { addDays, shortDayText, utcDatesOfLocalDay } from '../lib/localDay'
import { daysBetween, LONGEST_PERIOD, periodToCsv, sumPeriod, type PeriodSum } from '../lib/period'
import { loadLabels, loadResults, loadSources } from '../lib/resultsOfDay'
import { percent } from '../lib/resultSummary'
import type { JudgeSources, Scenario, StoredLabel, StoredResult } from '../lib/types'
import { termOf } from '../lib/verification'

const button = 'min-h-11 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-600 disabled:opacity-40'
const dateInput = 'min-h-11 rounded-lg border border-slate-600 bg-slate-900 px-2 text-sm text-white [color-scheme:dark]'

/**
 * 기간 보고 — 시작일과 끝일을 정해 시나리오마다 합계 · 사람이 고친 비율을 보고, 날마다의 합계나 기록 전부를 CSV 로 받는다.
 * 날을 고르는 동안 읽지 않고 «뽑기» 를 눌렀을 때 읽는다 — 긴 기간은 기록을 모두 읽는 일이다.
 */
export function PeriodReport({ scenarios, last, today }: { scenarios: Scenario[]; last: string; today: string }) {
  const [from, setFrom] = useState(addDays(last, -6))
  const [to, setTo] = useState(last)
  const [asked, setAsked] = useState<{ from: string; to: string } | null>(null)
  const wrong =
    from === '' || to === ''
      ? '시작일과 끝일을 모두 고르세요.'
      : from > to
        ? '시작일이 끝일보다 늦습니다.'
        : to > today
          ? '끝일은 오늘까지 고를 수 있습니다.'
          : daysBetween(from, to) > LONGEST_PERIOD
            ? `한 번에 ${LONGEST_PERIOD}일까지 뽑을 수 있습니다. 지금은 ${daysBetween(from, to)}일입니다.`
            : null
  return (
    <>
      <div className="flex flex-wrap items-end gap-3 text-sm text-slate-300">
        <label className="flex flex-col gap-1">
          시작일
          <input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} className={dateInput} />
        </label>
        <label className="flex flex-col gap-1">
          끝일
          <input type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} className={dateInput} />
        </label>
        <button disabled={wrong !== null} onClick={() => setAsked({ from, to })} className={button}>
          뽑기
        </button>
        {wrong !== null && <p role="alert" className="text-amber-300">{wrong}</p>}
      </div>
      {asked !== null && <Report key={`${asked.from}_${asked.to}`} scenarios={scenarios} from={asked.from} to={asked.to} />}
    </>
  )
}

function Report({ scenarios, from, to }: { scenarios: Scenario[]; from: string; to: string }) {
  const count = daysBetween(from, to)
  const { pages, failed, retry } = useDailySummaries(to, count)
  const done = pages.length === count
  const nameOf = (id: string) => scenarios.find((s) => s.scenario_id === id)?.name ?? id
  const sums = sumPeriod(pages)
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold text-white">
          {shortDayText(from)} ~ {shortDayText(to)} · {count}일
        </h2>
        {done && sums.length > 0 && (
          <button onClick={() => downloadCsv(csvFileName('summary', `${from}_${to}`), periodToCsv(pages, to, nameOf))} className={button}>
            날마다 합계 CSV
          </button>
        )}
      </div>
      {failed ? (
        <div className="space-y-3 text-slate-300">
          <p>{shortDayText(addDays(to, -pages.length))}의 기록을 읽지 못했습니다. 검사 기록은 서버에 그대로 있습니다 — 연결을 확인하고 다시 읽으세요.</p>
          <button onClick={retry} className={button}>
            다시 읽기
          </button>
        </div>
      ) : !done ? (
        <p role="status" className="text-slate-400">
          읽는 중… {pages.length} / {count}일
        </p>
      ) : (
        sums.length === 0 && <p className="text-slate-400">이 기간에는 검사 기록이 없습니다.</p>
      )}
      {/* 다 읽기 전의 합계는 기간의 합계가 아니다 — 보고에 옮겨 적히지 않게 그리지 않는다. */}
      {done && sums.map((s) => <Sum key={s.scenario_id} sum={s} scenario={scenarios.find((x) => x.scenario_id === s.scenario_id)} from={from} to={to} />)}
    </div>
  )
}

function Sum({ sum, scenario, from, to }: { sum: PeriodSum; scenario: Scenario | undefined; from: string; to: string }) {
  const classification = scenario?.type === 'classification'
  const showNg = !classification || (scenario?.classes?.some((c) => c.must_catch === true) ?? false)
  const badTerm = classification ? '꼭 잡을 값' : termOf('NG', scenario?.type)
  const decided = sum.ok + sum.ng
  const nameOfClass = classNameOf(scenario)
  const kinds = sum.classes
    .map((c) => ({ name: nameOfClass(c.class), count: classification ? c.total : c.ng }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count)
  const name = scenario?.name ?? sum.scenario_id
  const rows: [string, string][] = [
    ['검사', `${sum.total.toLocaleString()}건`],
    ...(showNg ? [[badTerm, `${sum.ng.toLocaleString()}건 · 판정이 난 ${decided.toLocaleString()}건의 ${decided === 0 ? '—' : percent(sum.ng / decided)}`] as [string, string]] : []),
    ...(sum.abstained > 0 ? [['판단 보류', `${sum.abstained.toLocaleString()}건`] as [string, string]] : []),
    ...(sum.unjudged > 0 ? [['판정 못함', `${sum.unjudged.toLocaleString()}건`] as [string, string]] : []),
    ['사람이 확인', `${sum.labeled.toLocaleString()}건 · 판정이 난 것의 ${decided === 0 ? '—' : percent(sum.labeled / decided)}`],
    ['사람이 고침', sum.labeled === 0 ? '— (확인한 것이 없음)' : `${sum.corrected.toLocaleString()}건 · 확인한 것의 ${percent(sum.corrected / sum.labeled)}`],
    ...(showNg && sum.corrected > 0
      ? [['고친 방향', `놓친 것 ${sum.corrected_to_ng.toLocaleString()}건 · 잘못 잡은 것 ${sum.corrected_to_ok.toLocaleString()}건`] as [string, string]]
      : []),
    ...(sum.pending > 0 ? [['사람 확인을 기다림', `${sum.pending.toLocaleString()}건`] as [string, string]] : []),
    ...(kinds.length > 0 ? [[classification ? '클래스' : '불량 유형', kinds.map((k) => `${k.name} ${k.count.toLocaleString()}`).join(' · ')] as [string, string]] : []),
  ]
  return (
    <section aria-label={name} className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/50 p-4">
      <h3 className="break-words font-semibold text-white">{name}</h3>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm">
        {rows.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-slate-400">{term}</dt>
            <dd className="break-words text-slate-100">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-slate-400">
        {showNg && `${badTerm} 수는 그때의 자동 판정 그대로이고, 사람이 고친 것은 따로 셉니다. `}사람이 확인하지 않은 것의 맞고 틀림은 이 비율에 들지 않습니다.
      </p>
      <RecordsCsv sum={sum} scenario={scenario} from={from} to={to} />
    </section>
  )
}

/** 그 시나리오의 기간 안 기록을 한 파일로 — 하루씩 읽어 모은다. 하루라도 읽지 못하면 파일을 만들지 않는다. */
function RecordsCsv({ sum, scenario, from, to }: { sum: PeriodSum; scenario: Scenario | undefined; from: string; to: string }) {
  const [state, setState] = useState<{ read: number } | 'failed' | null>(null)
  const count = daysBetween(from, to)
  const save = async () => {
    try {
      const results: StoredResult[] = []
      const labels = new Map<string, StoredLabel>()
      const sources = new Map<string, JudgeSources>()
      for (let back = 0; back < count; back++) {
        setState({ read: back })
        const day = addDays(to, -back)
        const folders = utcDatesOfLocalDay(day)
        const [found, said, judged] = await Promise.all([
          loadResults(sum.scenario_id, folders, day),
          loadLabels(sum.scenario_id, folders),
          loadSources(sum.scenario_id, folders),
        ])
        results.push(...found.results)
        for (const [id, label] of labelMapOf(said)) labels.set(id, label)
        for (const s of judged) sources.set(s.image_id, s)
      }
      downloadCsv(csvFileName(sum.scenario_id, `${from}_${to}`), resultsToCsv(results, labels, scenario, sources))
      setState(null)
    } catch {
      setState('failed')
    }
  }
  const reading = state !== null && state !== 'failed'
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button disabled={reading} onClick={() => void save()} className={button}>
        {reading ? `모으는 중… ${state.read} / ${count}일` : `기록 CSV (${sum.total.toLocaleString()}건)`}
      </button>
      {state === 'failed' && (
        <p role="alert" className="text-sm text-amber-300">
          기록을 다 읽지 못해 파일을 만들지 않았습니다. 연결을 확인하고 다시 누르세요.
        </p>
      )}
    </div>
  )
}
