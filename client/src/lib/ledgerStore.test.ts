import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'

import { createMemoryLedger, foldOldThumbs, MAX_THUMBS, openPendingLedger } from './ledgerStore'
import type { LedgerEntry } from './pendingLedger'

let seq = 0
const dbName = () => `ledger-test-${++seq}`

const entry = (id: string, over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id,
  kind: 'ng',
  capturedAt: '2026-11-29T05:00:00Z',
  recordedAt: '2026-11-29T05:01:00Z',
  scenarioId: 's',
  label: 'NG',
  summary: '긁힘',
  ...over,
})

const thumb = () => ({ bytes: new Uint8Array([1, 2, 3]).buffer, type: 'image/jpeg' })

describe('openPendingLedger — 기기 저장소', () => {
  it('다시 열어도(새로고침) 항목이 남는다', async () => {
    const name = dbName()
    const first = await openPendingLedger(name)
    await first.record(entry('a', { thumb: thumb() }))

    const second = await openPendingLedger(name)
    const listed = await second.list()
    expect(listed.map((e) => e.id)).toEqual(['a'])
    expect(new Uint8Array(listed[0].thumb!.bytes)).toEqual(new Uint8Array([1, 2, 3]))
    expect(second.durable()).toBe(true)
  })

  it('같은 항목을 다시 올려도 중복되지 않는다(큐 id = 멱등 키)', async () => {
    const ledger = await openPendingLedger(dbName())
    await ledger.record(entry('a'))
    await ledger.record(entry('a', { summary: '다시' }))
    expect(await ledger.list()).toMatchObject([{ id: 'a', summary: '다시' }])
  })

  it('«확인함» 은 지우지 않고 확인 시각을 적는다', async () => {
    const ledger = await openPendingLedger(dbName())
    await ledger.record(entry('a'))
    await ledger.record(entry('b'))
    await ledger.acknowledge(['a'], '2026-11-29T06:00:00Z')

    const listed = await ledger.list()
    expect(listed.find((e) => e.id === 'a')?.acknowledgedAt).toBe('2026-11-29T06:00:00Z')
    expect(listed.find((e) => e.id === 'b')?.acknowledgedAt).toBeUndefined()
  })

  it('확인한 지 하루가 지난 항목은 여는 때 지우고, 확인 전 항목은 오래돼도 남긴다', async () => {
    const name = dbName()
    const first = await openPendingLedger(name)
    await first.record(entry('old-ack'))
    await first.record(entry('old-open'))
    await first.acknowledge(['old-ack'], '2026-11-27T00:00:00Z')

    const reopened = await openPendingLedger(name, () => Date.parse('2026-11-29T00:00:00Z'))
    expect((await reopened.list()).map((e) => e.id)).toEqual(['old-open'])
  })

  it('확인 전 항목이 한도를 넘으면 오래된 것의 사진부터 접는다 — 시각 · 사유는 남는다', async () => {
    const ledger = await openPendingLedger(dbName())
    for (let i = 0; i < MAX_THUMBS + 3; i++) {
      const at = new Date(Date.UTC(2026, 10, 29, 0, 0, i)).toISOString()
      await ledger.record(entry(`e${i}`, { capturedAt: at, thumb: thumb() }))
    }
    const listed = await ledger.list()
    expect(listed).toHaveLength(MAX_THUMBS + 3)
    const folded = listed.filter((e) => e.thumb === undefined).map((e) => e.id).sort()
    expect(folded).toEqual(['e0', 'e1', 'e2'])
  }, 30_000)
})

describe('메모리 장부 · 접기', () => {
  it('메모리 장부는 보관 보장이 없다고 말한다', async () => {
    const ledger = createMemoryLedger()
    await ledger.record(entry('a'))
    expect((await ledger.list()).map((e) => e.id)).toEqual(['a'])
    expect(ledger.durable()).toBe(false)
  })

  it('접기는 확인한 항목을 세지 않는다', () => {
    const entries = Array.from({ length: MAX_THUMBS + 1 }, (_, i) =>
      entry(`e${i}`, { capturedAt: new Date(Date.UTC(2026, 10, 29, 0, 0, i)).toISOString(), thumb: thumb(), acknowledgedAt: i === 0 ? 'x' : undefined }),
    )
    expect(foldOldThumbs(entries).every((e) => e.thumb !== undefined)).toBe(true)
  })
})
