import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type RefObject } from 'react'

import { playAlertSound } from '../lib/alertSound'
import { readCode } from '../lib/barcode'
import { captureFrame, frameSharpness } from '../lib/capture'
import type { QueuedCapture } from '../lib/captureQueue'
import { getCaptureSender, sendCapture } from '../lib/captureSend'
import { type InspectionPhase } from '../lib/capturePolicy'
import { DetectionUnavailableError } from '../lib/api'
import { getDeviceId, getDeviceLabel } from '../lib/deviceIdentity'
import { classifyTriggerError } from '../lib/inspectionError'
import { itemOf, itemsAgo } from '../lib/itemOrder'
import { neededInterval, PACE_WINDOW, type Settled } from '../lib/linePace'
import { catchUp, isHeld } from '../lib/ledgerCatchUp'
import { useJudgeReachable } from './useJudgeReachable'
import { getPendingLedger } from '../lib/ledgerStore'
import { arrivalAlertKind, entryFromFailure, entryFromResult, sortLedger, type LedgerEntry } from '../lib/pendingLedger'
import type { QueueCause, RetryInfo, SendOutcome, SettledOutcome } from '../lib/queueSender'
import { retryCause } from '../lib/queueSender'
import { makeThumbnail } from '../lib/thumbnail'
import type { Roi } from '../lib/roi'
import { rejectText } from '../lib/sharpness'
import type { InspectResult, MlResult, ScenarioClass } from '../lib/types'

export type { InspectionPhase } from '../lib/capturePolicy'

/** 판정 결과와 그 판정이 본 사진 — 어느 품목의 결과인지 사진으로 보인다. */
export interface JudgedItem {
  result: InspectResult
  photo: { bytes: ArrayBuffer; type: string }
  capturedAt: string
  /** 찍힌 자리 — 몇 개 앞 제품인지는 `InspectionState.agoOf` 가 센다. */
  stage: number
  /** 카메라가 아니라 사람이 고른 사진 파일의 판정이다. */
  fromFile?: true
}

/** 확인 전까지 촬영을 멈춘 판정 하나. */
export interface StoppedItem extends JudgedItem {
  /** 큐 항목 id — 장부 항목과 같은 이름이다. */
  id: string
  /** 판정이 늦어 제품이 이미 카메라 앞을 지나갔다 — 라인에서 찾아야 한다. */
  passed: boolean
}

