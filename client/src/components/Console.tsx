import { useCallback, useEffect, useState } from 'react'
import '@uplatform/brand'

import { createScenario, deleteScenario, getAdminStatus, listScenarios, updateScenario } from '../lib/api'
import { derivedScenarioId, isValidScenarioId, needsExplicitScenarioId } from '../lib/scenarioId'
import { usePin, type PinRunResult } from '../hooks/usePin'
import { useResource } from '../hooks/useResource'
import { DeleteScenarioDialog } from './DeleteScenarioDialog'
import { ScenarioTypeField } from './ScenarioTypeField'
import { AdminSetup } from './AdminSetup'
import { PinChangePanel } from './PinChangePanel'
import { ProductNotice } from './ProductNotice'
import { countDraftOf, countLine, EMPTY_COUNT_DRAFT, EXTRA_POLICIES, parseCountDraft, type CountDraft } from '../lib/counting'
import { defectsOf } from '../lib/defectClasses'
import {
  classDraftsError,
  classDraftsOf,
  classesOfInspectionDrafts,
  emptyInspectionDrafts,
  inspectionClassesToSend,
  inspectionDraftsError,
  inspectionDraftsOf,
  classesOfDrafts,
  classSummary,
  emptyClassDrafts,
  sameClassDrafts,
  type ClassDraft,
} from '../lib/classification'
import { ClassesField } from './ClassesField'
import { emptyStream, outputsAfter, ruleSentence, streamDraftError, streamDraftOf, streamFieldsOf, type StreamDraft } from '../lib/streamScenario'
import { distanceUpdateInput } from '../lib/memory'
import { DEFAULT_MOTION_CONFIG } from '../lib/motion'
import { DEFAULT_ROI, fromScenarioRoi, toScenarioRoi, type Roi } from '../lib/roi'
import type { Scenario } from '../lib/types'
import { CriteriaTrialPanel } from './CriteriaTrialPanel'
import { classNameOf } from '../lib/labels'
import { savedScenarioInput } from '../lib/scenarioInput'
import { AuthorityPanel } from './AuthorityPanel'
import { LabelAudit } from './LabelAudit'
import { DataVolumePanel } from './DataVolumePanel'
import { SimulatedBanner } from './SimulatedBanner'
import { ModelsConsole } from './ModelsConsole'
import { EdgeNodesPanel } from './EdgeNodesPanel'
import { EventsStatusPanel } from './EventsStatusPanel'
import { MetricsDashboard } from './MetricsDashboard'
import { ReferenceGallery } from './ReferenceGallery'
import { RetentionPanel } from './RetentionPanel'
import { DaySummary } from './DaySummary'
import { JudgesPanel } from './JudgesPanel'
import { ResultsBrowser } from './ResultsBrowser'
import { StreamEditor } from './StreamEditor'
import { RoiEditor } from './RoiEditor'

const DEFAULT_MIN_SHARPNESS = 100
const DEFAULT_MAX_IMAGE_DIMENSION = 0 // 0 = 축소 없음(원본) — 서버 기본과 정합
const DEFAULT_REFERENCE_CAP = 4 // 라벨당 — 서버 기본과 정합

/** 해상도 레버 이산 프리셋(longest-side px). 0 = 원본. 측정 비단조 → 의미있는 지점만 노출. */
const RESOLUTION_PRESETS: { value: number; label: string }[] = [
  { value: 0, label: '원본' },
  { value: 768, label: '768' },
  { value: 512, label: '512' },
  { value: 384, label: '384' },
  { value: 256, label: '256' },
  { value: 128, label: '128' },
]

type Tab = 'scenarios' | 'day' | 'results' | 'metrics' | 'models' | 'audit' | 'authority' | 'retention' | 'nodes' | 'pin'

interface ConsoleProps {
  /** 운영 화면으로 복귀. */
  onClose: () => void
  /** 시나리오 목록이 바뀌면 상위(App)가 다시 로드하도록 알린다. */
  onChanged: () => void
  /** 결과 조회 탭의 기본 시나리오(운영 활성 시나리오). */
  activeScenarioId: string | null
  /** 이 태블릿의 운영 화면이 쓸 시나리오를 바꾼다. */
  onActivate: (scenarioId: string) => void
}

interface DraftScenario {
  id?: string // 있으면 수정, 없으면 생성
  /** 생성할 때 정하는 id(선택) — 비우면 서버가 이름에서 만든다. */
  newId?: string
  name: string
  criteria: string
  roi: Roi
  motionThreshold: number
  stillFrames: number
  minSharpness: number
  maxImageDimension: number
  referenceCap: number
  /** 외부(클라우드) 오라클 송출 허용 — 보이는 토글. 수정할 때 저장된 값에서 시작해 그대로 다시 보낸다(말없이 바뀌지 않게). */
  allowCloudEgress: boolean
  /** 시나리오 유형 — 검사(OK/NG) · 오투입 확인(기대 품번과 일치/불일치) · 개수 세기(기대 개수와 견줌). */
  type: ScenarioType
  /** 수정 시작 때의 유형 — 바뀌었을 때만 type 을 보낸다(생략하면 서버가 저장된 값을 유지). */
  originalType?: ScenarioType
  /** 검사(type=inspection)의 줄 — 맨 위 정상(OK) 하나 + 불량 유형 하나 이상. */
  inspectionDrafts: ClassDraft[]
  /** 수정 시작 때의 검사 줄(검사가 아니었으면 서버가 파생하는 시작 줄) — 다를 때만 classes 를 보낸다. */
  originalInspectionDrafts: ClassDraft[]
  /** 개수 세기(type=counting) 입력란. */
  count: CountDraft
  /** 다중 분류(type=classification)의 클래스 편집 줄. */
  classDrafts: ClassDraft[]
  /** 수정 시작 때의 클래스 줄 — 바뀌었거나 유형을 선별로 바꿨을 때만 classes 를 보낸다. */
  originalClassDrafts: ClassDraft[]
  /** 저장된 시나리오의 유형을 바꾸는 저장을 작업자가 확인했는가 — 바꾸면 유형에 묶인 클래스 · 판정 단이 지워진다. */
  typeChangeConfirmed?: boolean
  /** 영상 감시(type=monitoring)의 카메라 · 구역 · 규칙. */
  stream: StreamDraft
}

