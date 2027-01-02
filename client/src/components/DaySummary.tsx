import { useState, type ReactNode } from 'react'

import { useResource } from '../hooks/useResource'
import { useLocalToday } from '../hooks/useToday'
import { getResultsSummary } from '../lib/api'
import { classNameOf } from '../lib/labels'
import { addDays, boundsOfLocalDay, shortDayText } from '../lib/localDay'
import { percent } from '../lib/resultSummary'
import { TREND_DAYS } from '../lib/trend'
import type { Scenario, ScenarioResultsSummary } from '../lib/types'
import { termOf } from '../lib/verification'
import { DayNav } from './DayNav'
import { HeldCaptures } from './HeldCaptures'
import { JudgeOutages } from './JudgeOutages'
import { JudgeTrouble } from './JudgeTrouble'
import { PeriodReport } from './PeriodReport'
import { TabletQueues } from './TabletQueues'
import { TrendView } from './TrendView'

/** 두 날을 견주려면 양쪽 모두 판정이 이만큼은 있어야 한다 — 몇 건의 비율은 한 건에 크게 흔들린다. */
const MIN_COMPARED = 20
/** 견줄 날을 찾아 거슬러 가는 날수 — 주말과 짧은 휴일을 건너뛸 만큼. */
const LOOK_BACK = 7

/** 견줄 날의 집계 — 그 시나리오가 마지막으로 검사한 날. */
interface Earlier {
  day: string
  sum: ScenarioResultsSummary
}

const decidedOf = (s: ScenarioResultsSummary) => s.total - s.abstained - s.unjudged
const rateOf = (s: ScenarioResultsSummary) => (decidedOf(s) === 0 ? null : s.ng / decidedOf(s))

/**
 * 하루 요약 — 시나리오를 가로질러 «그날 몇 건을 검사했고 불량이 얼마였나» 를 한 번에 본다. 서버가 시나리오마다 센 것을 받고
 * (`GET /results/summary`), 마지막으로 검사한 날과 견준다(쉬는 날은 건너뛴다). 카드의 시간 막대를 누르면 그 시간의 이력으로 간다.
 */
export function DaySummary({
  scenarios,
  startDay = null,
  onOpen,
  judgeStatus,
}: {
  scenarios: Scenario[]
  /** 이력을 보고 돌아온 때 — 보던 날에서 다시 시작한다. */
  startDay?: string | null
  /** `review` 면 사람 확인을 기다리는 것만, `only` 면 그 기록들만 연다. */
  onOpen: (scenarioId: string, day: string, hour: number | null, review?: boolean, only?: string[]) => void
  /** 판정원 상태를 보는 자리 — 판정하지 못한 캡처가 기다릴 때 그 옆에 그린다(다른 탭을 뒤지지 않게). */
  judgeStatus?: ReactNode
}) {
  const today = useLocalToday()
  const [picked, setPicked] = useState<string | null>(startDay)
  const day = picked ?? today
  const [view, setView] = useState<'day' | 'trend' | 'period'>('day')
  const trend = view === 'trend'
  const [judged, setJudged] = useState(0)
  const res = useResource(
    day,
    async () => {
      const read = (d: string) => {
        const { from, to } = boundsOfLocalDay(d)
        return getResultsSummary(from, to)
      }
      const [now, yesterday] = await Promise.all([read(day), read(addDays(day, -1))])
      const before = new Map<string, Earlier>()
      const wanted = now.scenarios.filter((s) => s.total > 0).map((s) => s.scenario_id)
      for (let back = 1, sums = yesterday; ; sums = await read(addDays(day, -back))) {
        for (const sum of sums.scenarios)
          if (sum.total > 0 && !before.has(sum.scenario_id)) before.set(sum.scenario_id, { day: addDays(day, -back), sum })
        if (++back > LOOK_BACK || wanted.every((id) => before.has(id))) break
      }
      return { now: now.scenarios, before }
    },
    '하루 요약을 읽지 못했습니다',
  )
  const byId = new Map(scenarios.map((s) => [s.scenario_id, s]))
  const nameOf = (id: string) => byId.get(id)?.name ?? id
  const active = (res.data?.now ?? []).filter((s) => s.total > 0).sort((a, b) => b.total - a.total)
  const idle = (res.data?.now ?? []).filter((s) => s.total === 0)

  return (
    <div className="max-w-4xl space-y-4">
      <div role="group" aria-label="보는 길이" className="flex gap-2">
        {(['day', 'trend', 'period'] as const).map((v) => (
          <button
            key={v}
            aria-pressed={view === v}
            onClick={() => setView(v)}
            className={`min-h-11 rounded-lg px-4 text-sm font-medium ${view === v ? 'bg-slate-200 text-slate-900' : 'bg-slate-700 text-slate-200 hover:bg-slate-600'}`}
          >
            {v === 'day' ? '하루' : v === 'trend' ? `이날까지 ${TREND_DAYS}일` : '기간 보고'}
          </button>
        ))}
      </div>
      {view !== 'period' && <DayNav day={day} today={today} onChange={(d) => setPicked(d === today ? null : d)} />}
      {day === today && <JudgeTrouble />}
      <HeldCaptures scenarios={scenarios} onJudged={() => {
          setJudged((n) => n + 1)
          void res.reload()
        }} onLook={(id, on, ids) => onOpen(id, on, null, false, ids)} status={judgeStatus} />
      {day === today && <TabletQueues />}
      {view === 'day' && <JudgeOutages day={day} judged={judged} />}
      {view === 'period' ? (
        <PeriodReport scenarios={scenarios} last={day} today={today} />
      ) : trend ? (
        <TrendView
          key={day}
          scenarios={scenarios}
          last={day}
          onPick={(d) => {
            setPicked(d === today ? null : d)
            setView('day')
          }}
        />
      ) : res.loading ? (
        <p className="text-slate-400">불러오는 중…</p>
      ) : res.error !== null ? (
        <div className="space-y-3 text-slate-300" data-testid="summary-unread">
          <p>요약을 읽지 못했습니다. 검사 기록은 서버에 그대로 있습니다 — 연결을 확인하고 다시 읽으세요.</p>
          <button onClick={() => void res.reload()} className="min-h-11 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-600">
            다시 읽기
          </button>
        </div>
      ) : (
        <>
          {active.length === 0 && <p className="text-slate-400">이날에는 검사 기록이 없습니다.</p>}
          {active.map((s) => (
            <Card
              key={s.scenario_id}
              name={nameOf(s.scenario_id)}
              scenario={byId.get(s.scenario_id)}
              now={s}
              before={res.data?.before.get(s.scenario_id)}
              yesterday={addDays(day, -1)}
              onOpen={(hour) => onOpen(s.scenario_id, day, hour)}
              onOpenPending={() => onOpen(s.scenario_id, day, null, true)}
            />
          ))}
          {active.length > 0 && idle.length > 0 && (
            <p className="text-sm text-slate-400">이날 검사가 없는 시나리오: {idle.map((s) => nameOf(s.scenario_id)).join(' · ')}</p>
          )}
        </>
      )}
    </div>
  )
}

