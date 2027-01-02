import { useEffect, useRef, useState } from 'react'

import type { CaptureMode } from '../lib/captureMode'
import { isInspectionFree } from '../lib/capturePolicy'
import type { MotionConfig } from '../lib/motion'
import type { LedgerEntry } from '../lib/pendingLedger'
import type { Roi } from '../lib/roi'
import type { ScenarioClass } from '../lib/types'
import { useCamera } from '../hooks/useCamera'
import { useContinuousCapture } from '../hooks/useContinuousCapture'
import { useInspection } from '../hooks/useInspection'
import { useTabletReport } from '../hooks/useTabletReport'
import { useMotionDetection } from '../hooks/useMotionDetection'
import { useWakeLock } from '../hooks/useWakeLock'
import { unavailableHintText, unavailableNextStep, unavailableReasonText } from './unavailablePanel'
import { InspectionHistory } from './InspectionHistory'
import { ArrivalToast, LedgerChip, LedgerSheet, MissedChip, PendingPill, StuckChip, Thumb } from './PendingLedger'
import { PreviousItem } from './PreviousItem'
import { QuickCorrection } from './QuickCorrection'
import { RoiOverlay } from './RoiOverlay'
import { StopGate } from './StopGate'
import { VerdictBadge } from './VerdictBadge'

interface CameraViewProps {
  scenarioId: string
  scenarioName?: string
  roi: Roi
  motionConfig: MotionConfig
  minSharpness: number
  /** 촬영 모드 — auto: 정지감지 연속, manual: 셔터 버튼. */
  captureMode: CaptureMode
  /** 오투입 확인의 기대 품번 — 검사 시나리오면 null. */
  expectedPart?: string | null
  /** 다중 분류가 선언한 클래스 — 그 시나리오만 값을 갖는다(결과 v2 로 판정하고 결과를 클래스 이름으로 보인다). */
  classes?: ScenarioClass[] | null
  /** 반응(`alert`)이 정해진 검사 시나리오의 클래스 — 있으면 결과 v2 로 판정해 반응을 받는다. */
  reactionClasses?: ScenarioClass[] | null
  /** 즉시 보정의 선택지 — 시나리오가 받는 라벨(`labelsOf`). 비면 즉시 보정을 그리지 않는다. */
  labels?: string[]
  /** 라벨 값 → 표시 이름(`classNameOf`). */
  nameOf?: (value: string) => string
  /** 장부 항목의 «결과 조회에서 열기» — 서버에 레코드가 있는 항목만 부른다. 없으면 그 단추를 그리지 않는다. */
  onOpenResult?: (entry: LedgerEntry) => void
  /** «최근» 줄에서 그 판정을 이력에서 연다. */
  onOpenRecent?: (imageId: string) => void
  /** 운영 화면 위에 다른 화면(관리 · 오늘 이력 · 사진 확인)이 덮여 있다 — 자동 촬영을 멈춘다(보이지 않는 화면 뒤에서 찍지 않게). 카메라 · 판정 상태는 그대로 산다. 관리 화면이면 `admin`. */
  paused?: boolean | 'admin'
}

/** 셔터로 찍은 판정을 크게 보이는 시간. */
const SHUTTER_CARD_MS = 10_000
/** 셔터를 누른 뒤 이만큼은 다시 눌리지 않는다 — 같은 제품을 거듭 찍지 않게. 판정이 그보다 늦으면 다음 제품을 찍을 수 있다. */
const SHUTTER_REOPEN_MS = 3000

/**
 * 운영 화면(작업자) — 카메라 → (자동: 정지감지 연속 / 수동: 셔터) → 캡처 → 업로드 → OK/NG.
 * 자동 모드의 연속 발화는 useContinuousCapture 가 관리한다 — 앞 품목의 판정을 기다리지 않고 멈춘 품목마다 찍는다.
 */
