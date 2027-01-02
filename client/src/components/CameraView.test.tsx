import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { InspectionState } from '../hooks/useInspection'
import * as api from '../lib/api'
import type { InspectResult } from '../lib/types'
import { CameraView } from './CameraView'

// 화면의 배선만 본다 — 카메라 · 감지 · 판정 상태머신은 바꿔 끼운다.
const h = vi.hoisted(() => ({
  inspection: null as unknown as InspectionState,
  cameraReady: false,
  motionOn: undefined as unknown,
  continuous: undefined as unknown as (...args: unknown[]) => void,
}))
vi.mock('../hooks/useCamera', () => ({
  useCamera: () => ({ videoRef: { current: null }, ready: h.cameraReady, error: h.cameraReady ? null : 'NotFoundError' }),
}))
vi.mock('../hooks/useMotionDetection', () => ({ useMotionDetection: (_v: unknown, _c: unknown, on: boolean) => ((h.motionOn = on), null) }))
vi.mock('../hooks/useContinuousCapture', () => ({ useContinuousCapture: (...args: unknown[]) => h.continuous(...args) }))
vi.mock('../hooks/useTabletReport', () => ({ useTabletReport: () => undefined }))
vi.mock('../hooks/useWakeLock', () => ({ useWakeLock: () => undefined }))
vi.mock('../hooks/useInspection', () => ({ useInspection: () => h.inspection }))

const state = (over: Partial<InspectionState> = {}): InspectionState => ({
  phase: 'idle',
  agoOf: () => 0,
  latestFile: null,
  waitingSince: null,
  oldestWaiting: null,
  latest: null,
  previous: null,
  stopped: null, stoppedMore: 0,
  history: [],
  error: null,
  unavailable: null,
  pending: 0,
  storageDurable: true,
  ledger: [],
  acknowledgedCount: 0,
  settledLater: 0,
  dismissSettledLater: () => {},
  judgeBack: false,
  judgeReachable: false,
  checkHeld: vi.fn(),
  dismissNotice: vi.fn(),
  lastCapturedAt: null,
  ledgerDurable: true,
  arrival: null,
  acknowledgeLedger: vi.fn(),
  queueCause: null,
  retryInfo: null,
  stuckCount: 0,
  draining: false,
  trigger: vi.fn(),
  uploadFile: vi.fn(),
  acknowledge: vi.fn(),
  backlogFull: false,
  slowerThanLine: null,
  itemLeft: vi.fn(() => true),
  itemStayed: vi.fn(),
  look: vi.fn(() => true),
  retake: vi.fn(),
  ...over,
})

const props = {
  scenarioId: 's',
  roi: { x: 0, y: 0, width: 0, height: 0 },
  motionConfig: { motionThreshold: 8, stillFrames: 5, downscaleWidth: 64 },
  minSharpness: 0,
  captureMode: 'manual' as const,
}

// vitest 전역을 켜지 않아 RTL 의 자동 정리가 걸리지 않는다.
afterEach(() => {
  cleanup()
  h.cameraReady = false
})

beforeEach(() => {
  h.continuous = vi.fn()
})

