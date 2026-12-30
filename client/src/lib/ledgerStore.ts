import type { LedgerEntry } from './pendingLedger'

/**
 * 미결 캡처 장부의 기기 저장소(IndexedDB) — 캡처 큐와 따로 둔 DB 다(큐의 판 올림 · 정리 규칙과 섞이지 않게). React 를 모른다.
 * 쓰기는 거절되지 않는다: IndexedDB 를 열 수 없거나 쓰기가 실패하면 메모리에 쥐고 `durable` 을 false 로 내린다 — 장부가 사라지는 것은
 * 화면이 말해야 하는 사실이지(시안 ⑤), 판정 경로를 막을 사유가 아니다.
 */
export interface PendingLedger {
  /** 확인 전 + 오늘 확인한 항목 전부. */
  list(): Promise<LedgerEntry[]>
  /** 항목을 올린다(같은 id 는 덮는다 — 다시 보내도 중복 항목이 생기지 않는다). 거절되지 않는다. */
  record(entry: LedgerEntry): Promise<void>
  /** «확인함» — 항목을 지우지 않고 확인 시각을 적는다(오늘 확인한 건수 · 기기 날짜가 바뀌면 지워진다). */
  acknowledge(ids: string[], at: string): Promise<void>
  /** 확인할 것이 없어진 항목을 내린다(서버에서 판정이 끝났다) — 사람이 확인한 것으로 세지 않는다. */
  remove(ids: string[]): Promise<void>
  /** 기기 저장소에 실제로 보관되고 있는가 — false 면 이 페이지를 닫을 때 사라진다. */
  durable(): boolean
}

/** 확인 전 항목이 이만큼 넘으면 오래된 것의 사진부터 접는다(저장 한도 — 시각 · 사유는 남는다). */
export const MAX_THUMBS = 200
/** 확인한 항목은 이 시간이 지나면 지운다. */
const ACKNOWLEDGED_KEEP_MS = 24 * 3600_000

const STORE = 'entries'

/** 오래된 것의 사진을 접는다 — 확인 전 항목 가운데 최근 `MAX_THUMBS` 건만 사진을 쥔다. */
export function foldOldThumbs(entries: LedgerEntry[]): LedgerEntry[] {
  const open = entries.filter((e) => e.acknowledgedAt === undefined).sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))
  const fold = new Set(open.slice(MAX_THUMBS).map((e) => e.id))
  return fold.size === 0 ? entries : entries.map((e) => (fold.has(e.id) && e.thumb ? { ...e, thumb: undefined } : e))
}

function isStale(entry: LedgerEntry, nowMs: number): boolean {
  return entry.acknowledgedAt !== undefined && nowMs - Date.parse(entry.acknowledgedAt) > ACKNOWLEDGED_KEEP_MS
}

/** 저장소 없이 메모리에만 두는 장부 — IndexedDB 를 쓸 수 없는 환경 · 시험. */
export function createMemoryLedger(): PendingLedger {
  const map = new Map<string, LedgerEntry>()
  return {
    list: async () => [...map.values()],
    record: async (entry) => {
      map.set(entry.id, entry)
      for (const e of foldOldThumbs([...map.values()])) map.set(e.id, e)
    },
    acknowledge: async (ids, at) => {
      for (const id of ids) {
        const e = map.get(id)
        if (e) map.set(id, { ...e, acknowledgedAt: at })
      }
    },
    remove: async (ids) => ids.forEach((id) => map.delete(id)),
    durable: () => false,
  }
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

/** 장부 DB 를 연다 — IndexedDB 를 쓸 수 없으면 메모리 장부로 내려간다. 확인한 지 오래된 항목은 여는 때 지운다. */
export async function openPendingLedger(name = 'u-vision-pending-ledger', now: () => number = Date.now): Promise<PendingLedger> {
  const memory = createMemoryLedger()
  let db: IDBDatabase
  try {
    const open = indexedDB.open(name, 1)
    open.onupgradeneeded = () => {
      open.result.createObjectStore(STORE, { keyPath: 'id' })
    }
    db = await request(open)
  } catch {
    return memory
  }

  let healthy = true
  const all = async (): Promise<LedgerEntry[]> => request(db.transaction(STORE, 'readonly').objectStore(STORE).getAll() as IDBRequest<LedgerEntry[]>)
  const write = async (fn: (store: IDBObjectStore) => void) => {
    const tx = db.transaction(STORE, 'readwrite')
    fn(tx.objectStore(STORE))
    await done(tx)
  }

  try {
    const stale = (await all()).filter((e) => isStale(e, now()))
    if (stale.length > 0) await write((s) => stale.forEach((e) => s.delete(e.id)))
  } catch {
    healthy = false
  }

  return {
    // 저장소가 한 번 실패하면 그 뒤로는 메모리와 합쳐 보인다 — 쓰지 못한 항목이 화면에서 사라지지 않게.
    list: async () => {
      try {
        const stored = await all()
        const seen = new Set(stored.map((e) => e.id))
        return [...stored, ...(await memory.list()).filter((e) => !seen.has(e.id))]
      } catch {
        healthy = false
        return memory.list()
      }
    },
    record: async (entry) => {
      try {
        await write((s) => s.put(entry))
        // 한도를 넘어 사진이 접힌 항목(`foldOldThumbs` 가 새 객체로 바꾼 것)만 다시 쓴다.
        const entries = await all()
        const folded = foldOldThumbs(entries)
        const changed = folded.filter((e, i) => e !== entries[i])
        if (changed.length > 0) await write((s) => changed.forEach((e) => s.put(e)))
      } catch {
        healthy = false
        await memory.record(entry)
      }
    },
    acknowledge: async (ids, at) => {
      try {
        const current = await all()
        const targets = current.filter((e) => ids.includes(e.id)).map((e) => ({ ...e, acknowledgedAt: at }))
        if (targets.length > 0) await write((s) => targets.forEach((e) => s.put(e)))
      } catch {
        healthy = false
      }
      await memory.acknowledge(ids, at)
    },
    remove: async (ids) => {
      try {
        await write((s) => ids.forEach((id) => s.delete(id)))
      } catch {
        healthy = false
      }
      await memory.remove(ids)
    },
    durable: () => healthy,
  }
}

let ledger: Promise<PendingLedger> | undefined

/** 앱 전체에 하나뿐인 장부(같은 항목이 두 저장소로 나뉘지 않게). */
export function getPendingLedger(): Promise<PendingLedger> {
  ledger ??= openPendingLedger().catch(() => createMemoryLedger())
  return ledger
}
