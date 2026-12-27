import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { JudgeSources, StoredLabel, StoredResult } from '../lib/types'
import { ResultsTable } from './ResultsTable'

afterEach(cleanup)

const record = (id: string, over: Partial<StoredResult> = {}): StoredResult => ({
  scenario_id: 'flange',
  image_id: id,
  verdict: 'OK',
  findings: '',
  confidence: 0.96,
  timestamp: '2026-11-28T06:30:00.0000000Z',
  image_file: `${id}.jpg`,
  device_id: '',
  device_label: '',
  ...over,
})

const names: Record<string, string> = { OK: 'OK', NG: 'NG', scratch: '긁힘' }

function renderTable(props: {
  results: StoredResult[]
  sources?: Map<string, JudgeSources>
  sourcesFailed?: boolean
  labels?: Map<string, StoredLabel>
}) {
  render(
    <ResultsTable
      results={props.results}
      sources={props.sources}
      sourcesFailed={props.sourcesFailed}
      labels={props.labels ?? new Map()}
      labelSet={['OK', 'NG']}
      nameOf={(v) => names[v] ?? v}
      dateOf={() => '2026-11-28'}
      onLabel={() => {}}
      onSelect={() => {}}
    />,
  )
}

describe('ResultsTable 줄 수', () => {
  it('많으면 최신 100건만 그리고, 전체 수를 말하며, 누르면 이어서 그린다', () => {
    renderTable({ results: Array.from({ length: 130 }, (_, i) => record(`r${i}`)) })
    expect(document.querySelectorAll('tbody tr')).toHaveLength(100)
    expect(screen.getByText(/130건 중 최신 100건/)).toBeTruthy()
    fireEvent.click(screen.getByText('30건 더 보기'))
    expect(document.querySelectorAll('tbody tr')).toHaveLength(130)
    expect(screen.queryByText(/더 보기/)).toBeNull()
  }, 20_000) // 줄 130개를 진짜로 그린다 — 다른 일로 바쁜 머신에서는 5초를 넘는다
})

describe('ResultsTable 판정원별 열', () => {
  const sources = new Map<string, JudgeSources>([
    [
      'a',
      {
        image_id: 'a',
        operative: 'vlm',
        judges: [
          { tier: 'memory', kind: 'system1', outcome: 'abstained', detail: '이웃 갈림' },
          { tier: 'ml', kind: 'ml', outcome: 'shadowed', class: 'scratch', score: 0.55, score_kind: 'probability' },
          { tier: 'vlm', kind: 'vlm', outcome: 'settled', class: 'OK', score: 0.96, score_kind: 'self_report' },
        ],
      },
    ],
  ])

  it('최종 다음에 단 순서대로 기억 · 전용 모델 · VLM 열 — 퍼센트 신뢰도 열은 없다', () => {
    renderTable({ results: [record('a')], sources })
    expect(screen.getAllByTestId('judge-column').map((th) => th.textContent)).toEqual(['기억', '전용 모델', 'VLM'])
    expect(screen.getByText('최종')).toBeTruthy()
    expect(screen.queryByText('신뢰도')).toBeNull()
    expect(screen.queryByText(/%/)).toBeNull()
  })

  it('실제로 답을 쓴 단은 «확정», 권한 없는 단은 «관찰», 수치는 뜻과 함께, 기권은 기권', () => {
    renderTable({ results: [record('a')], sources })
    const vlm = screen.getByTestId('judge-vlm')
    expect(within(vlm).getByText('확정')).toBeTruthy()
    expect(within(vlm).getByText('AI 자기평가 0.96')).toBeTruthy()
    const ml = screen.getByTestId('judge-ml')
    expect(within(ml).getByText('관찰')).toBeTruthy()
    expect(within(ml).getByText('긁힘')).toBeTruthy()
    expect(within(ml).getByText('확률 0.55')).toBeTruthy()
    expect(within(screen.getByTestId('judge-memory')).getByText('기권')).toBeTruthy()
  })

  it('꺼진 판정원은 열이 없다 — VLM 만 답한 날', () => {
    const vlmOnly = new Map<string, JudgeSources>([
      ['a', { image_id: 'a', operative: 'vlm', judges: [{ tier: 'vlm', kind: 'vlm', outcome: 'settled', class: 'OK' }] }],
    ])
    renderTable({ results: [record('a')], sources: vlmOnly })
    expect(screen.getAllByTestId('judge-column').map((th) => th.textContent)).toEqual(['VLM'])
  })

  it('장부에 없는 옛 기록 — VLM 칸은 «이 열이 생기기 전 기록», 레코드의 전용 모델 답은 확률로', () => {
    renderTable({
      results: [record('old', { ml: { label: 'NG', confidence: 0.8 } })],
      sources: new Map(),
    })
    expect(within(screen.getByTestId('judge-vlm')).getByText('이 열이 생기기 전 기록')).toBeTruthy()
    expect(within(screen.getByTestId('judge-ml')).getByText('확률 0.80')).toBeTruthy()
  })

  it('근거를 읽지 못하면 표는 그대로, 판정원 칸만 그렇게 말한다', () => {
    renderTable({ results: [record('a')], sourcesFailed: true })
    expect(within(screen.getByTestId('judge-vlm')).getByText('근거를 읽지 못했습니다')).toBeTruthy()
  })

  it('사람 라벨에 들어온 통로를 붙인다 — 운영 즉시 보정은 학습용', () => {
    const labels = new Map<string, StoredLabel>([
      [
        'a',
        {
          image_id: 'a',
          label: 'NG',
          timestamp: '2026-11-28T06:31:00Z',
          history: [{ label: 'NG', by: 'd', at: '2026-11-28T06:31:00Z', mode: 'label', stream: 'learn', via: 'operator' }],
        },
      ],
    ])
    renderTable({ results: [record('a')], sources, labels })
    expect(screen.getByTestId('label-channel').textContent).toBe('작업 화면에서 고침 · 학습에만 씀')
  })
})
