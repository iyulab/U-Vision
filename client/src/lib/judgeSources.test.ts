import { describe, expect, it } from 'vitest'

import { badgeSourceLine, channelText, judgeCell, judgeColumns, judgeTitle, scoreText } from './judgeSources'
import type { JudgeSources } from './types'

const row = (judges: JudgeSources['judges'], operative?: string): JudgeSources => ({
  image_id: 'img',
  ...(operative ? { operative } : {}),
  judges,
})

describe('scoreText', () => {
  it('수치에 뜻을 붙인다 — VLM 은 확률이라고 부르지 않는다', () => {
    expect(scoreText(0.956, 'self_report')).toBe('AI 자기평가 0.96')
    expect(scoreText(0.91, 'probability')).toBe('확률 0.91')
    expect(scoreText(0.12, 'distance')).toBe('거리 0.12')
    expect(scoreText(undefined, 'probability')).toBeNull()
  })
})

describe('badgeSourceLine', () => {
  it('계수의 검출기는 «전용 모델 · 확률» 이 아니라 가장 약한 상자 점수', () => {
    expect(badgeSourceLine({ settled_by: { tier: 'detector', kind: 'ml' }, confidence: 0.62 })).toEqual({
      who: '검출기', score: '가장 약한 상자 0.62', uncalibrated: false,
    })
    expect(judgeTitle('detector', 'ml')).toBe('검출기')
  })

  it('v2 로 판정해 확정 단을 알면 그 단의 말로', () => {
    expect(badgeSourceLine({ settled_by: { tier: 'vlm', kind: 'vlm' }, confidence: 0.96 })).toEqual({
      who: 'VLM',
      score: 'AI 자기평가 0.96',
      uncalibrated: true,
    })
    expect(badgeSourceLine({ settled_by: { tier: 'ml', kind: 'ml' }, confidence: 0.91 })?.score).toBe('확률 0.91')
  })

  it('v1 로 판정해 확정 단을 모르면 지어내지 않는다', () => {
    expect(badgeSourceLine({ confidence: 0.9 })).toBeNull()
  })
})

describe('judgeColumns', () => {
  it('단 순서(아래 단 먼저)를 지키고 꺼진 판정원은 열이 없다', () => {
    const cols = judgeColumns([
      row([{ tier: 'vlm', kind: 'vlm', outcome: 'settled' }]),
      row([
        { tier: 'memory', kind: 'system1', outcome: 'abstained' },
        { tier: 'vlm', kind: 'vlm', outcome: 'settled' },
      ]),
    ])
    expect(cols.map((c) => c.tier)).toEqual(['memory', 'vlm'])
    expect(cols.map((c) => judgeTitle(c.tier, c.kind))).toEqual(['기억', 'VLM'])
  })
})

describe('judgeCell', () => {
  const source = row(
    [
      { tier: 'memory', kind: 'system1', outcome: 'abstained', detail: '이웃 갈림' },
      { tier: 'ml', kind: 'ml', outcome: 'shadowed', class: 'scratch', score: 0.55, score_kind: 'probability' },
      { tier: 'vlm', kind: 'vlm', outcome: 'settled', class: 'OK', score: 0.96, score_kind: 'self_report' },
    ],
    'vlm',
  )

  it('실제로 답을 쓴 단은 확정, 답만 한 단은 관찰, 기권은 사유와 함께', () => {
    expect(judgeCell(source, 'vlm')).toEqual({ state: 'decided', cls: 'OK', score: 'AI 자기평가 0.96' })
    expect(judgeCell(source, 'ml')).toEqual({ state: 'observed', cls: 'scratch', score: '확률 0.55' })
    expect(judgeCell(source, 'memory')).toEqual({ state: 'abstained', detail: '이웃 갈림' })
  })

  it('라우터가 꼭대기를 «settled» 로 적어도 실제로 쓴 단이 아니면 확정이 아니다(전용 모델 주판정)', () => {
    const mlPrimary = row(
      [
        { tier: 'ml', kind: 'ml', outcome: 'shadowed', class: 'NG', score: 0.9, score_kind: 'probability' },
        { tier: 'vlm', kind: 'vlm', outcome: 'settled', class: 'OK', score: 0.7, score_kind: 'self_report' },
      ],
      'ml',
    )
    expect(judgeCell(mlPrimary, 'ml').state).toBe('decided')
    expect(judgeCell(mlPrimary, 'vlm').state).toBe('observed')
  })

  it('장부 줄이 없으면 «기록 없음», 그 판정에 없던 단은 «묻지 않음»', () => {
    expect(judgeCell(undefined, 'vlm')).toEqual({ state: 'no_record' })
    expect(judgeCell(row([{ tier: 'vlm', kind: 'vlm', outcome: 'settled' }], 'vlm'), 'ml')).toEqual({
      state: 'not_asked',
    })
  })
})

describe('channelText', () => {
  it('통로를 말하고, 운영 즉시 보정은 학습용임을 밝힌다', () => {
    expect(channelText({ via: 'operator' })).toBe('작업 화면에서 고침 · 학습에만 씀')
    expect(channelText({ via: 'results' })).toBe('결과 조회에서 정함')
    expect(channelText({ via: 'question' })).toBe('문제 큐')
    expect(channelText({})).toBeNull()
  })
})
