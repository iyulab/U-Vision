import { ApiError, NetworkError } from './api'
import type { CaptureQueue, QueuedCapture } from './captureQueue'

/** 서버가 결정한 결말 — 항목을 큐에서 빼기 **전에** 호출부(장부)가 받는다. */
export type SettledOutcome<R> =
  | { kind: 'sent'; item: QueuedCapture; result: R }
  | { kind: 'failed'; item: QueuedCapture; error: unknown }

/**
 * 결말을 큐에서 빼기 전에 받는 곳 — 큐에서 지운 뒤 화면 상태만 바꾸면 그 사이 페이지가 죽을 때 «확인할 캡처» 가 어디에도 남지 않는다.
 * 던진 오류는 삼킨다(장부는 보내기 경로를 막지 않는다 — 장부 쪽이 스스로 degrade 한다).
 */
export type OnSettle<R> = (outcome: SettledOutcome<R>) => Promise<void> | void

/** 큐 항목 하나를 보낸 결말. */
export type SendOutcome<R> =
  | { kind: 'sent'; item: QueuedCapture; result: R }
  /** 서버가 답했지만 실패(검증 400 · 판정 불가 503 …) — 서버의 결정이므로 다시 보내지 않고 큐에서 뺀다. */
  | { kind: 'failed'; item: QueuedCapture; error: unknown }
  /**
   * 서버가 답했지만 아무것도 결정하지 못했다(저장 실패 500 · 게이트웨이 502/503/504 · 앞단의 거절 401/403/407/408/429) — 항목은 큐에 남아 다시 보낸다.
   * 연결이 끊긴 것이 아니라서 `drain` 은 멈추지 않고 다음 항목으로 넘어간다(한 항목이 줄을 막지 않게).
   */
  | { kind: 'retry'; item: QueuedCapture; error: unknown }
  /** 서버에 닿지 못했다 — 항목은 큐에 남는다. */
  | { kind: 'offline' }
  /** 이미 다른 보내기가 처리했다. */
  | { kind: 'gone' }

/**
 * 서버가 요청을 받았지만 판정 · 기록을 하지 못한 응답인가 — 같은 캡처를 다시 보내도 안전하다(`Idempotency-Key` 가 중복을 막고
 * 서버는 200 응답만 키별로 저장한다). 판정 불가(503 + `detection_unavailable`)는 `DetectionUnavailableError` 로 따로 오므로
 * 여기 속하지 않는다 — 그것은 서버의 결정(fail-closed)이라 다시 보내지 않는다.
 *
 * 앞단(프록시 · 게이트웨이)의 거절도 «아무것도 결정하지 못한» 쪽이다: 401(세션 만료) · 403(허용 목록 · 정책) · 407 · 408 · 429(한도).
 * 엔진은 판정 경로에 이 응답을 내지 않는다 — PIN 은 관리 경로에만 걸리고 판정 · 결과 · 라벨은 무인증이라, 이 경로의 401 · 403 은 엔진이
 * 이 캡처가 틀렸다고 답한 것이 아니다. 지우면 앞단의 일시 거절 한 번이 큐에 쌓인 캡처 원본을 모두 잃게 한다. 엔진이 요청이 틀렸다고
 * 답한 것(400 · 404 · 409 · 422)만 다시 보내지 않는다.
 */
function isRetryable(error: unknown): boolean {
  return error instanceof ApiError && RETRYABLE_STATUSES.includes(error.status)
}

const RETRYABLE_STATUSES = [401, 403, 407, 408, 429, 500, 502, 503, 504]

/**
 * 캡처가 큐에 남은 이유 — 작업자가 할 일이 달라 화면 문구를 가른다. offline: 서버에 닿지 못함(연결을 기다린다) · server: 서버가 받았지만
 * 결정하지 못함(기다리면 다시 보낸다) · refused: 앞단이 접속을 거절함(401 · 403 · 407 — 로그인 만료나 접속 권한이라 기다려도 풀리지
 * 않을 수 있다, 새로고침하면 앞단의 로그인 화면이 열린다).
 */
export type QueueCause = 'offline' | 'server' | 'refused'

const REFUSED_STATUSES = [401, 403, 407]

/** 다시 보낼 실패(`retry`)의 이유. */
export function retryCause(error: unknown): Exclude<QueueCause, 'offline'> {
  return error instanceof ApiError && REFUSED_STATUSES.includes(error.status) ? 'refused' : 'server'
}

/** 같은 항목이 서버에서 이만큼 연달아 받아들여지지 않으면 «계속 받지 못하는» 캡처로 센다. */
export const STUCK_AFTER_FAILURES = 5
const RETRY_BASE_MS = 15_000
const RETRY_MAX_MS = 10 * 60_000

