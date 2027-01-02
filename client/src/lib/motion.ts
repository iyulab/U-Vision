/**
 * 정지 감지 순수 로직 — worker/DOM 비의존이라 단위 테스트 가능.
 *
 * 전략(리서치 근거): 프레임을 작게 다운스케일한 뒤 픽셀 평균 절대차로 모션 점수를
 * 구하고, 연속 N프레임이 임계 미만이면 "정지"로 판정한다. 다운스케일은 640×480
 * (≈30만 픽셀) 순회 비용을 줄이는 핵심 최적화.
 */

export interface MotionConfig {
  /** 모션 점수 임계 (0~255, 평균 채널 차이). 미만이면 정지 프레임. */
  motionThreshold: number
  /** 정지 확정까지 필요한 연속 정지 프레임 수. */
  stillFrames: number
  /** 다운스케일 폭(px). 높이는 종횡비로 자동. 작을수록 빠름·둔감. */
  downscaleWidth: number
}

export const DEFAULT_MOTION_CONFIG: MotionConfig = {
  motionThreshold: 6,
  stillFrames: 8,
  downscaleWidth: 64,
}

/**
 * 두 RGBA 버퍼의 픽셀당 평균 절대차(알파 제외, RGB 3채널 평균).
 * 길이가 다르면 짧은 쪽 기준(방어적). 반환 0~255.
 */
export function meanAbsDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  const len = Math.min(a.length, b.length)
  if (len === 0) return 0
  let sum = 0
  let pixels = 0
  for (let i = 0; i + 2 < len; i += 4) {
    const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
    sum += d / 3
    pixels++
  }
  return pixels ? sum / pixels : 0
}

/** 한 조각(가로 4 × 세로 8 칸)의 평균 차이가 이보다 크면 화면의 그 자리는 아직 움직인다. 고르게 평균 낸 축소본이라 카메라 잡음은 1 을 넘지 않는다. */
export const LOCAL_MOTION = 4
/** 화면 한쪽만 움직이는 동안 멈춤을 미루는 최대 프레임 — 늘 깜박이는 표시등이 비쳐도 촬영이 막히지 않는다. */
export const MAX_LOCAL_WAIT = 5
const TILE_W = 4
const TILE_H = 8

/**
 * 가장 많이 바뀐 조각의 차이(0~255). 화면 전체의 평균은 가장자리에 막 걸친 제품을 놓친다 — 바뀐 칸이 적어 나머지에 묻히기 때문이다.
 * `width` 는 축소본의 폭(칸)이다.
 */
export function localMotion(prev: Uint8ClampedArray, curr: Uint8ClampedArray, width: number): number {
  const height = Math.floor(Math.min(prev.length, curr.length) / 4 / width)
  let most = 0
  for (let top = 0; top < height; top += TILE_H) {
    for (let left = 0; left < width; left += TILE_W) {
      let sum = 0
      let n = 0
      for (let y = top; y < Math.min(top + TILE_H, height); y++) {
        for (let x = left; x < Math.min(left + TILE_W, width); x++) {
          const p = (y * width + x) * 4
          sum += Math.abs(prev[p] - curr[p]) + Math.abs(prev[p + 1] - curr[p + 1]) + Math.abs(prev[p + 2] - curr[p + 2])
          n += 3
        }
      }
      most = Math.max(most, sum / n)
    }
  }
  return most
}

/** 밝기 차이를 걷어 냈을 때 원래 차이의 이 비율 아래만 남으면 «조명만 바뀌었다» 로 본다. */
const LIGHTING_RESIDUAL = 0.25

/**
 * 두 프레임 사이의 움직임 점수 — 픽셀 차이에서 **화면 전체가 고르게 어두워지거나 밝아진 몫**을 뺀다. 조명 · 카메라 자동 노출이 바뀐 것을
 * 움직임으로 세면, 가만히 있던 제품이 «떠났다 새로 왔다» 로 읽혀 두 번 찍히고 두 건으로 기록된다.
 *
 * 제품이 들어오거나 나가면 모양이 바뀌어 밝기로 설명되지 않으므로 차이가 그대로 남는다. 조금이라도 애매하면 원래 차이를 돌려준다 —
 * 한 제품을 두 번 찍는 것보다 새 제품을 놓치는 것이 나쁘다.
 *
 * `smooth` 는 같은 두 프레임을 고르게 평균 내며 줄인 것이다. 기본 축소는 픽셀을 띄엄띄엄 집어 카메라 잡음이 그대로 남고, 그 잡음이
 * 조명 변화의 나머지처럼 보인다. 조명인지는 `smooth` 로 가르고, 움직임의 크기는 원래 축소본으로 잰다(감지 민감도는 그대로다).
 */