describe('CameraView 사진 파일 판정', () => {
  it('카메라가 없어도 사진 파일을 골라 판정할 수 있다 — JPEG · PNG 만 받는다', () => {
    h.inspection = state()
    render(<CameraView {...props} />)

    const input = screen.getByTestId('photo-upload') as HTMLInputElement
    expect(input.accept).toBe('image/jpeg,image/png')
    expect(screen.getByText('사진 파일로 판정')).toBeTruthy()

    const file = new File([new Uint8Array([1, 2])], 'p.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [file] } })
    expect(h.inspection.uploadFile).toHaveBeenCalledWith(file)
  })

  it('판정이 진행 중이면 파일 선택을 막는다', () => {
    h.inspection = state({ phase: 'uploading' })
    render(<CameraView {...props} />)

    expect((screen.getByTestId('photo-upload') as HTMLInputElement).disabled).toBe(true)
  })

  it('판정 불가일 때 이유를 말한다 — 성공처럼 보이는 판정 표지는 없다', () => {
    h.inspection = state({ phase: 'unavailable', unavailable: { reason: 'vlm_unavailable' } })
    render(<CameraView {...props} />)

    expect(screen.getByText('⚠️ 판정 불가 — 사람 확인 필요')).toBeTruthy()
    expect(screen.getByTestId('unavailable-reason').textContent).toContain('연결하지 못했')
    expect(screen.queryByText(/신뢰도/)).toBeNull()
  })

  it('판정 불가 뒤에 할 일을 촬영 방식에 맞게 말한다 — 자동은 같은 정지에서 다시 찍지 않는다', () => {
    h.inspection = state({ phase: 'unavailable', unavailable: { reason: 'vlm_unavailable' } })
    const { rerender } = render(<CameraView {...props} />)
    expect(screen.getByTestId('unavailable-next').textContent).toContain('셔터를 다시')

    rerender(<CameraView {...props} captureMode="auto" />)
    expect(screen.getByTestId('unavailable-next').textContent).toContain('뺐다가 다시 올리세요')

    // 사진이 서버에 남았으면 다시 찍으라고 하지 않는다 — 같은 제품이 두 건이 된다.
    h.inspection = state({ phase: 'unavailable', unavailable: { reason: 'vlm_unavailable', held: true } })
    rerender(<CameraView {...props} />)
    expect(screen.getByTestId('unavailable-next').textContent).toContain('다시 찍지 않아도 됩니다')
  })
})

describe('CameraView 덮개', () => {
  const lastCall = () => vi.mocked(h.continuous).mock.lastCall as unknown[]
  const held = () => (lastCall()[4] as { held: boolean }).held

  it('다른 화면이 위에 덮여 있으면 자동 촬영을 멈춘다 — 보이지 않는 화면 뒤에서 찍지 않고, 지나간 제품은 놓친 것으로 센다', () => {
    h.cameraReady = true
    h.inspection = state()
    const { rerender } = render(<CameraView {...props} captureMode="auto" />)
    expect(held()).toBe(false)

    rerender(<CameraView {...props} captureMode="auto" paused />)
    expect(held()).toBe(true)
    expect(lastCall()[3]).toBe(true)

    rerender(<CameraView {...props} captureMode="auto" />)
    expect(held()).toBe(false)
  })
})

describe('CameraView 멈춘 창', () => {
  const stopped = {
    result: { verdict: 'NG' as const, abstained: true, findings: '가운데가 가려져 볼 수 없음', confidence: 0, timestamp: '2026-12-26T01:00:00Z', image_id: 'a', posture: 'review_block' as const },
    photo: { bytes: new ArrayBuffer(3), type: 'image/jpeg' },
    capturedAt: '2026-12-26T01:00:00Z',
    id: 'q1',
    passed: false,
    stage: 0,
  }

  it('창 안에 사진 · 이유 · «라인을 세우세요» · 그동안 지나간 수가 있고, 확인하면 게이트와 수가 함께 풀린다', () => {
    h.inspection = state({ phase: 'blocked', latest: stopped.result, stopped })
    render(<CameraView {...props} captureMode="auto" labels={['OK', 'NG']} />)
    const options = (h.continuous as ReturnType<typeof vi.fn>).mock.calls[0][4] as { onLeave: () => void; onMissed: () => void }
    const passes = () => act(() => (options.onLeave(), options.onMissed()))
    passes()
    vi.mocked(h.inspection.itemLeft).mockReturnValueOnce(false) // 빈 자리는 놓친 제품이 아니다
    passes()
    const gate = screen.getByTestId('stop-gate')
    expect(gate.textContent).toContain('가운데가 가려져 볼 수 없음')
    expect(gate.textContent).toContain('라인을 세우세요')
    expect(gate.textContent).toContain('1개가 지나갔습니다')
    expect(gate.querySelector('[data-testid=quick-correction]')).toBeTruthy()
    fireEvent.click(screen.getByText('확인 — 다음 품목'))
    expect(h.inspection.acknowledge).toHaveBeenCalled()
    expect(screen.queryByTestId('gate-missed')).toBeNull()
  })

  it('손만 드나들어 제품이 그대로면 지나간 수에서 물리고, 정말 떠나면 센다', () => {
    h.inspection = state({ phase: 'blocked', latest: stopped.result, stopped })
    render(<CameraView {...props} captureMode="auto" />)
    const options = (h.continuous as ReturnType<typeof vi.fn>).mock.calls[0][4] as { onLeave: () => void; onMissed: () => void; onSameItem: () => void }
    act(() => (options.onLeave(), options.onMissed()))
    expect(screen.getByTestId('gate-missed').textContent).toContain('1개')
    act(() => options.onSameItem())
    expect(h.inspection.itemStayed).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('gate-missed')).toBeNull()
    act(() => (options.onLeave(), options.onMissed()))
    expect(screen.getByTestId('gate-missed').textContent).toContain('1개')
  })

  it('판정이 라인보다 느리면 밀려 멈추기 전에 넓힐 간격을 말한다 — 밀린 것이 없으면 말하지 않는다', () => {
    h.inspection = state({ slowerThanLine: 7, pending: 3 })
    const { rerender } = render(<CameraView {...props} captureMode="auto" />)
    expect(screen.getByTestId('slower-than-line').textContent).toContain('7초보다')
    for (const other of [{ pending: 0 }, { pending: 20, backlogFull: true }]) {
      h.inspection = state({ slowerThanLine: 7, ...other })
      rerender(<CameraView {...props} captureMode="auto" />)
      expect(screen.queryByTestId('slower-than-line')).toBeNull()
    }
  })

  it('늦은 경보는 이미 지나간 제품이라고 말하고, 이어 두드린 두 번째는 다음 멈춤을 넘기지 않는다', () => {
    h.inspection = state({ phase: 'blocked', latest: stopped.result, stopped: { ...stopped, passed: true, stage: 2 }, agoOf: () => 3, stoppedMore: 1 })
    render(<CameraView {...props} captureMode="auto" />)
    expect(screen.getByTestId('gate-passed').textContent).toContain('이미 지나갔습니다(3개 앞 제품)')
    expect(screen.getByTestId('gate-more').textContent).toContain('1건')
    const confirm = screen.getByText('확인 — 다음 멈춤 보기')
    fireEvent.click(confirm, { detail: 1 })
    fireEvent.click(confirm, { detail: 2 })
    expect(h.inspection.acknowledge).toHaveBeenCalledTimes(1)
  })

  it('판단 보류면 그 자리에서 다시 찍을 수 있다 — 이미 지나간 제품 · 경보에는 그 단추가 없다', () => {
    const button = () => screen.queryByText(/^다시 찍기/)
    h.inspection = state({ phase: 'blocked', latest: stopped.result, stopped })
    const { rerender } = render(<CameraView {...props} captureMode="auto" />)
    fireEvent.click(button()!, { detail: 1 })
    expect(h.inspection.retake).toHaveBeenCalledTimes(1)
    for (const other of [{ ...stopped, passed: true }, { ...stopped, result: { ...stopped.result, abstained: false } }]) {
      h.inspection = state({ phase: 'blocked', latest: other.result, stopped: other })
      rerender(<CameraView {...props} captureMode="auto" />)
      expect(button()).toBeNull()
    }
  })

  it('검토를 기다리며 멈춘 판정도 그 자리에서 정한다 — 판정과 같은 답도 고를 수 있고, 전용 모델이 정했으면 VLM 의 답을 보인다', async () => {
    const result = {
      ...stopped.result, abstained: undefined, verdict: 'OK' as const, class_label: 'OK', findings: '',
      vlm: { class: 'NG', findings: '가장자리가 깨짐' },
    }
    h.inspection = state({ phase: 'blocked', latest: result, stopped: { ...stopped, result } })
    render(<CameraView {...props} captureMode="auto" labels={['OK', 'NG']} />)
    expect(screen.getByTestId('stop-reason').textContent).toBe('VLM 의 답: NG — 가장자리가 깨짐')
    const box = screen.getByTestId('quick-correction')
    expect([...box.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['OK', 'NG'])
    expect(box.textContent).toContain('검토 대기로 남습니다')
  })

  it('수동 촬영에서는 라인을 세우라고 하지 않는다', () => {
    h.inspection = state({ phase: 'blocked', latest: stopped.result, stopped })
    render(<CameraView {...props} />)
    expect(screen.getByTestId('stop-gate').textContent).not.toContain('라인을 세우세요')
  })
})

describe('CameraView 지난 품목', () => {
  const judged = (verdict: 'OK' | 'NG', extra = {}) => ({
    result: { verdict, findings: '', confidence: 0.9, timestamp: '2026-12-26T01:00:00Z', image_id: 'a', ...extra },
    photo: { bytes: new ArrayBuffer(3), type: 'image/jpeg' },
    capturedAt: '2026-12-26T01:00:00Z',
    stage: 0,
  })
  const auto = { ...props, captureMode: 'auto' as const }

  it('떠난 품목의 OK 는 «앞 제품» 으로 작게만 — 지금 품목이 판정 중일 때 큰 카드가 없다', () => {
    h.inspection = state({
      phase: 'uploading', previous: judged('OK'), pending: 3, agoOf: () => 2,
      waitingSince: Date.now() - 12_500, oldestWaiting: Date.now() - 40_500,
    })
    render(<CameraView {...auto} />)
    expect(screen.queryByTestId('verdict-badge')).toBeNull()
    expect(screen.getByTestId('previous-item').textContent).toContain('2개 앞 제품')
    expect(screen.getByText('판정 중… 12초')).toBeTruthy()
    expect(screen.getByTestId('pending-pill').textContent).toContain('가장 오래된 것 40초째')
    expect(screen.getByTestId('pending-pill').textContent).toContain('판정 대기 2건') // 지금 품목 자신은 세지 않는다
  })

  it('고치면 큰 판과 «최근» 이 고친 것을 함께 말하고, 되돌리면 그 말이 사라진다', async () => {
    const put = vi.spyOn(api, 'putLabel').mockResolvedValue(undefined as never)
    const undo = vi.spyOn(api, 'deleteLabel').mockResolvedValue(undefined as never)
    const latest = { image_id: 'a', verdict: 'OK', confidence: 0.9, findings: '', timestamp: '2026-12-28T01:00:00Z' } as InspectResult
    h.inspection = state({ phase: 'done', latest, history: [latest] })
    render(<CameraView {...props} labels={['OK', 'NG']} />)
    fireEvent.click(screen.getByRole('button', { name: '네, 고치기' }))
    fireEvent.click(screen.getByRole('button', { name: 'NG' }))
    expect((await screen.findByTestId('corrected-mark')).textContent).toBe('사람이 고침 → NG')
    expect(screen.getByRole('listitem').textContent).toContain('→ NG')
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }))
    await waitFor(() => expect(screen.queryByTestId('corrected-mark')).toBeNull())
    put.mockRestore()
    undo.mockRestore()
  })

  it('«최근» 줄을 누르면 그 판정을 연다', () => {
    const onOpenRecent = vi.fn()
    h.inspection = state({ history: [{ image_id: 'b', verdict: 'NG', confidence: 0.9, findings: '', timestamp: '2026-12-28T01:00:00Z' } as InspectResult] })
    render(<CameraView {...props} onOpenRecent={onOpenRecent} />)
    fireEvent.click(within(screen.getByRole('listitem')).getByRole('button'))
    expect(onOpenRecent).toHaveBeenCalledWith('b')
  })

  it('방금 떠난 품목은 다음 촬영 전까지 고칠 수 있다 — 늦게 판정된 것은 결과 조회에서', () => {
    h.inspection = state({ previous: judged('OK') })
    const { rerender } = render(<CameraView {...auto} labels={['OK', 'NG']} />)
    const withCorrection = document.querySelectorAll('button').length
    h.inspection = state({ previous: judged('OK', { late: true }) })
    rerender(<CameraView {...auto} labels={['OK', 'NG']} />)
    expect(document.querySelectorAll('button').length).toBeLessThan(withCorrection)
  })

  it('촬영이 멈춘 동안 지나간 품목 수를 확인할 때까지 보인다', () => {
    h.inspection = state({ backlogFull: true })
    render(<CameraView {...auto} />)
    expect(screen.getByTestId('backlog-full')).toBeTruthy()
    const options = (h.continuous as ReturnType<typeof vi.fn>).mock.calls[0][4] as { onLeave: () => void; onMissed: () => void }
    act(() => (options.onLeave(), options.onMissed()))
    act(() => (options.onLeave(), options.onMissed()))
    expect(screen.getByTestId('missed-chip').textContent).toContain('2개')
    fireEvent.click(screen.getByText('확인함'))
    expect(screen.queryByTestId('missed-chip')).toBeNull()
  })
})

