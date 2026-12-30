import { DetectionUnavailableError } from './api'
import type { InspectResult } from './types'
import { shortVerdictLabel } from './verification'
import { unavailableReasonText } from '../components/unavailablePanel'

/**
 * 기기 안 «미결 캡처 장부» — 사람이 확인해야 하는데 화면에서 이미 지나간 캡처(시안 `pending-captures-ledger.html`).
 * 늦게 판정된 검토 대기 · NG · 경보 반응 · 기권, 그리고 서버가 판정 불가로 거절해 끝난 «판정 못함». 사람이 «확인함» 을 누를 때까지
 * 기기에 남는다. 이 파일은 React · 저장소를 모르는 순수 로직이다.
 */
export type LedgerKind = 'review_block' | 'ng' | 'alert' | 'abstained' | 'unjudged'

export interface LedgerEntry {
  /** 큐 항목 id — 서버로 보낼 때의 멱등 키와 같아 다시 보내도 같은 항목이다. */
  id: string
  kind: LedgerKind
  /** 장치 캡처 시각(UTC ISO 8601). */
  capturedAt: string
  /** 장부에 올린 시각. */
  recordedAt: string
  scenarioId: string
  /** 표지에 쓰는 말 — 종류의 이름이 아니라 판정 문구(NG · 불일치 · 클래스 이름 …). */
  label: string
  /** 한두 줄 설명 — 소견 · 판정 불가 사유. */
  summary: string
  /** 서버에 레코드가 있을 때만 — 결과 조회에서 그 레코드를 연다. 서버가 거절한 캡처는 흔적이 없다. */
  imageId?: string
  /** 서버가 받은 시각(UTC ISO) — 결과 조회의 날짜 버킷을 가리킨다. */
  serverTimestamp?: string
  /** 작은 사진(≤320px) — 만들지 못했거나 한도를 넘어 접히면 없다. */
  thumb?: { bytes: ArrayBuffer; type: string }
  acknowledgedAt?: string
  /** 찍을 때는 판정하지 못했고 그 뒤 서버에서 판정됐다. */
  judgedLater?: true
}

/** 늦은 OK(일치 · 정상)는 확인할 것이 없다 — null. 기권 → 검토 대기 → NG → 경보(주의 · 경보) 순으로 먼저 맞는 종류. */
export function ledgerKindOf(result: InspectResult): LedgerKind | null {
  if (result.abstained) return 'abstained'
  if (result.posture === 'review_block') return 'review_block'
  if (result.verdict === 'NG') return 'ng'
  if (result.alert !== undefined) return 'alert'
  return null
}

/** 칩 · 시트 머리의 종류 이름. */
export const LEDGER_KIND_NAME: Record<LedgerKind, string> = {
  review_block: '검토 대기',
  ng: 'NG',
  alert: '경보 · 주의',
  abstained: '판단 보류',
  unjudged: '판정 못함',
}

/** 급한 순서(작을수록 위) — 품목을 직접 보고 가르는 것이 먼저, 판정 못함 · 기권은 그 뒤. */
const RANK: Record<LedgerKind, number> = { review_block: 0, ng: 1, alert: 2, unjudged: 3, abstained: 4 }

/** 급한 순서, 같은 급이면 최근에 찍은 것(품목이 가장 가까이 있다)이 위. */
export function sortLedger(entries: LedgerEntry[]): LedgerEntry[] {
  return [...entries].sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.capturedAt.localeCompare(a.capturedAt))
}

/** 칩의 부제 — 종류별 건수를 글로 («검토 대기 1 · NG 1 · 판정 못함 2»). 색만으로 뜻을 전하지 않는다. */
export function ledgerSummary(entries: LedgerEntry[]): string {
  const counts = new Map<LedgerKind, number>()
  for (const e of entries) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1)
  return (Object.keys(RANK) as LedgerKind[])
    .sort((a, b) => RANK[a] - RANK[b])
    .filter((k) => counts.has(k))
    .map((k) => `${LEDGER_KIND_NAME[k]} ${counts.get(k)}`)
    .join(' · ')
}

/** 시트 한 줄 — 항목 하나이거나 같은 사유로 판정 못한 항목의 묶음. */
export type LedgerRow =
  | { type: 'item'; entry: LedgerEntry }
  | { type: 'group'; kind: 'unjudged'; reason: string; entries: LedgerEntry[] }

