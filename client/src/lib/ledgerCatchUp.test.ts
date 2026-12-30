import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LedgerEntry } from './pendingLedger'

const api = vi.hoisted(() => ({ listUnjudged: vi.fn(), listResults: vi.fn(), listLabels: vi.fn(), listScenarios: vi.fn() }))
vi.mock('./api', async (original) => ({ ...(await original<typeof import('./api')>()), ...api }))

const { catchUp } = await import('./ledgerCatchUp')

const held = (id: string, more: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id, kind: 'unjudged', capturedAt: '2026-12-30T01:00:00Z', recordedAt: '2026-12-30T01:00:01Z', scenarioId: 's', label: '판정 못함',
  summary: '판정 불가', imageId: `img_${id}`, serverTimestamp: '2026-12-30T01:00:01Z', ...more,
})
const record = (id: string, more: object = {}) => ({ image_id: `img_${id}`, scenario_id: 's', verdict: 'OK', findings: '', confidence: 0.9, timestamp: '2026-12-30T01:00:01Z', ...more })

beforeEach(() => {
  api.listUnjudged.mockReset().mockResolvedValue({ total: 0, items: [] })
  api.listResults.mockReset().mockResolvedValue([])
  api.listLabels.mockReset().mockResolvedValue([])
  api.listScenarios.mockReset().mockResolvedValue([{ scenario_id: 's', name: 'S', classes: [{ id: 'crack', label: '깨짐' }] }])
})

describe('catchUp', () => {
  it('불량으로 밝혀진 것은 그 이름으로 바꾸고, 괜찮은 것 · 사람이 정한 것은 내린다', async () => {
    api.listResults.mockResolvedValue([record('a', { verdict: 'NG', class: 'crack', findings: '금' }), record('b'), record('c', { verdict: 'NG', unjudged: 'vlm_unavailable' })])
    api.listLabels.mockResolvedValue([{ image_id: 'img_c', label: 'OK', timestamp: 't' }])

    const found = await catchUp([held('a'), held('b'), held('c')])

    expect(found.changed).toMatchObject([{ id: 'a', kind: 'ng', label: '깨짐', summary: '금', judgedLater: true, capturedAt: '2026-12-30T01:00:00Z' }])
    expect(found.settled).toEqual(['b', 'c'])
  })

  it('아직 기다리는 것 · 목록이 잘려 빠진 것 · 기록이 없는 것은 그대로 둔다', async () => {
    api.listUnjudged.mockResolvedValue({ total: 900, items: [{ image_id: 'img_a' }] })
    api.listResults.mockResolvedValue([record('b', { verdict: 'NG', unjudged: 'vlm_unavailable' })])
    expect(await catchUp([held('a'), held('b'), held('gone')])).toEqual({ changed: [], settled: [] })
  })

  it('서버에 사진이 없는 것 · 이미 확인한 것뿐이면 묻지 않는다', async () => {
    await catchUp([held('a', { imageId: undefined }), held('b', { acknowledgedAt: 'x' }), held('c', { kind: 'ng' })])
    expect(api.listUnjudged).not.toHaveBeenCalled()
  })
})
