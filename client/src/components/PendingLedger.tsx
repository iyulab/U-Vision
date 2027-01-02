import { useEffect, useMemo, useState } from 'react'

import { useNow } from '../hooks/useNow'
import { useResource } from '../hooks/useResource'
import { waitingCaptures } from '../lib/captureSend'
import { isHeld } from '../lib/ledgerCatchUp'
import { buildLedgerRows, ledgerSummary, LEDGER_KIND_NAME, type LedgerEntry, type LedgerKind } from '../lib/pendingLedger'
import { HeldCaptures } from './HeldCaptures'
import { stuckNotice, type QueueCause, type RetryInfo } from '../lib/queueSender'

/**
 * 미결 캡처 장부의 화면(시안 `pending-captures-ledger.html`) — 칩 · 도착 토스트 · 시트.
 * 칩은 사람이 «확인함» 을 누를 때만 줄어든다. 토스트 · 다음 촬영 · 새로고침으로는 사라지지 않는다.
 */

const KIND_TAG: Record<LedgerKind, string> = {
  review_block: 'bg-amber-600',
  ng: 'bg-red-600',
  alert: 'bg-red-800',
  abstained: 'bg-amber-700',
  unjudged: 'bg-orange-900 ring-1 ring-orange-400',
}

/** 위쪽 층의 빨간 칩 — 확인할 캡처 N건(종류별 건수를 글로). 없으면 그리지 않는다. */
export function LedgerChip({ entries, pulse, onOpen }: { entries: LedgerEntry[]; pulse: boolean; onOpen: () => void }) {
  if (entries.length === 0) return null
  return (
    <button
      type="button"
      data-testid="ledger-chip"
      onClick={onOpen}
      className={`self-start rounded-2xl bg-red-600 px-4 py-2.5 text-left text-base font-extrabold text-white shadow-lg ${
        pulse ? 'animate-pulse' : ''
      }`}
    >
      확인할 캡처 {entries.length}건
      <span className="mt-0.5 block text-xs font-medium text-white/90">{ledgerSummary(entries)} — 눌러서 보기</span>
    </button>
  )
}

/** 서버가 계속 받지 못하는 캡처 — 설비 · 연결 점검이라 호박색(빨강은 품목 확인). */
export function StuckChip({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <div data-testid="stuck-chip" role="status" className="self-start rounded-2xl bg-amber-700 px-4 py-2.5 text-white shadow-lg">
      <span className="text-base font-extrabold">서버가 계속 받지 못하는 캡처 {count}건</span>
      <span className="mt-0.5 block text-xs font-medium text-white/90">{stuckNotice(count)}</span>
    </div>
  )
}

/** 찍지 못하고 지나간 제품 — 차단 게이트 · 대기 상한 동안 멈췄다 떠난 것. 기록이 없으므로 작업자가 «확인함» 을 누를 때까지 남는다. */
export function MissedChip({ count, inAdmin = 0, onAcknowledge }: { count: number; inAdmin?: number; onAcknowledge: () => void }) {
  if (count === 0) return null
  return (
    <div data-testid="missed-chip" role="status" className="flex items-center gap-3 self-start rounded-2xl bg-red-800 px-4 py-2.5 text-white shadow-lg">
      <div>
        <span className="text-base font-extrabold">찍지 못하고 지나간 제품 {count}개</span>
        <span className="mt-0.5 block text-xs font-medium text-white/90">
          {inAdmin >= count ? '관리 화면을 보는 동안' : inAdmin > 0 ? `촬영이 멈춘 동안(${inAdmin}개는 관리 화면을 보는 동안)` : '촬영이 멈춘 동안'} 지나갔습니다 — 판정도 기록도
          없으니 직접 확인하세요.
        </span>
      </div>
      <button type="button" onClick={onAcknowledge} className="min-h-11 shrink-0 rounded-xl bg-white px-4 text-sm font-bold text-red-800">
        확인함
      </button>
    </div>
  )
}

