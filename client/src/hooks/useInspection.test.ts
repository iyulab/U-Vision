import 'fake-indexeddb/auto'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError, DetectionUnavailableError, NetworkError } from '../lib/api'
import { openCaptureQueue, type QueuedCapture } from '../lib/captureQueue'
import type { CaptureSender } from '../lib/captureSend'
import { createMemoryLedger, type PendingLedger } from '../lib/ledgerStore'
import type { CaughtUp } from '../lib/ledgerCatchUp'
import type { LedgerEntry } from '../lib/pendingLedger'
import { createQueueSender } from '../lib/queueSender'
import type { InspectResult } from '../lib/types'
import { MAX_BACKLOG, useInspection } from './useInspection'

// 훅의 상태 전이만 본다 — 카메라 캡처 · 코드 읽기 · 서버 호출은 바꿔 끼우고, 큐(IndexedDB)와 보내기 통로는 진짜를 쓴다.
const h = vi.hoisted(() => ({
  sharpness: 100,
  durable: true as boolean | null,
  send: vi.fn<(item: QueuedCapture) => Promise<InspectResult>>(),
  sender: null as Promise<CaptureSender | null> | null,
  ledger: null as Promise<PendingLedger> | null,
  catchUp: vi.fn<(entries: LedgerEntry[]) => Promise<CaughtUp>>(),
}))

vi.mock('../lib/capture', () => ({
  captureFrame: async () => ({ blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), sharpness: h.sharpness }),
  frameSharpness: () => h.sharpness,
}))
vi.mock('../lib/barcode', () => ({ readCode: async () => 'P-100' }))
vi.mock('../lib/captureSend', () => ({
  sendCapture: (item: QueuedCapture) => h.send(item),
  getCaptureSender: () => h.sender,
}))
// 장부는 메모리 구현으로 바꿔 끼운다(IndexedDB 저장 자체는 ledgerStore.test) — 같은 장부를 두 번째 마운트가 다시 읽는다.
vi.mock('../lib/ledgerStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/ledgerStore')>()),
  getPendingLedger: () => h.ledger,
}))

vi.mock('../lib/ledgerCatchUp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/ledgerCatchUp')>()),
  catchUp: h.catchUp,
}))

let dbSeq = 0
async function useRealQueue() {
  const queue = await openCaptureQueue(`hook-queue-${++dbSeq}`)
  const sender: CaptureSender = { ...createQueueSender(queue, (item) => h.send(item)), count: queue.count, add: queue.add, peek: queue.peek, durable: h.durable }
  h.sender = Promise.resolve(sender)
  return queue
}

const result = (verdict: 'OK' | 'NG', extra: Partial<InspectResult> = {}): InspectResult => ({
  verdict,
  findings: '',
  confidence: 0.9,
  timestamp: '2026-10-22T01:00:00Z',
  image_id: `img-${Math.random()}`,
  ...extra,
})

const video = { current: {} as HTMLVideoElement }
const roi = { x: 0, y: 0, width: 0, height: 0 }

function render(minSharpness = 0, expectedPart: string | null = null) {
  return renderHook(() => useInspection(video, 's', roi, minSharpness, expectedPart))
}

/** 마운트 때의 첫 큐 비우기가 끝나기를 기다린다 — 끝나기 전에 트리거하면 그 비우기가 방금 캡처를 먼저 보낸다. */
async function mounted(minSharpness = 0, expectedPart: string | null = null) {
  const hook = render(minSharpness, expectedPart)
  await act(async () => {
    await h.sender
    await new Promise((r) => setTimeout(r, 0))
  })
  return hook
}

// vitest 전역(globals)을 켜지 않아 RTL 의 자동 정리가 걸리지 않는다 — 앞 테스트의 훅이 남아 'online' 을 함께 받지 않게.
afterEach(cleanup)

beforeEach(() => {
  h.sharpness = 100
  h.durable = true
  h.send.mockReset()
  h.sender = null
  h.ledger = Promise.resolve(createMemoryLedger())
  h.catchUp.mockReset().mockResolvedValue({ changed: [], settled: [] })
})

describe('useInspection — 시나리오 전환', () => {
  const renderSwitchable = async () => {
    const hook = renderHook(({ id }) => useInspection(video, id, roi, 0), { initialProps: { id: 's' } })
    await act(async () => {
      await h.sender
      await new Promise((r) => setTimeout(r, 0))
    })
    return hook
  }

  it('시나리오를 바꾸면 앞 시나리오의 판정 · 이력이 걷힌다', async () => {
    await useRealQueue()
    h.send.mockResolvedValue(result('NG'))
    const hook = await renderSwitchable()

    act(() => hook.result.current.trigger())
    await waitFor(() => expect(hook.result.current.phase).toBe('done'))
    expect(hook.result.current.latest?.verdict).toBe('NG')

    hook.rerender({ id: 't' })

    expect(hook.result.current.phase).toBe('idle')
    expect(hook.result.current.latest).toBeNull()
    expect(hook.result.current.history).toHaveLength(0)
  })

  it('답을 기다리는 사이 시나리오를 바꾸면 그 답은 새 화면에 나오지 않고, 확인할 것이면 장부로 간다', async () => {
    await useRealQueue()
    let finish!: (r: InspectResult) => void
    h.send.mockImplementation(() => new Promise<InspectResult>((resolve) => { finish = resolve }))
    const hook = await renderSwitchable()

    act(() => hook.result.current.trigger())
    await waitFor(() => expect(hook.result.current.phase).toBe('uploading'))
    hook.rerender({ id: 't' })

    await act(async () => {
      finish(result('NG'))
      await new Promise((r) => setTimeout(r, 50))
    })

    expect(hook.result.current.latest).toBeNull() // 앞 시나리오의 NG 가 새 시나리오 화면의 판정으로 읽히지 않는다
    expect(hook.result.current.phase).toBe('idle')
    await waitFor(() => expect(hook.result.current.ledger).toHaveLength(1)) // 사람이 볼 것은 칩으로
    expect(hook.result.current.ledger[0].kind).toBe('ng')
  })
})