/** 시나리오 유형 — 이 화면이 고를 수 있는 것은 'inspection' · 'verification' · 'counting' · 'classification' · 'monitoring'(새로 만들 때만)이고, 모르는 유형(서버가 더 지은 것)은 그대로 둔다. */
type ScenarioType = string

/**
 * 관리 콘솔 — **무인증 진입** + 탭(시나리오 / 결과 조회).
 *
 * 읽기(시나리오 목록·결과 조회)는 무인증이므로 진입 게이트가 없다. PIN 은 변경(저장·삭제·업로드)
 * 시점에 lazy 수집한다({@link usePin}) — 콘솔이 PIN 모달을 단일 소유하고, 모든 변경이 같은
 * runWithPin 메커니즘을 거친다(시나리오·기준이미지 공통).
 */
export function Console({ onClose, onChanged, activeScenarioId, onActivate }: ConsoleProps) {
  const [tab, setTab] = useState<Tab>('scenarios')
  // 한 탭이 다른 탭으로 넘길 때(보존 삭제 → 데이터셋, 개요 → 권한) 그 시나리오 — 없으면 운영 화면의 시나리오로 연다.
  // 하루 요약에서 건너온 이력 — 탭을 직접 누르면 지운다.
  const [opened, setOpened] = useState<{ scenarioId: string; day: string; hour: number | null; review?: boolean; only?: string[] } | null>(null)
  /** 하루 요약에서 이력으로 건너간 날 — 돌아오면 그날부터 다시 본다. */
  const [summaryDay, setSummaryDay] = useState<string | null>(null)
  // 관리 화면에서 마지막으로 고른 시나리오 — 탭을 옮겨도 그대로 둔다. 되돌아가면 엉뚱한 라인의 권한이나 보존을 바꾸게 된다.
  const [pickedScenarioId, setPickedScenarioId] = useState<string | null>(null)
  const focusScenarioId = pickedScenarioId ?? activeScenarioId
  const jump = (to: Tab, scenarioId: string) => {
    setPickedScenarioId(scenarioId)
    setTab(to)
  }
  const { data, error, reload: reloadList } = useResource('scenarios', listScenarios, '목록 로드 실패')
  const scenarios = data ?? []
  // 최초 설정 필요 여부(null = 확인 중). setup_required 면 관리 콘솔 대신 부트스트랩 화면을 띄운다.
  const [setupRequired, setSetupRequired] = useState<boolean | null>(null)
  const [pinChangeable, setPinChangeable] = useState(false)
  const { runWithPin, prompting, submitPin, cancelPin, rememberPin } = usePin()

  // 변경 뒤 다시 읽기 — 운영 화면의 시나리오 목록도 함께 새로 읽게 한다.
  const reload = useCallback(async () => {
    await reloadList()
    onChanged()
  }, [reloadList, onChanged])

  // PIN 미설정 상태를 감지해 최초 설정 화면 노출 여부를 결정한다(부트스트랩). 조회 실패 시엔
  // 게이트하지 않는다(콘솔 정상 진입 — 변경 시점의 PIN 프롬프트/503 이 fallback).
  useEffect(() => {
    getAdminStatus()
      .then((s) => {
        setSetupRequired(s.setup_required)
        setPinChangeable(s.pin_changeable ?? false)
      })
      .catch(() => setSetupRequired(false))
  }, [])

  if (setupRequired === null) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-slate-900 text-slate-400">
        불러오는 중…
      </div>
    )
  }

  if (setupRequired) {
    return (
      <AdminSetup
        onDone={(pin) => {
          rememberPin(pin) // 방금 정한 PIN 을 첫 저장에서 다시 묻지 않는다
          setSetupRequired(false)
          setPinChangeable(true)
          void reload()
        }}
      />
    )
  }

  return (
    <div className="flex min-h-screen w-full flex-col bg-slate-900 text-slate-100">
      <SimulatedBanner />
      <header className="flex items-center justify-between gap-3 border-b border-slate-700 px-6 py-4">
        {/* 좁은 화면에서는 탭 줄이 가로로 넘친다(글자 단위 줄바꿈 대신) — 탭 이름은 한 줄을 지킨다. */}
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
          <TabButton active={tab === 'scenarios'} onClick={() => setTab('scenarios')}>
            시나리오
          </TabButton>
          <TabButton active={tab === 'day'} onClick={() => setTab('day')}>
            하루 요약
          </TabButton>
          <TabButton
            active={tab === 'results'}
            onClick={() => {
              setOpened(null)
              setTab('results')
            }}
          >
            결과 조회
          </TabButton>
          <TabButton active={tab === 'metrics'} onClick={() => setTab('metrics')}>
            메트릭
          </TabButton>
          <TabButton active={tab === 'models'} onClick={() => setTab('models')}>
            학습 · 모델
          </TabButton>
          <TabButton active={tab === 'audit'} onClick={() => setTab('audit')}>
            라벨 감사
          </TabButton>
          <TabButton active={tab === 'authority'} onClick={() => setTab('authority')}>
            권한 단계
          </TabButton>
          <TabButton active={tab === 'retention'} onClick={() => setTab('retention')}>
            보존
          </TabButton>
          <TabButton active={tab === 'nodes'} onClick={() => setTab('nodes')}>
            노드
          </TabButton>
          <TabButton active={tab === 'pin'} onClick={() => setTab('pin')}>
            PIN
          </TabButton>
        </div>
        <button
          onClick={onClose}
          className="shrink-0 whitespace-nowrap rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-600"
        >
          운영 화면
        </button>
      </header>

      {error && <div className="mx-6 mt-4 rounded-lg bg-red-600/90 px-4 py-2 text-sm">{error}</div>}

      <main className="flex-1 p-6">
        {tab === 'scenarios' ? (
          <ScenarioManager
            scenarios={scenarios}
            reload={reload}
            runWithPin={runWithPin}
            activeScenarioId={activeScenarioId}
            onActivate={onActivate}
            onOpenNodes={() => setTab('nodes')}
          />
        ) : tab === 'results' ? (
          <ResultsBrowser
            key={opened === null ? '' : `${opened.scenarioId}|${opened.day}|${opened.hour}|${opened.review ?? false}|${opened.only?.join() ?? ''}`}
            scenarios={scenarios}
            initialScenarioId={opened?.scenarioId ?? focusScenarioId}
            onPick={setPickedScenarioId}
            startDay={opened?.day}
            startHour={opened?.hour}
            startReview={opened?.review}
            startOnly={opened?.only}
            runWithPin={runWithPin}
          />
        ) : tab === 'day' ? (
          <DaySummary
            scenarios={scenarios}
            startDay={summaryDay}
            judgeStatus={<JudgesPanel runWithPin={runWithPin} />}
            onOpen={(scenarioId, day, hour, review, only) => {
              setSummaryDay(day)
              setPickedScenarioId(scenarioId)
              setOpened({ scenarioId, day, hour, review, only })
              setTab('results')
            }}
          />
        ) : tab === 'metrics' ? (
          <>
            <DataVolumePanel />
            <EventsStatusPanel runWithPin={runWithPin} />
            <MetricsDashboard
              scenarios={scenarios}
              initialScenarioId={focusScenarioId}
              onPick={setPickedScenarioId}
              onApplyMemoryDistance={async (scenario, distance) => {
                const result = await runWithPin(async (pin) => {
                  await updateScenario(scenario.scenario_id, distanceUpdateInput(scenario, distance), pin)
                })
                if (result === 'ok') await reload()
                return result
              }}
            />
          </>
        ) : tab === 'models' ? (
          <ModelsConsole
            key={activeScenarioId ?? ''}
            scenarios={scenarios}
            initialScenarioId={focusScenarioId}
            onPick={setPickedScenarioId}
            runWithPin={runWithPin}
            onOpenAuthority={(id) => jump('authority', id)}
          />
        ) : tab === 'audit' ? (
          <LabelAudit scenarios={scenarios} initialScenarioId={focusScenarioId} onPick={setPickedScenarioId} />
        ) : tab === 'authority' ? (
          <AuthorityPanel
            key={activeScenarioId ?? ''}
            scenarios={scenarios}
            initialScenarioId={focusScenarioId}
            onPick={setPickedScenarioId}
            runWithPin={runWithPin}
            onScenarioChanged={reload}
          />
        ) : tab === 'retention' ? (
          <RetentionPanel
            scenarios={scenarios}
            initialScenarioId={focusScenarioId}
            onPick={setPickedScenarioId}
            runWithPin={runWithPin}
            onOpenDatasets={(id) => jump('models', id)}
          />
        ) : tab === 'nodes' ? (
          <EdgeNodesPanel scenarios={scenarios} runWithPin={runWithPin} />
        ) : (
          <PinChangePanel changeable={pinChangeable} onChanged={rememberPin} />
        )}
      </main>

      {/* 우산 브랜드 소속 표시 — 횡단 제품이 패밀리와 닿는 유일한 자리. 네트워크·쿠키 없음(목록은 패키지에 내장). */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-700 px-6 py-3">
        <ProductNotice />
        {/* 새 창으로 — 같은 창이면 카메라와 판정을 기다리는 화면이 사라진다. */}
        <uplatform-affiliation product="u-vision" lang="ko" theme="dark" target="_blank" />
      </footer>

      {prompting && <PinPrompt onSubmit={submitPin} onCancel={cancelPin} />}
    </div>
  )
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={`shrink-0 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition ${
        active ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
      }`}
    >
      {children}
    </button>
  )
}