/** 방금 도착한 항목의 토스트 — 몇 초 뒤 사라지지만 칩의 개수는 남는다. */
export function ArrivalToast({ arrival }: { arrival: { entry: LedgerEntry; seq: number } | null }) {
  const [shownSeq, setShownSeq] = useState<number | null>(null)
  useEffect(() => {
    if (!arrival) return
    const show = window.setTimeout(() => setShownSeq(arrival.seq), 0)
    const hide = window.setTimeout(() => setShownSeq(null), 6000)
    return () => {
      window.clearTimeout(show)
      window.clearTimeout(hide)
    }
  }, [arrival])
  if (!arrival || shownSeq !== arrival.seq) return null
  const { entry } = arrival
  return (
    <div role="alert" data-testid="ledger-toast" className="w-full rounded-xl border border-red-500 bg-slate-900/95 px-3 py-2 text-sm text-white">
      <b className="text-red-200">{LEDGER_KIND_NAME[entry.kind]}</b> —{' '}
      {entry.kind === 'unjudged'
        ? `${time(entry.capturedAt)}에 찍은 품목은 판정되지 않았습니다.`
        : entry.judgedLater
          ? `판정하지 못했던 캡처(${time(entry.capturedAt)} 촬영)가 이제 판정됐습니다. 품목을 찾아 확인하세요.`
          : `대기했다 처리된 캡처(${time(entry.capturedAt)} 촬영). 지난 품목을 확인하세요.`}
    </div>
  )
}

/** 이만큼 기다린 뒤에야 «기기에서 지워질 수 있음» 을 말한다 — 몇 초짜리 끊김에 며칠 뒤의 일을 경고하지 않는다. */
const WARN_LOSS_AFTER_S = 3600

/** «45초» · «12분» · «3시간». */
const spanText = (s: number) => (s < 120 ? `${s}초` : s < 7200 ? `${Math.floor(s / 60)}분` : `${Math.floor(s / 3600)}시간`)

/** 대기 알약 — 연결 없음 / 서버가 받지 못함(시도 횟수 · 다음 시도). */
export function PendingPill({
  pending,
  cause,
  retry,
  storageDurable,
  oldestWaiting = null,
  onOpen,
}: {
  pending: number
  cause: QueueCause | null
  retry: RetryInfo | null
  storageDurable: boolean | null
  /** 기다리는 것 가운데 가장 먼저 찍은 시각(ms) — 판정이 얼마나 밀렸는지 보인다. */
  oldestWaiting?: number | null
  /** 누르면 어느 제품이 기다리는지 연다. */
  onOpen: () => void
}) {
  const server = cause === 'server' || cause === 'refused'
  const now = useNow((server && retry !== null) || oldestWaiting !== null)
  if (pending === 0) return null
  const seconds = retry ? Math.max(0, Math.ceil((retry.nextAt - now) / 1000)) : 0
  const waited = oldestWaiting !== null ? Math.floor((now - oldestWaiting) / 1000) : 0
  return (
    <button
      type="button"
      data-testid="pending-pill"
      onClick={onOpen}
      className={`min-h-11 rounded-full px-4 py-2 text-left text-sm font-medium text-white backdrop-blur ${server ? 'bg-amber-700/90' : 'bg-slate-700/90'}`}
    >
      판정 대기 {pending}건
      {waited > 0 && ` · 가장 오래된 것 ${spanText(waited)}째`}
      {cause === 'offline' && ' · 연결 없음'}
      {server && ` · ${cause === 'refused' ? '접속 거절 — 새로고침해 다시 로그인' : '서버가 받지 못함'}${retry ? ` (${retry.attempts}번째 시도 · ${seconds > 0 ? `다음 ${seconds}초 뒤` : '곧 다시 보냅니다'})` : ''}`}
      {/* 판정을 기다리는 것뿐이면 연결은 살아 있다 — 서버에 가지 못해 기기에 남은 때만 보관을 경고한다. */}
      {storageDurable === false && cause !== null && waited >= WARN_LOSS_AFTER_S && <span className="ml-2 text-amber-300">· 며칠 끊기면 기기에서 지워질 수 있음 — 오늘 안에 연결을 복구하세요</span>}
      <span className="ml-2 text-white/80">— 눌러서 보기</span>
    </button>
  )
}

const time = (iso: string) => new Date(iso).toLocaleTimeString('ko-KR')

/** 항목의 썸네일 — 바이트에서 만든 URL 은 항목이 사라지거나 컴포넌트가 내려갈 때 거둔다. 없으면 «사진 없음». */
export function Thumb({ thumb, size = 'h-14 w-20' }: { thumb: LedgerEntry['thumb']; size?: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!thumb) return
    const made = URL.createObjectURL(new Blob([thumb.bytes], { type: thumb.type }))
    // 거두는 쪽이 정리를 맡는다 — 만든 URL 을 다음 틱에 상태로 올린다.
    const handle = window.setTimeout(() => setUrl(made), 0)
    return () => {
      window.clearTimeout(handle)
      URL.revokeObjectURL(made)
      setUrl(null)
    }
  }, [thumb])
  if (!thumb)
    return (
      <div className={`flex ${size} shrink-0 items-center justify-center rounded-lg bg-slate-800 text-center text-[11px] text-slate-400`}>
        사진 없음
      </div>
    )
  return url ? (
    <img src={url} alt="" className={`${size} shrink-0 rounded-lg object-cover`} />
  ) : (
    <div className={`${size} shrink-0 rounded-lg bg-slate-700`} />
  )
}

