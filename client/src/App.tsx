import { useEffect, useEffectEvent, useMemo, useState } from 'react'

import { NoScenario } from './components/NoScenario'
import { ScenarioPick } from './components/ScenarioPick'
import { OfflineStartBanner } from './components/OfflineStartBanner'
import { SimulatedBanner } from './components/SimulatedBanner'
import { CameraView } from './components/CameraView'
import { Console } from './components/Console'
import { QuestionCard } from './components/QuestionCard'
import { ResultsBrowser } from './components/ResultsBrowser'
import { useLastGood } from './hooks/useLastGood'
import { useResource } from './hooks/useResource'
import {
  clearStoredScenarioId,
  getStoredScenarioId,
  operableScenarios,
  resolveActiveScenario,
  setStoredScenarioId,
} from './lib/activeScenario'
import { listScenarios } from './lib/api'
import { getCaptureMode, setCaptureMode, type CaptureMode } from './lib/captureMode'
import { getDeviceLabel, setDeviceLabel } from './lib/deviceIdentity'
import { DEFAULT_MOTION_CONFIG, type MotionConfig } from './lib/motion'
import { fromScenarioRoi } from './lib/roi'
import { loadScenarioCache, saveScenarioCache } from './lib/scenarioCache'
import type { Scenario } from './lib/types'
import { isCounting } from './lib/counting'
import { isClassification } from './lib/classification'
import { isVerification, reactionClassesOf } from './lib/verification'
import { classNameOf, labelsOf } from './lib/labels'

/** 목록을 다시 읽는 주기 — 다른 기기에서 만들거나 고친 시나리오가 켜 둔 태블릿에 이 안에 닿는다. */
const SCENARIO_REFRESH_MS = 60_000

/** 시나리오 캡처 설정 → 모션 감지 config. downscaleWidth 는 시나리오에 없으므로 클라 기본 보존. */
function toMotionConfig(s: Scenario): MotionConfig {
  return {
    motionThreshold: s.motion_threshold,
    stillFrames: s.still_frames,
    downscaleWidth: DEFAULT_MOTION_CONFIG.downscaleWidth,
  }
}

