import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from './api'
import { GIVE_UP_AFTER, judgeHeldCaptures, needsLook } from './heldCaptures'
import type { InspectResultV2, UnjudgedCapture } from './types'

vi.mock('./api', async (original) => ({ ...(await original<typeof api>()), listUnjudged: vi.fn(), judgeHeld: vi.fn() }))

const item = (scenario_id: string, n: number): UnjudgedCapture => ({
  scenario_id,
  date: '2026-12-30',
  image_id: `img_${scenario_id}_${n}`,
  reason: 'vlm_unavailable',
  taken_at: '2026-12-30T01:00:00Z',
})
const ok = { class: 'OK' } as InspectResultV2
const down = new api.DetectionUnavailableError('vlm_unavailable')

/** 서버처럼 — 판정된 것은 목록에서 빠지고, 한 번에 `page` 개까지만 준다. */
function server(items: UnjudgedCapture[], judge: (i: Pick<UnjudgedCapture, 'scenario_id' | 'image_id'>) => InspectResultV2, page = 500) {
  const left = [...items]
  vi.mocked(api.listUnjudged).mockImplementation(async (id) => {
    const mine = left.filter((i) => i.scenario_id === id)
    return { total: mine.length, items: mine.slice(0, page) }
  })
  vi.mocked(api.judgeHeld).mockImplementation(async (i) => {
    const r = judge(i)
    left.splice(left.findIndex((x) => x.image_id === i.image_id), 1)
    return r
  })
  return left
}

beforeEach(() => vi.clearAllMocks())

describe('judgeHeldCaptures', () => {
  it('먼저 받은 것부터 한 장씩 모두 판정하고, 한 번에 다 실리지 않은 목록은 이어서 읽는다', async () => {
    const left = server([1, 2, 3, 4, 5].map((n) => item('a', n)), (i) => (i.image_id === 'img_a_2' ? { ...ok, class: 'NG' } : ok), 2)
    const seen: number[] = []
    const p = await judgeHeldCaptures(['a'], (x) => seen.push(x.done), () => false)
    expect(p).toMatchObject({ total: 5, done: 5, judged: 5, waiting: 0, reasons: [] })
    expect(p.look.map((l) => l.imageId)).toEqual(['img_a_2'])
    expect(vi.mocked(api.judgeHeld).mock.calls.map(([i]) => i.image_id)).toEqual([1, 2, 3, 4, 5].map((n) => `img_a_${n}`))
    expect(left).toEqual([])
    expect(seen.at(-1)).toBe(5)
  })

  it('판정원이 아직 내려가 있는 시나리오는 몇 장 만에 멈추고 까닭을 남기며, 다른 시나리오는 끝까지 간다', async () => {
    server([...[1, 2, 3, 4, 5].map((n) => item('a', n)), item('b', 1)], (i) => {
      if (i.scenario_id === 'a') throw down
      return ok
    })
    const p = await judgeHeldCaptures(['a', 'b'], () => {}, () => false)
    expect(p).toMatchObject({ judged: 1, waiting: GIVE_UP_AFTER })
    expect(p.reasons).toHaveLength(1)
    expect(p.reasons[0].scenarioId).toBe('a')
    expect(p.reasons[0].reason).toContain('AI 판정 서버')
  })

  it('시나리오가 여럿이어도 처음부터 전체 수로 나아간다', async () => {
    server([...[1, 2].map((n) => item('a', n)), ...[1, 2, 3].map((n) => item('b', n))], () => ok)
    const seen: [number, number][] = []
    await judgeHeldCaptures(['a', 'b'], (x) => seen.push([x.done, x.total]), () => false)
    expect([...new Set(seen.map(([, total]) => total))]).toEqual([5])
    expect(seen.at(-1)).toEqual([5, 5])
  })

  it('볼 것은 어느 시나리오의 어느 날 이력에 있는지 함께 남긴다', async () => {
    vi.stubEnv('TZ', 'Asia/Seoul')
    server([item('a', 1), item('b', 1)], (i) => ({ class: 'NG', timestamp: i.scenario_id === 'a' ? '2026-12-29T16:00:00Z' : '2026-12-29T01:00:00Z' }) as InspectResultV2)
    const p = await judgeHeldCaptures(['a', 'b'], () => {}, () => false)
    vi.unstubAllEnvs()
    expect(p.look).toEqual([
      { scenarioId: 'a', day: '2026-12-30', imageId: 'img_a_1' },
      { scenarioId: 'b', day: '2026-12-29', imageId: 'img_b_1' },
    ])
  })

  it('한 장만 유난히 안 되면 나머지를 막지 않는다 — 다시 읽어도 같은 장을 되풀이하지 않는다', async () => {
    server([1, 2, 3].map((n) => item('a', n)), (i) => {
      if (i.image_id === 'img_a_1') throw down
      return ok
    })
    const p = await judgeHeldCaptures(['a'], () => {}, () => false)
    expect(p).toMatchObject({ done: 3, judged: 2, waiting: 1, reasons: [] })
    expect(api.judgeHeld).toHaveBeenCalledTimes(3)
  })

  it('거절은 사람이 볼 것으로 세고 계속한다', async () => {
    server([1, 2].map((n) => item('a', n)), (i) => {
      if (i.image_id === 'img_a_1') throw new api.ApiError(400, '기대 품번이 필요하다')
      return ok
    })
    expect(await judgeHeldCaptures(['a'], () => {}, () => false)).toMatchObject({ judged: 1, refused: 1, waiting: 0 })
  })

  it('멈추라고 하면 하던 것까지만, 연결이 끊기면 그 자리에서 멈춘다', async () => {
    let stop = false
    server([1, 2, 3].map((n) => item('a', n)), () => {
      stop = true
      return ok
    })
    expect(await judgeHeldCaptures(['a'], () => {}, () => stop)).toMatchObject({ judged: 1 })

    server([1, 2].map((n) => item('a', n)), () => {
      throw new api.NetworkError(new TypeError('Failed to fetch'))
    })
    expect(await judgeHeldCaptures(['a', 'b'], () => {}, () => false)).toMatchObject({ judged: 0, offline: true })
  })
})

describe('needsLook', () => {
  it('좋은 쪽이 아니거나 확인을 기다리면 사람이 볼 것이다', () => {
    const r = (over: Partial<InspectResultV2>) => needsLook({ ...ok, ...over } as InspectResultV2)
    expect(r({})).toBe(false)
    expect(r({ class: 'MATCH' })).toBe(false)
    expect(r({ class: 'scratch' })).toBe(true)
    expect(r({ class: 'P-100', verdict: 'OK' })).toBe(false)
    expect(r({ abstained: true })).toBe(true)
    expect(r({ requires_review: true })).toBe(true)
  })
})