export interface InspectionState {
  phase: InspectionPhase
  /** 이 제품이 지금 카메라 앞에서 몇 개 앞의 것인가 — 사이의 빈 자리와 손만 드나든 것은 세지 않는다. 아직 앞에 있으면 0. */
  agoOf: (item: Pick<JudgedItem, 'stage'>) => number
  /** 지금 품목의 판정을 기다리고 있으면 그 품목을 찍은 시각(ms). */
  waitingSince: number | null
  /** 지금 품목을 뺀, 판정을 기다리는 캡처(연결이 없어 기기에 남은 것 포함) 가운데 가장 먼저 찍은 시각(ms). */
  oldestWaiting: number | null
  /** **지금 카메라 앞 품목**의 판정(차단 게이트가 걸려 있으면 게이트를 세운 판정). 품목이 떠나면 null — `previous` 로 간다. */
  latest: InspectResult | null
  /** `latest` 가 사람이 고른 파일의 판정이면 그 사진 — 카메라에 비친 것은 다른 제품이다. */
  latestFile: JudgedItem['photo'] | null
  /** 차단 게이트를 세운 판정과 그 사진 — 게이트가 걸려 있을 때만. */
  stopped: StoppedItem | null
  /** 지금 창 뒤에 확인을 기다리는 멈춤이 몇 건 더 있는가. */
  stoppedMore: number
  /** 이미 떠난 품목의 가장 최근 판정 — 작게 «앞 제품» 으로 보인다. 큰 판정 카드로 내면 지금 품목의 결과로 읽힌다. */
  previous: JudgedItem | null
  history: InspectResult[]
  error: string | null
  /** 판정 불가(fail-closed) — VLM 검출원 사용 불가(③.5 E2). 정상 시 null. */
  unavailable: { reason: string; mlHint?: MlResult; held?: boolean } | null
  /** 가장 나중에 찍은 제품의 촬영 시각 — 늦게 온 앞 제품의 판정을 «마지막으로 찍은 제품» 이라 하지 않게. */
  lastCapturedAt: string | null
  /** 기기 큐에 남아 서버를 기다리는 캡처 수. */
  pending: number
  /** 기기가 큐 저장소를 지켜 주는가 — false 면 대기 중인 캡처가 브라우저 정리로 사라질 수 있다. 모름은 null. */
  storageDurable: boolean | null
  /**
   * 미결 캡처 장부 — 화면에서 이미 지나간 캡처 가운데 사람이 확인해야 하는 것(늦게 판정된 검토 대기 · NG · 경보 · 기권, 서버가 판정
   * 불가로 거절해 끝난 «판정 못함»). 사람이 «확인함» 을 누를 때까지 기기에 남는다(현재 판정 · 차단 게이트와 따로).
   */
  ledger: LedgerEntry[]
  /** 오늘 «확인함» 을 누른 항목 수(시트 안내용). */
  acknowledgedCount: number
  /** 장부가 기기 저장소에 실제로 보관되고 있는가 — false 면 이 페이지를 닫을 때 사라진다. */
  ledgerDurable: boolean
  /** 방금 장부에 올라온 항목 — 토스트용(`seq` 가 바뀌면 새로 도착한 것). */
  arrival: { entry: LedgerEntry; seq: number } | null
  /** 장부 항목을 «확인함» 으로 바꾼다. */
  acknowledgeLedger: (ids: string[]) => void
  /** 판정하지 못했던 캡처 가운데 그 뒤 판정돼 확인할 것이 없어진 수(이 화면을 연 뒤). */
  settledLater: number
  /** 위 수를 보았다 — 다음 사고의 목록에 남지 않게 0 으로 되돌린다. */
  dismissSettledLater: () => void
  /** 판정하지 못한 캡처가 남아 있는데 판정원이 다시 답하기 시작했다 — 지금 다시 판정하면 된다. */
  judgeBack: boolean
  /** 판정하지 못한 캡처가 남아 있고, 끊겼던 판정 서버에 엔진이 다시 닿았다 — 판정이 되는지는 아직 모른다. */
  judgeReachable: boolean
  /** 판정하지 못했던 캡처가 그 뒤 판정됐는지 지금 묻는다(방금 다시 판정했을 때). */
  checkHeld: () => void
  /** «판정 불가» · «흐립니다» 안내를 접는다 — 판정받지 못한 캡처는 장부에 남는다. */
  dismissNotice: () => void
  /** 큐에 캡처가 남은 이유 — 서버에 닿지 못함(offline)과 서버가 받지 못함(server: 500 · 502 · 503 · 504 와 앞단의 거절 401 · 403 · 407 · 408 · 429)을 가른다. */
  queueCause: QueueCause | null
  /** 서버가 받지 못한 항목의 다음 시도 정보 — 시도 횟수 · 시각. */
  retryInfo: RetryInfo | null
  /** 서버가 계속(연달아 5번 이상) 받지 못한 항목 수. */
  stuckCount: number
  /** 쌓인 캡처를 서버로 비우는 중. */
  draining: boolean
  /** 캡처→업로드→판정 1회 실행. 진행 중이면 무시(중복 트리거 방지). */
  trigger: () => void
  /** 카메라 없이 사진 파일(JPEG · PNG) 한 장을 같은 경로(기기 큐 → 서버 판정)로 판정한다. 진행 중이면 무시. */
  uploadFile: (file: File) => void
  /** 판정을 기다리는 캡처가 상한(`MAX_BACKLOG`)에 닿았다 — 자동 촬영이 더 찍지 않는다. */
  backlogFull: boolean
  /** 판정이 제품 속도를 따라가지 못하고 있으면 밀리지 않을 촬영 간격(초). */
  slowerThanLine: number | null
  /** 멈췄던 품목이 카메라에서 떠났다(모션 재개) — 그 품목의 큰 카드를 내리고, 아직 오지 않은 판정은 «지난 품목» 으로 다룬다. 한 번도 찍지 못한 제품이면 true. */
  itemLeft: () => boolean
  /** 떠난 줄 알았던 품목이 그대로 있다(손만 드나들었다) — 지금 자리를 앞자리와 한 제품으로 센다. */
  itemStayed: () => void
  /** 멈춘 자리를 한 번 본다 — 제품이 있다고 정해졌으면 true. */
  look: () => boolean
  /** 차단 게이트(검토 대기 · 경보 클래스) 해제 — 작업자 명시 확인. blocked → done. */
  acknowledge: () => void
  /** 멈춤을 풀고 지금 카메라 앞의 것을 다시 찍는다. */
  retake: () => void
}

const HISTORY_LIMIT = 20
/** 제품이 보인 자리를 기억하는 수 — «몇 개 앞» 은 대기 상한보다 훨씬 멀리 가지 않는다. */
const MAX_SEEN = 500
/**
 * 이 화면에서 찍어 서버의 답을 기다리는 캡처의 상한 — 판정이 제품 속도를 계속 못 따라가면 대기가 끝없이 늘어 불량을 몇십 분 뒤에야
 * 알게 된다. 연결이 끊긴 캡처는 세지 않는다(기다리는 것이 아니라 기기에 남아 연결을 기다린다).
 */
export const MAX_BACKLOG = 20
/** 큐가 비어 있지 않을 때 다시 보내 보는 간격 — 포그라운드 재시도(iOS 는 백그라운드 동기화가 없다). */
const RETRY_INTERVAL_MS = 15_000
/** 서버에 남은 «판정 못함» 이 그 뒤 판정됐는지 묻는 간격. */
const CATCH_UP_INTERVAL_MS = 20_000

