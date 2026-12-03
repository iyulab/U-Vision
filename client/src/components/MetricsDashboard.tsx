import { useState } from 'react'

import { useResource } from '../hooks/useResource'

import { getAmbiguity, getFlywheel, getMemory, getMetrics, getSolverTrust, getTrainingReadiness, listMetricsDates, listScenarioTypes } from '../lib/api'
import { typeOf } from '../lib/scenarioTypes'
import { classNameOf } from '../lib/labels'
import { canApplyRecommendation, formatDistance, hasMiss, MEMORY_WINDOWS, memoryStatusLine, neighborCurveView, recommendationView } from '../lib/memory'
import { auditAgreementLine, datasetNotice, emptyMetricsNotice, falseAlarmLead, formatPercent, fraction, hasNoMetricData, hasVlmMlMetrics, recallLead } from '../lib/metrics'
import { hasClosedQuestions } from '../lib/ambiguity'
import { hasPlants } from '../lib/solverTrust'
import { readinessLine } from '../lib/training'
import type { RunWithPin } from '../hooks/usePin'
import { TrainingPanel } from './TrainingPanel'
import type { MemoryReport, MetricsSummary, Scenario } from '../lib/types'
import { AmbiguityPanel } from './AmbiguityPanel'
import { ClassificationPanel } from './ClassificationPanel'
import { CountingPanel } from './CountingPanel'
import { FlywheelPanel } from './FlywheelPanel'
import { SolverTrustPanel } from './SolverTrustPanel'

/**
 * 메트릭 대시보드(신뢰성 플라이휠 B3 소비) — 시나리오·날짜의 2중체크 관측 신호를 본다(무인증 읽기).
 * agreement·검토·ML degrade 율 + **VLM↔ML NG recall 비교**(전용 ML 이 VLM 보다 NG 를 잘 잡는지 운영
 * 데이터로 확인 — ML 권한 단계를 올릴 근거). 날짜 목록은 메트릭 파일이 있는 날(`GET /metrics/dates`)이다.
 */
/** 기억 문턱 적용 결과 — 관리 PIN 흐름(`usePin`)의 결과와 같다. */
export type ApplyDistanceResult = 'ok' | 'cancelled' | 'unauthorized'