describe('useInspection — 판정이 제품 간격보다 늦을 때', () => {
  /** 보낸 순서대로 답을 하나씩 풀어 주는 서버. */
  function slowServer() {
    const waiting: ((r: InspectResult) => void)[] = []
    h.send.mockImplementation(() => new Promise<InspectResult>((resolve) => { waiting.push(resolve) }))
    return {
      sent: () => waiting.length,
      answer: async (r: InspectResult) => {
        await waitFor(() => expect(waiting.length).toBeGreaterThan(0)) // 보내기는 하나씩이다 — 다음 요청이 떠난 뒤에 답한다
        await act(async () => {
          waiting.shift()!(r)
          await new Promise((res) => setTimeout(res, 40))
        })
      },
    }
  }
  const capture = async (hook: { current: ReturnType<typeof useInspection> }, pending: number) => {
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.pending).toBe(pending))
    expect(hook.current.phase).toBe('uploading')
  }

  it('제품마다 찍어 큐에 쌓고, 앞 제품의 결과를 지금 제품의 큰 카드로 내지 않는다 — 제품 수 = 기록 수', async () => {
    const queue = await useRealQueue()
    const server = slowServer()
    const { result: hook } = await mounted()

    await capture(hook, 1)
    act(() => hook.current.itemLeft())
    expect(hook.current.phase).toBe('idle') // 떠난 제품을 기다리는 «판정 중» 이 다음 제품 위에 남지 않는다
    await capture(hook, 2)
    act(() => hook.current.itemLeft())
    await capture(hook, 3)

    await server.answer(result('OK', { image_id: 'a' }))
    expect(hook.current.latest).toBeNull()
    expect(hook.current.phase).toBe('uploading') // 지금 제품은 아직 판정 중이다
    expect(hook.current.previous?.result.image_id).toBe('a')
    expect(hook.current.ledger).toHaveLength(0) // 늦은 OK 는 확인할 것이 없다
    expect(hook.current.agoOf(hook.current.previous!)).toBe(2) // 지금 제품에서 두 개 앞
    expect(hook.current.waitingSince).not.toBeNull()
    expect(hook.current.oldestWaiting).not.toBeNull() // b 가 아직 기다린다

    await server.answer(result('NG', { image_id: 'b' }))
    expect(hook.current.latest).toBeNull()
    expect(hook.current.previous?.result.image_id).toBe('b')
    expect(hook.current.ledger.map((e) => e.imageId)).toEqual(['b']) // 지나간 불량은 확인할 캡처로

    await server.answer(result('OK', { image_id: 'c' }))
    expect(hook.current.latest?.image_id).toBe('c') // 지금 제품의 것만 크게
    expect(hook.current.phase).toBe('done')
    expect(hook.current.waitingSince).toBeNull()
    expect(hook.current.oldestWaiting).toBeNull()
    expect(hook.current.history.map((r) => r.image_id)).toEqual(['c', 'b', 'a'])
    expect(await queue.count()).toBe(0)
    expect(h.send).toHaveBeenCalledTimes(3)
  })

  it('제품 사이에 빈 자리가 멈춰도 «몇 개 앞» 은 제품만 센다 — 찍지 못한 제품은 센다', async () => {
    await useRealQueue()
    h.send.mockResolvedValue(result('OK', { image_id: 'a' }))
    const { result: hook } = await mounted(50)
    const ago = () => hook.current.agoOf(hook.current.previous!)
    const leaves = (sharpness: number, looks: number) => {
      h.sharpness = sharpness
      let had = false
      act(() => {
        for (let i = 0; i < looks; i++) hook.current.look()
        had = hook.current.itemLeft()
      })
      return had
    }
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('done'))

    expect(leaves(100, 0)).toBe(false) // 찍은 제품이 떠났다 — 놓친 것이 아니다
    expect(ago()).toBe(1)
    expect(leaves(5, 3)).toBe(false) // 빈 자리
    expect(ago()).toBe(1)
    expect(leaves(100, 1)).toBe(false) // 빈 자리 끝에 다음 제품이 막 들어온 한 번은 제품으로 세지 않는다
    expect(ago()).toBe(1)
    expect(leaves(100, 2)).toBe(true) // 찍지 못했지만 멈춰 있던 제품
    expect(ago()).toBe(2)
  })

  it('손만 드나들면 같은 제품으로 세고, 놓친 제품도 한 번만 센다', async () => {
    await useRealQueue()
    h.send.mockResolvedValue(result('OK', { image_id: 'a' }))
    const { result: hook } = await mounted(50)
    const ago = () => hook.current.agoOf(hook.current.previous!)
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('done'))
    const leave = () => {
      let missed = false
      act(() => {
        hook.current.look()
        hook.current.look()
        missed = hook.current.itemLeft()
      })
      return missed
    }
    act(() => void hook.current.itemLeft())
    act(() => hook.current.itemStayed())
    expect(ago()).toBe(0) // 아직 앞에 있다
    expect(leave()).toBe(false) // 이미 찍은 제품이다
    expect(ago()).toBe(1)
    expect(leave()).toBe(true) // 찍지 못한 다음 제품
    act(() => hook.current.itemStayed())
    expect(leave()).toBe(true) // 그대로 있던 제품이 이제 떠났다 — 화면이 앞의 셈을 물렸으므로 다시 알린다
    expect(ago()).toBe(2)
  })

  it('판단 보류에서 다시 찍으면 멈춤이 풀리고 지금 앞의 것을 한 장 더 판정한다', async () => {
    await useRealQueue()
    h.send.mockResolvedValueOnce(result('NG', { image_id: 'a', abstained: true, posture: 'review_block' }))
    h.send.mockResolvedValueOnce(result('OK', { image_id: 'b' }))
    const { result: hook } = await mounted()
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('blocked'))
    act(() => hook.current.retake())
    await waitFor(() => expect(hook.current.latest?.image_id).toBe('b'))
    expect(hook.current.phase).toBe('done')
    expect(h.send).toHaveBeenCalledTimes(2)
  })

  it('고른 파일의 판정은 그 사진을 함께 낸다 — 카메라로 찍은 것은 내지 않는다', async () => {
    await useRealQueue()
    h.send.mockResolvedValue(result('NG'))
    const { result: hook } = await mounted()
    act(() => hook.current.uploadFile(new File([new Uint8Array([1, 2])], 'p.png', { type: 'image/png' })))
    await waitFor(() => expect(hook.current.phase).toBe('done'))
    expect(hook.current.latestFile?.type).toBe('image/png')
    act(() => hook.current.trigger())
    await waitFor(() => expect(h.send).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(hook.current.phase).toBe('done'))
    expect(hook.current.latestFile).toBeNull()
  })

  it('제품이 떠나면 큰 카드가 내려가고 «앞 제품» 으로 남는다', async () => {
    await useRealQueue()
    h.send.mockResolvedValue(result('OK', { image_id: 'a' }))
    const { result: hook } = await mounted()
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('done'))
    expect(hook.current.previous).toBeNull()

    act(() => hook.current.itemLeft())
    expect(hook.current.phase).toBe('idle')
    expect(hook.current.latest).toBeNull()
    expect(hook.current.previous?.result.image_id).toBe('a')
    expect(hook.current.previous?.photo.bytes.byteLength).toBe(3)
  })

  it('차단 게이트는 제품이 떠나도 확인 전까지 남고, 확인하면 «앞 제품» 이 된다', async () => {
    await useRealQueue()
    h.send.mockResolvedValue(result('NG', { image_id: 'a', posture: 'review_block' }))
    const { result: hook } = await mounted()
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('blocked'))

    act(() => hook.current.itemLeft())
    expect(hook.current.phase).toBe('blocked')
    expect(hook.current.latest?.image_id).toBe('a')
    act(() => hook.current.acknowledge())
    expect(hook.current.phase).toBe('idle')
    expect(hook.current.latest).toBeNull()
    expect(hook.current.previous?.result.image_id).toBe('a')
  })

  it('화면이 기다리던 제품의 «경보» 는 지나간 뒤에 와도 촬영을 멈춘다 — 뒤에 온 결과나 다른 경보가 창을 덮지 않는다', async () => {
    await useRealQueue()
    const server = slowServer()
    const { result: hook } = await mounted()
    await capture(hook, 1)
    act(() => hook.current.itemLeft())
    await capture(hook, 2)
    act(() => hook.current.itemLeft())
    await capture(hook, 3)

    await server.answer(result('OK', { image_id: 'a', alert: 'stop' }))
    await waitFor(() => expect(hook.current.phase).toBe('blocked'))
    expect(hook.current.stopped).toMatchObject({ passed: true, result: { image_id: 'a' } })
    expect(hook.current.ledger.map((e) => e.imageId)).toEqual(['a']) // 창을 닫지 않고 앱이 꺼져도 남는다

    await server.answer(result('NG', { image_id: 'b', alert: 'stop' }))
    await server.answer(result('OK', { image_id: 'c' })) // 지금 제품의 결과
    await waitFor(() => expect(hook.current.history).toHaveLength(3))
    expect(hook.current.stopped?.result.image_id).toBe('a')
    expect(hook.current.stoppedMore).toBe(1)

    act(() => hook.current.acknowledge())
    expect(hook.current.phase).toBe('blocked')
    expect(hook.current.stopped?.result.image_id).toBe('b')
    act(() => hook.current.acknowledge())
    expect(hook.current.phase).toBe('done')
    expect(hook.current.latest?.image_id).toBe('c')
    await waitFor(() => expect(hook.current.ledger).toHaveLength(0)) // 창에서 확인한 것을 또 확인하게 하지 않는다
  })

  it('지나간 제품의 검토 대기 · «주의» 는 멈추지 않는다 — 확인할 캡처로만', async () => {
    await useRealQueue()
    const server = slowServer()
    const { result: hook } = await mounted()
    await capture(hook, 1)
    act(() => hook.current.itemLeft())
    await capture(hook, 2)
    act(() => hook.current.itemLeft())
    await server.answer(result('NG', { image_id: 'a', posture: 'review_block' }))
    await server.answer(result('OK', { image_id: 'b', alert: 'notice' }))
    await waitFor(() => expect(hook.current.history).toHaveLength(2))
    expect(hook.current.phase).toBe('idle')
    expect(hook.current.stopped).toBeNull()
    expect(hook.current.ledger).toHaveLength(2)
  })

  it('지나간 제품의 판정 불가는 지금 화면을 덮지 않고 «판정 못함» 으로 남는다', async () => {
    await useRealQueue()
    let fail!: (e: unknown) => void
    h.send.mockImplementationOnce(() => new Promise<InspectResult>((_, reject) => { fail = reject }))
    const { result: hook } = await mounted()
    await capture(hook, 1)
    act(() => hook.current.itemLeft())
    await act(async () => {
      fail(new DetectionUnavailableError('timeout'))
      await new Promise((r) => setTimeout(r, 40))
    })
    expect(hook.current.phase).toBe('idle')
    expect(hook.current.unavailable).toBeNull()
    expect(hook.current.ledger.map((e) => e.kind)).toEqual(['unjudged'])
  })

  it('기다리는 캡처가 상한에 닿으면 알리고, 풀리면 걷는다', async () => {
    await useRealQueue()
    const server = slowServer()
    const { result: hook } = await mounted()
    for (let n = 1; n <= MAX_BACKLOG; n++) {
      expect(hook.current.backlogFull).toBe(false)
      await capture(hook, n)
      act(() => hook.current.itemLeft())
    }
    expect(hook.current.backlogFull).toBe(true)
    await server.answer(result('OK'))
    expect(hook.current.backlogFull).toBe(false)
  })

  it('큐를 쓸 수 없어도 판정 중에 찍은 것을 버리지 않는다 — 차례로 보내고 지나간 실패는 장부에 남긴다', async () => {
    h.sender = Promise.resolve(null)
    let fail!: (e: unknown) => void
    h.send
      .mockImplementationOnce(() => new Promise<InspectResult>((_, reject) => { fail = reject }))
      .mockResolvedValueOnce(result('OK', { image_id: 'b' }))
    const { result: hook } = await mounted()
    act(() => hook.current.trigger())
    await waitFor(() => expect(h.send).toHaveBeenCalledTimes(1))
    act(() => hook.current.itemLeft())
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('uploading'))
    expect(h.send).toHaveBeenCalledTimes(1) // 한 번에 하나씩
    await act(async () => { fail(new NetworkError('down')) })
    await waitFor(() => expect(hook.current.latest?.image_id).toBe('b'))
    expect(hook.current.ledger.map((e) => e.kind)).toEqual(['unjudged'])
  })
})