/** 변경 시점에 뜨는 PIN 모달 — 콘솔 콘텐츠(시나리오 폼 등) 위에 z-50 으로 올라온다. */
function PinPrompt({
  onSubmit,
  onCancel,
}: {
  onSubmit: (pin: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState('')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6">
      <form
        className="w-full max-w-xs space-y-4 rounded-2xl bg-slate-800 p-6 shadow-xl"
        onSubmit={(e) => {
          e.preventDefault()
          if (value) onSubmit(value)
        }}
      >
        <h1 className="text-lg font-semibold text-white">관리자 PIN</h1>
        <p className="text-xs text-slate-400">변경을 적용하려면 PIN 을 입력하세요.</p>
        <input
          type="password"
          inputMode="numeric"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="PIN 입력"
          className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-600"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={!value}
            className="flex-1 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-600 disabled:opacity-40"
          >
            확인
          </button>
        </div>
      </form>
    </div>
  )
}

function ScenarioManager({
  scenarios,
  reload,
  runWithPin,
  activeScenarioId,
  onActivate,
  onOpenNodes,
}: {
  scenarios: Scenario[]
  reload: () => Promise<void>
  runWithPin: (action: (pin: string) => Promise<void>) => Promise<PinRunResult>
  activeScenarioId: string | null
  onActivate: (scenarioId: string) => void
  onOpenNodes: () => void
}) {
  /** 방금 만든 시나리오 — 이 태블릿이 쓰던 것은 그대로 두고, 바꿀지 묻는다. */
  const [created, setCreated] = useState<Scenario | null>(null)
  const inUse = scenarios.find((s) => s.scenario_id === activeScenarioId)
  const [draft, setDraft] = useState<DraftScenario | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** 삭제 확인 창이 열린 시나리오. */
  const [removing, setRemoving] = useState<Scenario | null>(null)
  /** 앞서 난 오류를 걷고 폼을 연다. */
  const openDraft = (next: DraftScenario) => {
    setError(null)
    setDraft(next)
  }

  /** 변경 액션을 PIN 과 함께 실행하고 결과(성공/취소/PIN불일치)에 따라 분기한다. */
  async function mutate(action: (pin: string) => Promise<void>, onOk?: () => void) {
    setBusy(true)
    setError(null)
    try {
      const result = await runWithPin(action)
      if (result === 'ok') {
        onOk?.()
        await reload()
      } else if (result === 'unauthorized') {
        setError('PIN 이 올바르지 않습니다. 다시 시도하세요.')
      }
      // 'cancelled' → 조용히 무시
    } catch (e) {
      setError(e instanceof Error ? e.message : '요청 실패')
    } finally {
      setBusy(false)
    }
  }

  function save() {
    if (!draft || !draft.name.trim()) return
    const inspection = draft.type === 'inspection'
    if (inspection && inspectionDraftsError(draft.inspectionDrafts)) return
    const newId = draft.id ? '' : (draft.newId ?? '').trim()
    if (newId && !isValidScenarioId(newId)) return
    // 검사 줄은 바뀌었을 때만 보낸다(inspectionClassesToSend) — 생략하면 서버가 저장된 classes(없으면 파생 OK/NG)를 그대로 둔다.
    const inspectionClasses = inspection
      ? inspectionClassesToSend(draft.inspectionDrafts, draft.originalInspectionDrafts)
      : undefined
    // 개수 세기는 기대 개수가 필수라 입력란을 서버 필드로 옮긴다(막힌 입력은 저장 버튼이 이미 꺼져 있다).
    const counting = draft.type === 'counting' ? parseCountDraft(draft.count) : null
    if (counting && 'error' in counting) return
    // 다중 분류는 클래스가 시나리오의 어휘 그 자체라 파생 기본값이 없다 — 새로 만들거나 유형을 바꿀 때는 늘 보내고, 그 밖엔 바뀐 때만.
    const classification = draft.type === 'classification'
    if (classification && classDraftsError(draft.classDrafts)) return
    const classesChanged =
      classification &&
      (draft.originalType !== 'classification' || !sameClassDrafts(draft.classDrafts, draft.originalClassDrafts))
    if (draft.type === 'monitoring') {
      const { id, name, stream } = draft
      const saved = scenarios.find((s) => s.scenario_id === id)
      const changes = monitoringChanges(saved, stream)
      if (!changes || streamDraftError(stream)) return
      void mutate(
        async (pin) => {
          if (id) await updateScenario(id, { name: name.trim(), ...changes }, pin)
          else setCreated(await createScenario({ ...(newId ? { scenario_id: newId } : {}), name: name.trim(), type: 'monitoring', ...changes }, pin))
        },
        () => setDraft(null),
      )
      return
    }
    const input = {
      ...(newId ? { scenario_id: newId } : {}),
      name: draft.name.trim(),
      criteria: draft.criteria.trim(),
      roi: toScenarioRoi(draft.roi),
      motion_threshold: draft.motionThreshold,
      still_frames: draft.stillFrames,
      min_sharpness: draft.minSharpness,
      max_image_dimension: draft.maxImageDimension,
      reference_cap: draft.referenceCap,
      allow_cloud_egress: draft.allowCloudEgress,
      // 검사(기본)는 type 을 쓰지 않아 기존 시나리오 파일이 그대로다. 오투입 확인이거나 유형을 바꿨을 때만 보낸다.
      ...(draft.type === 'verification' || draft.type === 'counting' || draft.type !== (draft.originalType ?? 'inspection')
        ? { type: draft.type }
        : {}),
      ...(inspectionClasses ? { classes: inspectionClasses } : {}),
      ...(classesChanged ? { classes: classesOfDrafts(draft.classDrafts) } : {}),
      ...(counting && 'fields' in counting ? counting.fields : {}),
    }
    void mutate(
      async (pin) => {
        if (draft.id) await updateScenario(draft.id, input, pin)
        else setCreated(await createScenario(input, pin))
      },
      () => setDraft(null),
    )
  }

  /** 앞서 쓰던 판정 기준으로 되돌린다 — 판정 기준만 바뀌고, 이 창에서 고치던 다른 칸은 저장하지 않고 그대로 둔다. */
  function revertCriteria(s: Scenario, criteria: string) {
    void mutate(
      async (pin) => {
        await updateScenario(s.scenario_id, { ...savedScenarioInput(s), criteria }, pin)
      },
      () => setDraft((d) => d && { ...d, criteria }),
    )
  }

  function remove(s: Scenario) {
    setRemoving(null)
    void mutate((pin) => deleteScenario(s.scenario_id, pin))
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button
          onClick={() =>
            openDraft({
              name: '',
              criteria: '',
              roi: DEFAULT_ROI,
              motionThreshold: DEFAULT_MOTION_CONFIG.motionThreshold,
              stillFrames: DEFAULT_MOTION_CONFIG.stillFrames,
              minSharpness: DEFAULT_MIN_SHARPNESS,
              maxImageDimension: DEFAULT_MAX_IMAGE_DIMENSION,
              referenceCap: DEFAULT_REFERENCE_CAP,
              allowCloudEgress: false,
              type: 'inspection',
              inspectionDrafts: emptyInspectionDrafts(),
              originalInspectionDrafts: emptyInspectionDrafts(),
              count: EMPTY_COUNT_DRAFT,
              classDrafts: emptyClassDrafts(),
              originalClassDrafts: [],
              stream: emptyStream(),
            })
          }
          className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold hover:bg-emerald-600"
        >
          + 새 시나리오
        </button>
      </div>

      {created?.type === 'monitoring' && !draft && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-800 px-4 py-3 text-sm">
          <span>«{created.name}» 를 만들었습니다. 현장 장비에 배정해야 돌기 시작합니다.</span>
          <button onClick={onOpenNodes} className="min-h-11 rounded-lg bg-slate-700 px-4 py-2 font-medium hover:bg-slate-600">
            «노드» 탭에서 배정하기
          </button>
        </div>
      )}

      {created && created.type !== 'monitoring' && inUse && created.scenario_id !== inUse.scenario_id && !draft && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-800 px-4 py-3 text-sm">
          <span>
            «{created.name}» 를 만들었습니다. 이 태블릿은 «{inUse.name}» 로 계속 판정합니다.
          </span>
          <button
            onClick={() => {
              onActivate(created.scenario_id)
              setCreated(null)
            }}
            className="min-h-11 rounded-lg bg-slate-700 px-4 py-2 font-medium hover:bg-slate-600"
          >
            이 태블릿을 «{created.name}» 로 바꾸기
          </button>
        </div>
      )}

      {error && !draft && <div className="rounded-lg bg-red-600/90 px-4 py-2 text-sm">{error}</div>}

      {scenarios.length === 0 && !draft && (
        <p className="text-slate-400">시나리오가 없습니다. 새 시나리오를 만들어 검사를 시작하세요.</p>
      )}

      {scenarios.map((s) => (
        <div key={s.scenario_id} className="flex items-start justify-between rounded-xl bg-slate-800 p-4">
          <div className="min-w-0">
            <p className="font-medium">{s.name}</p>
            <p className="text-xs text-slate-400">
              {s.scenario_id}
              {s.type === 'verification' && (
                <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">오투입 확인</span>
              )}
              {s.type === 'counting' && (
                <span className="ml-2 rounded bg-sky-500/20 px-1.5 py-0.5 text-sky-300">개수 세기 · {countLine(s)}</span>
              )}
              {s.type === 'classification' && (
                <span className="ml-2 rounded bg-violet-500/20 px-1.5 py-0.5 text-violet-300">
                  다중 분류 · {classSummary(s)}
                </span>
              )}
              {s.type === 'monitoring' && (
                <span className="ml-2 rounded bg-teal-500/20 px-1.5 py-0.5 text-teal-300">
                  영상 감시 · 카메라 {s.sources?.length ?? 0}대 · 규칙 {s.rules?.length ?? 0}개
                </span>
              )}
              {defectsOf(s).length > 0 && (
                <span className="ml-2 rounded bg-red-500/20 px-1.5 py-0.5 text-red-300">
                  불량 유형 {defectsOf(s).map((d) => d.label ?? d.id).join(' · ')}
                </span>
              )}
            </p>
            {s.type === 'monitoring' && <StreamLines scenario={s} />}
            {s.criteria && <p className="mt-1 line-clamp-2 text-sm text-slate-300">{s.criteria}</p>}
          </div>
          <div className="ml-4 flex shrink-0 gap-2">
            <button
              onClick={() =>
                openDraft({
                  id: s.scenario_id,
                  name: s.name,
                  criteria: s.criteria,
                  roi: fromScenarioRoi(s.roi),
                  motionThreshold: s.motion_threshold,
                  stillFrames: s.still_frames,
                  minSharpness: s.min_sharpness,
                  maxImageDimension: s.max_image_dimension,
                  referenceCap: s.reference_cap,
                  allowCloudEgress: s.allow_cloud_egress,
                  type: s.type ?? 'inspection',
                  originalType: s.type ?? 'inspection',
                  inspectionDrafts: inspectionDraftsOf(s),
                  originalInspectionDrafts: inspectionDraftsOf(s),
                  count: countDraftOf(s),
                  classDrafts: classDraftsOf(s),
                  originalClassDrafts: classDraftsOf(s),
                  stream: s.type === 'monitoring' ? streamDraftOf(s) : emptyStream(),
                })
              }
              className="rounded-lg bg-slate-700 px-3 py-1.5 text-sm hover:bg-slate-600"
            >
              수정
            </button>
            <button
              onClick={() => setRemoving(s)}
              disabled={busy}
              className="rounded-lg bg-red-600/80 px-3 py-1.5 text-sm hover:bg-red-500 disabled:opacity-40"
            >
              삭제
            </button>
          </div>
        </div>
      ))}

      {removing && (
        <DeleteScenarioDialog
          key={removing.scenario_id}
          scenario={removing}
          onConfirm={() => remove(removing)}
          onCancel={() => setRemoving(null)}
        />
      )}

      {draft && (
        <ScenarioForm
          draft={draft}
          saved={scenarios.find((s) => s.scenario_id === draft.id)}
          onRevertCriteria={revertCriteria}
          busy={busy}
          runWithPin={runWithPin}
          onChange={setDraft}
          error={error}
          onSave={save}
          onCancel={() => setDraft(null)}
        />
      )}
    </div>
  )
}