/**
 * 시트에 그릴 줄 — 급한 순서로 정렬하고, **같은 사유로 판정 못한** 둘 이상을 한 묶음으로 접는다(한 번의 서버 사정이 여러 장을 한꺼번에
 * 떨군다). 검토 대기 · NG 는 항목마다 다른 품목이라 묶지 않는다. 묶음은 그 종류의 정렬 자리(첫 항목)에 선다.
 */
export function buildLedgerRows(entries: LedgerEntry[]): LedgerRow[] {
  const sorted = sortLedger(entries)
  const byReason = new Map<string, LedgerEntry[]>()
  for (const e of sorted) if (e.kind === 'unjudged') byReason.set(e.summary, [...(byReason.get(e.summary) ?? []), e])
  const rows: LedgerRow[] = []
  const placed = new Set<string>()
  for (const e of sorted) {
    if (e.kind === 'unjudged') {
      const same = byReason.get(e.summary) ?? []
      if (same.length < 2) rows.push({ type: 'item', entry: e })
      else if (!placed.has(e.summary)) {
        placed.add(e.summary)
        rows.push({ type: 'group', kind: 'unjudged', reason: e.summary, entries: same })
      }
    } else rows.push({ type: 'item', entry: e })
  }
  return rows
}

/** 서버가 판정 불가 · 거절로 끝낸 캡처의 사유 문장 — 판정 불가는 작업자가 읽는 말로, 그 밖은 서버 메시지 그대로. */
export function failureReason(error: unknown): string {
  if (error instanceof DetectionUnavailableError) return `판정 불가 — ${unavailableReasonText(error.reason)}`
  return `서버가 거절했습니다 — ${error instanceof Error ? error.message : '판정 실패'}`
}

/** 판정이 끝난(늦게 도착한) 캡처 → 장부 항목. 확인할 것이 없으면(늦은 OK) null. */
export function entryFromResult(
  id: string,
  capturedAt: string,
  scenarioId: string,
  result: InspectResult,
  now: string,
  thumb?: LedgerEntry['thumb'],
): LedgerEntry | null {
  const kind = ledgerKindOf(result)
  if (kind === null) return null
  const label = kind === 'review_block' ? LEDGER_KIND_NAME[kind] : shortVerdictLabel(result)
  const summary =
    kind === 'review_block'
      ? [shortVerdictLabel(result), result.findings].filter(Boolean).join(' — ') || '검토 대기'
      : kind === 'abstained'
        ? '판정원이 판단하지 못했습니다 — 사람이 확인해 정해 주세요'
        : result.findings || shortVerdictLabel(result)
  return {
    id,
    kind,
    capturedAt,
    recordedAt: now,
    scenarioId,
    label,
    summary,
    imageId: result.image_id,
    serverTimestamp: result.timestamp,
    thumb,
  }
}

/**
 * 서버가 판정 불가 · 거절로 끝낸 캡처 → «판정 못함» 항목. 판정 불가는 서버에 사진이 남아 나중에 판정할 수 있고(`imageId`), 거절은 기기 장부가
 * 유일한 흔적이다.
 */
export function entryFromFailure(
  id: string,
  capturedAt: string,
  scenarioId: string,
  error: unknown,
  now: string,
  thumb?: LedgerEntry['thumb'],
): LedgerEntry {
  const record = error instanceof DetectionUnavailableError ? error.record : undefined
  return {
    id,
    kind: 'unjudged',
    capturedAt,
    recordedAt: now,
    scenarioId,
    label: LEDGER_KIND_NAME.unjudged,
    summary: failureReason(error),
    ...(record ? { imageId: record.imageId, serverTimestamp: record.timestamp } : {}),
    thumb,
  }
}

/** 도착 때 울릴 소리의 급 — 판정 못함 · 검토 대기 · NG · 경보는 현재 판정의 경보와 같은 급, 주의 · 기권은 한 번. */
export function arrivalAlertKind(entry: LedgerEntry, result?: InspectResult): 'notice' | 'stop' {
  if (entry.kind === 'abstained') return 'notice'
  if (entry.kind === 'alert') return result?.alert === 'stop' ? 'stop' : 'notice'
  return 'stop'
}