/**
 * 검사 1회의 수명주기 상태머신.
 *
 * 흐림 거부: 캡처 선명도가 minSharpness 미만이면 업로드 없이 거부(VLM 호출 전 차단).
 * 오투입 확인(`expectedPart` 가 문자열): 기대 품번이 비면 업로드 없이 거부하고, 있으면 캡처에서 코드를 읽어
 * 결과 v2 경로로 판정한다. 검사 시나리오는 `expectedPart` 를 null 로 둔다.
 *
 * 오프라인 큐: 캡처는 먼저 기기 큐(IndexedDB)에 적고 곧바로 보낸다. 서버에 닿지 못하면 `queued` 로 두고 다음
 * 캡처를 받는다 — 연결이 돌아오거나(online) 주기 재시도 때 먼저 찍은 것부터 보내고, 그 결과는 `late` 로
 * 이력에만 들어간다(지금 화면의 판정 · 차단 게이트를 덮지 않는다). 서버가 답한 실패(검증 거부 · 판정 불가)는
 * 다시 보내지 않는다 — fail-closed 는 «나중에 다시»가 아니다.
 *
 * 촬영과 판정은 따로 간다: 캡처를 큐에 넣으면 바로 다음 품목을 받고, 보내기는 찍은 순서대로 하나씩이다. 화면의 결과는 «자리»
 * (`stage` — 품목이 떠날 때마다 하나 올라간다)에 묶는다. 찍은 자리가 지금 자리일 때만 큰 카드 · 차단 게이트로 내고, 이미 떠난
 * 품목의 결과는 `previous` 와 이력으로, 확인할 것은 장부로 간다. 예외는 «경보» 하나 — 화면이 기다리던 품목이면 떠난 뒤에 와도
 * 촬영을 멈춘다(끊겼다 나중에 보낸 것은 장부로만). 멈춤은 결과 카드와 따로 줄을 서서, 뒤에 온 결과나 다른 경보가 덮지 못한다.
 */
