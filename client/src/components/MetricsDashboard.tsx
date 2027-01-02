import { useState } from 'react'

import { useResource } from '../hooks/useResource'
import { useLocalToday } from '../hooks/useToday'

import { getAmbiguity, getFlywheel, getMemory, getMetrics, getSolverTrust, listMetricsDates } from '../lib/api'
import { classNameOf } from '../lib/labels'
import { utcDatesOfLocalDay, utcOffsetOf } from '../lib/localDay'
import { canApplyRecommendation, formatDistance, hasMiss, MEMORY_WINDOWS, memoryStatusLine, neighborCurveView, recommendationView } from '../lib/memory'
import { auditAgreementLine, datasetNotice, emptyMetricsNotice, falseAlarmLead, formatPercent, fraction, hasNoMetricData, hasVlmMlMetrics, recallLead } from '../lib/metrics'
import { hasClosedQuestions } from '../lib/ambiguity'
import { hasPlants } from '../lib/solverTrust'
import type { MemoryReport, MetricsSummary, Scenario } from '../lib/types'
import { AmbiguityPanel } from './AmbiguityPanel'
import { ClassificationPanel } from './ClassificationPanel'
import { CountingPanel } from './CountingPanel'
import { DayNav } from './DayNav'
import { FlywheelPanel } from './FlywheelPanel'
import { SolverTrustPanel } from './SolverTrustPanel'

/**
 * 메트릭 대시보드(신뢰성 플라이휠 B3 소비) — 시나리오·날짜의 2중체크 관측 신호를 본다(무인증 읽기).
 * agreement·검토·ML degrade 율 + **VLM↔ML NG recall 비교**(전용 ML 이 VLM 보다 NG 를 잘 잡는지 운영
 * 데이터로 확인 — ML 권한 단계를 올릴 근거). 하루는 이 기기의 자정 ~ 자정이다(서버의 날짜 폴더는 UTC).
 */
/** 기억 문턱 적용 결과 — 관리 PIN 흐름(`usePin`)의 결과와 같다. */
export type ApplyDistanceResult = 'ok' | 'cancelled' | 'unauthorized'