export function motionScore(
  prev: Uint8ClampedArray,
  curr: Uint8ClampedArray,
  smooth: { prev: Uint8ClampedArray; curr: Uint8ClampedArray } = { prev, curr },
): number {
  return lightingResidual(smooth.prev, smooth.curr) ?? meanAbsDiff(prev, curr)
}

/**
 * 두 프레임의 차이가 «같은 그림이 고르게 어두워지거나 밝아진 것»(`curr ≈ scale · prev + offset`)이면 그것을 걷어 낸 나머지, 아니면
 * null(무언가 움직였다). 밀림(`offset`)이 필요한 까닭: 영상 신호는 검정이 0 이 아니라 비율 하나로는 어두운 화면이 설명되지 않는다.
 */
function lightingResidual(prev: Uint8ClampedArray, curr: Uint8ClampedArray): number | null {
  const len = Math.min(prev.length, curr.length)
  let n = 0
  let sumP = 0
  let sumC = 0
  let sumPP = 0
  let sumPC = 0
  for (let i = 0; i < len; i++) {
    if (i % 4 === 3) continue // 알파
    n++
    sumP += prev[i]
    sumC += curr[i]
    sumPP += prev[i] * prev[i]
    sumPC += prev[i] * curr[i]
  }
  const varP = n * sumPP - sumP * sumP
  const scale = varP > 0 ? (n * sumPC - sumP * sumC) / varP : 0
  if (scale <= 0) return null // 앞 그림에 무늬가 없거나 무늬가 이어지지 않는다
  const offset = (sumC - scale * sumP) / n
  let raw = 0
  let left = 0
  for (let i = 0; i < len; i++) {
    if (i % 4 === 3) continue
    raw += Math.abs(prev[i] - curr[i])
    left += Math.abs(scale * prev[i] + offset - curr[i])
  }
  // 앞 그림의 크기로 되돌린다 — 제품이 빠져 빈 바탕만 남아도 `scale` 이 0 에 가까워지면 나머지는 작아 보인다
  const residual = left / n / Math.min(scale, 1)
  return residual < (raw / n) * LIGHTING_RESIDUAL ? residual : null
}

export interface StillnessState {
  /** 정지 확정 여부(streak >= stillFrames). 레벨 신호 — 정지 유지 중 계속 true. */
  isStill: boolean
  /** 현재 연속 정지 프레임 수. */
  stillStreak: number
  /** 지금 멈춘 것이 앞서 멈췄던 그 제품인가(손만 드나들었다) — 셈에만 쓴다. 움직이는 중이거나 가르지 못하면 false. */
  sameItem?: boolean
}

/**
 * 모션 점수 스트림을 받아 정지 상태를 추적하는 상태머신(순수 레벨 신호).
 *
 * edge(justBecameStill) 책임은 제거됐다 — "지금 캡처할까"는 검사기 free 상태와
 * 조인해야 하는 정책이므로 capturePolicy/useContinuousCapture 가 소유한다.
 * 이 클래스는 "정지인가?"만 답한다.
 *
 * 화면 전체로는 멈췄어도 한쪽(`local`)이 아직 움직이면 멈춤을 잠깐 미룬다 — 안 그러면 빈 자리에 다음 제품의 끝만 걸린 사진이 찍힌다.
 * 미루는 것은 멈춤이 정해지는 순간뿐이다. 이미 멈춘 화면에서 한쪽이 움직인다고 멈춤을 풀지 않는다.
 */
export class StillnessDetector {
  private streak = 0
  private still = false

  constructor(private readonly config: MotionConfig) {}

  push(score: number, local = 0): StillnessState {
    if (score < this.config.motionThreshold) {
      this.streak++
    } else {
      this.streak = 0
      this.still = false
    }
    const extra = this.streak - this.config.stillFrames
    if (extra >= 0 && (local < LOCAL_MOTION || extra >= MAX_LOCAL_WAIT)) this.still = true
    return { isStill: this.still, stillStreak: this.streak }
  }

  reset(): void {
    this.streak = 0
    this.still = false
  }
}