export function MetricsDashboard({
  scenarios,
  initialScenarioId,
  onApplyMemoryDistance,
  runWithPin,
}: {
  scenarios: Scenario[]
  initialScenarioId: string | null
  /** 추천 문턱을 시나리오에 적용한다(관리 PIN 필요). 없으면 추천만 보이고 적용 단추는 없다. */
  onApplyMemoryDistance?: (scenario: Scenario, distance: number) => Promise<ApplyDistanceResult>
  /** 있으면 «학습 시작» · 후보 판 승격 단추가 보인다(관리 PIN). 없으면 학습 상태만 읽는다. */
  runWithPin?: RunWithPin
}) {
  const [scenarioId, setScenarioId] = useState(
    () => initialScenarioId ?? scenarios[0]?.scenario_id ?? '',
  )
  // 날짜 목록은 메트릭이 있는 날이다(검사 결과 날짜가 아니다 — 하루 종일 검출기 불능이던 날은 레코드가 없다).
  // 고른 날짜가 목록에 없으면(시나리오를 바꿨거나 아직 안 골랐으면) 최신 날짜.
  const datesRes = useResource(scenarioId || null, () => listMetricsDates(scenarioId), '날짜 목록 로드 실패')
  const dates = datesRes.data ?? []
  const [pickedDate, setPickedDate] = useState('')
  const date = dates.includes(pickedDate) ? pickedDate : (dates[0] ?? '')
  const metrics = useResource(
    scenarioId && date ? `${scenarioId}|${date}` : null,
    () => getMetrics(scenarioId, date),
    '메트릭 로드 실패',
  )
  const summary = metrics.data ?? null
  // 학습 준비는 날짜와 무관하다(시나리오의 라벨 전체) — 실패해도 대시보드는 그대로 보인다.
  // 학습하는 유형인지는 서버의 유형 선언에서 읽는다(계수 · 오투입 확인은 학습하지 않는다 — 서버가 409 로 거절하므로 묻지 않는다).
  const counting = scenarios.find((s) => s.scenario_id === scenarioId)?.type === 'counting'
  const types = useResource('scenario-types', listScenarioTypes, '시나리오 유형 조회 실패')
  const kind = typeOf(types.data, scenarios.find((s) => s.scenario_id === scenarioId))
  const trainable = kind?.trainable === true
  const readiness = useResource(
    scenarioId && trainable ? scenarioId : null,
    () => getTrainingReadiness(scenarioId),
    '학습 준비 조회 실패',
  )
  // 확정 사례 기억 — 꺼져 있으면 칸이 없다. 실패해도 대시보드는 그대로 보인다.
  // 재생 기간(하루 · 7일 · 30일)은 기억 칸의 것이다 — 길수록 불량 라벨이 모여 추천의 증거가 단단해진다.
  const [memoryDays, setMemoryDays] = useState(1)
  const memory = useResource(
    scenarioId && date ? `${scenarioId}|${date}|${memoryDays}` : null,
    () => getMemory(scenarioId, date, memoryDays),
    '기억 조회 실패',
  )
  // 플라이휠 곡선 — 사람 확정 라벨이 쌓인 순서대로 본 정확도. 라벨이 없으면 칸이 없고, 실패해도 대시보드는 그대로 보인다.
  const [flywheelBucket, setFlywheelBucket] = useState(25)
  const flywheel = useResource(
    scenarioId && date ? `${scenarioId}|${date}|flywheel|${flywheelBucket}` : null,
    () => getFlywheel(scenarioId, date, flywheelBucket),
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
  const error = datesRes.error ?? metrics.error ?? types.error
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
            setPickedDate('')
          }}
          className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white"
        >
          {scenarios.map((s) => (
            <option key={s.scenario_id} value={s.scenario_id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          aria-label="날짜"
          value={date}
          onChange={(e) => setPickedDate(e.target.value)}
          disabled={dates.length === 0}
          className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white disabled:opacity-50"
        >
          {dates.length === 0 ? (
            <option value="">기록 없음</option>
          ) : (
            dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))
          )}
        </select>
        {loading && <span className="text-sm text-slate-400">불러오는 중…</span>}
      </div>

      {error && <div className="rounded-lg bg-red-600/90 px-4 py-2 text-sm">{error}</div>}

      {scenarioId && kind && !trainable && kind.not_trainable_because && (
        <p data-testid="not-trainable" className="rounded-2xl border border-slate-700 bg-slate-800/50 p-4 text-sm text-slate-400">
          학습 없음 — {kind.not_trainable_because}
        </p>
      )}

      {scenarioId && trainable && (
        <TrainingPanel
          scenarioId={scenarioId}
          activeVersion={readiness.data?.active_version}
          belowRecommended={readiness.data?.build_ready === false}
          runWithPin={runWithPin}
          onChanged={() => void readiness.reload()}
        />
      )}

      {readiness.data && <ReadinessLine
          line={readinessLine(readiness.data, classNameOf(scenarios.find((s) => s.scenario_id === scenarioId)))}
        />}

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
          <span className="text-xs text-slate-500">{emptyNotice.detail}</span>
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
          <span className="text-xs text-slate-500">관찰만 합니다 — 판정은 바뀌지 않습니다</span>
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
            <caption className="mb-2 text-left text-xs text-slate-500">{curveView.caption}</caption>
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
        <p className="mt-3 text-xs text-slate-500">이 날짜에 기억이 비교한 검사가 없습니다.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="mb-2 text-left text-xs text-slate-500">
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
                    {formatPercent(r.teacher_agreement)} <span className="text-xs text-slate-500">({r.teacher_checked})</span>
                  </td>
                  <td className="py-1 pr-4">
                    {formatPercent(r.label_agreement)} <span className="text-xs text-slate-500">({r.labeled})</span>
                  </td>
                  <td className={`py-1 ${hasMiss(r) ? 'text-amber-400' : ''}`}>
                    {r.missed}/{r.labeled_defects} <span className="text-xs text-slate-500">{formatPercent(r.defect_pass_rate)}</span>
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
function ReadinessLine({ line }: { line: ReturnType<typeof readinessLine> }) {
  return (
    <p
      className={`rounded-lg px-4 py-2 text-sm ${
        line.tone === 'ready' ? 'bg-emerald-500/15 font-semibold text-emerald-300' : 'bg-slate-800/60 text-slate-400'
      }`}
    >
      학습 준비 · {line.text}
    </p>
  )
}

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
          label="ML degrade"
          value={formatPercent(summary.degrade_rate)}
          sub={`${fraction(summary.ml_degraded, summary.ml_checked)} 분류 실패`}
          warn={summary.ml_degraded > 0}
        />
        <Stat
          label="판정 불가"
          value={formatPercent(summary.fail_closed_rate)}
          sub={`${fraction(summary.fail_closed, summary.inspections + summary.fail_closed)} fail-closed`}
          warn={summary.fail_closed > 0}
        />
        {summary.abstained > 0 && (
          // 기권(D-128) — 판정원이 «모름» 으로 답해 사람 확인으로 넘긴 건. 검사 수 · 재현율 · 오경보에 들지 않는다.
          <Stat
            label="판단 보류"
            value={formatPercent(summary.abstain_rate ?? null)}
            sub={`${fraction(summary.abstained, summary.inspections + summary.fail_closed + summary.abstained)} 판정원이 모름`}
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
          <h2 className="text-sm font-semibold text-slate-200">NG recall (불량 검출률)</h2>
          <span className="text-xs text-slate-500">
            사람 라벨 NG {summary.labeled_ng}건 기준
            {summary.labeled_ng === 0 && ' — 라벨 필요'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <RecallCell
            label="VLM (주 판정)"
            rate={summary.vlm_ng_recall}
            detail={fraction(summary.vlm_ng_hits, summary.labeled_ng)}
            leading={lead === 'vlm'}
          />
          <RecallCell
            label="ML (교차검증)"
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
          <p className="mt-3 text-xs text-slate-500">
            격상 조건 미충족(표본 {summary.ml_checked}) — ML이 VLM 수준의 NG recall·일치율 또는 오경보율 상한에 아직 못 미칩니다.
          </p>
        )}
      </div>

      {/* 오경보율 — 재현율의 짝. 불량을 많이 부를수록 재현율은 오르므로 «정상을 불량으로 부른 비율» 없이는 우열을 못 가린다. */}
      <div className="rounded-2xl border border-slate-700 bg-slate-800/50 p-5">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-200">오경보율 (정상을 불량으로 부른 비율)</h2>
          <span className="text-xs text-slate-500">
            사람 라벨 OK {summary.labeled_ok}건 기준 · 낮을수록 좋음
            {summary.labeled_ok === 0 && ' — OK 라벨 필요'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <RecallCell
            label="VLM (주 판정)"
            rate={summary.vlm_false_alarm_rate}
            detail={fraction(summary.vlm_false_alarms, summary.labeled_ok)}
            leading={alarmLead === 'vlm'}
            suffix="오경보"
          />
          <RecallCell
            label="ML (교차검증)"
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
            <h2 className="text-sm font-semibold text-slate-200">오라클 2차 검증 (④-B)</h2>
            <span className="text-xs text-slate-500">독립 고성능 모델의 비동기 소견 — 라벨 신뢰성 교차검증</span>
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Stat
              label="오라클↔사람 일관성"
              value={formatPercent(summary.oracle_consistency_rate)}
              sub={`${fraction(summary.oracle_evaluated - summary.oracle_conflicts, summary.oracle_evaluated)} 일치`}
              warn={summary.oracle_conflicts > 0}
            />
            <Stat
              label="오라클 커버리지"
              value={formatPercent(summary.oracle_coverage_rate)}
              sub={`${fraction(summary.reviews_required - summary.oracle_pending, summary.reviews_required)} 처리`}
            />
            <Stat
              label="오라클 대기"
              value={String(summary.oracle_pending)}
              sub="검토 큐 미처리(스윕 백로그)"
              warn={summary.oracle_pending > 0}
            />
          </div>
          {summary.oracle_conflicts > 0 && (
            <p className="mt-3 text-xs text-slate-500">
              ⚠ 오라클이 사람 라벨과 {summary.oracle_conflicts}건 불일치 — 계통편향 가능성(기록만, 자동 정정 안 함).
            </p>
          )}
        </div>
      )}

      <p className="text-xs text-slate-500">
        라벨 진척 {fraction(summary.labeled, summary.inspections)} · 미라벨 검사는 NG recall · 오경보율 분모에서 제외됩니다.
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
      <div className="mt-1 text-xs text-slate-500">{sub}</div>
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
      <div className="mt-1 text-xs text-slate-500">
        {detail} {suffix}
      </div>
    </div>
  )
}