export function MetricsDashboard({
  scenarios,
  initialScenarioId,
  onApplyMemoryDistance,
  onPick,
}: {
  scenarios: Scenario[]
  initialScenarioId: string | null
  /** 추천 문턱을 시나리오에 적용한다(관리 PIN 필요). 없으면 추천만 보이고 적용 단추는 없다. */
  onApplyMemoryDistance?: (scenario: Scenario, distance: number) => Promise<ApplyDistanceResult>
  /** 시나리오를 고른 뒤 — 다른 탭도 그 시나리오로 열리게. */
  onPick?: (scenarioId: string) => void
}) {
  const [scenarioId, setScenarioId] = useState(
    () => initialScenarioId ?? scenarios[0]?.scenario_id ?? '',
  )
  // 처음 여는 날은 오늘, 오늘 걸친 폴더에 메트릭이 없으면 메트릭이 있는 가장 늦은 날이다(검사 결과 날짜가 아니다 — 하루 종일
  // 검출기 불능이던 날은 레코드가 없다).
  const datesRes = useResource(scenarioId || null, () => listMetricsDates(scenarioId), '날짜 목록 로드 실패')
  const dates = datesRes.data ?? []
  const [pickedDate, setPickedDate] = useState('')
  const today = useLocalToday()
  const newest = dates[0]
  const opening = newest === undefined ? '' : utcDatesOfLocalDay(today).includes(newest) || newest > today ? today : newest
  const date = newest === undefined ? '' : pickedDate || opening
  const offset = date ? utcOffsetOf(date) : 0
  const metrics = useResource(
    scenarioId && date ? `${scenarioId}|${date}` : null,
    () => getMetrics(scenarioId, date, 1, offset),
    '메트릭 로드 실패',
  )
  const summary = metrics.data ?? null
  const counting = scenarios.find((s) => s.scenario_id === scenarioId)?.type === 'counting'
  // 확정 사례 기억 — 꺼져 있으면 칸이 없다. 실패해도 대시보드는 그대로 보인다.
  // 재생 기간(하루 · 7일 · 30일)은 기억 칸의 것이다 — 길수록 불량 라벨이 모여 추천의 증거가 단단해진다.
  const [memoryDays, setMemoryDays] = useState(1)
  const memory = useResource(
    scenarioId && date ? `${scenarioId}|${date}|${memoryDays}` : null,
    () => getMemory(scenarioId, date, memoryDays, offset),
    '기억 조회 실패',
  )
  // 플라이휠 곡선 — 사람 확정 라벨이 쌓인 순서대로 본 정확도. 라벨이 없으면 칸이 없고, 실패해도 대시보드는 그대로 보인다.
  const [flywheelBucket, setFlywheelBucket] = useState(25)
  const flywheel = useResource(
    scenarioId && date ? `${scenarioId}|${date}|flywheel|${flywheelBucket}` : null,
    () => getFlywheel(scenarioId, date, flywheelBucket, 30, offset),
    '플라이휠 곡선 조회 실패',
  )
  const activeScenario = scenarios.find((s) => s.scenario_id === scenarioId)
  const applyDistance = onApplyMemoryDistance && activeScenario
    ? async (distance: number): Promise<ApplyDistanceResult> => {
        const result = await onApplyMemoryDistance(activeScenario, distance)
        if (result === 'ok') await memory.reload()
        return result
      }
    : undefined
  // 풀이자 신뢰 — 날짜와 무관(시나리오 전체). 심은 문제가 없으면(기본) 칸이 없고, 실패해도 대시보드는 그대로 보인다.
  const solverTrust = useResource(scenarioId || null, () => getSolverTrust(scenarioId), '풀이자 신뢰 조회 실패')
  // «모르겠음» 비율 — 날짜와 무관(시나리오 전체). 닫힌 문제가 없으면 칸이 없고, 실패해도 대시보드는 그대로 보인다.
  const ambiguity = useResource(scenarioId || null, () => getAmbiguity(scenarioId), '모르겠음 비율 조회 실패')
  const error = datesRes.error ?? metrics.error
  const loading = metrics.loading
  const emptyNotice = emptyMetricsNotice(counting)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="시나리오"
          value={scenarioId}
          onChange={(e) => {
            setScenarioId(e.target.value)
            onPick?.(e.target.value)
          }}
          className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white"
        >
          {scenarios.map((s) => (
            <option key={s.scenario_id} value={s.scenario_id}>
              {s.name}
            </option>
          ))}
        </select>
        {date ? (
          <DayNav day={date} today={today} onChange={setPickedDate} />
        ) : (
          datesRes.data && <span className="text-sm text-slate-400">아직 판정한 기록이 없습니다.</span>
        )}
        {loading && <span className="text-sm text-slate-400">불러오는 중…</span>}
      </div>

      {error && <div className="rounded-lg bg-red-600/90 px-4 py-2 text-sm">{error}</div>}

      {memory.data?.enabled && (
        <MemoryPanel report={memory.data} days={memoryDays} onDaysChange={setMemoryDays} onApply={applyDistance} />
      )}

      {flywheel.data && flywheel.data.labeled > 0 && (
        <FlywheelPanel report={flywheel.data} bucket={flywheelBucket} onBucketChange={setFlywheelBucket} />
      )}

      {hasPlants(solverTrust.data) && <SolverTrustPanel trust={solverTrust.data} />}

      {hasClosedQuestions(ambiguity.data) && <AmbiguityPanel ambiguity={ambiguity.data} />}

      {summary === null ? (
        <p className="text-sm text-slate-400">시나리오·날짜를 선택하세요.</p>
      ) : hasNoMetricData(summary) ? (
        <p className="rounded-xl border border-slate-700 bg-slate-800/50 px-5 py-8 text-center text-sm text-slate-400">
          {emptyNotice.lead}
          <br />
          <span className="text-xs text-slate-400">{emptyNotice.detail}</span>
        </p>
      ) : (
        <>
          {summary.counting && <CountingPanel counting={summary.counting} />}
          {summary.classification && (
            <ClassificationPanel
              classification={summary.classification}
              declared={(activeScenario?.classes ?? []).map((c) => c.id)}
              nameOf={classNameOf(activeScenario)}
            />
          )}
          {hasVlmMlMetrics(summary) && <Cards summary={summary} />}
        </>
      )}
    </div>
  )
}

