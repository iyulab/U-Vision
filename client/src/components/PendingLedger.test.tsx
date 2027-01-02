import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { LedgerEntry } from '../lib/pendingLedger'
import { LedgerChip, LedgerSheet, PendingPill, StuckChip } from './PendingLedger'

const h = vi.hoisted(() => ({ waiting: vi.fn(async (): Promise<unknown[]> => []) }))
vi.mock('../lib/captureSend', () => ({ waitingCaptures: h.waiting }))

// vitest 전역을 켜지 않아 RTL 의 자동 정리가 걸리지 않는다.
afterEach(cleanup)

const entry = (id: string, over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id,
  kind: 'ng',
  capturedAt: '2026-11-29T05:00:00Z',
  recordedAt: '2026-11-29T05:01:00Z',
  scenarioId: 's',
  label: 'NG',
  summary: '가장자리 긁힘',
  ...over,
})

const sheet = (over: Partial<Parameters<typeof LedgerSheet>[0]> = {}) => {
  const props = {
    entries: [] as LedgerEntry[],
    acknowledgedCount: 0,
    durable: true,
    waiting: 0,
    sending: false,
    onAcknowledge: vi.fn(),
    onClose: vi.fn(),
    ...over,
  }
  render(<LedgerSheet {...props} />)
  return props
}

describe('LedgerChip', () => {
  it('확인할 캡처가 없으면 그리지 않는다', () => {
    render(<LedgerChip entries={[]} pulse={false} onOpen={() => {}} />)
    expect(screen.queryByTestId('ledger-chip')).toBeNull()
  })

  it('개수와 종류별 건수를 글로 말하고, 누르면 시트를 연다', () => {
    const onOpen = vi.fn()
    render(<LedgerChip entries={[entry('a'), entry('b', { kind: 'unjudged' })]} pulse={false} onOpen={onOpen} />)
    const chip = screen.getByTestId('ledger-chip')
    expect(chip.textContent).toContain('확인할 캡처 2건')
    expect(chip.textContent).toContain('NG 1 · 판정 못함 1')
    fireEvent.click(chip)
    expect(onOpen).toHaveBeenCalled()
  })
})

describe('LedgerSheet', () => {
  it('비면 «확인할 캡처가 없습니다» 와 대기 · 오늘 확인한 건수', () => {
    sheet({ waiting: 2, acknowledgedCount: 5 })
    expect(screen.getByText('확인할 캡처가 없습니다 ✓')).toBeTruthy()
    expect(screen.getByText(/대기 중인 캡처 2건 · 오늘 확인한 것 5건/)).toBeTruthy()
  })

  it('판정을 기다리는 제품을 사진과 찍은 시각으로 보이고, 다 보이지 못하면 남은 수를 말한다', async () => {
    h.waiting.mockResolvedValue([{ id: 'w1', bytes: new ArrayBuffer(1), type: 'image/jpeg', capturedAt: '2026-11-29T05:00:00Z' }])
    sheet({ waiting: 3 })
    const list = await screen.findByTestId('waiting-list')
    expect(list.textContent).toContain('판정을 기다리는 제품 3건')
    expect(list.textContent).toContain(new Date('2026-11-29T05:00:00Z').toLocaleTimeString('ko-KR'))
    expect(list.textContent).toContain('2건이 더')
  })

  it('«판정 대기» 를 눌러 열었으면 확인할 캡처가 많아도 기다리는 제품부터 보인다', async () => {
    h.waiting.mockResolvedValue([{ id: 'w1', bytes: new ArrayBuffer(1), type: 'image/jpeg', capturedAt: '2026-11-29T05:00:00Z' }])
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined)
    sheet({ entries: [entry('a'), entry('b')], waiting: 1, waitingFirst: true })
    const list = await screen.findByTestId('waiting-list')
    expect(scroll.mock.instances).toEqual([list])
    scroll.mockRestore()
  })

  it('«확인함» 은 그 항목 하나만 넘긴다', () => {
    const props = sheet({ entries: [entry('a'), entry('b')] })
    fireEvent.click(screen.getAllByText('확인함')[0])
    expect(props.onAcknowledge).toHaveBeenCalledTimes(1)
    expect(vi.mocked(props.onAcknowledge).mock.calls[0][0]).toHaveLength(1)
  })

  it('거절된 캡처는 서버에 사진이 없다고 말하고 «결과 조회에서 열기» 가 없다', () => {
    sheet({ entries: [entry('a', { kind: 'unjudged', label: '판정 못함', summary: '서버가 거절했습니다' })], onOpenResult: vi.fn() })
    expect(screen.getByText(/한 번도 판정되지 않았고 서버에 사진도 없습니다/)).toBeTruthy()
    expect(screen.queryByText('결과 조회에서 열기')).toBeNull()
  })

  it('판정 불가로 사진이 서버에 남은 캡처는 나중에 다시 판정할 수 있다고 말하고 그 기록을 연다', () => {
    sheet({ entries: [entry('a', { kind: 'unjudged', label: '판정 못함', summary: '판정 불가', imageId: 'img_1' })], onOpenResult: vi.fn() })
    expect(screen.getByText(/사진은 서버에 남아 있어/)).toBeTruthy()
    expect(screen.getByText('결과 조회에서 열기')).toBeTruthy()
  })

  it('서버 레코드가 있는 항목만 «결과 조회에서 열기» 를 보인다', () => {
    const onOpenResult = vi.fn()
    sheet({ entries: [entry('a', { imageId: 'img-1' })], onOpenResult })
    fireEvent.click(screen.getByText('결과 조회에서 열기'))
    expect(onOpenResult).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', imageId: 'img-1' }))
  })

  it('같은 사유로 판정 못한 여럿은 묶고, «모두 확인함» 은 한 번 더 묻는다', () => {
    const entries = ['a', 'b', 'c'].map((id) => entry(id, { kind: 'unjudged', label: '판정 못함', summary: '서버가 판정 불가로 거절했습니다' }))
    const props = sheet({ entries })

    expect(screen.getByTestId('ledger-group').textContent).toContain('판정 못함 3건')
    expect(screen.queryAllByTestId('ledger-item')).toHaveLength(0)

    fireEvent.click(screen.getByText('3건 모두 확인함'))
    expect(props.onAcknowledge).not.toHaveBeenCalled() // 한 번 더 묻는다
    fireEvent.click(screen.getByText('아니오'))
    expect(props.onAcknowledge).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('3건 모두 확인함'))
    fireEvent.click(screen.getByText('예, 확인했습니다'))
    expect(props.onAcknowledge).toHaveBeenCalledWith(['a', 'b', 'c'])
  })

  it('기기가 보관하지 못하면 경고하고, 사진이 없는 항목은 «사진 없음» 으로 남긴다', () => {
    sheet({ entries: [entry('a')], durable: false })
    expect(screen.getByRole('alert').textContent).toContain('보관하지 못합니다')
    expect(screen.getByText('사진 없음')).toBeTruthy()
  })

  it('한 번에 20줄까지만 그리고 나머지는 «더 보기»', () => {
    const entries = Array.from({ length: 25 }, (_, i) => entry(`e${i}`, { capturedAt: new Date(Date.UTC(2026, 10, 29, 0, 0, i)).toISOString() }))
    sheet({ entries })
    expect(screen.getAllByTestId('ledger-item')).toHaveLength(20)
    fireEvent.click(screen.getByText(/5줄 더/))
    expect(screen.getAllByTestId('ledger-item')).toHaveLength(25)
  })

  it('큐를 비우는 중이면 그렇게 말한다', () => {
    sheet({ entries: [entry('a')], sending: true, waiting: 3 })
    expect(screen.getByText(/3건을 서버로 보내는 중/)).toBeTruthy()
  })
})