/** 한 번에 보이는 대기 사진 수 — 먼저 찍은 것부터. */
const WAITING_SHOWN = 12

const showFirst = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'start' })

/** 판정을 기다리는 제품들 — 사진과 찍은 시각. 하나가 판정될 때마다(건수가 줄 때마다) 다시 읽는다. */
function WaitingList({
  waiting,
  current,
  first,
}: {
  waiting: number
  /** 화면의 «판정 중» 인 제품도 이 수에 들어 있다. */
  current: boolean
  /** 이 목록을 보려고 열었다 — 확인할 캡처가 위를 채우고 있어도 여기부터 보인다. */
  first: boolean
}) {
  const { data = [] } = useResource(String(waiting), () => waitingCaptures(WAITING_SHOWN), '대기 중인 캡처를 읽지 못했습니다')
  if (data.length === 0) return null
  return (
    <section
      ref={first ? showFirst : undefined}
      aria-label="판정을 기다리는 제품"
      data-testid="waiting-list"
      className="rounded-2xl border border-slate-700 bg-slate-900 p-2.5"
    >
      <h3 className="text-sm font-bold">판정을 기다리는 제품 {waiting}건{current && ' (지금 제품 포함)'}</h3>
      <ul className="mt-2 grid grid-cols-3 gap-2">
        {data.map((item) => (
          <li key={item.id}>
            <Thumb thumb={item} size="h-16 w-full" />
            <span className="text-xs text-slate-300">{time(item.capturedAt)}</span>
          </li>
        ))}
      </ul>
      {waiting > data.length && <p className="mt-1 text-xs text-slate-400">그 뒤에 찍은 {waiting - data.length}건이 더 있습니다.</p>}
    </section>
  )
}

/** 한 번에 그리는 줄 수 — 대량(시안 ②)에서 시트가 느려지지 않게. 나머지는 «더 보기». */
const PAGE = 20