/**
 * 영상 감시의 저장에 실을 필드 — 고치지 않았으면 비운다(생략 = 저장된 값 그대로). null = 이대로는 저장할 수 없다(내보내기로 정한 사건의
 * 규칙이 모두 사라짐).
 */
function monitoringChanges(saved: Scenario | undefined, stream: StreamDraft) {
  const fields = streamFieldsOf(stream)
  if (!saved) return fields
  if (JSON.stringify(fields) === JSON.stringify(streamFieldsOf(streamDraftOf(saved)))) return {}
  const outputs = outputsAfter(saved.outputs, stream)
  return outputs === null ? null : { ...fields, ...(outputs ? { outputs } : {}) }
}

/** 영상 감시 시나리오의 창 — 이름 · 카메라와 구역 · 규칙. */
function MonitoringForm({
  draft,
  saved,
  busy,
  error,
  onChange,
  onSave,
  onCancel,
}: {
  draft: DraftScenario
  saved: Scenario | undefined
  busy: boolean
  error: string | null
  onChange: (d: DraftScenario) => void
  onSave: () => void
  onCancel: () => void
}) {
  const [unfinished, setUnfinished] = useState(false)
  const blocked = !draft.name.trim()
    ? '이름을 적으세요.'
    : !draft.id && draft.newId?.trim() && !isValidScenarioId(draft.newId.trim())
      ? '식별자를 고치세요.'
      : unfinished
        ? '그리던 구역이나 선을 끝내거나 취소하세요.'
        : (streamDraftError(draft.stream) ??
          (monitoringChanges(saved, draft.stream) === null
            ? '이 시나리오는 정한 사건만 내보내는데 그 규칙이 모두 사라집니다 — 시나리오 API 에서 outputs 를 먼저 고치세요.'
            : null))
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-2 sm:p-6">
      <div data-testid="monitoring-form" className="max-h-[94vh] w-full max-w-3xl space-y-4 overflow-y-auto rounded-2xl bg-slate-800 p-4 shadow-xl sm:p-6">
        <h2 className="text-lg font-semibold text-white">{draft.id ? '시나리오 수정' : '새 시나리오'} — 영상 감시</h2>
        <p className="text-sm text-slate-400">
          고정 카메라 영상에서 개수를 세고 개수 경보를 냅니다. 지나가는 제품의 불량은 판정하지 않습니다. 저장한 뒤 «노드» 탭에서 현장 장비에
          배정해야 돌기 시작합니다.
        </p>
        <label className="block space-y-1">
          <span className="text-sm text-slate-300">이름</span>
          <input
            value={draft.name}
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
            placeholder="예: 도크 재고"
            className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
          />
        </label>
        {!draft.id && (
          <>
            <ScenarioIdField draft={draft} onChange={onChange} />
            <div className="space-y-1">
              <span className="text-sm text-slate-300">유형</span>
              <ScenarioTypeField
                scenarioId={undefined}
                type={draft.type}
                originalType={undefined}
                onPick={(type) => onChange({ ...draft, type })}
                onCopyAs={() => {}}
              />
            </div>
          </>
        )}
        <StreamEditor value={draft.stream} onChange={(stream) => onChange({ ...draft, stream })} onUnfinished={setUnfinished} />
        {draft.id && <p className="text-xs text-slate-400">저장하면 배정된 장비가 다음에 엔진에 물을 때(기본 30초) 바뀐 규칙으로 돕니다.</p>}
        <SaveError error={error} />
        {blocked && (
          <p data-testid="save-blocked" className="text-sm text-amber-300">
            아직 저장할 수 없습니다 — {blocked}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} className="min-h-11 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-600">
            취소
          </button>
          <button
            onClick={onSave}
            disabled={busy || blocked !== null}
            className="min-h-11 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-600 disabled:opacity-40"
          >
            저장
          </button>
        </div>
      </div>
    </div>
  )
}

