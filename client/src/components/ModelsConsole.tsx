import { useEffect, useEffectEvent, useRef, useState } from 'react'

import type { RunWithPin } from '../hooks/usePin'
import { useResource } from '../hooks/useResource'
import { getAuthority, getDatasetSummary, getHealth, getMemory, getMetrics, getModelDuel, getModelHistory, getModelSwap, getStrictness, getTraining, getTrainingReadiness, listModels, listScenarioTypes, startTraining } from '../lib/api'
import { evidenceSummary } from '../lib/authority'
import { modelsNow, type NowAction, type NowTarget } from '../lib/modelsNow'
import { classNameOf } from '../lib/labels'
import { typeOf } from '../lib/scenarioTypes'
import { finishedJustNow } from '../lib/training'
import type { Scenario } from '../lib/types'
import { DatasetsPanel } from './DatasetsPanel'
import { ModelsNowPanel } from './ModelsNowPanel'
import { JudgesPanel } from './JudgesPanel'
import { ModelDuelPanel } from './ModelDuelPanel'
import { ModelHistoryPanel } from './ModelHistoryPanel'
import { ModelSwapPanel } from './ModelSwapPanel'
import { ModelVersionsPanel } from './ModelVersionsPanel'
import { QuestionCard } from './QuestionCard'
import { StrictnessPanel } from './StrictnessPanel'
import { TrainingPanel } from './TrainingPanel'

/** 학습의 시작 · 겨루기 · 교체는 엔진의 점검이 한다 — 곧 바뀔 것이 있는 동안만 다시 읽는다. */
const POLL_MS = 30_000

/**
 * 학습 · 모델 탭 — 위에는 스스로 도는 플라이휠(시안 `auto-flywheel.html`: 지금 한 문장 + 내가 할 일 · 교체 · 겨루기 · 한 일 · 규칙), 아래에는
 * 사람이 손대는 칸(시안 `flywheel-console.html`: 판정원 연결 상태 · 데이터셋 · 학습 · 모델 판). 권한 근거(⑥)와 PIN(⑦)은 이미 각자의 탭에 있다.
 * 메트릭(관측)과 나눈 이유: 이 탭은 관리자가 무언가를 바꾸는 곳이고(PIN), 메트릭 탭은 날짜별로 읽는 곳이다.
 */
