import { describe, expect, it } from 'vitest'

import { itemsAgo } from './itemOrder'
import { SameItemTracker } from './sameItem'

const W = 20
const H = 10
type Box = [x: number, y: number, w: number, h: number, value: number]
/** 어두운 바탕(고정된 밝은 레일 포함) 위에 상자들을 놓은 화면. */
function scene(...boxes: Box[]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(W * H * 4).fill(40)
  for (const [bx, by, w, h, v] of [[0, 9, W, 1, 230] as Box, ...boxes])
    for (let y = Math.max(0, by); y < Math.min(H, by + h); y++)
      for (let x = Math.max(0, bx); x < Math.min(W, bx + w); x++) out.fill(v, (y * W + x) * 4, (y * W + x) * 4 + 4)
  return out
}
const PART: Box = [5, 2, 10, 6, 200]
const hand = (dy: number, x = 11): Box => [x, dy, 5, 10, 150]

/** 화면을 차례로 흘리고 멈출 때마다의 답을 모은다 — [화면, 멈춤]. */
function play(...frames: [Uint8ClampedArray, boolean][]): boolean[] {
  const t = new SameItemTracker()
  return frames.map(([f, still]) => t.push(f, still)).filter((a) => a !== null)
}
const arrive = (part: Box): [Uint8ClampedArray, boolean][] => [
  [scene([part[0] - 8, part[1], part[2], part[3], part[4]]), false],
  [scene(part), true],
]

describe('SameItemTracker', () => {
  it('손이 들어왔다 나가도 같은 제품이다', () => {
    const a = play([scene(), true], ...arrive(PART), [scene(PART, hand(5)), false], [scene(PART, hand(0)), true], [scene(PART, hand(5)), false], [scene(PART), true])
    expect(a).toEqual([false, false, true, true])
  })

  it('손에 가린 채 들어온 제품도 손이 비키면 같은 제품이다', () => {
    const a = play([scene(), true], [scene([5, 2, 10, 6, 200], hand(3)), false], [scene(PART, hand(0)), true], [scene(PART, hand(5)), false], [scene(PART), true])
    expect(a).toEqual([false, false, true])
  })

  it('같은 자리에 놓인 같은 모양의 다음 제품은 다음 제품이다 — 움직이지 않는 레일에 속지 않는다', () => {
    const a = play([scene(), true], ...arrive(PART), [scene([14, 2, 10, 6, 200]), false], [scene(), false], ...arrive(PART))
    expect(a).toEqual([false, false, false])
  })

  it('천천히 들어와 멈춤이 풀리지 않은 채 바뀐 것도 바뀐 것이다', () => {
    const a = play([scene(), true], ...arrive(PART), [scene([14, 2, 10, 6, 200]), true], [scene(), true], [scene([1, 2, 10, 6, 200]), false], [scene(PART), true])
    expect(a.at(-1)).toBe(false)
  })

  it('제품이 놓인 채 시작해 첫 손을 제품으로 잡아도, 다음 제품부터는 바로 가른다', () => {
    const touched: [Uint8ClampedArray, boolean][] = [
      [scene(PART, hand(5)), false], [scene(PART, hand(0)), true], [scene(PART, hand(5)), false], [scene(PART), true],
    ]
    const leave: [Uint8ClampedArray, boolean][] = [[scene([14, 2, 10, 6, 200]), false], [scene(), true]]
    const other: Box = [5, 2, 10, 6, 120]
    const touchedOther = touched.map(([, still], i): [Uint8ClampedArray, boolean] => [i === 3 ? scene(other) : scene(other, hand(i === 1 ? 0 : 5)), still])
    expect(play([scene(PART), true], ...touched, ...leave, ...arrive(other), ...touchedOther, ...leave, ...arrive(PART))).toEqual(
      [false, false, false, false, false, true, true, false, false],
    )
    // 똑같은 제품만 이어져도 빈 자리가 되풀이되면 배운다.
    expect(play([scene(PART), true], ...leave, ...arrive(PART), ...leave, ...arrive(PART), ...touched).slice(-2)).toEqual([true, true])
  })

  it('빈 자리 · 화면 전체의 조명 변화는 같은 제품이라 하지 않는다', () => {
    const dim = scene().map((v, i) => (i % 4 === 3 ? v : v * 0.3))
    expect(play([scene(), true], ...arrive(PART), [scene([14, 2, 10, 6, 200]), false], [scene(), true])).toEqual([false, false, false])
    expect(play([scene().fill(200), true], [dim.fill(90), false], [dim, true], [dim, false], [dim, true])).toEqual([false, false, false])
  })
})

describe('itemsAgo — 이어진 자리', () => {
  it('손만 드나든 자리는 앞자리와 한 제품이다', () => {
    expect(itemsAgo(0, 1, [0, 1], [1])).toBe(0) // 지금 앞에 있는 그 제품
    expect(itemsAgo(0, 2, [0, 1, 2], [1])).toBe(1)
    expect(itemsAgo(0, 5, [0, 1, 2, 3, 5], [1, 3])).toBe(2) // 제품 셋: (0·1) (2·3) (5)
  })
})