/**
 * 확정 사례 기억 — 상태와 문턱 재생 표. 기억은 아직 판정을 바꾸지 않으므로, 이 표는 «이 문턱이었다면 무엇을 답했고 얼마나
 * 맞았나»를 보여 문턱을 사람이 고르게 한다. 놓침(OK 로 답했는데 사람이 불량)이 있는 문턱은 눈에 띄게.
 */
function MemoryPanel({
  report,
  days,
  onDaysChange,
  onApply,
}: {
  report: MemoryReport
  days: number
  onDaysChange: (days: number) => void
  onApply?: (distance: number) => Promise<ApplyDistanceResult>
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const configured = report.replay.find((r) => r.configured)?.max_distance
  const rec = report.recommendation
  const view = rec ? recommendationView(rec) : null
  const curveView = rec?.neighbor_curve ? neighborCurveView(rec.neighbor_curve, rec.defects_needed) : null

  async function apply(distance: number) {
    if (!onApply) return
    setBusy(true)
    setMessage(null)
    try {
      const result = await onApply(distance)
      if (result === 'ok') setMessage(`문턱 ${formatDistance(distance)} 를 이 시나리오에 적용했습니다.`)
      else if (result === 'unauthorized') setMessage('PIN 이 올바르지 않습니다. 다시 시도하세요.')
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '적용 실패')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-2xl border border-slate-700 bg-slate-800/50 p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-200">확정 사례 기억</h2>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1 text-xs text-slate-400">
            재생 기간
            <select
              aria-label="재생 기간"
              value={days}
              onChange={(e) => onDaysChange(Number(e.target.value))}
              className="rounded-md border border-slate-600 bg-slate-800 px-2 py-1 text-xs text-slate-200"
            >
              {MEMORY_WINDOWS.map((w) => (
                <option key={w.days} value={w.days}>
                  {w.label}
                </option>
              ))}
            </select>
          </label>
          <span className="text-xs text-slate-400">관찰만 합니다 — 판정은 바뀌지 않습니다</span>
        </div>
      </div>
      <p className="text-sm text-slate-300">{memoryStatusLine(report)}</p>
      {rec && view && (
        <div
          data-testid="memory-recommendation"
          className={`mt-3 rounded-lg border px-4 py-3 text-sm ${
            view.tone === 'sufficient'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              : view.tone === 'candidate'
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                : 'border-slate-600 bg-slate-800/60 text-slate-300'
          }`}
        >
          <p className="font-semibold">{view.headline}</p>
          <p className="mt-1 text-xs opacity-90">{view.detail}</p>
          {onApply && rec.max_distance !== undefined && canApplyRecommendation(rec, configured) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void apply(rec.max_distance!)}
              className="mt-2 rounded-md bg-slate-700 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-600 disabled:opacity-50"
            >
              {view.tone === 'sufficient' ? '이 값으로 적용' : '증거 부족 — 그래도 적용'}
            </button>
          )}
          {rec.max_distance !== undefined && (
            <p className="mt-2 text-xs opacity-70">
              기억은 아직 판정을 바꾸지 않습니다 — 적용해도 판정은 그대로이고, 이 값은 기억이 판정을 맡을 때 쓰입니다. 적용한 값은 이력에 남습니다.
            </p>
          )}
          {message && <p className="mt-2 text-xs">{message}</p>}
        </div>
      )}
      {curveView && (
        <div data-testid="memory-neighbor-curve" className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="mb-2 text-left text-xs text-slate-400">{curveView.caption}</caption>
            <thead className="text-xs text-slate-400">
              <tr>
                <th className="py-1 pr-4 font-medium">이웃 수 k</th>
                <th className="py-1 pr-4 font-medium">답함</th>
                <th className="py-1 font-medium">불량 통과</th>
              </tr>
            </thead>
            <tbody>
              {curveView.rows.map((r) => (
                <tr
                  key={r.k}
                  className={`border-t border-slate-700 ${r.configured ? 'bg-slate-700/40 font-semibold text-white' : 'text-slate-300'}`}
                >
                  <td className="py-1 pr-4">
                    {r.k}
                    {r.configured && <span className="ml-1 text-xs font-normal text-slate-400">(설정)</span>}
                  </td>
                  <td className="py-1 pr-4">{r.answer}</td>
                  <td className={`py-1 ${r.hasMiss ? 'text-amber-400' : ''}`}>{r.defectPass}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {curveView.warning && <p className="mt-2 text-xs text-amber-300/90">{curveView.warning}</p>}
        </div>
      )}
      {report.replay.length === 0 ? (
        <p className="mt-3 text-xs text-slate-400">이 날짜에 기억이 비교한 검사가 없습니다.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="mb-2 text-left text-xs text-slate-400">
              문턱 재생 — 비교한 검사 {report.replayed}건. 거리가 문턱 안이고 이웃이 한 클래스로 모이면 답한 것으로 봅니다. 불량 통과 = 기억이 OK 로 답했을 불량 / 사람이 불량이라 한 검사.
            </caption>
            <thead className="text-xs text-slate-400">
              <tr>
                <th className="py-1 pr-4 font-medium">문턱(거리)</th>
                <th className="py-1 pr-4 font-medium">답함</th>
                <th className="py-1 pr-4 font-medium">판정과 일치</th>
                <th className="py-1 pr-4 font-medium">사람 라벨과 일치</th>
                <th className="py-1 font-medium">불량 통과</th>
              </tr>
            </thead>
            <tbody>
              {report.replay.map((r) => (
                <tr
                  key={r.max_distance}
                  className={`border-t border-slate-700 ${r.configured ? 'bg-slate-700/40 font-semibold text-white' : 'text-slate-300'}`}
                >
                  <td className="py-1 pr-4">
                    {formatDistance(r.max_distance)}
                    {r.configured && <span className="ml-1 text-xs font-normal text-slate-400">(설정)</span>}
                  </td>
                  <td className="py-1 pr-4">{r.answered}</td>
                  <td className="py-1 pr-4">
                    {formatPercent(r.teacher_agreement)} <span className="text-xs text-slate-400">({r.teacher_checked})</span>
                  </td>
                  <td className="py-1 pr-4">
                    {formatPercent(r.label_agreement)} <span className="text-xs text-slate-400">({r.labeled})</span>
                  </td>
                  <td className={`py-1 ${hasMiss(r) ? 'text-amber-400' : ''}`}>
                    {r.missed}/{r.labeled_defects} <span className="text-xs text-slate-400">{formatPercent(r.defect_pass_rate)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/** 전용 ML 학습 준비 — 할 일이 생기면(빌드 가능 · 재빌드 제안) 눈에 띄게. 실행은 관리자의 몫이다. */
function Cards({ summary }: { summary: MetricsSummary }) {
  const nonDegraded = summary.ml_checked - summary.ml_degraded
  const matchSeen = summary.match_mismatches + summary.match_abstained + summary.contested > 0
  const lead = recallLead(summary.vlm_ng_recall, summary.ml_ng_recall)
  const alarmLead = falseAlarmLead(summary.vlm_false_alarm_rate, summary.ml_false_alarm_rate)
  const notice = datasetNotice(summary)
  const auditLine = auditAgreementLine(summary)

  return (
    <div className="space-y-6">
      {notice && <p className="rounded-lg bg-sky-900/40 px-4 py-2 text-sm text-sky-200">{notice}</p>}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="검사" value={String(summary.inspections)} sub={`ML 2중체크 ${summary.ml_checked}건`} />
        <Stat
          label="일치율"
          value={formatPercent(summary.agreement_rate)}
          sub={`${fraction(summary.agreements, nonDegraded)} 일치`}
        />
        <Stat
          label="검토 대기율"
          value={formatPercent(summary.review_rate)}
          sub={`${fraction(summary.reviews_required, nonDegraded)} 검토 필요`}
          warn={summary.reviews_required > 0}
        />
        <Stat
          label="전용 모델 응답 실패"
          value={formatPercent(summary.degrade_rate)}
          sub={`${fraction(summary.ml_degraded, summary.ml_checked)} 답하지 못함`}
          warn={summary.ml_degraded > 0}
        />
        <Stat
          label="판정 불가"
          value={formatPercent(summary.fail_closed_rate)}
          sub={`${fraction(summary.fail_closed, attemptsOf(summary))} 찍을 때 판정 못함${summary.fail_closed_recovered ? ` · ${summary.fail_closed_recovered}건은 나중에 판정` : ''}`}
          warn={summary.fail_closed > 0}
        />
        {summary.abstained > 0 && (
          // 기권 — 판정원이 «모름» 으로 답해 사람 확인으로 넘긴 건. 검사 수 · 재현율 · 오경보에 들지 않는다.
          <Stat
            label="판단 보류"
            value={formatPercent(summary.abstain_rate ?? null)}
            sub={`${fraction(summary.abstained, summary.inspections + summary.fail_closed + summary.abstained - (summary.fail_closed_recovered ?? 0))} 판정원이 모름`}
            warn
          />
        )}
        {matchSeen && (
          <Stat
            label="코드 대조"
            value={`불일치 ${summary.match_mismatches}`}
            sub={`코드 못 읽음 ${summary.match_abstained} · 판정과 맞섬 ${summary.contested}`}
            warn={summary.contested > 0}
          />
        )}
        <Stat
          label="라벨 일관성"
          value={formatPercent(summary.label_consistency_rate)}
          sub={`${summary.label_consistent}/${summary.audited} 감사 · 충돌 ${summary.label_conflicts_open}`}
          warn={summary.label_conflicts_open > 0}
        />
      </div>
      {auditLine && (
        <p className="text-xs text-slate-400">
          감사 · {auditLine} — 불량이 드물면 위 라벨 일관성만으로는 불량 쪽의 갈림이 가려집니다.
        </p>
      )}

      {/* NG recall 비교 — 플라이휠의 핵심 질문: ML 이 VLM 이 놓친 불량을 잡는가. */}
      <div className="rounded-2xl border border-slate-700 bg-slate-800/50 p-5">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-200">불량을 잡은 비율</h2>
          <span className="text-xs text-slate-400">
            사람 라벨 NG {summary.labeled_ng}건 기준
            {summary.labeled_ng === 0 && ' — 라벨 필요'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <RecallCell
            label="VLM"
            rate={summary.vlm_ng_recall}
            detail={fraction(summary.vlm_ng_hits, summary.labeled_ng)}
            leading={lead === 'vlm'}
          />
          <RecallCell
            label="전용 모델"
            rate={summary.ml_ng_recall}
            detail={fraction(summary.ml_ng_hits, summary.ml_ng_scored)}
            leading={lead === 'ml'}
          />
        </div>
        {summary.promotion_eligible === true && (
          <div className="mt-3 rounded-lg bg-emerald-500/15 px-4 py-2 text-sm font-semibold text-emerald-300">
            ✅ 격상 가능 신호 — ML NG recall ≥ VLM·≥0.95·일치율 ≥0.9·오경보율 ≤10 % 충족(표본 {summary.ml_checked}). 확정은 관리자.
          </div>
        )}
        {summary.promotion_eligible === false && (
          <p className="mt-3 text-xs text-slate-400">
            격상 조건 미충족(표본 {summary.ml_checked}) — ML이 VLM 수준의 NG recall·일치율 또는 오경보율 상한에 아직 못 미칩니다.
          </p>
        )}
      </div>

      {/* 오경보율 — 재현율의 짝. 불량을 많이 부를수록 재현율은 오르므로 «정상을 불량으로 부른 비율» 없이는 우열을 못 가린다. */}
      <div className="rounded-2xl border border-slate-700 bg-slate-800/50 p-5">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-200">오경보율 (정상을 불량으로 부른 비율)</h2>
          <span className="text-xs text-slate-400">
            사람 라벨 OK {summary.labeled_ok}건 기준 · 낮을수록 좋음
            {summary.labeled_ok === 0 && ' — OK 라벨 필요'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <RecallCell
            label="VLM"
            rate={summary.vlm_false_alarm_rate}
            detail={fraction(summary.vlm_false_alarms, summary.labeled_ok)}
            leading={alarmLead === 'vlm'}
            suffix="오경보"
          />
          <RecallCell
            label="전용 모델"
            rate={summary.ml_false_alarm_rate}
            detail={fraction(summary.ml_false_alarms, summary.ml_ok_scored)}
            leading={alarmLead === 'ml'}
            suffix="오경보"
          />
        </div>
      </div>

      {/* 오라클 2차 검증(④-B) — 활동이 있을 때만(none 기본 비활성이면 숨김 = 이전과 동일). */}
      {(summary.oracle_evaluated > 0 || summary.oracle_pending > 0) && (
        <div className="rounded-2xl border border-slate-700 bg-slate-800/50 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-200">더 센 모델의 재확인(오라클)</h2>
            <span className="text-xs text-slate-400">검토 대기 사진을 따로 다시 물은 답 — 판정은 바꾸지 않습니다</span>
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Stat
              label="사람 라벨과 같은 비율"
              value={formatPercent(summary.oracle_consistency_rate)}
              sub={`${fraction(summary.oracle_evaluated - summary.oracle_conflicts, summary.oracle_evaluated)} 일치`}
              warn={summary.oracle_conflicts > 0}
            />
            <Stat
              label="재확인한 비율"
              value={formatPercent(summary.oracle_coverage_rate)}
              sub={`${fraction(summary.reviews_required - summary.oracle_pending, summary.reviews_required)} 처리`}
            />
            <Stat
              label="재확인 대기"
              value={String(summary.oracle_pending)}
              sub="아직 묻지 않은 검토 대기 사진"
              warn={summary.oracle_pending > 0}
            />
          </div>
          {summary.oracle_conflicts > 0 && (
            <p className="mt-3 text-xs text-slate-400">
              ⚠ 사람 라벨과 답이 다른 사진 {summary.oracle_conflicts}건 — 사람 쪽이 한결같이 틀렸을 수도 있으니 다시 보세요(라벨은 자동으로 고치지 않습니다).
            </p>
          )}
        </div>
      )}

      <p className="text-xs text-slate-400">
        라벨 진척 {fraction(summary.labeled, summary.inspections)} · 라벨이 없는 검사는 NG recall · 오경보율 분모에서 제외됩니다.
        {summary.labeled_learning !== undefined && (
          <span data-testid="labeled-learning">
            {' '}
            작업 화면에서 고쳤거나 학습용 문제로 답한 {summary.labeled_learning}건은 학습에만 쓰고 위 라벨 수와 비율에는 넣지 않았습니다 — 알아챈 것만 고치거나 헷갈리는 것만
            골라 물은 답이라 성적이 치우칩니다.
          </span>
        )}
        {summary.labeled_undeclared !== undefined && (
          <span data-testid="labeled-undeclared">
            {' '}
            지운 클래스의 사람 라벨 {summary.labeled_undeclared}건은 정답으로 쓰지 않았습니다(클래스를 다시 추가하면 돌아옵니다).
          </span>
        )}
      </p>
    </div>
  )
}

function Stat({
  label,
  value,
  sub,
  warn,
}: {
  label: string
  value: string
  sub: string
  warn?: boolean
}) {
  return (
    <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4">
      <div className="text-xs font-medium text-slate-400">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${warn ? 'text-amber-400' : 'text-white'}`}>
        {value}
      </div>
      <div className="mt-1 text-xs text-slate-400">{sub}</div>
    </div>
  )
}

function RecallCell({
  label,
  rate,
  detail,
  leading,
  suffix = '검출',
}: {
  label: string
  rate: number | null
  detail: string
  leading: boolean
  suffix?: string
}) {
  return (
    <div
      className={`rounded-xl border p-4 ${
        leading ? 'border-emerald-500/60 bg-emerald-500/10' : 'border-slate-700 bg-slate-900/40'
      }`}
    >
      <div className="text-xs font-medium text-slate-400">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${leading ? 'text-emerald-400' : 'text-white'}`}>
        {formatPercent(rate)}
      </div>
      <div className="mt-1 text-xs text-slate-400">
        {detail} {suffix}
      </div>
    </div>
  )
}

/** 찍은 캡처 수 — 판정하지 못했다가 나중에 판정된 것은 양쪽에 들어 있어 한 번만 센다(기권으로 끝난 것은 분모에 없다). */
function attemptsOf(s: MetricsSummary): number {
  return s.fail_closed_rate ? Math.round(s.fail_closed / s.fail_closed_rate) : s.inspections + s.fail_closed
}
