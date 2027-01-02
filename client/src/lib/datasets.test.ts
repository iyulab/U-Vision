import { describe, expect, it } from 'vitest'

import { bulkDeleteText, deleteBlockedReason, selectionPreview, unusedDatasets, usedByText } from './datasets'
import type { DatasetSummary } from './types'

describe('데이터셋 칸 문구', () => {
  it('쓰인 모델은 판과 자격을 함께 말한다', () => {
    expect(usedByText({ used_by: [] })).toBe('쓰이지 않음')
    expect(usedByText({ used_by: [{ version: 'v3', role: 'serving' }, { version: 'v4', role: 'candidate' }] })).toBe('v3 (서빙) · v4 (후보)')
    expect(usedByText({ used_by: [], training: true })).toBe('지금 배우는 중')
  })

  it('지울 수 없는 이유는 근거로 쓰는 판(지난 판 제외)을 댄다', () => {
    expect(deleteBlockedReason({ deletable: true, used_by: [{ version: 'v1', role: 'past' }] })).toBeNull()
    const reason = deleteBlockedReason({ deletable: false, used_by: [{ version: 'v1', role: 'past' }, { version: 'v2', role: 'previous' }] })
    expect(reason).toContain('v2(되돌리기 대상)')
    expect(reason).not.toContain('v1')
    expect(deleteBlockedReason({ deletable: false, used_by: [], training: true })).toContain('배우는 중')
  })
})

describe('selectionPreview — 만들기 전에 무엇이 들고 왜 빠지나', () => {
  const nameOf = (id: string) => ({ OK: '정상', NG: '불량' })[id] ?? id

  it('클래스별 선정 수와 뺀 이유별 수를 보인다', () => {
    const p = selectionPreview(
      {
        min_per_class: 5,
        classes: [{ id: 'OK', count: 20 }, { id: 'NG', count: 10 }],
        selection: { ok_ratio_cap: 2, hard_negatives: 3, dropped_conflicted: 2, dropped_ok_over_cap: 5 },
      },
      nameOf,
    )
    expect(p.included).toBe('지금 만들면 — 클래스 2개 · 선정 30장(정상 20 · 불량 10)')
    expect(p.excluded).toBe('제외 7장: 감사 충돌이 풀리지 않은 라벨 2 · 정상 상한 초과(불량 쪽의 2배까지) 5 — 감사 충돌은 «결과 조회» 의 «라벨 갈림» 에서 맞는 답을 누르면 풀립니다')
    expect(p.hardNegatives).toContain('3장')
    expect(p.empty).toBe(false)
  })

  it('시험지로 뗀 라벨도 뺀 이유로 보인다', () => {
    const p = selectionPreview(
      {
        min_per_class: 5,
        classes: [{ id: 'OK', count: 20 }, { id: 'NG', count: 10 }],
        selection: { ok_ratio_cap: 3, hard_negatives: 0, dropped_conflicted: 0, dropped_ok_over_cap: 0, held_for_exam: 6 },
      },
      nameOf,
    )
    expect(p.excluded).toBe('제외 6장: 모델을 겨룰 시험지로 뗀 라벨 6')
  })

  it('기준에 못 미친 클래스는 선정에서 빼고 따로 말한다', () => {
    const p = selectionPreview(
      {
        min_per_class: 10,
        classes: [{ id: 'OK', count: 20 }, { id: 'NG', count: 10 }, { id: 'dent', count: 3 }],
        selection: { ok_ratio_cap: 3, hard_negatives: 0, dropped_conflicted: 0, dropped_ok_over_cap: 0, untaught: [{ id: 'dent', count: 3 }] },
      },
      nameOf,
    )
    expect(p.included).toBe('지금 만들면 — 클래스 2개 · 선정 30장(정상 20 · 불량 10)')
    expect(p.waiting).toContain('dent 3/10장')
  })

  it('뺀 것이 없으면 제외 줄이 없고, 선정이 비면 만들 것이 없다', () => {
    const p = selectionPreview(
      { min_per_class: 5, classes: [{ id: 'OK', count: 0 }], selection: { ok_ratio_cap: 3, hard_negatives: 0, dropped_conflicted: 0, dropped_ok_over_cap: 0 } },
      nameOf,
    )
    expect(p.excluded).toBeNull()
    expect(p.hardNegatives).toBeNull()
    expect(p.empty).toBe(true)
  })

  it('선정 기록이 없는 옛 서버에서는 뺀 수를 지어내지 않는다', () => {
    const p = selectionPreview({ min_per_class: 5, classes: [{ id: 'NG', count: 4 }] }, nameOf)
    expect(p.excluded).toBeNull()
  })
})

describe('일괄 지우기 — 쓰이지 않는 것만', () => {
  const ds = (id: string, over: Partial<DatasetSummary> = {}): DatasetSummary => ({
    export_id: id,
    created_at: '2026-12-01T00:00:00Z',
    total: 1,
    classes: [],
    warnings: [],
    used_by: [],
    deletable: true,
    ...over,
  })

  it('어느 판의 근거도 아닌 것만 고른다 — 지난 판의 근거는 지울 수 있어도 빼고, 서빙 근거는 당연히 뺀다', () => {
    const picked = unusedDatasets([
      ds('a'),
      ds('b', { used_by: [{ version: 'v1', role: 'past' }] }),
      ds('c', { used_by: [{ version: 'v2', role: 'serving' }], deletable: false }),
    ])
    expect(picked.map((d) => d.export_id)).toEqual(['a'])
  })

  it('확인 문장은 개수와 용량 합계를, 크기를 모르는 것이 섞이면 «이상» 을 붙인다', () => {
    expect(bulkDeleteText([{ size_bytes: 1024 }, { size_bytes: 1024 }])).toMatch(/^쓰이지 않는 데이터셋 2개\(합계 2(\.0)? KB\)를 지울까요/)
    expect(bulkDeleteText([{ size_bytes: 1024 }, {}])).toContain(' 이상)')
    expect(bulkDeleteText([{}])).toMatch(/^쓰이지 않는 데이터셋 1개를 지울까요/)
  })
})