describe('CameraView 관리 화면 동안 지나간 제품', () => {
  const pass = () => {
    const options = vi.mocked(h.continuous).mock.lastCall![4] as { onLeave: () => void; onMissed: () => void; onSameItem: () => void }
    act(() => (options.onLeave(), options.onMissed()))
    return options
  }

  it('한 장도 찍지 않은 기기면 세지 않는다 — 설치 중이거나 관리용 PC 다. 이력을 보는 동안은 센다', () => {
    h.inspection = state()
    const view = render(<CameraView {...props} captureMode="auto" paused="admin" />)
    pass()
    expect(screen.queryByTestId('missed-chip')).toBeNull()
    view.rerender(<CameraView {...props} captureMode="auto" paused />)
    pass()
    expect(screen.getByTestId('missed-chip').textContent).toContain('1개')
  })

  it('찍던 기기면 세고 까닭을 적는다 — 손만 드나든 것은 물린다', () => {
    h.inspection = state({ lastCapturedAt: '2027-01-02T01:00:00Z' })
    const view = render(<CameraView {...props} captureMode="auto" paused="admin" />)
    pass()
    expect(screen.getByTestId('missed-chip').textContent).toContain('관리 화면을 보는 동안')
    const options = pass()
    act(() => options.onSameItem())
    expect(screen.getByTestId('missed-chip').textContent).toContain('1개')
    view.rerender(<CameraView {...props} captureMode="auto" paused />)
    pass()
    expect(screen.getByTestId('missed-chip').textContent).toMatch(/2개.*1개는 관리 화면/)
  })
})

