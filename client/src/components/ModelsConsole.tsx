import { useEffect, useState } from 'react'

import type { RunWithPin } from '../hooks/usePin'
import { useResource } from '../hooks/useResource'
import { getAuthority, getDatasetSummary, getMemory, getMetrics, getModelDuel, getModelSwap, getTraining, getTrainingReadiness, listModels, listScenarioTypes } from '../lib/api'
import { evidenceSummary } from '../lib/authority'
import { classNameOf } from '../lib/labels'
import { overview, type OverviewTarget } from '../lib/overview'
import { typeOf } from '../lib/scenarioTypes'
import { readinessLine } from '../lib/training'
import type { Scenario } from '../lib/types'
import { DatasetsPanel } from './DatasetsPanel'
import { JudgesPanel } from './JudgesPanel'
import { ModelDuelPanel } from './ModelDuelPanel'
import { ModelSwapPanel } from './ModelSwapPanel'
import { ModelVersionsPanel } from './ModelVersionsPanel'
import { OverviewPanel } from './OverviewPanel'
import { TrainingPanel } from './TrainingPanel'

/** 겨루기 · 교체는 엔진의 점검이 한다 — 곧 바뀔 것이 있는 동안만 다시 읽는다. */
const POLL_MS = 30_000

/**
 * 학습 · 모델 탭 — 플라이휠 한 바퀴 가운데 «라벨 다음» 을 한 자리에서 본다(시안 `flywheel-console.html` ① ~ ⑤):
 * 개요(다음 걸음 하나 + 다섯 칸) · 판정원 연결 상태 · 데이터셋 · 학습 · 모델 판. 권한 근거(⑥)와 PIN(⑦)은 이미 각자의 탭에 있다.
 * 메트릭(관측)과 나눈 이유: 이 탭은 관리자가 무언가를 바꾸는 곳이고(PIN), 메트릭 탭은 날짜별로 읽는 곳이다.
 */
export function ModelsConsole({
  scenarios,
  initialScenarioId,
  runWithPin,
  onOpenAuthority,
}: {
  scenarios: Scenario[]
  initialScenarioId: string | null
  /** 있으면 학습 시작 · 승격 같은 변경 단추가 보인다(관리 PIN). 없으면 읽기만. */
  runWithPin?: RunWithPin
  /** 개요의 권한 칸을 누르면 — 이 시나리오의 권한 탭으로(없으면 칸이 아무 데도 가지 않는다). */
  onOpenAuthority?: (scenarioId: string) => void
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
  const authority = useResource(scenarioId && trainable ? `authority|${scenarioId}` : null, () => getAuthority(scenarioId), '권한 단계 조회 실패')
  const refresh = () => void Promise.all([readiness.reload(), datasets.reload(), models.reload(), training.reload(), duel.reload(), swap.reload(), authority.reload()])
  const watching = swap.data?.watch !== undefined && !swap.data.watch.outcome
  const moving = duel.data?.state === 'ready' || duel.data?.state === 'failed' || watching || (swap.data?.winner !== undefined && !swap.data.winner.why_not)
  const [reloadDuel, reloadSwap, reloadModels, reloadReadiness] = [duel.reload, swap.reload, models.reload, readiness.reload]
  useEffect(() => {
    if (!moving) return
    const timer = setInterval(() => void Promise.all([reloadDuel(), reloadSwap(), reloadModels(), reloadReadiness()]), POLL_MS)
    return () => clearInterval(timer)
  }, [moving, reloadDuel, reloadSwap, reloadModels, reloadReadiness])
  // 격상 신호 — 권한 탭의 근거와 같은 창(서버가 준 일수)의 집계. 개요의 권한 칩만 쓴다.
  const windowDays = authority.data?.evidence?.window_days ?? null
  const evidence = useResource(
    scenarioId && trainable && windowDays !== null ? `evidence|${scenarioId}|${windowDays}` : null,
    () => getMetrics(scenarioId, new Date().toISOString().slice(0, 10), windowDays ?? 1),
    '격상 근거 조회 실패',
  )
  // 다시 읽기가 실패한 칸은 마지막으로 읽은 값으로 — 개요 전체를 흐리게 하고 그 사실을 말한다.
  const latest = <T,>(r: { data: T | undefined; stale: { data: T } | null }) => r.data ?? r.stale?.data
  const anyStale = [readiness, datasets, models, training, authority].some((r) => r.stale !== null)
  const read = { labels: readiness, datasets, training, models, authority } as const
  const failed = new Set(
    (Object.keys(read) as (keyof typeof read)[]).filter((k) => read[k].error !== null && read[k].stale === null),
  )
  const summary = overview({
    readiness: latest(readiness),
    datasets: latest(datasets),
    training: latest(training),
    models: latest(models),
    authority: latest(authority),
    duel: latest(duel),
    swap: latest(swap),
    signal: evidence.data ? evidenceSummary(evidence.data).signal : undefined,
    nameOf: classNameOf(scenario),
    failed,
  })
  const go = (target: OverviewTarget) => {
    if (target === 'authority') return onOpenAuthority?.(scenarioId)
    document.querySelector(`section[aria-label="${SECTION[target]}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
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
        onChange={(e) => setScenarioId(e.target.value)}
        className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white"
      >
        {scenarios.map((s) => (
          <option key={s.scenario_id} value={s.scenario_id}>
            {s.name}
          </option>
        ))}
      </select>

      {scenarioId && trainable && <OverviewPanel cells={summary.cells} next={summary.next} onGo={go} stale={anyStale} failed={failed.size > 0} onRetry={refresh} />}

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
          scenarioId={scenarioId}
          training={training}
          activeVersion={readiness.data?.active_version}
          belowRecommended={readiness.data?.build_ready === false}
          runWithPin={runWithPin}
          onChanged={refresh}
          datasets={datasets.data?.datasets}
          freshCount={readiness.data ? readiness.data.classes.reduce((sum, c) => sum + c.count, 0) : null}
        />
      )}

      {/* 자동 재학습이 켜져 있으면 «언제 배우나» 는 학습 칸의 자동 판정이 말한다 — 서빙 판 기준의 이 줄은 이미 배운 라벨로 재학습을 권할 수 있다. */}
      {readiness.data && !training.data?.auto?.enabled && <ReadinessLine line={readinessLine(readiness.data, classNameOf(scenario))} />}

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

      {scenarioId && trainable && (
        <ModelVersionsPanel
          scenarioId={scenarioId}
          models={models}
          datasets={datasets.data?.datasets}
          runWithPin={runWithPin}
          onChanged={refresh}
        />
      )}
    </div>
  )
}

/** 개요 칸이 가리키는 같은 탭의 칸(섹션의 aria-label). */
const SECTION: Record<Exclude<OverviewTarget, 'authority'>, string> = {
  judges: '판정원 연결 상태',
  datasets: '학습 데이터셋',
  training: '전용 모델 학습',
  models: '모델 판',
  swap: '모델 교체',
}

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