export default function App() {
  // 목록 로드에 실패해도 화면은 뜬다(서버 미가동 등) — 다만 «읽지 못함» 을 «하나도 없음» 으로 보이지 않는다.
  const scenarioList = useResource('scenarios', listScenarios, '목록 로드 실패')
  const loaded = !scenarioList.loading
  // 한 번 읽힌 목록은 다시 읽기가 실패해도 쥐고 간다 — 서버가 잠깐 닿지 않았다고 돌던 운영 화면을 내리지 않는다.
  const liveScenarios = useLastGood(scenarioList.data)
  // 오프라인 시작 — 한 번도 못 읽은 채 서버가 안 닿으면, 기기에 저장된 마지막 목록으로 촬영만 한다(판정은 연결된 뒤 서버가).
  const [cache] = useState(() => loadScenarioCache())
  const offlineStart = liveScenarios === undefined && scenarioList.error !== null && cache !== null
  const knownScenarios = liveScenarios ?? (offlineStart ? cache.scenarios : undefined)
  // 읽을 수도 저장된 것도 없는 실패만 실패 화면으로 보인다.
  const loadError = knownScenarios === undefined ? scenarioList.error : null
  // 성공적으로 읽은 목록을 기기에 갱신해 둔다(외부 저장소와 맞추는 일 — 상태가 아니다).
  useEffect(() => {
    if (scenarioList.data) saveScenarioCache(scenarioList.data)
  }, [scenarioList.data])
  // 켜 둔 동안 주기적으로 다시 읽는다. 오프라인 시작 동안은 더 자주 — 연결이 돌아오면 서버 목록으로 바뀌고 경고가 걷힌다.
  const reloadScenarios = useEffectEvent(() => void scenarioList.reload())
  useEffect(() => {
    const timer = window.setInterval(reloadScenarios, offlineStart ? 15_000 : SCENARIO_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [offlineStart])
  const scenarios = useMemo(() => operableScenarios(knownScenarios ?? []), [knownScenarios])
  // 작업자가 고른 시나리오 id — 실제 활성 시나리오는 live 목록에서 해석한다(삭제 · 최초 실행 · 전체 삭제 흡수).
  const [activeId, setActiveId] = useState<string | null>(() => getStoredScenarioId())
  const [showAdmin, setShowAdmin] = useState(false)
  const [captureMode, setCaptureModeState] = useState<CaptureMode>(() => getCaptureMode())
  const [deviceLabel, setDeviceLabelState] = useState<string>(() => getDeviceLabel())
  const [showTodayList, setShowTodayList] = useState(false)
  // 미결 캡처 장부에서 «결과 조회에서 열기» 로 들어온 결과 — 오늘 이력이 그 결과를 열고 시작한다.
  const [openImageId, setOpenImageId] = useState<string | undefined>(undefined)
  const [showQuestions, setShowQuestions] = useState(false)
  // 오투입 확인의 기대 품번 — 작업지시가 바뀔 때 작업자가 고친다(MES 연동 전). 저장하지 않는다: 지난 작업의 품번이
  // 다음 실행에 남아 잘못 대조되지 않게.
  const [expectedPart, setExpectedPart] = useState('')

  function toggleCaptureMode() {
    const next: CaptureMode = captureMode === 'auto' ? 'manual' : 'auto'
    setCaptureModeState(next)
    setCaptureMode(next)
  }

  function updateDeviceLabel(label: string) {
    setDeviceLabelState(label)
    setDeviceLabel(label)
  }

  const active = loaded ? resolveActiveScenario(scenarios, activeId) : null
  const activeScenarioId = active?.scenario_id ?? null
  // 하나뿐이라 저절로 고른 시나리오도 고른 것으로 묶는다 — 묶지 않으면 앞에 놓이는 새 시나리오가 생긴 순간 다른 기준으로 넘어간다.
  // 하나도 없으면 고른 것을 잊는다 — 다음에 만든 첫 시나리오를 바로 쓴다.
  if (activeId === null && activeScenarioId !== null) setActiveId(activeScenarioId)
  if (activeId !== null && knownScenarios !== undefined && scenarios.length === 0) setActiveId(null)

  // 저장소를 해석된 활성 시나리오에 맞춘다 — 다음 실행이 지금 보이는 시나리오로 시작하게.
  // 목록을 읽지 못했을 때는 건드리지 않는다 — 서버가 잠깐 닿지 않았다고 작업자가 고른 시나리오를 잊으면, 다음 실행이 고르지 않은
  // 첫 시나리오(다른 판정 기준)로 조용히 시작한다.
  useEffect(() => {
    if (!loaded || loadError !== null) return
    if (activeScenarioId !== null) setStoredScenarioId(activeScenarioId)
    else if (scenarios.length === 0) clearStoredScenarioId()
  }, [loaded, loadError, activeScenarioId, scenarios])
  // worker 재생성을 막기 위해 config 객체를 active 기준으로 안정화.
  // ⚠️ 모든 Hook 은 조건부 return 위에 둔다 — admin 전환 시 hook 수가 달라지면 안 된다(Rules of Hooks).
  const motionConfig = useMemo(() => (active ? toMotionConfig(active) : null), [active])
  // 다중 분류의 선언된 클래스 — 훅 의존성이라 active 가 같으면 같은 배열이어야 한다(새 배열이면 캡처 콜백이 매 렌더 바뀐다).
  const activeClasses = useMemo(() => (active && isClassification(active) ? (active.classes ?? []) : null), [active])
  // 검사인데 반응이 정해진 클래스가 있으면 결과 v2 로 판정해야 반응을 받는다(v1 은 동결 — 반응이 없다).
  const activeReactionClasses = useMemo(() => (active ? reactionClassesOf(active) : null), [active])

  function selectScenario(id: string) {
    setActiveId(id)
  }

  // 관리 · 오늘 이력 · 사진 확인은 운영 화면 «위에» 덮는다 — 운영 화면을 내리면 카메라가 끊기고, 판정을 기다리던 차단 게이트와 판정 결과가 사라진다.
  // 덮여 있는 동안은 자동 촬영만 멈춘다.
  const overlaid = showAdmin || showTodayList || showQuestions

  return (
    <div className="flex h-screen w-full flex-col bg-black">
      <SimulatedBanner />
      {offlineStart && cache && <OfflineStartBanner syncedAt={cache.syncedAt} />}
      <div className="relative min-h-0 w-full flex-1 overflow-hidden">
      {active && motionConfig ? (
        <CameraView
          scenarioId={active.scenario_id}
          scenarioName={active.name}
          roi={fromScenarioRoi(active.roi)}
          motionConfig={motionConfig}
          minSharpness={active.min_sharpness}
          captureMode={captureMode}
          expectedPart={isVerification(active) ? expectedPart : null}
          classes={activeClasses}
          reactionClasses={activeReactionClasses}
          labels={labelsOf(active)}
          nameOf={classNameOf(active)}
          paused={showAdmin ? 'admin' : overlaid}
          onOpenResult={(entry) => {
            setOpenImageId(entry.imageId)
            setShowTodayList(true)
          }}
          onOpenRecent={(imageId) => {
            setOpenImageId(imageId)
            setShowTodayList(true)
          }}
        />
      ) : scenarios.length > 0 && loaded ? (
        <ScenarioPick scenarios={scenarios} gone={activeId !== null} onPick={selectScenario} />
      ) : (
        <NoScenario loaded={loaded} error={loadError} onAdmin={() => setShowAdmin(true)} onRetry={() => void scenarioList.reload()} />
      )}

      {/* 우상단 컨트롤: 촬영 모드 + 태블릿 라벨 + 활성 시나리오 선택 + 관리 진입 */}
      <div className="absolute inset-x-4 top-4 z-10 flex flex-wrap items-center justify-end gap-2">
        {/* 켜고 끄는 스위치 — «자동» 한 낱말로는 지금 상태인지 누르면 될 상태인지 읽히지 않는다. */}
        <button
          role="switch"
          aria-checked={captureMode === 'auto'}
          onClick={toggleCaptureMode}
          className="min-h-11 whitespace-nowrap rounded-full bg-black/60 px-4 py-2 text-sm font-medium text-white backdrop-blur hover:bg-black/80"
        >
          자동 촬영 {captureMode === 'auto' ? '켬' : '끔'}
        </button>
        {active && isVerification(active) && (
          <input
            value={expectedPart}
            onChange={(e) => setExpectedPart(e.target.value)}
            placeholder="기대 품번"
            aria-label="기대 품번"
            maxLength={128}
            className="min-h-11 w-36 rounded-full bg-amber-700/90 px-3 py-2 text-sm font-semibold text-white placeholder-white/70 backdrop-blur focus:outline-none"
          />
        )}
        <input
          value={deviceLabel}
          onChange={(e) => updateDeviceLabel(e.target.value)}
          placeholder="이 태블릿"
          className="min-h-11 w-28 rounded-full bg-black/60 px-3 py-2 text-sm text-white placeholder-white/50 backdrop-blur focus:outline-none"
        />
        {scenarios.length > 1 && active && (
          <select
            value={active.scenario_id}
            onChange={(e) => selectScenario(e.target.value)}
            className="min-h-11 rounded-full bg-black/60 px-3 py-2 text-sm font-medium text-white backdrop-blur focus:outline-none"
          >
            {scenarios.map((s) => (
              <option key={s.scenario_id} value={s.scenario_id} className="bg-slate-800">
                {s.name}
              </option>
            ))}
          </select>
        )}
        {active && !isVerification(active) && !isCounting(active) && (
          <button
            onClick={() => setShowQuestions(true)}
            className="min-h-11 whitespace-nowrap rounded-full bg-black/60 px-4 py-2 text-sm font-medium text-white backdrop-blur hover:bg-black/80"
          >
            사진 확인
          </button>
        )}
        {active && (
          <button
            onClick={() => setShowTodayList(true)}
            className="min-h-11 whitespace-nowrap rounded-full bg-black/60 px-4 py-2 text-sm font-medium text-white backdrop-blur hover:bg-black/80"
          >
            오늘 이력
          </button>
        )}
        <button
          onClick={() => setShowAdmin(true)}
          className="min-h-11 whitespace-nowrap rounded-full bg-black/60 px-4 py-2 text-sm font-medium text-white backdrop-blur hover:bg-black/80"
        >
          관리
        </button>
      </div>

      {showQuestions && active && (
        <div className="fixed inset-0 z-30 flex flex-col bg-slate-900 text-slate-100">
          <header className="flex items-center justify-between border-b border-slate-700 px-6 py-4">
            <h1 className="text-lg font-semibold">사진 확인 — {active.name}</h1>
            <button
              onClick={() => setShowQuestions(false)}
              className="min-h-11 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-600"
            >
              운영 화면
            </button>
          </header>
          <main className="flex-1 overflow-y-auto p-6">
            <QuestionCard key={active.scenario_id} scenario={active} />
          </main>
        </div>
      )}

      {showTodayList && active && (
        <div className="fixed inset-0 z-30 flex flex-col bg-slate-900 text-slate-100">
          <header className="flex items-center justify-between border-b border-slate-700 px-6 py-4">
            <h1 className="text-lg font-semibold">
              이력 — {active.name}
            </h1>
            <button
              onClick={() => {
                setShowTodayList(false)
                setOpenImageId(undefined)
              }}
              className="min-h-11 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-600"
            >
              운영 화면
            </button>
          </header>
          <main className="flex-1 overflow-y-auto p-6">
            <ResultsBrowser
              scenarios={scenarios}
              initialScenarioId={active.scenario_id}
              lockedScenarioId={active.scenario_id}
              openImageId={openImageId}
            />
          </main>
        </div>
      )}

      {showAdmin && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-slate-900">
          <Console
            onClose={() => setShowAdmin(false)}
            onChanged={() => void scenarioList.reload()}
            activeScenarioId={activeScenarioId}
            onActivate={selectScenario}
          />
        </div>
      )}
      </div>
    </div>
  )
}
