import { describe, expect, it } from 'vitest'

import { deleteBlockedReason, selectionPreview, usedByText } from './datasets'

describe('데이터셋 칸 문구', () => {
  it('쓰인 모델은 판과 자격을 함께 말한다', () => {
    expect(usedByText({ used_by: [] })).toBe('쓰이지 않음')
    expect(usedByText({ used_by: [{ version: 'v3', role: 'serving' }, { version: 'v4', role: 'candidate' }] })).toBe('v3 (서빙) · v4 (후보)')
  })

  it('지울 수 없는 이유는 근거로 쓰는 판(지난 판 제외)을 댄다', () => {
    expect(deleteBlockedReason({ deletable: true, used_by: [{ version: 'v1', role: 'past' }] })).toBeNull()
    const reason = deleteBlockedReason({ deletable: false, used_by: [{ version: 'v1', role: 'past' }, { version: 'v2', role: 'previous' }] })
    expect(reason).toContain('v2(되돌리기 대상)')
    expect(reason).not.toContain('v1')
  })
})

describe('selectionPreview — 만들기 전에 무엇이 들고 왜 빠지나', () => {
  const nameOf = (id: string) => ({ OK: '정상', NG: '불량' })[id] ?? id

  it('클래스별 선정 수와 뺀 이유별 수를 보인다', () => {
    const p = selectionPreview(
      {
        classes: [{ id: 'OK', count: 20 }, { id: 'NG', count: 10 }],
        selection: { ok_ratio_cap: 2, hard_negatives: 3, dropped_conflicted: 2, dropped_ok_over_cap: 5 },
      },
      nameOf,
    )
    expect(p.included).toBe('지금 만들면 — 클래스 2개 · 선정 30장(정상 20 · 불량 10)')
    expect(p.excluded).toBe('제외 7장: 감사 충돌이 풀리지 않은 라벨 2 · 정상 상한 초과(불량 쪽의 2배까지) 5')
    expect(p.hardNegatives).toContain('3장')
    expect(p.empty).toBe(false)
  })

  it('뺀 것이 없으면 제외 줄이 없고, 선정이 비면 만들 것이 없다', () => {
    const p = selectionPreview(
      { classes: [{ id: 'OK', count: 0 }], selection: { ok_ratio_cap: 3, hard_negatives: 0, dropped_conflicted: 0, dropped_ok_over_cap: 0 } },
      nameOf,
    )
    expect(p.excluded).toBeNull()
    expect(p.hardNegatives).toBeNull()
    expect(p.empty).toBe(true)
  })

  it('선정 기록이 없는 옛 서버에서는 뺀 수를 지어내지 않는다', () => {
    const p = selectionPreview({ classes: [{ id: 'NG', count: 4 }] }, nameOf)
    expect(p.excluded).toBeNull()
  })
})