/**
 * 같은 항목이 서버에서 `failures` 번째로 받아들여지지 않은 뒤 다시 보내기까지 기다릴 시간 — 15초에서 시작해 두 배씩 늘리고 10분에서
 * 멈춘다. 서버가 매번 같은 5xx 로 거절하는 캡처(깨진 입력 · 저장소 문제)가 15초마다 영원히 서버를 두드리지 않게 한다.
 */
export function retryDelayMs(failures: number): number {
  return Math.min(RETRY_BASE_MS * 2 ** Math.max(0, failures - 1), RETRY_MAX_MS)
}

/** 보내지 못하고 남은 캡처가 있다는 알림 문구. 없으면 null. */
export function stuckNotice(count: number): string | null {
  return count > 0 ? `서버가 캡처 ${count}건을 계속 받지 못하고 있습니다 — 기기에 남겨 두고 간격을 늘려 다시 보냅니다. 오래 가면 관리자에게 알려 주세요.` : null
}

/**
 * 큐에서 꺼내 보내는 단일 통로 — 모든 보내기를 한 줄로 세워(동시에 하나) 같은 항목이 두 번 가지 않게 한다.
 * 방금 찍은 캡처는 `sendOne` 으로 바로, 쌓인 캡처는 `drain` 으로 먼저 찍은 것부터 보낸다.
 */
/** 다음 시도 정보 — 가장 이른 다음 시도 시각과 그 항목의 연속 실패 횟수. 막힌 항목이 없으면 null. */
export interface RetryInfo {
  attempts: number
  nextAt: number
}

export function createQueueSender<R>(
  queue: CaptureQueue,
  send: (item: QueuedCapture) => Promise<R>,
  now: () => number = Date.now,
) {
  let chain: Promise<unknown> = Promise.resolve()
  /** 받아들여지지 않은 항목의 연속 실패 횟수와 다음 시도 시각(이 페이지 수명 동안만 — 새로고침하면 처음부터 다시 센다). */
  const failures = new Map<string, { count: number; nextAt: number }>()

  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn)
    chain = run.catch(() => undefined)
    return run
  }

  const settle = async (outcome: SettledOutcome<R>, onSettle?: OnSettle<R>): Promise<void> => {
    try {
      await onSettle?.(outcome)
    } catch {
      // 장부 쓰기 실패는 보내기 결말을 바꾸지 않는다.
    }
  }

  const sendOne = (id: string, onSettle?: OnSettle<R>): Promise<SendOutcome<R>> =>
    exclusive(async () => {
      const item = await queue.get(id)
      if (!item) {
        failures.delete(id)
        return { kind: 'gone' }
      }
      try {
        const result = await send(item)
        await settle({ kind: 'sent', item, result }, onSettle)
        await queue.remove(id)
        failures.delete(id)
        return { kind: 'sent', item, result }
      } catch (error) {
        if (error instanceof NetworkError) return { kind: 'offline' }
        if (isRetryable(error)) {
          const count = (failures.get(id)?.count ?? 0) + 1
          failures.set(id, { count, nextAt: now() + retryDelayMs(count) })
          return { kind: 'retry', item, error }
        }
        await settle({ kind: 'failed', item, error }, onSettle)
        await queue.remove(id)
        failures.delete(id)
        return { kind: 'failed', item, error }
      }
    })

  /**
   * 쌓인 항목을 먼저 찍은 것부터 보낸다. 연결이 다시 끊기면 멈춘다. 보낸 항목마다 `onOutcome`.
   * 서버가 받아들이지 않은 항목은 다음 시도 시각(`retryDelayMs`)이 오기 전에는 건너뛴다 — 주기 재시도가 같은 항목을 15초마다
   * 두드리지 않게. `force`(연결이 돌아왔다는 신호처럼 «지금 해 보라» 는 계기)는 기다리지 않는다.
   */
  const drain = async (
    onOutcome: (o: SendOutcome<R>) => void,
    options: { force?: boolean; onSettle?: OnSettle<R> } = {},
  ): Promise<{ offline: boolean }> => {
    for (const id of await queue.ids()) {
      const backoff = failures.get(id)
      if (!options.force && backoff && now() < backoff.nextAt) continue
      const outcome = await sendOne(id, options.onSettle)
      if (outcome.kind === 'offline') return { offline: true }
      onOutcome(outcome)
    }
    return { offline: false }
  }

  /** 연달아 `STUCK_AFTER_FAILURES` 번 이상 받아들여지지 않은 항목 수. */
  const stuckCount = (): number => [...failures.values()].filter((f) => f.count >= STUCK_AFTER_FAILURES).length

  /** 서버가 받아들이지 않아 다시 보내려고 기다리는 항목 가운데 가장 이른 다음 시도. */
  const retryInfo = (): RetryInfo | null => {
    let best: RetryInfo | null = null
    for (const f of failures.values()) if (best === null || f.nextAt < best.nextAt) best = { attempts: f.count, nextAt: f.nextAt }
    return best
  }

  return { sendOne, drain, stuckCount, retryInfo }
}