function EntryRow({
  entry,
  onAcknowledge,
  onOpenResult,
}: {
  entry: LedgerEntry
  onAcknowledge: (ids: string[]) => void
  onOpenResult?: (entry: LedgerEntry) => void
}) {
  return (
    <div data-testid="ledger-item" className="flex items-start gap-2.5 rounded-2xl border border-slate-700 bg-slate-900 p-2.5">
      <Thumb thumb={entry.thumb} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2">
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold text-white ${KIND_TAG[entry.kind]}`}>{entry.label}</span>
          <span className="text-xs text-slate-400">{time(entry.capturedAt)} 촬영</span>
        </div>
        <p className="mt-1.5 text-sm leading-snug text-slate-100">
          {entry.summary}
          {entry.judgedLater && <b> 찍을 때는 판정하지 못했고 나중에 판정한 품목입니다 — 찾아서 확인하세요.</b>}
          {entry.kind === 'unjudged' && (
            <b>
              {entry.imageId
                ? ' 찍었을 때 판정하지 못한 품목입니다 — 직접 확인하세요. 사진은 서버에 남아 있어 판정 서버가 돌아오면 다시 판정할 수 있습니다.'
                : ' 이 품목은 아직 한 번도 판정되지 않았고 서버에 사진도 없습니다 — 직접 확인하거나 다시 찍어 판정하세요.'}
            </b>
          )}
          {entry.kind === 'review_block' && ' 지난 품목이라 촬영은 막지 않습니다.'}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onAcknowledge([entry.id])}
            className="min-h-11 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white"
          >
            확인함
          </button>
          {entry.imageId && onOpenResult && (
            <button
              type="button"
              onClick={() => onOpenResult(entry)}
              className="min-h-11 rounded-xl border border-slate-600 px-3 text-sm text-slate-200"
            >
              결과 조회에서 열기
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function GroupRow({
  reason,
  entries,
  onAcknowledge,
}: {
  reason: string
  entries: LedgerEntry[]
  onAcknowledge: (ids: string[]) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [asking, setAsking] = useState(false)
  const sorted = useMemo(() => [...entries].sort((a, b) => a.capturedAt.localeCompare(b.capturedAt)), [entries])
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  return (
    <div data-testid="ledger-group" className="rounded-2xl border border-slate-700 bg-slate-900 p-2.5">
      <div className="flex flex-wrap items-center gap-x-2">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold text-white ${KIND_TAG.unjudged}`}>판정 못함 {entries.length}건</span>
        <span className="text-xs text-slate-400">
          {time(first.capturedAt)} ~ {time(last.capturedAt)} 촬영
        </span>
      </div>
      <p className="mt-1.5 text-sm leading-snug text-slate-100">
        {reason.replace(/\.$/, '')}. <b>찍었을 때 판정하지 못한 품목들입니다 — 직접 확인하세요.</b>{' '}
        {entries.every((e) => e.imageId)
          ? '사진은 서버에 남아 있어 판정 서버가 돌아오면 한꺼번에 다시 판정할 수 있습니다.'
          : entries.some((e) => e.imageId)
            ? '일부는 서버에 사진이 없습니다.'
            : '서버에도 사진 · 기록이 없습니다.'}
      </p>
      {expanded ? (
        <ul className="my-2 grid grid-cols-2 gap-2">
          {sorted.map((e) => (
            <li key={e.id} data-testid="group-entry" className="space-y-1 text-xs text-slate-300">
              <Thumb thumb={e.thumb} size="h-28 w-full" />
              <div className="flex items-center justify-between gap-1">
                <span>{time(e.capturedAt)} 촬영</span>
                <button
                  type="button"
                  onClick={() => onAcknowledge([e.id])}
                  aria-label={`${time(e.capturedAt)} 촬영 확인함`}
                  className="min-h-11 rounded-xl bg-emerald-700 px-3 text-sm font-bold text-white"
                >
                  확인함
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="my-2 flex gap-1.5 overflow-x-auto">
          {sorted.map((e) => (
            <div key={e.id} title={time(e.capturedAt)}>
              <Thumb thumb={e.thumb} size="h-12 w-16" />
            </div>
          ))}
        </div>
      )}
      {asking ? (
        <div role="alertdialog" className="rounded-xl border border-red-700 bg-red-950 p-2.5 text-sm text-slate-100">
          {entries.length}건을 <b>모두 직접 확인했습니까?</b> 확인함으로 바꾸면 이 목록에서 사라집니다.
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => onAcknowledge(entries.map((e) => e.id))}
              className="min-h-11 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white"
            >
              예, 확인했습니다
            </button>
            <button type="button" onClick={() => setAsking(false)} className="min-h-11 rounded-xl border border-slate-600 px-4 text-sm text-slate-200">
              아니오
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setExpanded((x) => !x)}
            className="min-h-11 rounded-xl border border-slate-600 px-3 text-sm text-slate-200"
          >
            {expanded ? '묶어 보기' : '하나씩 보기'}
          </button>
          <button type="button" onClick={() => setAsking(true)} className="min-h-11 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white">
            {entries.length}건 모두 확인함
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * 장부 시트 — 좁은 폭은 아래에서 올라오는 시트, 넓은 폭은 오른쪽 면(카메라는 그대로 보인다). 닫으면 그대로 촬영한다.
 * `waiting` 은 기기에 저장돼 보내는 중인 캡처 수(확인할 것이 아니다 — 연결되면 자동으로 보낸다).
 */
export function LedgerSheet({
  entries,
  acknowledgedCount,
  settledLater = 0,
  durable,
  waiting,
  judgingNow = false,
  waitingFirst = false,
  scenario,
  onJudged,
  sending,
  onAcknowledge,
  onOpenResult,
  onClose,
}: {
  entries: LedgerEntry[]
  acknowledgedCount: number
  /** 판정하지 못했다가 나중에 문제없이 판정돼 목록에서 내려간 수. */
  settledLater?: number
  durable: boolean
  waiting: number
  /** 기다리는 것 가운데 하나가 지금 화면에서 «판정 중» 인 제품이다. */
  judgingNow?: boolean
  /** «판정 대기» 를 눌러 열었다 — 기다리는 제품부터 보인다. */
  waitingFirst?: boolean
  /** 지금 시나리오 — 주면 판정하지 못한 캡처를 이 자리에서 다시 판정한다. */
  scenario?: { scenario_id: string; name: string }
  /** 이 자리에서 하나라도 다시 판정했다. */
  onJudged?: () => void
  /** 큐를 비우는 중 — 결과가 오면 위에 올라온다. */
  sending: boolean
  onAcknowledge: (ids: string[]) => void
  onOpenResult?: (entry: LedgerEntry) => void
  onClose: () => void
}) {
  const rows = useMemo(() => buildLedgerRows(entries), [entries])
  const [limit, setLimit] = useState(PAGE)
  const held = entries.some(isHeld)
  /** 이 시트를 열 때 남은 것이 있었다 — 모두 판정해 목록이 비어도 결과 한 줄은 남긴다. */
  const [hadHeld] = useState(held)
  const shown = rows.slice(0, limit)
  return (
    <div
      role="dialog"
      aria-label="확인할 캡처"
      data-testid="ledger-sheet"
      className="absolute inset-x-0 bottom-0 top-24 z-30 flex flex-col rounded-t-3xl border-t border-slate-700 bg-slate-950 text-white shadow-2xl md:inset-y-0 md:left-auto md:right-0 md:top-0 md:w-96 md:rounded-none md:border-l md:border-t-0"
    >
      <header className="border-b border-slate-700 px-4 pb-2 pt-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">확인할 캡처 {entries.length}건</h2>
          <button type="button" onClick={onClose} aria-label="닫기" className="h-11 w-11 rounded-full bg-slate-800 text-slate-200">
            ✕
          </button>
        </div>
        <p className="mt-0.5 text-xs text-slate-400">
          {entries.length > 0 && ledgerSummary(entries) + ' — '}
          {durable ? '이 기기에 보관됨 — 새로고침 · 앱 종료 뒤에도 남고, «확인함» 을 누르면 사라집니다.' : '«확인함» 을 누르면 사라집니다.'}
        </p>
      </header>
      <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto px-3 py-3">
        {!durable && (
          <div role="alert" className="rounded-xl border border-amber-700 bg-amber-950 px-3 py-2 text-sm text-amber-200">
            <b>이 기기는 확인 목록을 보관하지 못합니다.</b> 이 페이지를 닫거나 새로고침하면 아래 목록이 사라집니다 — 사라지기 전에 모두 확인하세요(또는 기기 저장 공간 ·
            사생활 보호 모드를 점검).
          </div>
        )}
        {scenario && (held || hadHeld) && <HeldCaptures key={scenario.scenario_id} scenarios={[scenario]} onJudged={() => onJudged?.()} />}
        {settledLater > 0 && (
          <p role="status" data-testid="settled-later" className="rounded-xl bg-slate-800 px-3 py-2 text-sm text-slate-200">
            판정하지 못했던 캡처 {settledLater}건은 그 뒤 판정됐거나 사람이 정해, 확인할 것이 없어 목록에서 내렸습니다.
          </p>
        )}
        {entries.length === 0 && (
          <div className="px-2 py-10 text-center text-slate-400">
            <div className="mb-1.5 text-base text-slate-100">확인할 캡처가 없습니다 ✓</div>
            대기 중인 캡처 {waiting}건 · 오늘 확인한 것 {acknowledgedCount}건
          </div>
        )}
        {shown.map((row) =>
          row.type === 'item' ? (
            <EntryRow key={row.entry.id} entry={row.entry} onAcknowledge={onAcknowledge} onOpenResult={onOpenResult} />
          ) : (
            <GroupRow key={row.entries[0].id} reason={row.reason} entries={row.entries} onAcknowledge={onAcknowledge} />
          ),
        )}
        {rows.length > shown.length && (
          <button
            type="button"
            onClick={() => setLimit((l) => l + PAGE)}
            className="rounded-xl border border-dashed border-slate-600 px-3 py-2 text-sm text-slate-300"
          >
            … {rows.length - shown.length}줄 더 ▾ (한 번에 {PAGE}줄까지 그립니다)
          </button>
        )}
        {waiting > 0 && <WaitingList waiting={waiting} current={judgingNow} first={waitingFirst} />}
        {sending && (
          <div role="status" className="rounded-xl border border-dashed border-slate-600 px-3 py-3 text-center text-sm text-slate-300">
            대기 중이던 캡처 {waiting}건을 서버로 보내는 중… 결과가 오면 여기에 올라옵니다.
          </div>
        )}
        {!sending && waiting > 0 && entries.length > 0 && (
          <div className="rounded-xl border border-dashed border-slate-600 px-3 py-2 text-sm text-slate-300">
            기기에 저장돼 보내는 중인 캡처 <b>{waiting}건</b> — 연결되면 먼저 찍은 것부터 자동으로 보냅니다. 결과가 NG · 검토 대기면 위로 올라옵니다.
          </div>
        )}
        {entries.length > 0 && acknowledgedCount > 0 && <p className="text-xs text-slate-400">오늘 확인한 것 {acknowledgedCount}건</p>}
      </div>
    </div>
  )
}