describe('PendingPill · StuckChip', () => {
  it('연결 없음과 서버가 받지 못함을 가른다', () => {
    const { rerender } = render(<PendingPill pending={2} cause="offline" retry={null} storageDurable onOpen={() => {}} />)
    expect(screen.getByTestId('pending-pill').textContent).toContain('연결 없음')
    rerender(<PendingPill pending={2} cause="server" retry={{ attempts: 2, nextAt: Date.now() + 30_000 }} storageDurable onOpen={() => {}} />)
    const text = screen.getByTestId('pending-pill').textContent ?? ''
    expect(text).toContain('서버가 받지 못함')
    expect(text).toContain('2번째 시도')
    expect(text).not.toContain('연결 없음')
    rerender(<PendingPill pending={2} cause="refused" retry={{ attempts: 1, nextAt: Date.now() + 15_000 }} storageDurable onOpen={() => {}} />)
    const refused = screen.getByTestId('pending-pill').textContent ?? ''
    expect(refused).toContain('접속 거절 — 새로고침해 다시 로그인')
    expect(refused).toContain('1번째 시도')
  })

  it('끊긴 동안에도 얼마나 기다렸는지 말하고, 지워질 수 있다는 말은 한 시간이 지나야 한다', () => {
    const pill = (ago: number) => <PendingPill pending={2} cause="offline" retry={null} storageDurable={false} oldestWaiting={Date.now() - ago * 1000} onOpen={() => {}} />
    const { rerender } = render(pill(40))
    const text = () => screen.getByTestId('pending-pill').textContent ?? ''
    expect(text()).toContain('40초째')
    expect(text()).not.toContain('지워질 수 있음')
    rerender(pill(3 * 3600 + 5))
    expect(text()).toContain('3시간째')
    expect(text()).toContain('지워질 수 있음')
  })

  it('누르면 어느 제품이 기다리는지 연다', () => {
    const onOpen = vi.fn()
    render(<PendingPill pending={2} cause={null} retry={null} storageDurable onOpen={onOpen} />)
    fireEvent.click(screen.getByTestId('pending-pill'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('대기가 0이면 그리지 않는다', () => {
    render(<PendingPill pending={0} cause={null} retry={null} storageDurable onOpen={() => {}} />)
    expect(screen.queryByTestId('pending-pill')).toBeNull()
  })

  it('계속 받지 못하는 캡처는 칩으로 올라온다(0이면 없다)', () => {
    const { rerender } = render(<StuckChip count={0} />)
    expect(screen.queryByTestId('stuck-chip')).toBeNull()
    rerender(<StuckChip count={3} />)
    expect(screen.getByTestId('stuck-chip').textContent).toContain('3건')
  })
})
