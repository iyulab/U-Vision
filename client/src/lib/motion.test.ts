import { describe, expect, it } from 'vitest'
import {
  LOCAL_MOTION,
  MAX_LOCAL_WAIT,
  localMotion,
  DEFAULT_MOTION_CONFIG,
  meanAbsDiff,
  motionScore,
  StillnessDetector,
  type MotionConfig,
} from './motion'

function buf(values: number[]): Uint8ClampedArray {
  return new Uint8ClampedArray(values)
}

describe('meanAbsDiff', () => {
  it('동일 버퍼는 0', () => {
    const a = buf([10, 20, 30, 255, 40, 50, 60, 255])
    expect(meanAbsDiff(a, a)).toBe(0)
  })

  it('알파 채널은 무시한다', () => {
    const a = buf([0, 0, 0, 255])
    const b = buf([0, 0, 0, 0]) // 알파만 다름
    expect(meanAbsDiff(a, b)).toBe(0)
  })

  it('RGB 평균 차이를 반환한다', () => {
    const a = buf([0, 0, 0, 255])
    const b = buf([30, 30, 30, 255]) // 각 채널 30 차이 → 평균 30
    expect(meanAbsDiff(a, b)).toBe(30)
  })

  it('빈 버퍼는 0', () => {
    expect(meanAbsDiff(buf([]), buf([]))).toBe(0)
  })
})

describe('motionScore — 조명과 움직임을 가른다', () => {
  // 어두운 바탕 위 밝은 제품이 `at` 칸부터 놓인 8칸짜리 화면.
  const scene = (at: number | null, light = 1) =>
    buf(Array.from({ length: 8 }, (_, i) => (at !== null && i >= at && i < at + 3 ? 200 : 60)).flatMap((v) => [v * light, v * light, v * light, 255]))

  it('가만히 있는 제품이 어두워지거나 밝아진 것은 움직임이 아니다', () => {
    expect(meanAbsDiff(scene(2), scene(2, 0.5))).toBeGreaterThan(DEFAULT_MOTION_CONFIG.motionThreshold)
    expect(motionScore(scene(2), scene(2, 0.5))).toBeLessThan(DEFAULT_MOTION_CONFIG.motionThreshold)
    expect(motionScore(scene(2, 0.5), scene(2))).toBeLessThan(DEFAULT_MOTION_CONFIG.motionThreshold)
  })

  it('제품이 들어오고 · 나가고 · 옮겨진 것은 조명이 함께 바뀌어도 움직임이다', () => {
    for (const [a, b] of [
      [scene(null), scene(2)],
      [scene(2), scene(null)],
      [scene(1), scene(4)],
    ])
      expect(motionScore(a, b)).toBe(meanAbsDiff(a, b)) // 원래 점수를 깎지 않는다
    expect(motionScore(scene(2), scene(null, 0.5))).toBeGreaterThan(DEFAULT_MOTION_CONFIG.motionThreshold)
  })

  it('검정이 0 이 아닌 영상이 어두워진 것도(비율 + 밀림) 움직임이 아니다', () => {
    const darker = scene(2).map((v, i) => (i % 4 === 3 ? v : 16 + (v - 16) * 0.5 - 6))
    expect(motionScore(scene(2), darker)).toBeLessThan(DEFAULT_MOTION_CONFIG.motionThreshold)
  })

  it('잡음이 남은 축소본으로도 조명 변화를 알아보고, 고르게 줄인 그림에서 움직였으면 원래 점수를 돌려준다', () => {
    const noisy = (b: Uint8ClampedArray, by: number) => b.map((v, i) => (i % 4 === 3 ? v : v + (Math.floor(i / 4) % 2 ? by : -by)))
    const before = noisy(scene(2), 8)
    const after = noisy(scene(2, 0.8), -8)
    expect(motionScore(before, after)).toBeGreaterThan(DEFAULT_MOTION_CONFIG.motionThreshold) // 잡음 때문에 조명으로 읽지 못한다
    expect(motionScore(before, after, { prev: scene(2), curr: scene(2, 0.8) })).toBeLessThan(DEFAULT_MOTION_CONFIG.motionThreshold)
    expect(motionScore(before, after, { prev: scene(1), curr: scene(4) })).toBe(meanAbsDiff(before, after))
  })

  it('화면이 꺼졌다 켜지는 것은 움직임으로 둔다', () => {
    const black = buf(Array.from({ length: 32 }, () => 0))
    expect(motionScore(black, scene(2))).toBe(meanAbsDiff(black, scene(2)))
  })
})