describe('useInspection', () => {
  it('보낸 캡처의 판정을 화면에 내고 큐를 비운다', async () => {
    const queue = await useRealQueue()
    h.send.mockResolvedValue(result('OK'))
    const { result: hook } = await mounted()

    act(() => hook.current.trigger())

    await waitFor(() => expect(hook.current.phase).toBe('done'))
    expect(hook.current.latest?.verdict).toBe('OK')
    expect(hook.current.history).toHaveLength(1)
    expect(hook.current.pending).toBe(0)
    expect(await queue.count()).toBe(0)
  })

  it('고른 사진 파일도 같은 경로(큐 → 서버)로 판정하고, 흐림 거부는 걸지 않는다', async () => {
    const queue = await useRealQueue()
    h.sharpness = 1 // 카메라 프레임이었다면 거부되었을 선명도 — 파일에는 적용하지 않는다
    h.send.mockResolvedValue(result('NG'))
    const { result: hook } = await mounted(50)
    const file = new File([new Uint8Array([9, 8, 7])], 'part.png', { type: 'image/png' })

    act(() => hook.current.uploadFile(file))

    await waitFor(() => expect(hook.current.phase).toBe('done'))
    expect(hook.current.latest?.verdict).toBe('NG')
    expect(h.send).toHaveBeenCalledTimes(1)
    const sent = h.send.mock.calls[0][0]
    expect(sent.type).toBe('image/png')
    expect(sent.scenarioId).toBe('s')
    expect(new Uint8Array(sent.bytes)).toEqual(new Uint8Array([9, 8, 7]))
    expect(await queue.count()).toBe(0)
  })

  it('JPEG · PNG 가 아닌 파일은 보내지 않고 이유를 말한다', async () => {
    await useRealQueue()
    const { result: hook } = await mounted()

    act(() => hook.current.uploadFile(new File(['x'], 'notes.txt', { type: 'text/plain' })))

    expect(hook.current.phase).toBe('rejected')
    expect(hook.current.error).toContain('JPEG 또는 PNG')
    expect(h.send).not.toHaveBeenCalled()
  })

  it('서버에 닿지 못할 때 고른 파일도 기기 큐에 남았다가 돌아오면 보낸다 — 중복 없이', async () => {
    const queue = await useRealQueue()
    h.send.mockRejectedValueOnce(new NetworkError('offline')).mockResolvedValue(result('OK'))
    const { result: hook } = await mounted()

    act(() => hook.current.uploadFile(new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' })))
    await waitFor(() => expect(hook.current.phase).toBe('queued'))
    expect(await queue.count()).toBe(1)

    await act(async () => {
      window.dispatchEvent(new Event('online'))
      await new Promise((r) => setTimeout(r, 20))
    })
    await waitFor(() => expect(hook.current.pending).toBe(0))
    expect(h.send).toHaveBeenCalledTimes(2) // 한 번 실패 + 한 번 성공 — 같은 항목을 둘로 보내지 않는다
    expect(hook.current.history).toHaveLength(1)
  })

  it('차단 게이트 판정은 확인 전까지 blocked 로 남는다', async () => {
    await useRealQueue()
    h.send.mockResolvedValue(result('NG', { posture: 'review_block' }))
    const { result: hook } = await mounted()

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('blocked'))

    act(() => hook.current.acknowledge())
    expect(hook.current.phase).toBe('done')
  })

  it('«경보» 반응 클래스는 OK 보기여도 확인 전까지 blocked, «주의» 는 흐름을 막지 않는다', async () => {
    await useRealQueue()
    h.send.mockResolvedValue(result('OK', { alert: 'stop' }))
    const { result: hook } = await mounted()

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('blocked'))
    act(() => hook.current.acknowledge())
    expect(hook.current.phase).toBe('done')

    h.send.mockResolvedValue(result('OK', { alert: 'notice' }))
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.latest?.alert).toBe('notice'))
    expect(hook.current.phase).toBe('done')
  })

  it('흐린 캡처는 보내지 않고 거부한다', async () => {
    await useRealQueue()
    h.sharpness = 10
    const { result: hook } = await mounted(50)

    act(() => hook.current.trigger())

    await waitFor(() => expect(hook.current.phase).toBe('rejected'))
    expect(hook.current.error).toContain('흐립니다')
    expect(h.send).not.toHaveBeenCalled()
  })

  it('오투입 확인에서 기대 품번이 비면 보내지 않는다', async () => {
    await useRealQueue()
    const { result: hook } = await mounted(0, '  ')

    act(() => hook.current.trigger())

    await waitFor(() => expect(hook.current.phase).toBe('rejected'))
    expect(hook.current.error).toBe('기대 품번을 입력하세요')
    expect(h.send).not.toHaveBeenCalled()
  })

  it('다중 분류는 선언한 클래스를 큐 항목에 실어 보낸다 — 오투입 확인의 품번은 싣지 않는다', async () => {
    await useRealQueue()
    h.send.mockResolvedValue(result('OK', { class_name: '품번 A' }))
    const classes = [{ id: 'A100', label: '품번 A' }, { id: 'reject', must_catch: true }]
    const { result: hook } = renderHook(() => useInspection(video, 's', roi, 0, null, classes))
    await act(async () => {
      await h.sender
      await new Promise((r) => setTimeout(r, 0))
    })

    act(() => hook.current.trigger())

    await waitFor(() => expect(hook.current.phase).toBe('done'))
    const sent = h.send.mock.calls[0][0]
    expect(sent.classification).toEqual({ classes })
    expect(sent.expectedPart).toBeUndefined()
    expect(hook.current.latest?.class_name).toBe('품번 A')
  })

  it('오투입 확인은 기대 품번과 읽은 코드를 함께 보낸다', async () => {
    await useRealQueue()
    h.send.mockResolvedValue(result('OK'))
    const { result: hook } = await mounted(0, ' P-100 ')

    act(() => hook.current.trigger())

    await waitFor(() => expect(hook.current.phase).toBe('done'))
    expect(h.send.mock.calls[0][0]).toMatchObject({ expectedPart: 'P-100', observedCode: 'P-100' })
  })

  it('판정 불가는 unavailable 로 두고 다시 보내지 않는다', async () => {
    const queue = await useRealQueue()
    h.send.mockRejectedValue(new DetectionUnavailableError('vlm down'))
    const { result: hook } = await mounted()

    act(() => hook.current.trigger())

    await waitFor(() => expect(hook.current.phase).toBe('unavailable'))
    expect(hook.current.unavailable?.reason).toBe('vlm down')
    expect(await queue.count()).toBe(0)
  })

  it('서버에 닿지 못하면 queued(연결 없음)로 두고, 연결이 돌아와 다 보내면 idle 로 내린다 — 늦은 NG 는 장부에 오른다', async () => {
    const queue = await useRealQueue()
    h.send.mockRejectedValue(new NetworkError(new TypeError('fetch failed')))
    const { result: hook } = await mounted()

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('queued'))
    await waitFor(() => expect(hook.current.pending).toBe(1))
    expect(hook.current.queueCause).toBe('offline')
    expect(await queue.count()).toBe(1)
    const queuedId = h.send.mock.calls[0][0].id

    const late = result('NG')
    h.send.mockResolvedValue(late)
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => expect(hook.current.pending).toBe(0))
    expect(hook.current.phase).toBe('idle')
    expect(hook.current.queueCause).toBeNull()
    // 늦은 판정은 이력과 장부에만 — 현재 판정(latest)을 덮지 않는다.
    expect(hook.current.latest).toBeNull()
    expect(hook.current.history[0]).toMatchObject({ image_id: late.image_id, late: true })
    expect(hook.current.history[0].captured_at).toBeTruthy()
    expect(hook.current.ledger).toMatchObject([{ id: queuedId, kind: 'ng', imageId: late.image_id }])
    expect(hook.current.arrival?.entry.id).toBe(queuedId)

    // 확인함을 눌러야만 줄어든다.
    act(() => hook.current.acknowledgeLedger([queuedId]))
    await waitFor(() => expect(hook.current.ledger).toEqual([]))
    expect(hook.current.acknowledgedCount).toBe(1)
  })

  it('OK 보기인데 검토 대기(review_block)인 늦은 결과도 장부에 오른다 — 늦은 OK 는 오르지 않는다', async () => {
    await useRealQueue()
    h.send.mockRejectedValue(new NetworkError(new TypeError('fetch failed')))
    const { result: hook } = await mounted()
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.pending).toBe(1))
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.pending).toBe(2))

    h.send.mockResolvedValueOnce(result('OK', { posture: 'review_block' })).mockResolvedValueOnce(result('OK'))
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => expect(hook.current.pending).toBe(0))
    expect(hook.current.ledger.map((e) => e.kind)).toEqual(['review_block'])
    expect(hook.current.history.filter((r) => r.late)).toHaveLength(2)
  })

  it('연결이 돌아와 하나라도 답을 받으면 «연결 없음» 을 내린다 — 밀린 것이 남아 있어도', async () => {
    await useRealQueue()
    h.send.mockRejectedValue(new NetworkError(new TypeError('fetch failed')))
    const { result: hook } = await mounted()
    for (const n of [1, 2]) {
      act(() => hook.current.trigger())
      await waitFor(() => expect(hook.current.pending).toBe(n))
      await waitFor(() => expect(hook.current.phase).toBe('queued'))
      act(() => hook.current.itemLeft())
    }
    expect(hook.current.queueCause).toBe('offline')

    h.send.mockReset()
    h.send.mockResolvedValueOnce(result('OK')).mockImplementation(() => new Promise<InspectResult>(() => {}))
    act(() => void window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(hook.current.history).toHaveLength(1))

    expect(hook.current.pending).toBeGreaterThan(0)
    expect(hook.current.queueCause).toBeNull()
    expect(hook.current.phase).toBe('idle')
  })

  it('끊겼던 제품들의 답이 오면 «앞 제품» 은 그 가운데 가장 나중 것이다 — 끊기기 전의 OK 에 머물지 않고, 경보여도 촬영은 멈추지 않는다', async () => {
    await useRealQueue()
    h.send.mockResolvedValue(result('OK'))
    const { result: hook } = await mounted()
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('done'))
    act(() => void hook.current.itemLeft())
    const before = hook.current.previous?.capturedAt

    h.send.mockRejectedValue(new NetworkError(new TypeError('fetch failed')))
    for (const n of [1, 2]) {
      await new Promise((r) => setTimeout(r, 5)) // 찍은 시각이 서로 다르게
      act(() => hook.current.trigger())
      await waitFor(() => expect(hook.current.pending).toBe(n))
      await waitFor(() => expect(hook.current.phase).toBe('queued'))
      act(() => void hook.current.itemLeft())
    }
    await waitFor(() => expect(hook.current.oldestWaiting).not.toBeNull()) // 얼마나 밀렸는지 끊긴 동안에도 안다
    expect(hook.current.previous?.capturedAt).toBe(before)

    const last = result('NG', { alert: 'stop' })
    h.send.mockReset().mockResolvedValueOnce(result('OK')).mockResolvedValueOnce(last)
    await act(async () => void window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(hook.current.pending).toBe(0))
    expect(hook.current.previous?.result.image_id).toBe(last.image_id)
    expect(hook.current.agoOf(hook.current.previous!)).toBe(1)
    expect(hook.current.phase).not.toBe('blocked')
  })

  it('기다리던 캡처가 있는 채 다시 열면 답이 오기 전에도 몇 건이 언제부터 기다리는지 보인다', async () => {
    const queue = await useRealQueue()
    const capturedAt = '2026-10-22T01:00:00.000Z'
    await queue.add({ id: 'before', bytes: new ArrayBuffer(1), type: 'image/jpeg', scenarioId: 's', deviceId: 'd', deviceLabel: '', capturedAt })
    h.send.mockImplementation(() => new Promise<InspectResult>(() => {})) // 느린 서버
    const { result: hook } = render()
    await waitFor(() => expect(hook.current.pending).toBe(1))
    await waitFor(() => expect(hook.current.oldestWaiting).toBe(Date.parse(capturedAt)))
    expect(hook.current.queueCause).toBeNull()
  })

  it('장부는 다시 열어도(새로고침) 남는다', async () => {
    await useRealQueue()
    h.send.mockRejectedValue(new NetworkError(new TypeError('fetch failed')))
    const first = await mounted()
    act(() => first.result.current.trigger())
    await waitFor(() => expect(first.result.current.pending).toBe(1))
    h.send.mockResolvedValue(result('NG'))
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await waitFor(() => expect(first.result.current.ledger).toHaveLength(1))
    first.unmount()

    const second = await mounted()
    await waitFor(() => expect(second.result.current.ledger).toHaveLength(1))
  })

  it('서버가 저장에 실패(500)해도 캡처를 버리지 않고 queued 로 두었다가 회복되면 보낸다', async () => {
    const queue = await useRealQueue()
    h.send.mockRejectedValue(new ApiError(500, '판정 요청 실패 (500) 검사 결과 저장 실패'))
    const { result: hook } = await mounted()

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('queued'))
    expect(hook.current.error).toBeNull()
    // 서버에는 닿았다 — «오프라인» 이 아니라 «서버가 받지 못함» 이다.
    expect(hook.current.queueCause).toBe('server')
    expect(await queue.count()).toBe(1)

    const late = result('OK')
    h.send.mockResolvedValue(late)
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => expect(hook.current.pending).toBe(0))
    expect(await queue.count()).toBe(0)
    expect(hook.current.history[0]).toMatchObject({ image_id: late.image_id, late: true })
  })

  it.each([401, 403, 407, 408, 429])(
    '앞단(프록시 · 게이트웨이)이 %i 로 거절해도 캡처를 버리지 않고 queued 로 두었다가 풀리면 보낸다 — 엔진은 판정 경로에 이 응답을 내지 않는다',
    async (status) => {
      const queue = await useRealQueue()
      h.send.mockRejectedValue(new ApiError(status, `판정 요청 실패 (${status})`))
      const { result: hook } = await mounted()

      act(() => hook.current.trigger())
      await waitFor(() => expect(hook.current.phase).toBe('queued'))
      expect(hook.current.error).toBeNull()
      // 401 · 403 · 407 은 접속 거절이라 할 일(새로고침해 다시 로그인)이 다르다 — 408 · 429 는 기다리면 풀린다.
      expect(hook.current.queueCause).toBe([401, 403, 407].includes(status) ? 'refused' : 'server')
      expect(await queue.count()).toBe(1)
      expect(hook.current.ledger).toEqual([])

      const late = result('OK')
      h.send.mockResolvedValue(late)
      await act(async () => {
        window.dispatchEvent(new Event('online'))
      })

      await waitFor(() => expect(hook.current.pending).toBe(0))
      expect(await queue.count()).toBe(0)
      expect(hook.current.history[0]).toMatchObject({ image_id: late.image_id, late: true })
    },
  )

  it('엔진이 요청이 틀렸다고 답한 것(400 · 404 · 409 · 422)은 다시 보내지 않고 «판정 못함» 으로 남긴다', async () => {
    const queue = await useRealQueue()
    h.send.mockRejectedValue(new NetworkError(new TypeError('fetch failed')))
    const { result: hook } = await mounted()
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.pending).toBe(1))

    h.send.mockRejectedValue(new ApiError(422, '판정 요청 실패 (422) 같은 키에 다른 요청'))
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => expect(hook.current.ledger).toHaveLength(1))
    expect(hook.current.ledger[0]).toMatchObject({ kind: 'unjudged' })
    expect(await queue.count()).toBe(0)
  })

  it('서버가 계속 받아들이지 않는 캡처는 알리고, 풀리면 그 알림을 걷는다', async () => {
    const queue = await useRealQueue()
    h.send.mockRejectedValue(new ApiError(500, '판정 요청 실패 (500) 검사 결과 저장 실패'))
    const { result: hook } = await mounted()

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('queued'))
    // 연결 신호(online)는 기다리지 않고 다시 보내므로 실패가 쌓여 «막힌 항목» 이 된다.
    for (let i = 0; i < 5; i++)
      await act(async () => {
        window.dispatchEvent(new Event('online'))
      })
    await waitFor(() => expect(hook.current.stuckCount).toBe(1))
    expect(hook.current.retryInfo?.attempts).toBeGreaterThanOrEqual(5)
    expect(await queue.count()).toBe(1)

    h.send.mockResolvedValue(result('OK'))
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => expect(hook.current.pending).toBe(0))
    expect(hook.current.stuckCount).toBe(0)
    expect(hook.current.retryInfo).toBeNull()
  })

  it('늦게 보낸 캡처를 서버가 거부하면 «판정 못함» 으로 장부에 남기고 큐에서 뺀다 — 썸네일을 못 만들어도 항목은 남는다', async () => {
    const queue = await useRealQueue()
    h.send.mockRejectedValue(new NetworkError(new TypeError('fetch failed')))
    const { result: hook } = await mounted()

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.pending).toBe(1))

    h.send.mockRejectedValue(new DetectionUnavailableError('vlm_unavailable'))
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => expect(hook.current.ledger).toHaveLength(1))
    expect(hook.current.ledger[0]).toMatchObject({ kind: 'unjudged', thumb: undefined })
    expect(hook.current.ledger[0].summary).toContain('판정 불가')
    expect(hook.current.ledger[0].imageId).toBeUndefined()
    expect(hook.current.pending).toBe(0)
    expect(hook.current.phase).toBe('idle')
    expect(await queue.count()).toBe(0)
  })

  it('화면이 직접 기다리던 캡처의 판정 불가는 제품이 앞에 있는 동안 화면이 보이고, 떠나면 «판정 못함» 으로 장부에 남는다', async () => {
    await useRealQueue()
    h.send.mockRejectedValue(new DetectionUnavailableError('vlm_unavailable'))
    const { result: hook } = await mounted()

    act(() => hook.current.trigger())

    await waitFor(() => expect(hook.current.phase).toBe('unavailable'))
    expect(hook.current.ledger).toEqual([])

    act(() => void hook.current.itemLeft())
    await waitFor(() => expect(hook.current.ledger.map((e) => e.kind)).toEqual(['unjudged']))
    act(() => void hook.current.itemLeft()) // 같은 제품을 두 번 올리지 않는다
    expect(hook.current.ledger).toHaveLength(1)
  })

  it('셔터로 찍으면 제품이 떠나는 것을 알 수 없다 — 판정받지 못한 제품을 곧바로 장부에 올린다', async () => {
    await useRealQueue()
    h.send.mockRejectedValue(new DetectionUnavailableError('vlm_unavailable'))
    const { result: hook } = renderHook(() => useInspection(video, 's', roi, 0, null, null, null, false))
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))))

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('unavailable'))
    await waitFor(() => expect(hook.current.ledger.map((e) => e.kind)).toEqual(['unjudged']))
  })

  it('셔터 — 판정을 기다리는 제품을 보내고 다음 제품을 찍으면 늦은 답은 앞 제품의 것으로 온다', async () => {
    await useRealQueue()
    const finish: ((r: InspectResult) => void)[] = []
    h.send.mockImplementation(() => new Promise<InspectResult>((resolve) => finish.push(resolve)))
    const { result: hook } = renderHook(() => useInspection(video, 's', roi, 0, null, null, null, false))
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))))

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('uploading'))
    const first = hook.current.lastCapturedAt
    await new Promise((r) => setTimeout(r, 5))
    act(() => { hook.current.itemLeft(); hook.current.trigger() })
    await waitFor(() => expect(hook.current.lastCapturedAt).not.toBe(first))
    await waitFor(() => expect(finish).toHaveLength(1)) // 한 번에 하나씩 보낸다
    await act(async () => { finish[0](result('NG')); await new Promise((r) => setTimeout(r, 40)) })
    expect(hook.current.phase).toBe('uploading') // 지금 제품은 아직 판정 중이다
    expect(hook.current.previous).toMatchObject({ capturedAt: first, result: { verdict: 'NG' } })
    expect(hook.current.ledger).toMatchObject([{ kind: 'ng' }])
    await waitFor(() => expect(finish).toHaveLength(2))
    await act(async () => { finish[1](result('OK')); await new Promise((r) => setTimeout(r, 40)) })
    expect(hook.current.latest?.verdict).toBe('OK')
    expect(hook.current.history).toHaveLength(2)
  })

  it('셔터 — 앞 제품의 판정은 다음 제품이 판정받지 못해도 되살아나지 않고, 이력은 찍은 순서다', async () => {
    await useRealQueue()
    const slow: ((r: InspectResult) => void)[] = []
    h.send.mockResolvedValueOnce(result('OK')).mockRejectedValueOnce(new DetectionUnavailableError('vlm_unavailable'))
      .mockImplementationOnce(() => new Promise<InspectResult>((resolve) => slow.push(resolve))).mockResolvedValue(result('OK'))
    const { result: hook } = renderHook(() => useInspection(video, 's', roi, 0, null, null, null, false))
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))))
    const shoot = () => act(async () => { hook.current.itemLeft(); hook.current.trigger(); await new Promise((r) => setTimeout(r, 40)) })

    await shoot()
    await waitFor(() => expect(hook.current.latest?.verdict).toBe('OK'))
    await shoot()
    await waitFor(() => expect(hook.current.phase).toBe('unavailable'))
    act(() => hook.current.dismissNotice())
    expect(hook.current.latest).toBeNull()
    expect(hook.current.previous).toBeNull() // 판정받지 못한 제품의 것으로 읽히지 않게

    await shoot() // 답이 늦는다
    await waitFor(() => expect(slow).toHaveLength(1))
    act(() => void hook.current.itemLeft())
    await act(async () => { slow[0](result('NG')); await new Promise((r) => setTimeout(r, 40)) })
    expect(hook.current.latest).toBeNull() // 큰 판으로 뜨지 않는다
    expect(hook.current.previous).toMatchObject({ result: { verdict: 'NG', late: true }, capturedAt: hook.current.lastCapturedAt })
    expect(hook.current.ledger.map((e) => e.kind)).toContain('ng')
    const times = hook.current.history.map((r) => r.captured_at ?? '')
    expect(times).toEqual([...times].sort().reverse())
  })

  it('판정 못한 캡처가 남은 채 판정원이 다시 답하면 알리고, 판을 접어도 장부에는 남는다', async () => {
    await useRealQueue()
    h.send.mockRejectedValueOnce(new DetectionUnavailableError('vlm_unavailable', undefined, { imageId: 'img_a', timestamp: '2026-12-30T01:00:01Z' })).mockResolvedValue(result('OK'))
    const { result: hook } = renderHook(() => useInspection(video, 's', roi, 0, null, null, null, false))
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))))

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.ledger).toHaveLength(1))
    expect(hook.current.unavailable?.held).toBe(true)
    expect(hook.current.judgeBack).toBe(false)
    act(() => hook.current.dismissNotice())
    expect(hook.current.phase).toBe('idle')
    expect(hook.current.ledger).toHaveLength(1)

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.judgeBack).toBe(true))
    const asked = h.catchUp.mock.calls.length
    act(() => hook.current.checkHeld())
    await waitFor(() => expect(h.catchUp.mock.calls.length).toBe(asked + 1)) // 주기를 기다리지 않는다
  })

  it('판정받지 못한 제품을 떠나기 전에 다시 찍어 판정받으면 장부에 남기지 않는다', async () => {
    await useRealQueue()
    h.send.mockRejectedValueOnce(new DetectionUnavailableError('vlm_unavailable')).mockResolvedValue(result('OK'))
    const { result: hook } = await mounted()

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('unavailable'))
    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('done'))
    act(() => void hook.current.itemLeft())
    await act(async () => void (await new Promise((r) => setTimeout(r, 40))))

    expect(hook.current.ledger).toEqual([])
  })

  it('판정받지 못한 제품이 더 나중이면 앞선 제품의 OK 를 «앞 제품» 으로 남기지 않는다', async () => {
    await useRealQueue()
    h.send.mockResolvedValueOnce(result('OK')).mockRejectedValueOnce(new DetectionUnavailableError('vlm_unavailable'))
    const { result: hook } = await mounted()

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('done'))
    act(() => void hook.current.itemLeft())
    expect(hook.current.previous).not.toBeNull()
    await new Promise((r) => setTimeout(r, 5)) // 찍은 시각이 갈리게

    act(() => hook.current.trigger())
    await waitFor(() => expect(hook.current.phase).toBe('unavailable'))
    expect(hook.current.previous).toBeNull()
    expect(hook.current.history).toHaveLength(1)
  })

  it('기기가 저장을 지켜 주지 않으면 그 사실을 알린다', async () => {
    h.durable = false
    await useRealQueue()
    const { result: hook } = await mounted()
    expect(hook.current.storageDurable).toBe(false)
  })

  it('큐를 쓸 수 없으면 바로 보낸다', async () => {
    h.sender = Promise.resolve(null)
    h.send.mockResolvedValue(result('OK'))
    const { result: hook } = await mounted()

    act(() => hook.current.trigger())

    await waitFor(() => expect(hook.current.phase).toBe('done'))
    expect(h.send).toHaveBeenCalledTimes(1)
  })
})