describe('CameraView 셔터 촬영', () => {
  const judged = { verdict: 'OK' as const, findings: '', confidence: 0.9, timestamp: '2026-12-30T01:00:00Z', image_id: 'img_1' }

  it('큰 판정은 읽을 시간이 지나면 접힌다 — 다음 제품 위에 앞 제품의 OK 가 남지 않게. 자동 촬영은 제품이 떠날 때 접는다', () => {
    vi.useFakeTimers()
    try {
      h.inspection = state({ phase: 'done', latest: judged })
      const view = render(<CameraView {...props} />)
      vi.advanceTimersByTime(9_000)
      expect(h.inspection.itemLeft).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1_000)
      expect(h.inspection.itemLeft).toHaveBeenCalledTimes(1)
      view.unmount()

      h.inspection = state({ phase: 'done', latest: judged })
      render(<CameraView {...props} captureMode="auto" />)
      vi.advanceTimersByTime(60_000)
      expect(h.inspection.itemLeft).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('접힌 판은 언제 찍은 것인지 말하고, 그 뒤에도 고칠 수 있다', () => {
    const previous = { result: judged, photo: { bytes: new ArrayBuffer(1), type: 'image/jpeg' }, capturedAt: '2026-12-30T01:00:00Z', stage: 0 }
    h.inspection = state({ previous, lastCapturedAt: previous.capturedAt })
    const view = render(<CameraView {...props} />)
    expect(screen.getByTestId('previous-item').textContent).toMatch(/마지막으로 찍은 제품 · .*촬영/)
    expect(screen.queryByTestId('verdict-badge')).toBeNull()

    // 그 뒤에 찍은 것이 아직 판정 중이면 «마지막으로 찍은» 것이 아니다.
    h.inspection = state({ phase: 'uploading', waitingSince: 1, previous, lastCapturedAt: '2026-12-30T01:01:00Z' })
    view.rerender(<CameraView {...props} />)
    expect(screen.getByTestId('previous-item').textContent).toMatch(/그 전에 찍은 제품/)
  })

  it('판정이 늦으면 셔터가 다시 열려 다음 제품을 찍는다 — 곧바로는 눌리지 않는다', () => {
    vi.useFakeTimers()
    try {
      h.cameraReady = true
      h.inspection = state({ phase: 'uploading', waitingSince: Date.now(), pending: 1 })
      const view = render(<CameraView {...props} />)
      const shutter = () => screen.getByLabelText('촬영') as HTMLButtonElement
      expect(shutter().disabled).toBe(true)
      act(() => void vi.advanceTimersByTime(3_000))
      expect(shutter().disabled).toBe(false)
      expect(screen.getByText(/다음 제품을 찍어도 됩니다/)).toBeTruthy()
      fireEvent.click(shutter())
      expect(h.inspection.itemLeft).toHaveBeenCalledTimes(1) // 앞 제품의 답은 «지난 품목» 으로 온다
      expect(h.inspection.trigger).toHaveBeenCalledTimes(1)

      // 새로 찍은 제품은 다시 처음부터 센다.
      h.inspection = state({ phase: 'uploading', waitingSince: Date.now(), pending: 2 })
      view.rerender(<CameraView {...props} />)
      expect(shutter().disabled).toBe(true)

      // 대기가 상한이면 셔터도 받지 않는다.
      h.inspection = state({ phase: 'idle', backlogFull: true })
      view.rerender(<CameraView {...props} />)
      expect(shutter().disabled).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('셔터로 찍을 때도 움직임을 보되 스스로 찍지는 않는다 — 제품이 바뀌면 10초를 기다리지 않고 큰 OK 를 접는다', () => {
    h.cameraReady = true
    h.continuous = vi.fn()
    h.inspection = state({ phase: 'done' })
    render(<CameraView {...props} />)
    expect(h.motionOn).toBe(true)
    const call = vi.mocked(h.continuous).mock.calls.at(-1)!
    expect(call[3]).toBe(false)
    ;(call[4] as { onLeave: () => void }).onLeave()
    expect(h.inspection.itemLeft).toHaveBeenCalledTimes(1)
  })

  it('답이 10초를 넘게 늦으면 그 제품은 떠난 것이다 — 늦은 큰 OK 가 다음 제품 위에 뜨지 않게', () => {
    vi.useFakeTimers()
    try {
      h.inspection = state({ phase: 'uploading', waitingSince: Date.now() - 4_000, pending: 1 })
      const view = render(<CameraView {...props} />)
      vi.advanceTimersByTime(5_900)
      expect(h.inspection.itemLeft).not.toHaveBeenCalled()
      vi.advanceTimersByTime(100)
      expect(h.inspection.itemLeft).toHaveBeenCalledTimes(1)
      view.unmount()

      h.inspection = state({ phase: 'uploading', waitingSince: Date.now(), pending: 1 })
      render(<CameraView {...props} captureMode="auto" />)
      vi.advanceTimersByTime(60_000)
      expect(h.inspection.itemLeft).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('«판정 불가» 판도 읽을 시간이 지나면 접힌다 — 다음 제품의 것으로 읽히지 않게. 자동 촬영은 접지 않는다', () => {
    vi.useFakeTimers()
    try {
      const failed = { phase: 'unavailable' as const, unavailable: { reason: 'vlm_unavailable' }, lastCapturedAt: '2026-12-30T01:00:00Z' }
      h.inspection = state(failed)
      const view = render(<CameraView {...props} />)
      vi.advanceTimersByTime(10_000)
      expect(h.inspection.dismissNotice).toHaveBeenCalledTimes(1)
      view.unmount()

      h.inspection = state({ phase: 'rejected', error: '사진이 흐립니다' })
      const blurred = render(<CameraView {...props} />)
      vi.advanceTimersByTime(10_000)
      expect(h.inspection.dismissNotice).toHaveBeenCalledTimes(1)
      blurred.unmount()

      h.inspection = state(failed)
      render(<CameraView {...props} captureMode="auto" />)
      vi.advanceTimersByTime(60_000)
      expect(h.inspection.dismissNotice).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('CameraView 미결 캡처 장부', () => {
  const ng = {
    id: 'a',
    kind: 'ng' as const,
    capturedAt: '2026-11-29T05:00:00Z',
    recordedAt: '2026-11-29T05:01:00Z',
    scenarioId: 's',
    label: 'NG',
    summary: '긁힘',
  }

  it('판정 서버가 다시 답하면 알리고, 누르면 다시 판정하는 자리가 열린다', async () => {
    vi.spyOn(api, 'listUnjudged').mockResolvedValue({ total: 1, items: [{ scenario_id: 's', date: '2026-12-30', image_id: 'img_a', reason: 'vlm_unavailable', taken_at: '2026-12-30T01:00:00Z' }] })
    h.inspection = state({ judgeBack: true, ledger: [{ ...ng, kind: 'unjudged', label: '판정 못함', imageId: 'img_a', serverTimestamp: '2026-12-30T01:00:01Z' }] })
    render(<CameraView {...props} scenarioName="외관" />)
    fireEvent.click(screen.getByTestId('judge-back'))
    expect(await screen.findByText('1건 다시 판정')).toBeTruthy()
  })

  it('확인할 캡처가 있으면 칩이 뜨고, 누르면 시트가 열리며 닫으면 촬영 화면 그대로다', () => {
    h.inspection = state({ ledger: [ng] })
    render(<CameraView {...props} />)

    fireEvent.click(screen.getByTestId('ledger-chip'))
    expect(screen.getByTestId('ledger-sheet')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('닫기'))
    expect(screen.queryByTestId('ledger-sheet')).toBeNull()
    expect(screen.getByTestId('ledger-chip')).toBeTruthy()
    expect(screen.getByTestId('photo-upload')).toBeTruthy()
  })

  it('시트의 «확인함» 이 훅의 acknowledgeLedger 로 이어진다', () => {
    h.inspection = state({ ledger: [ng] })
    render(<CameraView {...props} />)

    fireEvent.click(screen.getByTestId('ledger-chip'))
    fireEvent.click(screen.getByText('확인함'))
    expect(h.inspection.acknowledgeLedger).toHaveBeenCalledWith(['a'])
  })

  it('확인할 것이 없으면 칩도 없다', () => {
    h.inspection = state()
    render(<CameraView {...props} />)
    expect(screen.queryByTestId('ledger-chip')).toBeNull()
  })

  it('서버가 받지 못해 큐에 남으면 «오프라인» 이 아니라 «서버가 받지 못했습니다» 로 보인다', () => {
    h.inspection = state({ phase: 'queued', queueCause: 'server', pending: 1 })
    render(<CameraView {...props} />)
    expect(screen.getByTestId('queued-badge').textContent).toContain('서버가 받지 못했습니다')
    expect(screen.queryByText('오프라인 — 캡처 저장됨')).toBeNull()
  })

  it('앞단이 접속을 거절해 큐에 남으면 새로고침해 다시 로그인하라고 말한다', () => {
    h.inspection = state({ phase: 'queued', queueCause: 'refused', pending: 1 })
    render(<CameraView {...props} />)
    const text = screen.getByTestId('queued-badge').textContent ?? ''
    expect(text).toContain('접속이 거절됐습니다')
    expect(text).toContain('새로고침하면 로그인 화면이 열립니다')
    expect(text).not.toContain('서버가 받지 못했습니다')
  })

  it('연결이 없어 큐에 남으면 «오프라인» 으로 보인다', () => {
    h.inspection = state({ phase: 'queued', queueCause: 'offline', pending: 1 })
    render(<CameraView {...props} />)
    expect(screen.getByText('오프라인 — 캡처 저장됨')).toBeTruthy()
  })
})