describe('localMotion — 가장자리에 걸친 제품', () => {
  const W = 64
  const H = 36
  const frame = (edge: number) => {
    const f = new Uint8ClampedArray(W * H * 4).fill(40)
    for (let y = 0; y < H; y++) for (let x = W - edge; x < W; x++) f.fill(90, (y * W + x) * 4, (y * W + x) * 4 + 3)
    return f
  }

  it('전체 평균으로는 멈춘 화면이라도 끝에 걸린 제품을 본다', () => {
    expect(meanAbsDiff(frame(0), frame(4))).toBeLessThan(DEFAULT_MOTION_CONFIG.motionThreshold)
    expect(localMotion(frame(0), frame(4), W)).toBeGreaterThan(LOCAL_MOTION)
  })

  it('같은 그림은 0 이고, 나누어떨어지지 않는 높이의 마지막 줄도 본다', () => {
    expect(localMotion(frame(4), frame(4), W)).toBe(0)
    const last = frame(0)
    last.fill(90, (H - 1) * W * 4)
    expect(localMotion(frame(0), last, W)).toBeGreaterThan(LOCAL_MOTION)
  })
})

describe('StillnessDetector', () => {
  const config: MotionConfig = { motionThreshold: 6, stillFrames: 3, downscaleWidth: 64 }

  it('연속 정지 프레임이 임계에 도달하면 isStill', () => {
    const d = new StillnessDetector(config)
    expect(d.push(2).isStill).toBe(false) // streak 1
    expect(d.push(2).isStill).toBe(false) // streak 2
    expect(d.push(2).isStill).toBe(true) // streak 3
  })

  it('정지 유지 중 isStill은 레벨로 계속 true', () => {
    const d = new StillnessDetector(config)
    d.push(1)
    d.push(1)
    expect(d.push(1).isStill).toBe(true)
    expect(d.push(1).isStill).toBe(true) // 레벨 — 계속 정지면 계속 true
  })

  it('모션이 임계 이상이면 streak·isStill 리셋', () => {
    const d = new StillnessDetector(config)
    d.push(1)
    d.push(1)
    d.push(1)
    expect(d.push(100).stillStreak).toBe(0)
    expect(d.push(100).isStill).toBe(false)
  })

  it('모션 재개 후 다시 정지하면 isStill 재진입', () => {
    const d = new StillnessDetector(config)
    d.push(1)
    d.push(1)
    expect(d.push(1).isStill).toBe(true) // 1차 정지
    d.push(100) // 모션 재개
    d.push(1)
    d.push(1)
    expect(d.push(1).isStill).toBe(true) // 2차 정지
  })

  it('한쪽이 아직 움직이면 멈춤을 미루고, 그치면 바로 멈춘다', () => {
    const d = new StillnessDetector(config)
    d.push(1)
    d.push(1)
    expect(d.push(1, LOCAL_MOTION + 5).isStill).toBe(false)
    expect(d.push(1, 0.5).isStill).toBe(true)
    expect(d.push(1, LOCAL_MOTION + 5).isStill).toBe(true) // 멈춘 뒤의 깜박임은 새 제품이 아니다
  })

  it('한쪽이 내내 깜박여도 미루는 데는 끝이 있다', () => {
    const d = new StillnessDetector(config)
    const seen = Array.from({ length: config.stillFrames + MAX_LOCAL_WAIT }, () => d.push(1, 50).isStill)
    expect(seen.at(-2)).toBe(false)
    expect(seen.at(-1)).toBe(true)
  })

  it('reset 후 streak 초기화', () => {
    const d = new StillnessDetector(config)
    d.push(1)
    d.reset()
    expect(d.push(1).stillStreak).toBe(1)
  })
})

describe('DEFAULT_MOTION_CONFIG', () => {
  it('합리적 기본값', () => {
    expect(DEFAULT_MOTION_CONFIG.downscaleWidth).toBeGreaterThan(0)
    expect(DEFAULT_MOTION_CONFIG.stillFrames).toBeGreaterThan(0)
  })
})
