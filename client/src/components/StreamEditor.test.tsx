import { cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { emptyStream, type StreamDraft } from '../lib/streamScenario'
import { StreamEditor } from './StreamEditor'

let current: StreamDraft
const onUnfinished = vi.fn()

function Host({ start }: { start: StreamDraft }) {
  const [value, setValue] = useState(start)
  const onChange = (next: StreamDraft) => {
    current = next
    setValue(next)
  }
  return <StreamEditor value={value} onChange={onChange} onUnfinished={onUnfinished} />
}

/** 화면의 (x, y) — 200×100 으로 보이는 화면에서 비율로 적는다. jsdom 의 PointerEvent 에는 좌표가 없어 얹는다. */
function pointer(type: 'pointerDown' | 'pointerMove' | 'pointerUp', target: Element, x: number, y: number) {
  const event = createEvent[type](target)
  Object.defineProperties(event, { clientX: { value: x * 200 }, clientY: { value: y * 100 } })
  fireEvent(target, event)
}

const screenOf = () => screen.getByRole('group', { name: /화면$/ })
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  onUnfinished.mockReset()
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 200, height: 100 } as DOMRect)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('StreamEditor', () => {
  it('모서리를 눌러 구역을 그리고, 처음 점을 다시 누르면 끝난다 — 그리는 동안은 끝나지 않았다고 알린다', () => {
    render(<Host start={emptyStream()} />)
    press('구역 그리기')
    expect(onUnfinished).toHaveBeenLastCalledWith(true)
    for (const [x, y] of [[0.1, 0.1], [0.5, 0.1], [0.5, 0.6]]) pointer('pointerDown', screenOf(), x, y)
    expect(screen.queryByLabelText('구역 1 이름')).toBeNull()

    pointer('pointerDown', screen.getByTestId('close-zone'), 0.1, 0.1)

    expect(current.sources[0].zones).toEqual([{ id: 'zone-1', polygon: [[0.1, 0.1], [0.5, 0.1], [0.5, 0.6]] }])
    expect(onUnfinished).toHaveBeenLastCalledWith(false)
  })

  it('선은 두 번 눌러 그리고, 방향을 바꾸면 두 끝이 바뀐다', () => {
    render(<Host start={emptyStream()} />)
    press('선 그리기')
    pointer('pointerDown', screenOf(), 0, 0.5)
    pointer('pointerDown', screenOf(), 1, 0.5)
    press('방향 바꾸기')
    expect(current.sources[0].lines).toEqual([{ id: 'line-1', a: [1, 0.5], b: [0, 0.5] }])
  })

  it('점은 끌어서도 화살표 키로도 옮기고 화면 밖으로 나가지 않는다', () => {
    const start = emptyStream()
    start.sources[0].lines = [{ id: 'door', a: [0.2, 0.5], b: [0.8, 0.5] }]
    render(<Host start={start} />)
    press('점 옮기기')
    const first = screen.getByRole('button', { name: /^door 점 1/ })
    pointer('pointerDown', first, 0.2, 0.5)
    pointer('pointerMove', first, -0.3, 0.4)
    pointer('pointerUp', first, -0.3, 0.4)
    pointer('pointerMove', first, 0.9, 0.9)
    expect(current.sources[0].lines[0].a).toEqual([0, 0.4])
    fireEvent.keyDown(screen.getByRole('button', { name: /^door 점 2/ }), { key: 'ArrowDown' })
    expect(current.sources[0].lines[0].b).toEqual([0.8, 0.51])
  })

  it('이름을 지우는 도중에도 규칙이 보던 구역을 잃지 않고, 다 적으면 규칙이 따라간다', () => {
    const start = emptyStream()
    start.sources[0].zones = ['rack', 'dock'].map((id) => ({ id, polygon: [[0, 0], [1, 0], [1, 1]] }))
    start.rules[0].zone = 'rack'
    render(<Host start={start} />)
    const name = screen.getByLabelText('구역 1 이름')
    fireEvent.change(name, { target: { value: '' } })
    expect((screen.getByLabelText('어디서') as HTMLSelectElement).value).toBe('rack')
    fireEvent.change(name, { target: { value: 'dock' } })
    expect(screen.getByText(/이미 있는 이름입니다/)).toBeTruthy()
    expect(within(screen.getByLabelText('어디서')).getAllByRole('option').map((o) => o.textContent)).toEqual(['화면 전체', 'rack', 'dock'])
    fireEvent.change(name, { target: { value: 'shelf' } })
    expect(current.sources[0].zones.map((z) => z.id)).toEqual(['shelf', 'dock'])
    expect(current.rules[0].zone).toBe('shelf')
  })

  it('규칙이 쓰는 구역은 지울 수 없다', () => {
    const start = emptyStream()
    start.sources[0].zones = [{ id: 'rack', polygon: [[0, 0], [1, 0], [1, 1]] }]
    start.rules[0].zone = 'rack'
    render(<Host start={start} />)
    expect((screen.getByRole('button', { name: '지우기' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('어디서'), { target: { value: '' } })
    press('지우기')
    expect(current.sources[0].zones).toEqual([])
  })

  it('경보 규칙을 더하면 무엇이 비었는지 말하고, 채우면 말로 읽어 준다', () => {
    const start = emptyStream()
    start.sources[0].cameraRef = 'dock-1'
    start.rules[0].className = 'box'
    render(<Host start={start} />)
    press('+ 개수 경보')
    const card = within(screen.getByRole('group', { name: '규칙 alarm-1' }))
    expect(card.getByText(/0 이상의 정수/)).toBeTruthy()
    fireEvent.change(card.getByLabelText('개수'), { target: { value: '1' } })
    expect(card.queryByText(/0 이상의 정수/)).toBeNull()
    expect(card.getByText('화면 전체 — «box» 1개 이하로 5초 이어지면 경보를 낸다.')).toBeTruthy()
  })
})