function StreamLines({ scenario }: { scenario: Scenario }) {
  const stream = streamDraftOf(scenario)
  return (
    <ul className="mt-1 space-y-0.5 text-sm text-slate-300">
      {stream.rules.slice(0, 3).map((r) => (
        <li key={r.id}>{ruleSentence(r, stream)}</li>
      ))}
      {stream.rules.length > 3 && <li className="text-slate-400">그 밖에 {stream.rules.length - 3}개</li>}
    </ul>
  )
}

function SaveError({ error }: { error: string | null }) {
  if (!error) return null
  return (
    <p role="alert" data-testid="save-error" className="rounded-lg bg-red-600/90 px-4 py-2 text-sm font-semibold text-white">
      저장하지 못했습니다 — {error}
    </p>
  )
}

function Slider({
  label,
  hint,
  min,
  max,
  value,
  onChange,
}: {
  label: string
  hint: string
  min: number
  max: number
  value: number
  onChange: (v: number) => void
}) {
  return (
    <label className="block space-y-1">
      <span className="flex items-center justify-between text-sm text-slate-300">
        <span>{label}</span>
        <span className="font-mono text-emerald-400">{value}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-7 w-full accent-emerald-400"
      />
      <span className="text-xs text-slate-400">{hint}</span>
    </label>
  )
}