export function useInspection(
  videoRef: RefObject<HTMLVideoElement | null>,
  scenarioId: string,
  roi: Roi,
  minSharpness: number,
  expectedPart: string | null = null,
  /** 다중 분류의 선언된 클래스 — 있으면(null 이 아니면) 큐 항목이 결과 v2 로 가고 결과 OK/NG 는 꼭 잡을 값을 따른다. */
  classes: ScenarioClass[] | null = null,
  /** 반응(`alert`)이 정해진 검사 시나리오의 클래스 — 있으면 큐 항목이 결과 v2 로 가 반응을 받는다(OK/NG 는 이름 규칙). */
  reactionClasses: ScenarioClass[] | null = null,
  /** 제품이 떠나는 것을 아는가(`itemLeft` 가 불린다) — 셔터로 찍으면 모르므로, 판정받지 못한 제품을 곧바로 장부에 올린다. */
  seesItemsLeave = true,
): InspectionState {
  /** 품목 자리 번호 — ref 는 비동기 흐름이, 상태는 화면이 읽는다(같은 값). */
  const [stage, setStage] = useState(0)
  const stageRef = useRef(0)
  /** 제품이 보인 자리들 — 빈 자리도 멈춘다. 화면은 상태를, 비동기 흐름은 ref 를 읽는다(같은 값). */
  const [seen, setSeen] = useState<number[]>([])
  const seenRef = useRef<number[]>([])
  /** 앞자리의 제품이 그대로인 자리들 — 상태와 ref 는 같은 값이다. */
  const [joined, setJoined] = useState<number[]>([])
  const joinedRef = useRef<number[]>([])
  /** 찍은 제품들(처음 멈춘 자리) — 찍은 뒤 손이 드나든 제품을 놓친 것으로 세지 않는다. */
  const captured = useRef(new Set<number>())
  /** 바로 앞 살피기에서 또렷했던 자리 — 두 번 이어 또렷해야 제품이다(다음 제품이 막 들어오는 순간을 빈 자리의 것으로 세지 않게). */
  const glimpsed = useRef<number | null>(null)
  /** 검사 단계와 그것이 속한 자리 — 떠난 품목의 «판정 중 · 완료» 는 지금 품목의 상태가 아니다. */
  const [view, setView] = useState<{ phase: InspectionPhase; stage: number; since?: number }>({ phase: 'idle', stage: 0 })
  const [shown, setShown] = useState<JudgedItem | null>(null)
  /** 확인을 기다리는 멈춤 — 먼저 온 것부터 하나씩 확인한다. 비어 있지 않으면 촬영을 멈춘다(`blocked`). */
  const [stops, setStops] = useState<StoppedItem[]>([])
  const [passedResult, setPassedResult] = useState<JudgedItem | null>(null)
  /** 판정받지 못한 가장 최근 제품을 찍은 시각 — 그보다 앞선 제품의 OK 를 «앞 제품» 으로 남기지 않는다. */
  const [unjudgedAt, setUnjudgedAt] = useState<string | null>(null)
  /** 서버의 답을 기다리는 캡처들을 찍은 시각(ms) — 찍은 순서대로. */
  const [inProgress, setInProgress] = useState<number[]>([])
  /** 최근 답이 온 캡처들 — 판정이 제품 속도를 따라가는지 본다. 보내지 못한 때가 끼면 처음부터 다시 본다. */
  const [settled, setSettled] = useState<Settled[]>([])
  const [history, setHistory] = useState<InspectResult[]>([])
  const [error, setError] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState<InspectionState['unavailable']>(null)
  const [lastCapturedAt, setLastCapturedAt] = useState<string | null>(null)
  /** 판정원에게서 받은 마지막 답이 판정이었는가 — 답을 못 받았으면 false. */
  const [judgeAnswers, setJudgeAnswers] = useState(false)
  const [heldChecks, setHeldChecks] = useState(0)
  const [pending, setPending] = useState(0)
  /** 기기 큐에서 가장 먼저 찍은 캡처의 시각(ms) — 이 화면이 보내지 않은 것(끊겼던 것 · 다시 열기 전의 것)까지. */
  const [oldestQueued, setOldestQueued] = useState<number | null>(null)
  const [storageDurable, setStorageDurable] = useState<boolean | null>(null)
  const [ledgerAll, setLedgerAll] = useState<LedgerEntry[]>([])
  const [ledgerDurable, setLedgerDurable] = useState(true)
  const [settledLater, setSettledLater] = useState(0)
  const [arrival, setArrival] = useState<{ entry: LedgerEntry; seq: number } | null>(null)
  const [queueCause, setQueueCause] = useState<QueueCause | null>(null)
  const [retryInfo, setRetryInfo] = useState<RetryInfo | null>(null)
  const [stuckCount, setStuckCount] = useState(0)
  const [draining, setDraining] = useState(false)
  // 시나리오를 바꾸면 앞 시나리오의 판정 · 이력 · 오류를 걷는다 — 새 시나리오의 이름 아래 앞 판정이 남아 있으면 지금 품목의 결과로 읽힌다.
  // (렌더 중에 자기 상태를 맞추는 React 의 정석 — effect 안에서 setState 하지 않는다.)
  const [seenScenario, setSeenScenario] = useState(scenarioId)
  if (seenScenario !== scenarioId) {
    setSeenScenario(scenarioId)
    setView({ phase: 'idle', stage })
    setShown(null)
    setStops([])
    setPassedResult(null)
    setUnjudgedAt(null)
    setSettled([])
    setHistory([])
    setError(null)
    setUnavailable(null)
  }
  const setPhase = useCallback((phase: InspectionPhase) => setView({ phase, stage: stageRef.current }), [])
  const markSeen = useCallback((at: number) => {
    if (seenRef.current.includes(at)) return
    seenRef.current = [...seenRef.current, at].slice(-MAX_SEEN)
    setSeen(seenRef.current)
  }, [])
  /** 사진을 뜨는 중 — 큐에 넣으면 풀린다(판정은 기다리지 않는다). */
  const inFlight = useRef(false)
  /** 지금 화면의 시나리오 — 앞 시나리오에서 보낸 요청의 답이 새 시나리오 화면에 나오지 않게 한다. */
  const scenarioRef = useRef(scenarioId)
  /** 지금 화면이 기다리는 캡처 — 큐 비우기가 먼저 보내도 이 캡처면 화면 판정으로 낸다. */
  const currentId = useRef<string | null>(null)
  /** 판정을 기다리다 떠난 품목의 캡처와 그 자리 — 답이 오면 «앞 제품» 으로 보이고 «경보» 면 멈춘다. */
  const passedIds = useRef(new Map<string, number>())
  /** 보내지 못해 기기에 남은 캡처와 그 자리 — 나중에 답이 오면 «앞 제품» 으로만 보인다(촬영을 멈추지 않는다). */
  const deferredIds = useRef(new Map<string, number>())
  /** 화면에 내기로 하고 장부에 올리지 않은 캡처 — 큐에서 빠지는 사이 품목이 떠나면 그때 장부에 올린다. */
  const claimedIds = useRef(new Set<string>())
  /** 지금 자리의 제품이 받지 못한 판정 — 다시 찍어 판정받지 않은 채 제품이 떠나면 장부에 올린다(화면의 안내는 다음 제품이 덮는다). */
  const failedHere = useRef<SettledOutcome<InspectResult> | null>(null)
  /** 큐를 쓸 수 없는 기기의 바로 보내기도 한 번에 하나씩. */
  const directChain = useRef<Promise<unknown>>(Promise.resolve())
  /** 재시도 타이머가 지금 대기 건수를 읽는다(타이머를 다시 걸지 않고). */
  const hasPending = useEffectEvent(() => pending > 0)

  const refreshPending = useCallback(async () => {
    const sender = await getCaptureSender()
    setPending(sender ? await sender.count() : 0)
    setOldestQueued(sender ? await oldestOf(sender) : null)
    if (sender) {
      setRetryInfo(sender.retryInfo())
      setStuckCount(sender.stuckCount())
    }
  }, [])

  const refreshLedger = useCallback(async () => {
    const ledger = await getPendingLedger()
    setLedgerAll(await ledger.list())
    setLedgerDurable(ledger.durable())
  }, [])

  /** 지난 품목의 결말을 장부에 올린다 — 확인할 것이 있을 때만. */
  const recordLate = useCallback(
    async (o: SettledOutcome<InspectResult>) => {
      const now = new Date().toISOString()
      const thumb = (await makeThumbnail(o.item.bytes, o.item.type)) ?? undefined
      const entry =
        o.kind === 'sent'
          ? entryFromResult(o.item.id, o.item.capturedAt, o.item.scenarioId, o.result, now, thumb)
          : entryFromFailure(o.item.id, o.item.capturedAt, o.item.scenarioId, o.error, now, thumb)
      if (entry === null) return
      await (await getPendingLedger()).record(entry)
      await refreshLedger()
      setArrival((a) => ({ entry, seq: (a?.seq ?? 0) + 1 }))
      playAlertSound(arrivalAlertKind(entry, o.kind === 'sent' ? o.result : undefined))
    },
    [refreshLedger],
  )

  /**
   * 서버가 결정한 결말을 큐에서 빼기 **전에** 장부에 올린다 — 화면이 직접 기다리던 캡처가 아니고 확인할 것이 있으면. 사진은 보낼 때 손에 있는
   * 바이트에서 작게 줄여 둔다(판정 못함은 서버에도 사진이 없다). 장부 쓰기는 거절되지 않고, 못 만든 사진은 «사진 없음» 으로 남는다.
   */
  const settle = useCallback(
    async (o: SettledOutcome<InspectResult>) => {
      if (o.item.id === currentId.current) claimedIds.current.add(o.item.id)
      else await recordLate(o)
    },
    [recordLate],
  )

  /** 판정받지 못한 제품이 화면을 떠난다 — 서버에도 기록이 없으므로 장부가 유일한 흔적이다. */
  const leaveUnjudged = useCallback(() => {
    const failed = failedHere.current
    failedHere.current = null
    if (failed !== null) void recordLate(failed)
  }, [recordLate])

  useEffect(() => {
    scenarioRef.current = scenarioId
    // 앞 시나리오에서 기다리던 캡처는 «화면이 기다리는 캡처» 가 아니다 — 늦게 판정되면 장부로 간다(확인할 것이 있으면 칩에 오른다).
    currentId.current = null
    leaveUnjudged()
  }, [scenarioId, leaveUnjudged])

  // 떠남을 더는 알 수 없게 됐다(자동 촬영을 껐다) — 앞에 두고 기다리던 것도 지금 올린다.
  useEffect(() => {
    if (!seesItemsLeave) leaveUnjudged()
  }, [seesItemsLeave, leaveUnjudged])

  const acknowledgeLedger = useCallback(
    (ids: string[]) => {
      void (async () => {
        await (await getPendingLedger()).acknowledge(ids, new Date().toISOString())
        await refreshLedger()
      })()
    },
    [refreshLedger],
  )

  // 서버에 남은 «판정 못함» 이 있는 동안 그 뒤 판정됐는지 묻는다 — 다시 판정은 관리 화면이나 다른 기기에서 누른다.
  const holding = ledgerAll.some(isHeld)
  const heldHere = ledgerAll.some((e) => isHeld(e) && e.scenarioId === scenarioId)
  const judgeReachable = useJudgeReachable(heldHere && !judgeAnswers)
  useEffect(() => {
    if (!holding) return
    let cancelled = false
    let asking = false
    const ask = async () => {
      if (asking) return
      asking = true
      try {
        const store = await getPendingLedger()
        const found = await catchUp(await store.list())
        if (cancelled) return
        // 묻는 사이 사람이 «확인함» 을 누른 것은 되살리지 않는다.
        const open = new Set((await store.list()).filter(isHeld).map((e) => e.id))
        const changed = found.changed.filter((e) => open.has(e.id))
        const settledIds = found.settled.filter((id) => open.has(id))
        if (changed.length + settledIds.length === 0) return
        for (const entry of changed) await store.record(entry)
        await store.remove(settledIds)
        if (cancelled) return
        await refreshLedger()
        setSettledLater((n) => n + settledIds.length)
        const first = sortLedger(changed)[0]
        if (first !== undefined) {
          setArrival((a) => ({ entry: first, seq: (a?.seq ?? 0) + 1 }))
          playAlertSound(arrivalAlertKind(first))
        }
      } catch {
        // 서버에 닿지 못했다 — 항목은 그대로 남고 다음 차례에 다시 묻는다.
      } finally {
        asking = false
      }
    }
    void ask()
    const timer = window.setInterval(() => void ask(), CATCH_UP_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [holding, heldChecks, refreshLedger])

  /** 지금 자리의 품목이 받은 판정 — 큰 카드 · 차단 게이트. */
  const showResult = useCallback((item: QueuedCapture, result: InspectResult) => {
    const judged: JudgedItem = { result, photo: { bytes: item.bytes, type: item.type }, capturedAt: item.capturedAt, stage: stageRef.current }
    if (item.fromFile) judged.fromFile = true
    setShown(judged)
    // 이력의 시각은 언제나 찍은 때다 — 카드 · «앞 제품» · 결과 조회와 같은 시각이어야 그 제품을 찾는다.
    setHistory((h) => withRecent(h, { ...result, captured_at: item.capturedAt }))
    // 차단 게이트 — 검토 대기(co-primary 불일치 · must-catch 충돌)나 «경보» 반응 클래스면 명시 확인 전까지 다음 캡처 차단(blocked).
    setPhase('done')
    if (result.posture === 'review_block' || result.alert === 'stop') setStops((s) => [...s, { ...judged, id: item.id, passed: false }])
    if (result.alert) playAlertSound(result.alert)
  }, [setPhase])

  const showFailure = useCallback((e: unknown) => {
    const c = classifyTriggerError(e)
    setUnavailable(c.unavailable)
    setError(c.error)
    setPhase(c.phase)
  }, [setPhase])

  /** 보낸 결말을 화면에 — 방금 찍어 보낸 것이든 쌓였다 간 것이든 같은 규칙이다. */
  const onOutcome = useCallback(
    (o: SendOutcome<InspectResult>) => {
      if (o.kind === 'retry') {
        setQueueCause(retryCause(o.error))
        setSettled([])
        return
      }
      if (o.kind !== 'sent' && o.kind !== 'failed') return
      // 서버가 답했다 = 연결이 살아 있다. 밀린 것을 다 보낼 때까지 «연결 없음» 을 남기지 않는다.
      setQueueCause((cause) => (cause === 'offline' ? null : cause))
      const { item } = o
      void refreshPending() // 밀린 것을 비우는 동안에도 하나씩 준다 — 이미 답이 온 제품이 «기다리는 제품» 에 남지 않게
      if (o.kind === 'sent') setJudgeAnswers(true)
      else if (o.error instanceof DetectionUnavailableError) setJudgeAnswers(false)
      if (!item.fromFile) setSettled((all) => [...all, { capturedAt: Date.parse(item.capturedAt), settledAt: Date.now() }].slice(-PACE_WINDOW))
      const claimed = claimedIds.current.delete(item.id)
      const passedStage = passedIds.current.get(item.id)
      passedIds.current.delete(item.id)
      const itemStage = passedStage ?? deferredIds.current.get(item.id)
      deferredIds.current.delete(item.id)
      if (o.kind === 'failed' && item.scenarioId === scenarioRef.current)
        setUnjudgedAt((at) => (at !== null && at > item.capturedAt ? at : item.capturedAt))
      if (item.id === currentId.current) {
        currentId.current = null
        if (o.kind === 'sent') showResult(item, o.result)
        else {
          failedHere.current = o
          if (!seesItemsLeave) leaveUnjudged()
          showFailure(o.error)
        }
        return
      }
      if (claimed) void recordLate(o)
      // 늦은 결과는 이력 · «앞 제품» 에만 — 확인할 것이 있으면 `settle` 이 이미 장부에 올렸다(큐에서 빼기 전).
      if (o.kind === 'sent' && item.scenarioId === scenarioRef.current) {
        const late = { ...o.result, late: true, captured_at: item.capturedAt }
        setHistory((h) => withRecent(h, late))
        if (itemStage !== undefined) {
          const judged = { result: late, photo: { bytes: item.bytes, type: item.type }, capturedAt: item.capturedAt, stage: itemStage }
          setPassedResult((p) => newerOf(judged, p))
          // 소리는 장부에 오를 때 이미 울렸다.
          if (passedStage !== undefined && late.alert === 'stop') setStops((s) => [...s, { ...judged, id: item.id, passed: true }])
        }
      }
    },
    [showResult, showFailure, recordLate, refreshPending, seesItemsLeave, leaveUnjudged],
  )

  // 쌓인 캡처 보내기 — 처음 · 다시 연결됐을 때 · 큐가 남아 있는 동안 주기적으로.
  useEffect(() => {
    let cancelled = false
    const drain = async (force: boolean) => {
      // 처음 · 다시 연결됐을 때(force)는 기기에 남은 장부도 다시 읽는다 — 새로고침 전에 올라온 항목이 칩에 바로 보이게.
      if (force) await refreshLedger()
      const sender = await getCaptureSender()
      if (!sender || cancelled) return
      setStorageDurable(sender.durable)
      const queued = await sender.count()
      if (queued > 0) {
        // 첫 항목의 답이 올 때까지 «기다리는 것 없음» 으로 보이지 않게 — 다시 연 화면에서는 이것이 유일한 표시다.
        setPending(queued)
        setOldestQueued(await oldestOf(sender))
        setDraining(true)
      }
      const { offline } = await sender.drain(onOutcome, { force, onSettle: settle })
      setDraining(false)
      if (cancelled) return
      const left = await sender.count()
      setPending(left)
      setOldestQueued(await oldestOf(sender))
      if (offline) {
        setQueueCause('offline')
        setSettled([])
      }
      // 서버가 계속 받아들이지 않는 캡처 수(간격을 늘려 다시 보내는 중) · 다음 시도 — 다 풀리면 0.
      setStuckCount(sender.stuckCount())
      setRetryInfo(sender.retryInfo())
      // 다 보냈으면 «오프라인 — 저장됨» 상태를 내린다(다음 캡처를 기다리는 상태로).
      if (left === 0) {
        setQueueCause(null)
        setView((v) => (v.phase === 'queued' ? { ...v, phase: 'idle' } : v))
      }
    }
    const drainNow = () => void drain(true)
    drainNow()
    window.addEventListener('online', drainNow)
    const timer = window.setInterval(() => {
      if (hasPending()) void drain(false)
    }, RETRY_INTERVAL_MS)
    return () => {
      cancelled = true
      window.removeEventListener('online', drainNow)
      window.clearInterval(timer)
    }
  }, [onOutcome, settle, refreshLedger])

  /** 캡처 하나를 보내 결말까지 — 큐를 쓸 수 없는 환경에서는 바로 보낸다(남길 곳이 없어 실패는 그대로 끝난다). */
  const deliver = useCallback(
    async (item: QueuedCapture, sender: Awaited<ReturnType<typeof getCaptureSender>>): Promise<SendOutcome<InspectResult>> => {
      if (sender) return sender.sendOne(item.id, settle)
      const run = directChain.current.then(async (): Promise<SettledOutcome<InspectResult>> => {
        const outcome: SettledOutcome<InspectResult> = await sendCapture(item).then(
          (result) => ({ kind: 'sent', item, result }),
          (error: unknown) => ({ kind: 'failed', item, error }),
        )
        await settle(outcome)
        return outcome
      })
      directChain.current = run.catch(() => undefined)
      return run
    },
    [settle],
  )

  /**
   * 사진 한 장의 수명주기 — 카메라 프레임이든 고른 파일이든 같은 경로(흐림 거부 → 기기 큐 → 서버)를 탄다. 큐에 넣는 데까지만 다음 캡처를
   * 막는다.
   */
  const submit = useCallback(
    (source: () => Promise<{ blob: Blob; sharpness: number | null; brightness?: number }>) => {
      if (inFlight.current) return
      inFlight.current = true
      const startedIn = scenarioId
      const startedAt = stageRef.current
      const live = () => scenarioRef.current === startedIn // 그 사이 시나리오가 바뀌었으면 답을 화면에 내지 않는다(장부 · 큐가 맡는다)

      const wait = async (item: QueuedCapture, sender: Awaited<ReturnType<typeof getCaptureSender>>) => {
        const since = Date.parse(item.capturedAt)
        setInProgress((all) => [...all, since])
        try {
          const outcome = await deliver(item, sender)
          if (outcome.kind === 'offline' || outcome.kind === 'retry') {
            // 화면은 다음 캡처로 넘어간다 — 이 캡처의 판정은 나중에 이력으로만(차단 게이트를 걸지 않는다).
            // retry(서버가 저장 못 함)도 같다: 큐에 남아 다시 보낸다 — 다만 «연결 없음» 이 아니라 «서버가 받지 못함» 으로 보인다.
            passedIds.current.delete(item.id)
            if (!item.fromFile) deferredIds.current.set(item.id, startedAt)
            setQueueCause(outcome.kind === 'offline' ? 'offline' : retryCause(outcome.error))
            setSettled([])
            if (item.id === currentId.current) {
              currentId.current = null
              if (live()) setPhase('queued')
            }
          } else onOutcome(outcome) // 'gone' — 큐 비우기가 먼저 보냈고 이미 화면에 냈다.
          await refreshPending()
        } catch (e) {
          if (item.id === currentId.current) {
            currentId.current = null
            showFailure(e)
          }
        } finally {
          setInProgress((all) => all.filter((_, i) => i !== all.indexOf(since)))
        }
      }

      void (async () => {
        setError(null)
        setUnavailable(null)
        try {
          setPhase('capturing')
          const { blob, sharpness, brightness = 255 } = await source()
          // 흐림 거부: VLM 호출 전 차단(토큰 절약). minSharpness<=0 이면 비활성. 고른 파일(sharpness null)은 거르지 않는다.
          if (sharpness !== null && minSharpness > 0 && sharpness < minSharpness) {
            setError(rejectText(sharpness, brightness, minSharpness))
            setPhase('rejected')
            return
          }
          if (sharpness !== null) {
            markSeen(startedAt)
            captured.current.add(itemOf(startedAt, joinedRef.current))
          }
          const item: QueuedCapture = {
            id: crypto.randomUUID(),
            bytes: await blob.arrayBuffer(),
            type: blob.type || 'image/jpeg',
            scenarioId,
            deviceId: getDeviceId(),
            deviceLabel: getDeviceLabel(),
            capturedAt: new Date().toISOString(),
          }
          setLastCapturedAt(item.capturedAt)
          if (sharpness === null) item.fromFile = true
          if (classes !== null) item.classification = { classes }
          else if (reactionClasses !== null) item.reactions = { classes: reactionClasses }
          if (expectedPart !== null) {
            const expected = expectedPart.trim()
            if (!expected) {
              setError('기대 품번을 입력하세요')
              setPhase('rejected')
              return
            }
            item.expectedPart = expected
            item.observedCode = await readCode(blob)
          }

          const sender = await getCaptureSender()
          const queued = sender ? await sender.add(item).then(() => true, () => false) : false
          if (live()) {
            // 사진을 뜨는 사이 품목이 이미 떠났으면 화면이 기다리는 캡처가 아니다.
            if (stageRef.current === startedAt) {
              currentId.current = item.id
              failedHere.current = null // 같은 제품을 다시 찍었다 — 새 답이 이 제품의 결말이다
            }
            else passedIds.current.set(item.id, startedAt)
            setView({ phase: 'uploading', stage: startedAt, since: Date.parse(item.capturedAt) })
          }
          void wait(item, queued ? sender : null)
          await refreshPending()
        } catch (e) {
          if (live()) showFailure(e)
        } finally {
          inFlight.current = false
        }
      })()
    },
    [scenarioId, minSharpness, expectedPart, classes, reactionClasses, deliver, onOutcome, showFailure, refreshPending, setPhase, markSeen],
  )

  const trigger = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    submit(() => captureFrame(video, roi))
  }, [videoRef, roi, submit])

  const uploadFile = useCallback(
    (file: File) => {
      if (file.type !== 'image/jpeg' && file.type !== 'image/png') {
        setUnavailable(null)
        setError('JPEG 또는 PNG 사진만 판정할 수 있습니다')
        setPhase('rejected')
        return
      }
      submit(async () => ({ blob: file, sharpness: null }))
    },
    [submit, setPhase],
  )

  const stopped = stops[0] ?? null
  const acknowledge = useCallback(() => {
    if (stopped === null) return
    setStops((s) => s.filter((x) => x !== stopped))
    if (stopped.passed) acknowledgeLedger([stopped.id]) // 같은 품목을 «확인할 캡처» 에서 또 확인하지 않게
  }, [stopped, acknowledgeLedger])

  const look = useCallback(() => {
    const at = stageRef.current
    if (seenRef.current.includes(at)) return true
    const video = videoRef.current
    const sharpness = video ? frameSharpness(video, roi) : null
    if (sharpness === null) return false
    // 흐림 거부를 끈 시나리오는 빈 자리도 찍는다 — 가를 기준이 없으니 멈춘 자리마다 제품으로 센다.
    if (minSharpness > 0 && sharpness < minSharpness) {
      glimpsed.current = null
      return false
    }
    if (minSharpness > 0 && glimpsed.current !== at) {
      glimpsed.current = at
      return false
    }
    markSeen(at)
    return true
  }, [videoRef, roi, minSharpness, markSeen])

  const itemLeft = useCallback(() => {
    const item = itemOf(stageRef.current, joinedRef.current)
    const uncaptured = !captured.current.has(item) && seenRef.current.some((s) => itemOf(s, joinedRef.current) === item)
    if (currentId.current !== null) {
      passedIds.current.set(currentId.current, stageRef.current)
      currentId.current = null
    }
    leaveUnjudged()
    stageRef.current += 1
    setStage(stageRef.current)
    return uncaptured
  }, [leaveUnjudged])

  const dismissNotice = useCallback(() => {
    setUnavailable(null)
    setError(null)
    setView((v) => (v.phase === 'unavailable' || v.phase === 'rejected' ? { ...v, phase: 'idle' } : v))
  }, [])

  const dismissSettledLater = useCallback(() => setSettledLater(0), [])

  const checkHeld = useCallback(() => setHeldChecks((n) => n + 1), [])

  const itemStayed = useCallback(() => {
    joinedRef.current = [...joinedRef.current, stageRef.current].slice(-MAX_SEEN)
    setJoined(joinedRef.current)
  }, [])

  /** 멈춤을 풀고 지금 카메라 앞의 것을 다시 찍는다 — 손에 가렸거나 잘못 놓인 제품을 사람이 대신 판정하지 않게. */
  const retake = useCallback(() => {
    acknowledge()
    trigger()
  }, [acknowledge, trigger])

  // 떠난 품목의 «판정 중 · 완료» 는 지금 품목의 상태가 아니다. 차단 게이트 · 오류 · 대기 알림은 품목이 떠나도 남는다.
  // «오프라인 — 저장됨» 도 연결이 돌아오면 내린다(남은 것은 대기 알약이 말한다).
  const left = view.stage !== stage && (view.phase === 'uploading' || view.phase === 'done')
  const phase: InspectionPhase =
    stopped !== null ? 'blocked' : left || (view.phase === 'queued' && queueCause === null) ? 'idle' : view.phase
  const waitingSince = phase === 'uploading' ? (view.since ?? null) : null
  const notMine = queueCause !== null || inProgress.length === 0 // 이 화면이 답을 기다리는 것이 아니라 큐에 남은 것들이다
  const oldestWaiting = notMine ? oldestQueued : (inProgress.find((t) => t !== waitingSince) ?? null)
  const here = shown !== null && shown.stage === stage
  const latest = stopped !== null ? stopped.result : here ? shown.result : null
  const passed = newerOf(here ? null : shown, passedResult)
  // 더 나중에 찍은 제품이 판정받지 못했으면 앞선 제품의 판정을 걷는다 — 남아 있으면 판정받지 못한 제품의 것으로 읽힌다.
  const previous = passed !== null && unjudgedAt !== null && unjudgedAt > passed.capturedAt ? null : passed

  const ledger = useMemo(() => ledgerAll.filter((e) => e.acknowledgedAt === undefined), [ledgerAll])
  const acknowledgedCount = ledgerAll.length - ledger.length

  return {
    phase,
    agoOf: (item) => itemsAgo(item.stage, stage, seen, joined),
    waitingSince,
    oldestWaiting,
    latest,
    latestFile: stopped === null && here && shown.fromFile ? shown.photo : null,
    stopped,
    stoppedMore: Math.max(0, stops.length - 1),
    previous,
    history,
    error,
    unavailable,
    pending,
    storageDurable,
    ledger,
    acknowledgedCount,
    ledgerDurable,
    arrival,
    acknowledgeLedger,
    settledLater,
    dismissSettledLater,
    judgeBack: judgeAnswers && heldHere,
    judgeReachable,
    checkHeld,
    dismissNotice,
    lastCapturedAt,
    queueCause,
    retryInfo,
    stuckCount,
    draining,
    backlogFull: inProgress.length >= MAX_BACKLOG,
    slowerThanLine: neededInterval(settled),
    trigger,
    uploadFile,
    acknowledge,
    retake,
    look,
    itemLeft,
    itemStayed,
  }
}

/** 늦게 온 답도 찍은 순서의 제자리에 — 답이 온 순서로 쌓으면 어느 것이 방금 찍은 것인지 시각을 읽어야 안다. */
function withRecent(history: InspectResult[], result: InspectResult): InspectResult[] {
  const at = (r: InspectResult) => r.captured_at ?? ''
  const newer = history.filter((r) => at(r) > at(result))
  return [...newer, result, ...history.filter((r) => at(r) <= at(result))].slice(0, HISTORY_LIMIT)
}

const oldestOf = async (sender: NonNullable<Awaited<ReturnType<typeof getCaptureSender>>>): Promise<number | null> => {
  const [first] = await sender.peek(1)
  return first ? Date.parse(first.capturedAt) : null
}

function newerOf(a: JudgedItem | null, b: JudgedItem | null): JudgedItem | null {
  if (a === null || b === null) return a ?? b
  return a.capturedAt >= b.capturedAt ? a : b
}
