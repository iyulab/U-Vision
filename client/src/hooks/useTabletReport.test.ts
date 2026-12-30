import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const reportTablet = vi.fn<(r: unknown) => Promise<void>>(async () => undefined)
const queue = { items: [] as { capturedAt: string }[] }
vi.mock('../lib/api', () => ({ reportTablet: (r: unknown) => reportTablet(r) }))
vi.mock('../lib/captureSend', () => ({ getCaptureSender: async () => ({ count: async () => queue.items.length, peek: async (n: number) => queue.items.slice(0, n) }) }))

const { REPORT_EVERY_MS, useTabletReport } = await import('./useTabletReport')

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  reportTablet.mockClear()
  queue.items = []
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('찍은 적 없는 기기는 알리지 않는다', async () => {
  renderHook(() => useTabletReport(0))
  await vi.advanceTimersByTimeAsync(REPORT_EVERY_MS * 2)
  expect(reportTablet).not.toHaveBeenCalled()
})

it('남은 수와 가장 오래된 것을 알리고, 다 보낸 뒤와 새로 연 뒤에도 계속 알린다', async () => {
  queue.items = [{ capturedAt: '2026-12-30T03:00:00Z' }, { capturedAt: '2026-12-30T03:01:00Z' }]
  const { rerender, unmount } = renderHook(({ n }) => useTabletReport(n), { initialProps: { n: 2 } })
  await vi.advanceTimersByTimeAsync(2000)
  expect(reportTablet).toHaveBeenLastCalledWith(expect.objectContaining({ waiting: 2, oldest_captured_at: '2026-12-30T03:00:00Z' }))
  queue.items = []
  rerender({ n: 0 })
  await vi.advanceTimersByTimeAsync(2000)
  expect(reportTablet).toHaveBeenLastCalledWith(expect.objectContaining({ waiting: 0, oldest_captured_at: undefined }))
  unmount()
  reportTablet.mockClear()
  renderHook(() => useTabletReport(0))
  await vi.advanceTimersByTimeAsync(REPORT_EVERY_MS)
  expect(reportTablet).toHaveBeenCalledTimes(2)
})

it('알리지 못해도 다음에 다시 알린다', async () => {
  reportTablet.mockRejectedValueOnce(new Error('offline'))
  renderHook(() => useTabletReport(1))
  await vi.advanceTimersByTimeAsync(REPORT_EVERY_MS)
  expect(reportTablet).toHaveBeenCalledTimes(2)
})