function PresetSelect({
  label,
  hint,
  options,
  value,
  onChange,
}: {
  label: string
  hint: string
  options: { value: number; label: string }[]
  value: number
  onChange: (v: number) => void
}) {
  return (
    <label className="block space-y-1">
      <span className="text-sm text-slate-300">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              value === o.value
                ? 'bg-emerald-700 text-white'
                : 'bg-slate-900 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
      <span className="text-xs text-slate-400">{hint}</span>
    </label>
  )
}

/** 새 시나리오의 id — 비우면 서버가 이름에서 만든다. 한글 이름은 영문이 남지 않아 직접 정하라고 권한다. */
function ScenarioIdField({ draft, onChange }: { draft: DraftScenario; onChange: (d: DraftScenario) => void }) {
  const value = draft.newId ?? ''
  const invalid = value.trim() !== '' && !isValidScenarioId(value.trim())
  const recommend = value.trim() === '' && needsExplicitScenarioId(draft.name)
  return (
    <label className="block space-y-1">
      <span className="text-sm text-slate-300">식별자 (선택)</span>
      <input
        value={value}
        onChange={(e) => onChange({ ...draft, newId: e.target.value })}
        placeholder={draft.name.trim() ? derivedScenarioId(draft.name) : '예: line3-misload'}
        className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 font-mono text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
      />
      <span className={`block text-xs ${invalid || recommend ? 'text-amber-300' : 'text-slate-400'}`}>
        {invalid
          ? '영문 · 숫자 · . _ - 만 쓸 수 있습니다.'
          : recommend
            ? '이름에 영문이 없어 식별자가 알아보기 어려운 값이 됩니다 — 영문으로 정해 주세요(예: line3-misload).'
            : '데이터 폴더 · 판정 사건 · CSV 에 남고, 만든 뒤 바꿀 수 없습니다. 비우면 이름에서 만듭니다.'}
      </span>
    </label>
  )
}

/**
 * 개수 세기 입력란 — 기대(총 개수 또는 종류별) · 최소 신뢰도 · 세는 종류. 기대는 두 모양 중 하나만 보낸다(서버가 한쪽을 받으면
 * 다른 쪽을 지운다). 서버가 거부할 입력은 사유와 함께 보인다.
 */