describe('useInspection — 나중에 판정된 캡처', () => {
  const entry = (id: string): LedgerEntry => ({
    id, kind: 'unjudged', capturedAt: '2026-12-30T01:00:00Z', recordedAt: '2026-12-30T01:00:01Z', scenarioId: 's', label: '판정 못함',
    summary: '판정 불가', imageId: `img_${id}`, serverTimestamp: '2026-12-30T01:00:01Z',
  })

  it('불량으로 밝혀지면 그 항목이 바뀌어 알리고, 괜찮은 것은 내려간다 — 새로고침 뒤에도', async () => {
    const store = (await h.ledger)!
    await store.record(entry('bad'))
    await store.record(entry('fine'))
    h.catchUp.mockResolvedValue({ changed: [{ ...entry('bad'), kind: 'ng', label: 'NG', judgedLater: true }], settled: ['fine'] })

    const { result: hook } = await mounted()

    await waitFor(() => expect(hook.current.ledger).toMatchObject([{ id: 'bad', kind: 'ng' }]))
    expect(hook.current.arrival?.entry.id).toBe('bad')
    expect(hook.current.settledLater).toBe(1)
    expect(hook.current.acknowledgedCount).toBe(0) // 사람이 확인한 것으로 세지 않는다
  })

  it('묻는 사이 사람이 확인한 것은 되살리지 않는다', async () => {
    const store = (await h.ledger)!
    await store.record(entry('bad'))
    h.catchUp.mockImplementation(async () => {
      await store.acknowledge(['bad'], '2026-12-30T02:00:00Z')
      return { changed: [{ ...entry('bad'), kind: 'ng', label: 'NG' }], settled: [] }
    })

    const { result: hook } = await mounted()

    await waitFor(() => expect(h.catchUp).toHaveBeenCalled())
    expect((await store.list())[0].kind).toBe('unjudged')
    expect(hook.current.arrival).toBeNull()
  })
})