function Card({
  name,
  scenario,
  now,
  before,
  yesterday,
  onOpen,
  onOpenPending,
}: {
  name: string
  scenario: Scenario | undefined
  now: ScenarioResultsSummary
  before: Earlier | undefined
  yesterday: string
  onOpen: (hour: number | null) => void
  onOpenPending: () => void
}) {
  const classification = scenario?.type === 'classification'
  // 다중 분류의 NG 는 «꼭 잡을 값» 보기라, 그런 클래스가 없으면 늘 0 이다 — 비율을 말하지 않고 클래스 분포만 보인다.
  const showNg = !classification || (scenario?.classes?.some((c) => c.must_catch === true) ?? false)
  const badTerm = classification ? '꼭 잡을 값' : termOf('NG', scenario?.type)
  const classNames = classNameOf(scenario)
  const kinds = now.classes
    .map((c) => ({ name: classNames(c.class), count: classification ? c.total : c.ng }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count)
  return (
    <section aria-label={name} className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800/50 p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="min-w-0 break-words font-semibold text-white">{name}</h2>
        <button onClick={() => onOpen(null)} className="min-h-11 shrink-0 px-2 text-sm text-slate-200 underline">
          이력 보기
        </button>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm text-slate-300">
        <span>
          <b className="text-xl text-white">{now.total}</b>건 검사
        </span>
        {showNg && (
          <span data-testid="rate">
            {badTerm} <b className="text-xl text-white">{rateOf(now) === null ? '—' : percent(rateOf(now)!)}</b> ({now.ng}건) <Change now={now} before={before} yesterday={yesterday} />
          </span>
        )}
        {now.abstained > 0 && (
          <span className="text-amber-300">
            판단 보류 <b>{now.abstained}</b>
          </span>
        )}
        {now.unjudged > 0 && (
          <span className="text-amber-300" data-testid="unjudged">
            판정 못함 <b>{now.unjudged}</b>
          </span>
        )}
        {now.corrected > 0 && (
          <span data-testid="corrected">
            사람이 고침 <b>{now.corrected}</b>
            {showNg && (now.corrected_to_ng > 0 || now.corrected_to_ok > 0) && (
              <>
                {' '}
                ({[now.corrected_to_ng > 0 && `놓친 것 ${now.corrected_to_ng}`, now.corrected_to_ok > 0 && `잘못 잡은 것 ${now.corrected_to_ok}`]
                  .filter(Boolean)
                  .join(' · ')})
              </>
            )}
          </span>
        )}
        {now.pending > 0 && (
          <button onClick={onOpenPending} className="min-h-11 text-amber-300 underline">
            사람 확인을 기다림 <b>{now.pending}</b>
          </button>
        )}
      </div>
      <Hours hours={now.hours} badTerm={showNg ? badTerm : null} onOpen={onOpen} />
      {kinds.length > 0 && (
        <p className="text-sm text-slate-300">
          <span className="text-slate-400">{classification ? '클래스' : '많은 불량'}</span>{' '}
          {kinds
            .slice(0, classification ? 8 : 3)
            .map((k) => `${k.name} ${k.count}`)
            .join(' · ')}
        </p>
      )}
      {/* 비어 있는 까닭과 채우는 길을 말하지 않으면, 어떤 불량이 많은지 사진을 하나씩 열어 센다. */}
      {kinds.length === 0 && now.ng > 0 && (scenario?.type ?? 'inspection') === 'inspection' && (
        <p data-testid="no-kinds" className="text-sm text-slate-400">
          어떤 불량이 많은지는 셀 수 없습니다 — 시나리오에서 불량 유형을 나누면 그 뒤의 검사부터 여기에 유형마다 보입니다.
        </p>
      )}
    </section>
  )
}

function Change({ now, before, yesterday }: { now: ScenarioResultsSummary; before: Earlier | undefined; yesterday: string }) {
  const rate = rateOf(now)
  if (rate === null) return null
  if (before === undefined) return <span className="text-slate-400">지난 {LOOK_BACK}일에 견줄 검사가 없음</span>
  const name = before.day === yesterday ? '전날' : shortDayText(before.day)
  if (decidedOf(now) < MIN_COMPARED) return <span className="text-slate-400">아직 {MIN_COMPARED}건이 안 돼 견주지 않음</span>
  if (decidedOf(before.sum) < MIN_COMPARED) return <span className="text-slate-400">{name} 표본이 적어 견주지 않음</span>
  const points = Math.round((rate - rateOf(before.sum)!) * 1000) / 10
  if (points === 0) return <span className="text-slate-400">{name}과 비율이 같음</span>
  // 놓친 불량이 나왔거나 사람이 아직 정하지 않은 것이 있으면 준 것을 좋은 소식(초록)으로 말하지 않는다 — 비율은 자동 판정의 것이다.
  const settled = now.pending === 0 && now.corrected_to_ng === 0
  return (
    <span className={points > 0 ? 'text-red-300' : settled ? 'text-emerald-300' : 'text-slate-300'}>
      {name}보다 {points > 0 ? '+' : '−'}
      {Math.abs(points)}%p
    </span>
  )
}

function Hours({
  hours,
  badTerm,
  onOpen,
}: {
  hours: ScenarioResultsSummary['hours']
  badTerm: string | null
  onOpen: (hour: number) => void
}) {
  const slots = Array.from({ length: 24 }, () => ({ total: 0, ng: 0 }))
  for (const h of hours) {
    const slot = slots[new Date(h.start).getHours()]
    slot.total += h.total
    slot.ng += h.ng
  }
  const top = Math.max(...slots.map((s) => s.total), 1)
  return (
    <div>
      <div className="grid h-16 grid-cols-[repeat(24,minmax(0,1fr))] items-end gap-0.5">
        {slots.map((s, hour) => (
          <button
            key={hour}
            disabled={s.total === 0}
            onClick={() => onOpen(hour)}
            aria-label={`${hour}시 ${s.total}건${badTerm === null ? '' : ` · ${badTerm} ${s.ng}건`}`}
            title={`${hour}시 ${s.total}건${badTerm === null ? '' : ` · ${badTerm} ${s.ng}건`}`}
            className="flex h-full flex-col justify-end"
          >
            <span className="relative block w-full overflow-hidden rounded-t bg-slate-500" style={{ height: `${(s.total / top) * 100}%` }}>
              {badTerm !== null && s.total > 0 && (
                <span className="absolute inset-x-0 bottom-0 bg-red-500" style={{ height: `${(s.ng / s.total) * 100}%` }} />
              )}
            </span>
          </button>
        ))}
      </div>
      <div aria-hidden className="mt-1 flex justify-between text-xs text-slate-400">
        {['0시', '6시', '12시', '18시', '24시'].map((t) => (
          <span key={t}>{t}</span>
        ))}
      </div>
    </div>
  )
}