export function CameraView({
  scenarioId,
  scenarioName = '',
  roi,
  motionConfig,
  minSharpness,
  captureMode,
  expectedPart = null,
  classes = null,
  reactionClasses = null,
  labels = [],
  nameOf = (value) => value,
  onOpenResult,
  onOpenRecent,
  paused = false,
}: CameraViewProps) {
  const { videoRef, ready, error, retry: retryCamera } = useCamera()
  /** 촬영이 멈춘 동안(차단 게이트 · 대기 상한) 찍지 못하고 지나간 품목 수 — 작업자가 확인할 때까지 남는다. */
  const [missed, setMissed] = useState(0)
  /** 그 가운데 관리 화면을 보는 동안 지나간 수 — 사람이 일부러 멈춰 둔 것이라 까닭을 달리 적는다. */
  const [missedInAdmin, setMissedInAdmin] = useState(0)
  /** 자동으로 다시 찍기를 다 썼다 — 그때부터 흐림은 작업자가 할 일이다. */
  const [gaveUp, setGaveUp] = useState(false)
  const auto = captureMode === 'auto'
  const inspection = useInspection(videoRef, scenarioId, roi, minSharpness, expectedPart, classes, reactionClasses, auto)
  useTabletReport(inspection.pending)
  // 셔터로 찍을 때도 움직임을 본다 — 찍는 것은 사람이지만, 제품이 바뀌면 앞 제품의 큰 «OK» 를 바로 접어야 한다.
  const motion = useMotionDetection(videoRef, motionConfig, ready)
  /** 방금 떠난 것이 한 번도 찍지 못한 제품인가 — 빈 자리나 이미 찍은 제품이 지나간 것은 놓친 것이 아니다. */
  const leftItem = useRef(false)
  /** 그 떠남을 «지나간 제품» 으로 셌는가 — 손만 드나든 것이면 물린다. */
  const countedLeave = useRef<false | 'admin' | 'line'>(false)
  useContinuousCapture(motion, inspection.phase, inspection.trigger, ready && auto, {
    held: inspection.backlogFull || paused !== false, // 덮인 화면 뒤에서 지나간 제품도 «찍지 못하고 지나간 제품» 이다
    onLeave: () => {
      setGaveUp(false)
      leftItem.current = inspection.itemLeft()
      countedLeave.current = false
    },
    onSameItem: () => {
      inspection.itemStayed()
      if (countedLeave.current) setMissed((n) => Math.max(0, n - 1))
      if (countedLeave.current === 'admin') setMissedInAdmin((n) => Math.max(0, n - 1))
      countedLeave.current = false
    },
    onLook: inspection.look,
    onGiveUp: () => setGaveUp(true),
    onMissed: () => {
      if (!leftItem.current) return
      // 아직 한 장도 찍지 않은 기기에서 관리 화면을 보는 중이면 검사하던 라인이 아니다(설치 중 · 관리용 PC) — 지나간 제품이라 하지 않는다.
      if (paused === 'admin' && inspection.lastCapturedAt === null) return
      countedLeave.current = paused === 'admin' ? 'admin' : 'line'
      setMissed((n) => n + 1)
      if (paused === 'admin') setMissedInAdmin((n) => n + 1)
    },
  })
  useWakeLock(ready)

  // 손에 든 태블릿은 멈춘 적이 없어 제품이 떠난 것을 모른다 — 큰 판정이 다음 제품의 것으로 읽히지 않게, 셔터로 찍은 것은 읽을 시간이 지나면 사진과 찍은 때가 붙은 작은 판으로 접는다.
  const { itemLeft, dismissNotice, waitingSince } = inspection
  const shownId = inspection.phase === 'done' ? (inspection.latest?.image_id ?? null) : null
  useEffect(() => {
    if (auto || shownId === null) return
    const timer = window.setTimeout(itemLeft, SHUTTER_CARD_MS)
    return () => window.clearTimeout(timer)
  }, [auto, shownId, itemLeft])
  // 그만큼 기다려도 답이 없으면 그 제품도 떠난 것으로 본다 — 늦게 온 큰 «OK» 는 그사이 놓인 다음 제품 위에 뜬다.
  useEffect(() => {
    if (auto || waitingSince === null) return
    const timer = window.setTimeout(itemLeft, Math.max(0, waitingSince + SHUTTER_CARD_MS - Date.now()))
    return () => window.clearTimeout(timer)
  }, [auto, waitingSince, itemLeft])
  // «판정 불가» 와 «흐립니다» 도 같다 — 판정받지 못한 캡처는 이미 «확인할 캡처» 에 있다. 안내가 남으면 다음 제품의 것으로 읽힌다.
  const noticing = inspection.phase === 'unavailable' || inspection.phase === 'rejected'
  useEffect(() => {
    if (auto || !noticing) return
    const timer = window.setTimeout(dismissNotice, SHUTTER_CARD_MS)
    return () => window.clearTimeout(timer)
  }, [auto, noticing, dismissNotice])

  // 판정이 늦으면 셔터를 다시 연다 — 줄이 다 빠질 때까지 잠그면 그동안 지나간 제품은 찍히지도 않는다.
  const [reopenedFor, setReopenedFor] = useState<number | null>(null)
  useEffect(() => {
    if (auto || waitingSince === null) return
    const timer = window.setTimeout(() => setReopenedFor(waitingSince), SHUTTER_REOPEN_MS)
    return () => window.clearTimeout(timer)
  }, [auto, waitingSince])
  const nextWhileJudging = !auto && inspection.phase === 'uploading' && waitingSince !== null && reopenedFor === waitingSince
  /** 셔터를 누르면 앞 제품은 떠난 것이다 — 그 판정은 사진 · 찍은 때와 함께 작은 판으로 가고, 새 제품이 판정받지 못해도 되살아나지 않는다. */
  const shootNext = (shoot: () => void) => {
    if (!auto) itemLeft()
    shoot()
  }

  /** 이 화면에서 고친 라벨 — 큰 판과 «최근» 이 고치기 전 답만 말하지 않게 한다. 이 화면이 사는 동안만 들고 있다(정본은 이력). */
  const [corrected, setCorrected] = useState<ReadonlyMap<string, string>>(new Map())
  const noteLabel = (imageId: string, label: string | null) =>
    setCorrected((was) => {
      const next = new Map(was)
      if (label === null) next.delete(imageId)
      else next.set(imageId, nameOf(label))
      return next
    })
  const [sheetOpen, setSheetOpen] = useState<false | 'ledger' | 'waiting'>(false)
  const busy = !isInspectionFree(inspection.phase)
  const locked = (busy && !nextWhileJudging) || (!auto && inspection.backlogFull)
  const statusLabel = error
    ? error
    : !ready
      ? '카메라 준비 중…'
      : busy
        ? nextWhileJudging
          ? '판정 중 — 다음 제품을 찍어도 됩니다'
          : '검사 중…'
        : auto
          ? motion?.isStill
            ? '정지 — 검사'
            : '움직임 감지 중'
          : '수동 — 셔터를 누르세요'

  // 자동 모드: 찍은 품목이 떠남(모션 재개) → 다음 품목 안내.
  const showNextPrompt =
    auto && inspection.phase === 'idle' && (inspection.previous !== null || inspection.pending > 0) && !(motion?.isStill ?? false)
  // 지금 품목 자신은 «판정 중» 이 말한다 — 알약은 그 앞에 밀린 것만 센다.
  // 큐에서 빠진 것과 «판정 중» 이 풀리는 것은 한 렌더가 아니다 — 그 사이 음수가 되지 않게.
  const waiting = Math.max(0, inspection.pending - (inspection.phase === 'uploading' ? 1 : 0))
  // 즉시 보정의 대상 — 지금 품목, 떠났으면 다음 촬영 전까지 방금 떠난 품목(늦게 판정된 것은 결과 조회에서 고친다).
  const correctable =
    inspection.phase === 'done' ? inspection.latest : inspection.phase === 'idle' ? (inspection.previous?.result ?? null) : null

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <video ref={videoRef} className="h-full w-full object-cover" playsInline muted autoPlay />
      <RoiOverlay roi={roi} />

      {/* 위쪽 한 덩이 — 상태 · 대기 · 알림 · 판정 불가 · 오류가 위에서 아래로 쌓여 서로 겹치지 않는다. 좁은 폭에서는 우상단 컨트롤이 두 줄이라 그 아래에서 시작한다. */}
      <div className="absolute inset-x-4 top-28 z-10 flex flex-col items-start gap-2 sm:right-auto sm:top-16 sm:max-w-md">
        <div className="flex items-center gap-2 rounded-full bg-black/60 px-4 py-2 text-sm font-medium text-white backdrop-blur">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              error
                ? 'bg-red-500'
                : busy
                  ? 'bg-sky-400 animate-pulse'
                  : auto && motion?.isStill
                    ? 'bg-emerald-400'
                    : 'bg-amber-400 animate-pulse'
            }`}
          />
          {statusLabel}
          {error && (
            <button onClick={retryCamera} className="min-h-11 shrink-0 rounded-full bg-white px-4 text-sm font-semibold text-slate-900">
              다시 시도
            </button>
          )}
        </div>

        {/* 미결 캡처 장부 — 확인할 캡처는 사람이 «확인함» 을 누를 때까지 칩으로 남는다(다음 촬영은 막지 않는다). */}
        <ArrivalToast arrival={inspection.arrival} />
        <LedgerChip entries={inspection.ledger} pulse={inspection.arrival !== null} onOpen={() => setSheetOpen('ledger')} />
        {(inspection.judgeBack || inspection.judgeReachable) && !sheetOpen && (
          <button
            type="button"
            data-testid="judge-back"
            onClick={() => setSheetOpen('ledger')}
            className="min-h-11 self-start rounded-2xl bg-emerald-700 px-4 py-2.5 text-left text-white shadow-lg"
          >
            <span className="text-base font-extrabold">{inspection.judgeBack ? '판정 서버가 다시 답합니다' : '판정 서버에 다시 닿습니다'}</span>
            <span className="mt-0.5 block text-xs font-medium text-white/90">
              {inspection.judgeBack ? '판정하지 못한 캡처를 지금 다시 판정할 수 있습니다 — 눌러서 열기' : '판정하지 못한 캡처를 다시 판정해 보세요 — 눌러서 열기'}
            </span>
          </button>
        )}
        <MissedChip
          count={inspection.phase === 'blocked' ? 0 : missed}
          inAdmin={missedInAdmin}
          onAcknowledge={() => {
            setMissed(0)
            setMissedInAdmin(0)
          }}
        />
        {inspection.backlogFull && (
          <div role="alert" data-testid="backlog-full" className="w-full rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white shadow">
            판정이 제품 속도를 따라가지 못해 촬영을 멈췄습니다 — 라인을 늦추거나 세우세요. 대기가 줄면 다시 찍습니다.
          </div>
        )}
        <StuckChip count={inspection.stuckCount} />
        {inspection.phase === 'done' && inspection.latest?.alert === 'notice' && (
          // 주의의 띠 — 무엇에 대한 주의인지 글로(시안 ②). 다음 촬영은 막지 않으므로 누를 것이 없다. 이 덩이에 두어 상태 · 대기 · 알림과
          // 겹치지 않는다(우상단 컨트롤 아래).
          <div
            role="status"
            data-testid="notice-banner"
            className="w-full rounded-xl bg-amber-700/95 px-4 py-2 text-sm font-semibold text-white shadow"
          >
            ⚠ 주의 — {inspection.latest.class_name ?? inspection.latest.class_label ?? inspection.latest.verdict} · 품목을 확인하세요
            (흐름은 계속)
          </div>
        )}
        <PendingPill
          pending={waiting}
          cause={inspection.queueCause}
          retry={inspection.retryInfo}
          storageDurable={inspection.storageDurable}
          oldestWaiting={inspection.oldestWaiting}
          onOpen={() => setSheetOpen('waiting')}
        />
        {auto && waiting > 0 && inspection.slowerThanLine !== null && !inspection.backlogFull && (
          // 줄이 상한에 닿아 촬영이 멈추기 전에 할 일을 말한다.
          <div role="status" data-testid="slower-than-line" className="w-full rounded-xl bg-amber-700/95 px-4 py-2 text-sm font-semibold text-white shadow">
            판정이 라인보다 느립니다 — 제품 간격을 {inspection.slowerThanLine}초보다 넓히세요
          </div>
        )}
        {inspection.phase === 'unavailable' && (
          <div className="flex w-full flex-col items-center rounded-xl bg-amber-700/95 px-6 py-4 text-center text-white">
            <span className="text-lg font-bold">⚠️ 판정 불가 — 사람 확인 필요</span>
            <span data-testid="unavailable-reason" className="mt-1 text-sm text-white/95">
              {unavailableReasonText(inspection.unavailable?.reason)}
            </span>
            <span data-testid="unavailable-next" className="mt-1 text-sm font-semibold">
              {unavailableNextStep(auto, inspection.unavailable?.held)}
            </span>
            {unavailableHintText(inspection.unavailable?.mlHint, inspection.unavailable?.reason) && (
              <span className="mt-1 text-sm text-white/90">{unavailableHintText(inspection.unavailable?.mlHint, inspection.unavailable?.reason)}</span>
            )}
          </div>
        )}
        {inspection.error && (
          // 자동 촬영의 흐림은 제품이 자리를 잡는 동안 흔하고 스스로 다시 찍는다 — 할 일이 없을 때 빨간색으로 부르지 않는다.
          <div
            data-testid="capture-error"
            className={`w-full rounded-lg px-4 py-2 text-sm text-white ${
              auto && inspection.phase === 'rejected' && !gaveUp ? 'bg-slate-700/90' : 'bg-red-600/90'
            }`}
          >
            {/* 빈 자리도 흐리게 읽힌다 — 스스로 다시 찍는 동안에는 «흐리다» 고 단정하지 않는다. */}
            {auto && inspection.phase === 'rejected' && !gaveUp
              ? '아직 또렷한 제품이 보이지 않습니다 · 곧 다시 찍습니다'
              : inspection.error}
            {auto && inspection.phase === 'rejected' && gaveUp && ' · 제품이 놓여 있으면 다시 올리세요'}
          </div>
        )}
      </div>

      {/* 아래쪽 한 덩이 — 안내 · 판정 카드 · 조작 줄이 서로 겹치지 않고 위에서 아래로 쌓인다(좁은 폭에서도). 판정 카드가 길면 이 덩이 안에서 스크롤한다. */}
      <div className="absolute inset-x-0 bottom-0 z-10 flex max-h-[70%] flex-col items-center gap-3 px-4 pb-6">
        {/* 길어지는 것은 이 안에서만 스크롤한다 — 셔터는 늘 화면 안에 있다. */}
        <div className="flex min-h-0 w-full flex-col items-center gap-3 overflow-y-auto">
          {/* 다음 품목 안내(자동 연속 플로우) */}
          {showNextPrompt && (
            <div className="rounded-full bg-emerald-700/95 px-6 py-3 text-base font-semibold text-white">다음 품목을 올려놓으세요</div>
          )}

          {inspection.previous && inspection.phase !== 'done' && inspection.phase !== 'blocked' && (
            <PreviousItem item={inspection.previous} ago={inspection.agoOf(inspection.previous)} where={auto ? undefined : inspection.previous.capturedAt === inspection.lastCapturedAt ? '마지막으로 찍은 제품' : '그 전에 찍은 제품'} corrected={corrected.get(inspection.previous.result.image_id)} />
          )}

          {/* 고른 파일의 판정 — 카메라에 비친 것은 다른 제품이라, 무엇을 판정했는지 그 사진을 곁에 둔다. */}
          {inspection.latestFile && inspection.phase === 'done' && (
            <figure data-testid="judged-file" className="flex items-center gap-3 rounded-2xl bg-slate-900/90 p-2 pr-4 text-white">
              <Thumb thumb={inspection.latestFile} size="h-28 w-40" />
              <figcaption className="text-base font-semibold">고른 사진의 판정입니다</figcaption>
            </figure>
          )}

          <VerdictBadge
            result={inspection.latest}
            phase={inspection.phase}
            queueCause={inspection.queueCause}
            waitingSince={inspection.waitingSince}
            corrected={inspection.latest ? corrected.get(inspection.latest.image_id) : undefined}
          />

          {/* 즉시 보정 — 직전 판정에만, 다음 촬영 전까지(판정마다 새로 그린다). 늦게 판정된 지난 캡처는 결과 조회에서 고친다. */}
          {correctable && !correctable.late && labels.length > 0 && (
            <QuickCorrection
              key={correctable.image_id}
              scenarioId={scenarioId}
              result={correctable}
              labels={labels}
              nameOf={nameOf}
              onLabel={noteLabel}
            />
          )}
        </div>

        {/* 세 칸 고정 — 촬영 단추는 «최근» 이 생기거나 길어져도 늘 가운데다. */}
        <div className="grid w-full shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-3">
          {/* 카메라 없이 사진 파일로 판정 — 카메라가 없거나 막힌 기기 · 보관된 사진 */}
          <label
            className={`flex min-h-11 items-center justify-self-start rounded-full bg-black/60 px-4 py-2 text-sm font-medium text-white backdrop-blur ${
              locked ? 'opacity-40' : 'cursor-pointer hover:bg-black/75'
            }`}
          >
            사진 파일로 판정
            <input
              data-testid="photo-upload"
              type="file"
              accept="image/jpeg,image/png"
              className="sr-only"
              disabled={locked}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) shootNext(() => inspection.uploadFile(file))
                e.target.value = '' // 같은 파일을 다시 골라도 변경 이벤트가 오게
              }}
            />
          </label>

          {/* 수동 셔터 */}
          {auto ? (
            <span />
          ) : (
            <button
              onClick={() => shootNext(inspection.trigger)}
              disabled={!ready || locked}
              className="h-20 w-20 rounded-full border-4 border-white bg-white/90 shadow-xl disabled:opacity-40"
              aria-label="촬영"
            />
          )}

          {/* 넓은 화면에서는 줄 높이에 넣지 않는다 — «최근» 이 길어진 만큼 판정 카드가 눌리지 않게. */}
          <div className="flex justify-end md:absolute md:bottom-6 md:right-4">
            <InspectionHistory items={inspection.history} corrected={corrected} onOpen={onOpenRecent} />
          </div>
        </div>
      </div>

      {inspection.phase === 'done' && inspection.latest?.alert === 'notice' && (
        // 주의 — 흐름은 막지 않고 화면 테두리를 깜빡여 알린다(배지의 «주의» 표지와 함께 — 색만으로 뜻을 전하지 않는다).
        <div
          aria-hidden
          data-testid="notice-frame"
          className="pointer-events-none absolute inset-0 z-10 animate-pulse border-8 border-amber-500"
        />
      )}
      {sheetOpen && (
        <LedgerSheet
          entries={inspection.ledger}
          acknowledgedCount={inspection.acknowledgedCount}
          settledLater={inspection.settledLater}
          durable={inspection.ledgerDurable}
          waiting={inspection.pending}
          judgingNow={inspection.phase === 'uploading'}
          waitingFirst={sheetOpen === 'waiting'}
          scenario={{ scenario_id: scenarioId, name: scenarioName }}
          onJudged={inspection.checkHeld}
          sending={inspection.draining}
          onAcknowledge={inspection.acknowledgeLedger}
          onOpenResult={onOpenResult}
          onClose={() => {
            setSheetOpen(false)
            inspection.dismissSettledLater()
          }}
        />
      )}
      {inspection.phase === 'blocked' && inspection.stopped && (
        <StopGate
          result={inspection.stopped.result}
          nameOf={nameOf}
          photo={inspection.stopped.photo}
          capturedAt={inspection.stopped.capturedAt}
          auto={auto}
          missed={missed}
          passed={inspection.stopped.passed && inspection.agoOf(inspection.stopped) > 0}
          ago={inspection.agoOf(inspection.stopped)}
          more={inspection.stoppedMore}
          onConfirm={() => {
            setMissed(0) // 창이 지나간 수를 보였고 작업자가 확인했다
            inspection.acknowledge()
          }}
          onRetake={
            inspection.stopped.result.abstained && !inspection.stopped.passed && !inspection.stopped.fromFile
              ? () => {
                  setMissed(0)
                  shootNext(inspection.retake)
                }
              : undefined
          }
        >
          {/* 확인을 기다리는 판정(기권 · 불일치 · 맞섬)은 사람이 정해야 끝난다 — 멈춘 자리에서 바로 정한다. 넘기기만 하면 검토 대기로 남는다. */}
          {(inspection.stopped.result.abstained || inspection.stopped.result.posture === 'review_block') && labels.length > 0 && (
            <QuickCorrection
              key={inspection.stopped.result.image_id}
              scenarioId={scenarioId}
              result={inspection.stopped.result}
              labels={labels}
              nameOf={nameOf}
              onLabel={noteLabel}
              decide
            />
          )}
        </StopGate>
      )}
    </div>
  )
}