function CountingFields({ draft, onChange }: { draft: DraftScenario; onChange: (d: DraftScenario) => void }) {
  const parsed = parseCountDraft(draft.count)
  const set = (patch: Partial<CountDraft>) => onChange({ ...draft, count: { ...draft.count, ...patch } })
  const field =
    'w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none'
  return (
    <div className="space-y-3 rounded-lg border border-slate-700 p-4">
      <h3 className="text-sm font-semibold text-slate-200">개수 세기</h3>
      <fieldset className="space-y-1">
        <legend className="text-sm text-slate-300">기대를 어떻게 적나</legend>
        <div className="flex flex-wrap gap-4 text-sm text-slate-200">
          <label className="flex items-center gap-2">
            <input type="radio" name="count-mode" checked={draft.count.mode === 'total'} onChange={() => set({ mode: 'total' })} />
            총 개수
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="count-mode" checked={draft.count.mode === 'by_class'} onChange={() => set({ mode: 'by_class' })} />
            종류별 (구성 확인)
          </label>
        </div>
      </fieldset>
      {draft.count.mode === 'total' ? (
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-sm text-slate-300">기대 개수 (필수)</span>
            <input
              inputMode="numeric"
              value={draft.count.expected}
              onChange={(e) => set({ expected: e.target.value })}
              placeholder="예: 6"
              className={field}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-sm text-slate-300">허용 오차</span>
            <input
              inputMode="numeric"
              value={draft.count.tolerance}
              onChange={(e) => set({ tolerance: e.target.value })}
              placeholder="0 = 정확히"
              className={field}
            />
          </label>
        </div>
      ) : (
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="text-sm text-slate-300">종류별 기대 (필수)</span>
            <textarea
              value={draft.count.byClass}
              onChange={(e) => set({ byClass: e.target.value })}
              rows={4}
              placeholder={['한 줄에 하나씩 «종류=개수»', '예: scalpel=2', 'forceps=1'].join('\n')}
              className={field}
            />
            <span className="block text-xs text-slate-400">
              종류는 검출기 라벨. 0 은 «이 종류가 있으면 안 된다». 기대보다 모자라면 언제나 NG 다 — 허용 오차는 없다.
            </span>
          </label>
          <label className="block space-y-1">
            <span className="text-sm text-slate-300">기대보다 많거나 기대에 없는 종류가 검출되면</span>
            <select
              value={draft.count.extraPolicy}
              onChange={(e) => set({ extraPolicy: e.target.value as CountDraft['extraPolicy'] })}
              className={field}
            >
              {EXTRA_POLICIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <label className="block space-y-1">
        <span className="text-sm text-slate-300">최소 신뢰도 (선택)</span>
        <input
          inputMode="decimal"
          value={draft.count.minConfidence}
          onChange={(e) => set({ minConfidence: e.target.value })}
          placeholder="0 초과 1 이하 — 비우면 설치 기본"
          className={field}
        />
        <span className="block text-xs text-slate-400">이 값 이상인 상자만 센다. 저장된 값을 비워도 기존 값이 유지된다.</span>
      </label>
      <label className="block space-y-1">
        <span className="text-sm text-slate-300">세는 물건의 종류 (선택)</span>
        <input
          value={draft.count.kinds}
          onChange={(e) => set({ kinds: e.target.value })}
          placeholder="검출기 라벨, 쉼표로 구분 — 비우면 검출된 전부"
          className={field}
        />
      </label>
      {'error' in parsed ? (
        <p className="text-xs text-amber-300">{parsed.error}</p>
      ) : (
        <p className="text-xs text-slate-400">
          {'expected_count' in parsed.fields
            ? `센 수가 ${parsed.fields.expected_count} ± ${parsed.fields.count_tolerance} 안이면 OK, 밖이면 NG.`
            : '모든 종류가 기대한 수만큼 있어야 OK 다 — 하나라도 모자라면 NG.'}{' '}
          문턱 근처 상자가 결과를 바꾸면 NG 로 두고 사람 확인을 요구한다. 검출기가 닿지 않으면 판정하지 않는다.
        </p>
      )}
    </div>
  )
}

function ScenarioForm({
  draft,
  saved,
  onRevertCriteria,
  busy,
  runWithPin,
  onChange,
  error,
  onSave,
  onCancel,
}: {
  draft: DraftScenario
  /** 고치는 시나리오의 저장된 모습 — 새로 만드는 중이면 없다. */
  saved: Scenario | undefined
  onRevertCriteria: (saved: Scenario, criteria: string) => void
  busy: boolean
  runWithPin: (action: (pin: string) => Promise<void>) => Promise<PinRunResult>
  onChange: (d: DraftScenario) => void
  /** 저장이 거절된 까닭 — 저장 단추 바로 위에 보인다(목록에 두면 이 창 뒤에 가려진다). */
  error: string | null
  onSave: () => void
  onCancel: () => void
}) {
  // 영상 감시는 사진을 판정하지 않는다 — 판정 기준 · 영역 · 캡처 · 기준 이미지가 없고, 저장된 것의 유형을 바꾸면 서버가 카메라 · 규칙을 버린다.
  if (draft.type === 'monitoring') {
    return <MonitoringForm draft={draft} saved={saved} busy={busy} error={error} onChange={onChange} onSave={onSave} onCancel={onCancel} />
  }
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6">
      <div className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl bg-slate-800 p-6 shadow-xl">
        <h2 className="text-lg font-semibold text-white">
          {draft.id ? '시나리오 수정' : '새 시나리오'}
        </h2>
        <label className="block space-y-1">
          <span className="text-sm text-slate-300">이름</span>
          <input
            value={draft.name}
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
            placeholder="예: PCB 상면 검사"
            className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
          />
        </label>
        {!draft.id && <ScenarioIdField draft={draft} onChange={onChange} />}
        <div className="space-y-1">
          <span className="text-sm text-slate-300">유형</span>
          <ScenarioTypeField
            scenarioId={draft.id}
            type={draft.type}
            originalType={draft.originalType}
            onPick={(type) => onChange({ ...draft, type })}
            onCopyAs={(type) =>
              onChange({ ...draft, id: undefined, originalType: undefined, type, name: `${draft.name} (새 유형)`, allowCloudEgress: false })
            }
          />
          {draft.type === 'verification' && (
            <span className="block text-xs text-slate-400">
              작업자가 운영 화면에서 기대 품번을 넣고 촬영한다. 바코드를 읽을 수 있는 기기면 읽은 코드와도 대조한다.
            </span>
          )}
          {draft.type === 'classification' && (
            <span className="block text-xs text-slate-400">
              정상이 여럿이거나 품번 · 품종 · 판독처럼 «무엇인가» 를 고르는 시나리오. 운영 화면은 결과 v2 로 판정하고, 오투입 확인과
              달리 작업자가 값을 넣지 않습니다.
            </span>
          )}
        </div>
        {draft.type === 'inspection' && (
          <ClassesField
            kind="inspection"
            classes={draft.inspectionDrafts}
            onChange={(inspectionDrafts) => onChange({ ...draft, inspectionDrafts })}
          />
        )}
        {draft.type === 'classification' && (
          <ClassesField classes={draft.classDrafts} onChange={(classDrafts) => onChange({ ...draft, classDrafts })} />
        )}
        {draft.type === 'counting' && <CountingFields draft={draft} onChange={onChange} />}
        {/* 판정 기준(자연어)은 VLM 이 읽는다 — 개수는 검출기가 세므로 계수에는 쓰이지 않는다. */}
        {draft.type !== 'counting' && (
          <label className="block space-y-1">
            <span className="text-sm text-slate-300">판정 기준(자연어)</span>
            <textarea
              value={draft.criteria}
              onChange={(e) => onChange({ ...draft, criteria: e.target.value })}
              rows={4}
              placeholder={
                draft.type === 'classification'
                  ? '예: 커넥터 색과 핀 수를 보고 클래스를 고른다. 클래스마다의 특징은 위 클래스 설명에 적는다.'
                  : '예: 표면에 긁힘·이물·균열이 없어야 한다. 결함이 보이면 NG.'
              }
              className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
            />
          </label>
        )}
        {saved && draft.type === draft.originalType && (
          <CriteriaTrialPanel
            key={saved.scenario_id}
            scenarioId={saved.scenario_id}
            saved={saved.criteria}
            draft={draft.criteria}
            busy={busy}
            nameOf={classNameOf(saved)}
            runWithPin={runWithPin}
            onRevert={(criteria) => onRevertCriteria(saved, criteria)}
          />
        )}

        {/* 새로 만들 때는 이름과 기준이면 된다 — 나머지는 기본값으로 돌고 나중에 고친다. 수정할 때는 그것을 고치러 왔을 수 있어 펴 둔다. */}
        <details open={draft.id !== undefined} className="rounded-lg border border-slate-700" data-testid="capture-settings">
          <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold text-slate-200">
            촬영 · 속도 설정 <span className="font-normal text-slate-400">— 처음에는 그대로 두고, 저장한 뒤 고칠 수 있습니다</span>
          </summary>
          <div className="space-y-4 p-4 pt-1">
            <RoiEditor roi={draft.roi} onChange={(roi) => onChange({ ...draft, roi })} />

            <div className="space-y-3 rounded-lg border border-slate-700 p-4">
              <h3 className="text-sm font-semibold text-slate-200">캡처 설정</h3>
              <Slider
                label="모션 임계"
                hint="낮을수록 민감(작은 움직임도 감지)"
                min={1}
                max={50}
                value={draft.motionThreshold}
                onChange={(v) => onChange({ ...draft, motionThreshold: v })}
              />
              <Slider
                label="정지 프레임"
                hint="이만큼 연속 정지하면 캡처"
                min={1}
                max={30}
                value={draft.stillFrames}
                onChange={(v) => onChange({ ...draft, stillFrames: v })}
              />
              <Slider
                label="최소 선명도"
                hint="이보다 흐린 캡처는 판정에 보내지 않고 다시 찍게 한다(0 = 끔)"
                min={0}
                max={300}
                value={draft.minSharpness}
                onChange={(v) => onChange({ ...draft, minSharpness: v })}
              />
            </div>

            {draft.type !== 'counting' && (
            <div className="space-y-3 rounded-lg border border-slate-700 p-4">
              <h3 className="text-sm font-semibold text-slate-200">성능 레버 (속도 ↔ 정확도)</h3>
              <p className="text-xs text-slate-400">
                해상도↓·기준 장수↓ = 빠름, 해상도↑·기준 장수↑ = 정확. 부품마다 균형점이 다르니 직접 쓸어보며 맞추세요.
              </p>
              <PresetSelect
                label="이미지 해상도"
                hint="VLM 에 보내기 전에 사진의 긴 변을 이 픽셀로 줄입니다. 작을수록 빠르지만 작은 결함을 놓칠 수 있습니다."
                options={RESOLUTION_PRESETS}
                value={draft.maxImageDimension}
                onChange={(v) => onChange({ ...draft, maxImageDimension: v })}
              />
              <Slider
                label="기준 이미지 장수"
                hint={
                  draft.type === 'classification'
                    ? '판정할 때마다 클래스마다 이만큼의 기준 사진을 함께 보여 줍니다. 0 이면 기준 글만 봅니다. 많을수록 대체로 정확하고 느립니다.'
                    : '판정할 때마다 정상 · 불량 각각 이만큼의 기준 사진을 함께 보여 줍니다. 0 이면 기준 글만 봅니다. 많을수록 대체로 정확하고 느립니다.'
                }
                min={0}
                max={8}
                value={draft.referenceCap}
                onChange={(v) => onChange({ ...draft, referenceCap: v })}
              />
            </div>
            )}
          </div>
        </details>

        <label className="flex items-start gap-3 rounded-lg bg-slate-900 p-3">
          <input
            type="checkbox"
            checked={draft.allowCloudEgress}
            onChange={(e) => onChange({ ...draft, allowCloudEgress: e.target.checked })}
            className="mt-1 accent-amber-400"
          />
          <span className="space-y-0.5">
            <span className="block text-sm text-slate-200">더 센 외부(클라우드) 모델에 사진을 보내 재확인하기 허용</span>
            <span className="block text-xs text-slate-400">
              {draft.allowCloudEgress
                ? '이 시나리오의 사진이 설치 밖 클라우드 모델로 나갈 수 있습니다. 저장할 때마다 이 값이 그대로 이어지며, 바꾸면 변경 기록에 남습니다.'
                : '꺼짐(기본) — 사진은 이 설치 안에서만 처리됩니다.'}
            </span>
          </span>
        </label>

        {draft.type === 'counting' ? (
          <p className="text-xs text-slate-400">
            개수 세기는 기준 이미지를 쓰지 않습니다 — 검출기(UVision:Detection)가 상자를 내고 서버가 셉니다.
          </p>
        ) : draft.id ? (
          <ReferenceGallery
            scenarioId={draft.id}
            runWithPin={runWithPin}
            defectNames={defectsOf({ type: 'inspection', classes: classesOfInspectionDrafts(draft.originalInspectionDrafts) }).map((d) => d.label ?? d.id)}
            scenarioType={draft.originalType}
            classes={classesOfDrafts(draft.originalClassDrafts)}
          />
        ) : (
          <p className="text-xs text-slate-400">기준 이미지는 저장 후 추가할 수 있습니다.</p>
        )}

        {draft.id && draft.originalType !== undefined && draft.type !== draft.originalType && (
          <label
            className="flex items-start gap-2 rounded-lg border border-amber-500/60 bg-amber-950/40 p-3 text-xs text-amber-100"
            data-testid="type-change-confirm"
          >
            <input
              type="checkbox"
              checked={draft.typeChangeConfirmed === true}
              onChange={(e) => onChange({ ...draft, typeChangeConfirmed: e.target.checked })}
              className="mt-0.5 accent-amber-400"
            />
            <span>
              <b>유형을 바꿉니다</b> — 저장하면 이 시나리오의 클래스 · 판정 단 설정이 지워지고 새 유형의 설정으로 다시 시작합니다. {' '}
              {draft.type === 'classification'
                ? '다중 분류는 OK/NG 판정 요청(v1)으로 부를 수 없습니다 — 이 시나리오를 그렇게 부르던 연동은 결과 v2 로 옮겨야 합니다.'
                : ''}{' '}
              확인하면 저장할 수 있습니다.
            </span>
          </label>
        )}
        <SaveError error={error} />
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-600"
          >
            취소
          </button>
          <button
            onClick={onSave}
            disabled={
              busy ||
              !draft.name.trim() ||
              (!!draft.id && draft.originalType !== undefined && draft.type !== draft.originalType && draft.typeChangeConfirmed !== true) ||
              (draft.type === 'inspection' && inspectionDraftsError(draft.inspectionDrafts) !== null) ||
              (draft.type === 'counting' && 'error' in parseCountDraft(draft.count)) ||
              (draft.type === 'classification' && classDraftsError(draft.classDrafts) !== null) ||
              (!draft.id && !!draft.newId?.trim() && !isValidScenarioId(draft.newId.trim()))
            }
            className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-600 disabled:opacity-40"
          >
            저장
          </button>
        </div>
      </div>
    </div>
  )
}
