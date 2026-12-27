/** 제품이라 볼 만큼 앞 자리와 다른 차이(0~255). */
const DIFFERENT = 25
/** 이보다 달라지면 그 칸은 «바뀌었다» — 고르게 평균 낸 축소본이라 카메라 잡음은 이보다 작다. */
const CHANGED = 10
/** 제품 자리 가운데 움직이는 내내 그대로였던 몫이 이만큼이면 같은 제품이다. */
const KEPT = 0.2
/** 제품 자리가 화면에서 차지하는 몫 — 너무 작으면 잡음, 거의 전부면 조명이 바뀐 것이라 가르지 않는다. */
const MIN_AREA = 0.02
const MAX_AREA = 0.9
/** 새로 달라진 칸 가운데 앞서 멈췄던 화면과 같은 몫이 이보다 크면 그 화면으로 되돌아온 것이다. */
const RETURNED = 0.5
/** 되돌아볼 정지 화면의 수. */
const REMEMBERED = 4

/** 새 제품이라 본 정지 화면 하나와 그 제품의 칸. */
interface Stop {
  frame: Uint8ClampedArray
  area: boolean[]
}

/**
 * 멈출 때마다 «앞서 멈췄던 그 제품이 그대로 있는가» 를 답한다 — 손만 들어왔다 나가도 움직임은 일어나므로, 움직였다는 것만으로 다음
 * 제품이라 세면 «몇 개 앞» 이 틀린다.
 *
 * 손은 화면의 일부만 지나가 제품의 나머지가 **움직이는 내내** 그대로 남고, 제품이 떠나면 제품 자리의 칸이 모두 한 번은 바뀐다. 앞뒤 정지
 * 화면만 견주지 않는 까닭: 같은 자리에 놓인 같은 모양의 다음 제품을 같은 제품으로 본다. 제품 자리는 그 앞의 정지 화면과 다른 칸이다.
 *
 * 셈에만 쓴다 — 촬영을 막는 데 쓰면 다음 제품을 검사하지 않고 보낼 수 있다. 가르지 못하면(손이 제품을 거의 다 가림 · 화면을 꽉 채운
 * 제품) «다음 제품» 으로 답한다. 그렇게 손을 제품으로 잡았더라도, 앞서 멈췄던 화면으로 되돌아오면 그때의 제품 자리를 되살린다 — 안 그러면
 * 손이 지나간 자리를 제품 자리로 알고 그 뒤의 제품을 계속 틀리게 가른다.
 */
export class SameItemTracker {
  private wasStill = false
  /** 마지막으로 멈춘 순간의 화면 — 멈춰 있는 동안 새로 잡지 않는다(천천히 들어오는 제품을 따라가면 바뀐 것이 보이지 않는다). */
  private stopped: Uint8ClampedArray | null = null
  /** 새 제품이라 본 정지들 — 마지막이 지금 제품이다. */
  private stops: Stop[] = []
  /** 바로 앞 정지가 되돌아온 화면이었는가. */
  private returned = false
  /** 제품의 칸 가운데 아직 한 번도 바뀌지 않은 것. */
  private kept: boolean[] = []

  /** 프레임 하나(고르게 줄인 RGBA). 이번에 막 멈췄으면 같은 제품인지, 아니면 null. */
  push(frame: Uint8ClampedArray, isStill: boolean): boolean | null {
    if (this.stopped !== null) for (let i = 0; i < this.kept.length; i++) if (this.kept[i] && gap(frame, this.stopped, i) > CHANGED) this.kept[i] = false
    const arrived = isStill && !this.wasStill
    this.wasStill = isStill
    if (!arrived) return null

    const item = this.stops.at(-1)
    const size = count(item?.area ?? [])
    const share = size / (frame.length / 4)
    const same = item !== undefined && share > MIN_AREA && share < MAX_AREA && count(this.kept) / size >= KEPT
    if (same) {
      // 손이 비켜 제품이 처음 모습으로 돌아왔으면 온 제품을 다시 본다 — 손이 여러 번 드나들어도 볼 칸이 줄지 않게.
      if (alike(item.area, frame, item.frame) > 0.8) this.kept = [...item.area]
    } else {
      const area = this.areaOf(frame)
      this.stops = [...this.stops, { frame, area }].slice(-REMEMBERED)
      this.kept = [...area]
    }
    this.stopped = frame
    return same
  }

  /** 새로 멈춘 제품의 칸 — 앞의 정지 화면과 다른 칸. 앞서 멈췄던 화면으로 되돌아왔으면 그때의 것. */
  private areaOf(frame: Uint8ClampedArray): boolean[] {
    const last = this.stopped ?? frame
    const fresh = Array.from({ length: frame.length / 4 }, (_, i) => gap(frame, last, i) > DIFFERENT)
    const known = this.stops.findLast((s) => alike(fresh, frame, s.frame) > RETURNED)
    // 제품이 놓인 채 시작해 그 제품의 자리를 모를 때 — 앞 정지도 되돌아온 화면이면 그것이 빈 자리다(손은 같은 모양으로 되풀이되지 않는다).
    const learn = this.returned && known?.area.includes(true) === false
    this.returned = known !== undefined
    return known === undefined || learn ? fresh : known.area
  }
}

/** 그 칸들 가운데 두 화면이 같은 몫. */
function alike(area: boolean[], a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  return area.filter((on, i) => on && gap(a, b, i) <= CHANGED).length / Math.max(1, count(area))
}

/** 한 칸의 가장 큰 채널 차이. */
function gap(a: Uint8ClampedArray, b: Uint8ClampedArray, cell: number): number {
  const p = cell * 4
  return Math.max(Math.abs(a[p] - b[p]), Math.abs(a[p + 1] - b[p + 1]), Math.abs(a[p + 2] - b[p + 2]))
}

const count = (cells: boolean[]) => cells.reduce((n, on) => n + (on ? 1 : 0), 0)
