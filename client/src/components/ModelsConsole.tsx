import { useState } from 'react'

import type { RunWithPin } from '../hooks/usePin'
import { useResource } from '../hooks/useResource'
import { getDatasetSummary, getMemory, getTrainingReadiness, listModels, listScenarioTypes } from '../lib/api'
import { classNameOf } from '../lib/labels'
import { typeOf } from '../lib/scenarioTypes'
import { readinessLine } from '../lib/training'
import type { Scenario } from '../lib/types'
import { DatasetsPanel } from './DatasetsPanel'
import { JudgesPanel } from './JudgesPanel'
import { ModelVersionsPanel } from './ModelVersionsPanel'
import { TrainingPanel } from './TrainingPanel'

/**
 * 학습 · 모델 탭 — 플라이휠 한 바퀴 가운데 «라벨 다음» 을 한 자리에서 본다(시안 `flywheel-console.html` ② ~ ⑤, 원장 D-153):
 * 판정원 연결 상태 · 데이터셋 · 학습 · 모델 판. 권한 근거(⑥)와 PIN(⑦)은 이미 각자의 탭에 있다.
 * 메트릭(관측)과 나눈 이유: 이 탭은 관리자가 무언가를 바꾸는 곳이고(PIN), 메트릭 탭은 날짜별로 읽는 곳이다.
 */
export function ModelsConsole({
  scenarios,
  initialScenarioId,
  runWithPin,
}: {
  scenarios: Scenario[]
  initialScenarioId: string | null
  /** 있으면 학습 시작 · 승격 같은 변경 단추가 보인다(관리 PIN). 없으면 읽기만. */
  runWithPin?: RunWithPin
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
  const refresh = () => void Promise.all([readiness.reload(), datasets.reload(), models.reload()])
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
          activeVersion={readiness.data?.active_version}
          belowRecommended={readiness.data?.build_ready === false}
          runWithPin={runWithPin}
          onChanged={refresh}
        />
      )}

      {readiness.data && <ReadinessLine line={readinessLine(readiness.data, classNameOf(scenario))} />}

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