export function ModelsConsole({
  scenarios,
  initialScenarioId,
  runWithPin,
  onOpenAuthority,
  onPick,
}: {
  scenarios: Scenario[]
  initialScenarioId: string | null
  /** 있으면 학습 시작 · 승격 같은 변경 단추가 보인다(관리 PIN). 없으면 읽기만. */
  runWithPin?: RunWithPin
  /** 이 시나리오의 권한 탭으로 — «내가 할 일» 이 권한 단계일 때. */
  onOpenAuthority?: (scenarioId: string) => void
  /** 시나리오를 고른 뒤 — 다른 탭도 그 시나리오로 열리게. */
  onPick?: (scenarioId: string) => void
}) {
  const [scenarioId, setScenarioId] = useState(() => initialScenarioId ?? scenarios[0]?.scenario_id ?? '')
  const scenario = scenarios.find((s) => s.scenario_id === scenarioId)
  // 학습하는 유형인지는 서버의 유형 선언에서 읽는다(계수 · 오투입 확인은 학습하지 않는다 — 서버가 409 로 거절하므로 묻지 않는다).
  const types = useResource('scenario-types', listScenarioTypes, '시나리오 유형 조회 실패')
  const kind = typeOf(types.data, scenario)
  const trainable = kind?.trainable === true
  const readiness = useResource(
    scenarioId && trainable ? scenarioId : null,
    () => getTrainingReadiness(scenarioId),
    '학습 준비 조회 실패',
  )
  // 데이터셋 · 모델 판은 서로를 가리킨다(판의 학습 근거 ↔ 데이터셋의 «쓰인 모델») — 한 곳이 바꾸면 셋을 함께 다시 읽는다.
  const datasets = useResource(
    scenarioId && trainable ? `datasets|${scenarioId}` : null,
    () => getDatasetSummary(scenarioId),
    '데이터셋 목록 조회 실패',
  )
  const models = useResource(scenarioId && trainable ? `models|${scenarioId}` : null, () => listModels(scenarioId), '모델 판 목록 조회 실패')
  // 학습 기록은 학습 칸과 개요가 함께 쓴다 — 진행 중이면 학습 칸이 주기로 다시 읽는다.
  const training = useResource(scenarioId && trainable ? `training|${scenarioId}` : null, () => getTraining(scenarioId), '학습 상태 조회 실패')
  const duel = useResource(scenarioId && trainable ? `duel|${scenarioId}` : null, () => getModelDuel(scenarioId), '겨루기 조회 실패')
  const swap = useResource(scenarioId && trainable ? `swap|${scenarioId}` : null, () => getModelSwap(scenarioId), '모델 교체 조회 실패')
  const history = useResource(scenarioId && trainable ? `history|${scenarioId}` : null, () => getModelHistory(scenarioId), '한 일 조회 실패')
  const authority = useResource(scenarioId && trainable ? `authority|${scenarioId}` : null, () => getAuthority(scenarioId), '권한 단계 조회 실패')
  const health = useResource(scenarioId && trainable ? `health|${scenarioId}` : null, getHealth, '판정 서버 상태 조회 실패')
  const refresh = () => void Promise.all([health.reload(), readiness.reload(), datasets.reload(), models.reload(), training.reload(), duel.reload(), swap.reload(), history.reload(), authority.reload()])
  const watching = swap.data?.watch !== undefined && !swap.data.watch.outcome
  const auto = training.data?.auto
  const learnsSoon = auto?.enabled === true && (auto.why === 'new_labels' || auto.why === 'first_build')
  const moving = learnsSoon || duel.data?.state === 'ready' || duel.data?.state === 'failed' || watching || (swap.data?.winner !== undefined && !swap.data.winner.why_not)
  const [reloadDuel, reloadSwap, reloadHistory, reloadModels, reloadReadiness, reloadTraining] = [duel.reload, swap.reload, history.reload, models.reload, readiness.reload, training.reload]
  useEffect(() => {
    if (!moving) return
    const timer = setInterval(() => void Promise.all([reloadDuel(), reloadSwap(), reloadHistory(), reloadModels(), reloadReadiness(), reloadTraining()]), POLL_MS)
    return () => clearInterval(timer)
  }, [moving, reloadDuel, reloadSwap, reloadHistory, reloadModels, reloadReadiness, reloadTraining])
  // 학습의 시작 · 끝과 서빙 판은 엔진도 바꾼다 — 바뀐 것을 보면 데이터셋의 «쓰인 모델» 도 다시 읽는다.
  const basis = `${training.data?.enabled ? `${training.data.runs[0]?.run_id}:${training.data.runs[0]?.state}` : ''}|${models.data?.active_version ?? ''}`
  const settled = training.data !== undefined && models.data !== undefined
  const seenBasis = useRef<string | null>(null)
  const reloadDatasets = datasets.reload
  useEffect(() => {
    if (!settled) return
    if (seenBasis.current !== null && seenBasis.current !== basis) void reloadDatasets()
    seenBasis.current = basis
  }, [settled, basis, reloadDatasets])
  // 학습을 마무리하고 후보 판을 올리는 것은 학습 상태를 읽는 그 요청이다 — 탭을 열며 나란히 읽은 나머지는 그 앞의 모습일 수 있어
  // («v2 끝» 옆에 «배우는 중» · «새 판이 없습니다»), 방금 끝난 학습을 처음 보았으면 모두 한 번 더 읽는다.
  const reread = useEffectEvent(refresh)
  const firstRead = useRef<string | null>(null)
  const justFinished = training.data !== undefined && finishedJustNow(training.data)
  useEffect(() => {
    if (!settled || firstRead.current === scenarioId) return
    firstRead.current = scenarioId
    if (justFinished) reread()
  }, [settled, scenarioId, justFinished])
  // 격상 신호 — 권한 탭의 근거와 같은 창(서버가 준 일수)의 집계. 맨 위 «내가 할 일» 만 쓴다.
  const windowDays = authority.data?.evidence?.window_days ?? null
  const evidence = useResource(
    scenarioId && trainable && windowDays !== null ? `evidence|${scenarioId}|${windowDays}` : null,
    () => getMetrics(scenarioId, new Date().toISOString().slice(0, 10), windowDays ?? 1),
    '격상 근거 조회 실패',
  )
  // 읽는 양이 커서(16주) 주기로 다시 읽지 않는다 — 서빙 판이 바뀌면 새로 센다.
  const strictness = useResource(
    scenarioId && trainable && models.data ? `strictness|${scenarioId}|${models.data.active_version ?? ''}` : null,
    () => getStrictness(scenarioId),
    '확실함 표 조회 실패',
  )
  // 다시 읽기가 실패한 것은 마지막으로 읽은 값으로 — 맨 위를 흐리게 하고 언제 읽은 값인지 말한다.
  const latest = <T,>(r: { data: T | undefined; stale: { data: T } | null }) => r.data ?? r.stale?.data
  const read = { readiness, training, models, duel, swap } as const
  const staleTimes = Object.values(read).flatMap((r) => (r.stale ? [r.stale.at.getTime()] : []))
  const failed = new Set((Object.keys(read) as (keyof typeof read)[]).filter((k) => read[k].error !== null && read[k].stale === null))
  const top = modelsNow({
    readiness: latest(readiness),
    training: latest(training),
    models: latest(models),
    duel: latest(duel),
    swap: latest(swap),
    authority: latest(authority),
    signal: evidence.data ? evidenceSummary(evidence.data).signal : undefined,
    modelCalls: health.data?.judge_calls?.find((j) => j.role === 'ml'),
    nameOf: classNameOf(scenario),
    failed,
  })
  const [asking, setAsking] = useState<'any' | 'exam' | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const go = (target: NowTarget) => {
    if (target === 'authority') return onOpenAuthority?.(scenarioId)
    document.querySelector(`section[aria-label="${SECTION[target]}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const act = async (action: NowAction) => {
    if (action.do === 'go') return go(action.target)
    if (action.do === 'questions') return setAsking(action.exam ? 'exam' : 'any')
    setActionError(null)
    try {
      const result = await runWithPin?.(async (pin) => void (await startTraining(scenarioId, pin)))
      if (result === 'unauthorized') setActionError('PIN 이 올바르지 않습니다.')
      if (result === 'ok') refresh()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '학습 시작 실패')
    }
  }
  const photosOf = (exportId: string) => datasets.data?.datasets.find((d) => d.export_id === exportId)?.total
  // 기억은 이 시나리오의 것 — 사례 수 · 인코더 · 지은 때만 쓴다(날짜는 재생 칸의 것이라 오늘 아무 날이어도 같다).
  const memory = useResource(
    scenarioId ? `${scenarioId}|memory` : null,
    () => getMemory(scenarioId, new Date().toISOString().slice(0, 10)),
    '기억 조회 실패',
  )

  return (
    <div className="space-y-6">
      <select
        aria-label="시나리오"
        value={scenarioId}
        onChange={(e) => {
          setScenarioId(e.target.value)
          setActionError(null) // 앞 시나리오의 실패다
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

      {scenarioId && trainable && (
        <ModelsNowPanel
          now={top.now}
          cells={top.cells}
          onGo={go}
          onAct={(action) => void act(action)}
          canTrain={runWithPin !== undefined}
          staleSince={staleTimes.length > 0 ? new Date(Math.min(...staleTimes)) : null}
          failed={failed.size > 0}
          onRetry={refresh}
        />
      )}
      {actionError && <p className="rounded-lg bg-red-500/15 px-4 py-2 text-sm text-red-300">{actionError}</p>}

      {scenarioId && trainable && (
        <ModelSwapPanel key={`swap|${scenarioId}`} scenarioId={scenarioId} swap={swap} nameOf={classNameOf(scenario)} runWithPin={runWithPin} onChanged={refresh} />
      )}

      {scenarioId && trainable && (
        <ModelDuelPanel
          key={scenarioId}
          scenarioId={scenarioId}
          duel={duel}
          swap={latest(swap)}
          activeVersion={models.data?.active_version ?? undefined}
          nameOf={classNameOf(scenario)}
        />
      )}

      {scenarioId && trainable && <StrictnessPanel strictness={strictness} />}

      {scenarioId && trainable && (
        <ModelHistoryPanel key={`history|${scenarioId}`} scenarioId={scenarioId} history={history} photosOf={photosOf} nameOf={classNameOf(scenario)} />
      )}

      {runWithPin && (
        <JudgesPanel
          runWithPin={runWithPin}
          detail={{
            mlVersion: readiness.data?.active_version,
            memory: memory.data?.enabled ? { encoder: memory.data.encoder, cases: memory.data.cases, built_at: memory.data.built_at } : null,
          }}
        />
      )}

      {types.error && <div className="rounded-lg bg-red-600/90 px-4 py-2 text-sm">{types.error}</div>}

      {scenarioId && kind && !trainable && kind.not_trainable_because && (
        <p data-testid="not-trainable" className="rounded-2xl border border-slate-700 bg-slate-800/50 p-4 text-sm text-slate-400">
          학습 없음 — {kind.not_trainable_because}
        </p>
      )}

      {scenarioId && trainable && (
        <DatasetsPanel
          key={`datasets|${scenarioId}`}
          scenarioId={scenarioId}
          list={datasets}
          readiness={readiness.data ?? null}
          nameOf={classNameOf(scenario)}
          runWithPin={runWithPin}
          onChanged={refresh}
        />
      )}

      {scenarioId && trainable && (
        <TrainingPanel
          key={`training|${scenarioId}`}
          scenarioId={scenarioId}
          training={training}
          activeVersion={readiness.data?.active_version}
          belowRecommended={readiness.data?.build_ready === false}
          runWithPin={runWithPin}
          onChanged={refresh}
          datasets={datasets.data?.datasets}
          freshCount={
            readiness.data
              ? readiness.data.classes.reduce((sum, c) => sum + c.count, 0) - (readiness.data.selection?.untaught ?? []).reduce((sum, c) => sum + c.count, 0)
              : null
          }
          nameOf={classNameOf(scenario)}
        />
      )}

      {scenarioId && trainable && (
        <ModelVersionsPanel
          key={`versions|${scenarioId}`}
          scenarioId={scenarioId}
          models={models}
          datasets={datasets.data?.datasets}
          classes={readiness.data?.classes}
          nameOf={classNameOf(scenario)}
          runWithPin={runWithPin}
          onChanged={refresh}
        />
      )}

      {asking && scenario && (
        <div role="dialog" aria-label="문제 풀기" className="fixed inset-0 z-50 flex flex-col bg-slate-900 text-slate-100">
          <header className="flex items-center justify-between border-b border-slate-700 px-6 py-4">
            <h1 className="text-lg font-semibold">{asking === 'exam' ? '시험 문제' : '사진 확인'} — {scenario.name}</h1>
            <button
              type="button"
              onClick={() => {
                setAsking(null)
                refresh()
              }}
              className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-600"
            >
              학습 · 모델로
            </button>
          </header>
          <main className="flex-1 overflow-y-auto p-6">
            <QuestionCard key={scenario.scenario_id} scenario={scenario} exam={asking === 'exam'} />
          </main>
        </div>
      )}
    </div>
  )
}

/** 맨 위의 칸이 가리키는 같은 탭의 칸(섹션의 aria-label). */
const SECTION: Record<Exclude<NowTarget, 'authority'>, string> = {
  judges: '판정원 연결 상태',
  datasets: '학습 데이터셋',
  training: '전용 모델 학습',
  duel: '모델 겨루기',
  models: '모델 판',
  swap: '모델 교체',
}
