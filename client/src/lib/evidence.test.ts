import { describe, expect, it } from 'vitest'

import type { DecisionEvidence } from './types'
import { abstainText, outcomeText, kindText, evidenceSummary, notableAnnotations, operativeRows, stepName, tierText, agreementText, opinionText, votesText } from './evidence'

const BASE: DecisionEvidence = {
  image_id: 'img_1',
  scenario_id: 'demo',
  date: '2026-11-04',
  class: 'OK',
  confidence: 0.93,
  ledger_recorded: true,
}

describe('outcomeText', () => {
  it('단 결과를 사람이 읽는 말로 — 모르는 값은 그대로', () => {
    expect(outcomeText('settled')).toBe('확정')
    expect(outcomeText('shadowed')).toBe('답했으나 확정 권한 없음')
    expect(outcomeText('escalated')).toBe('놓치면 안 되는 값이라 위로')
    expect(outcomeText('abstained')).toBe('기권')
    expect(outcomeText('future-outcome')).toBe('future-outcome')
  })
})

describe('kindText', () => {
  it('판정자 종류', () => {
    expect(kindText('vlm')).toBe('VLM')
    expect(kindText('ml')).toBe('전용 모델')
    expect(kindText('system1')).toBe('기억·대조')
    expect(kindText('human')).toBe('사람')
    expect(kindText('x')).toBe('x')
  })
})

describe('evidenceSummary', () => {
  it('장부가 있으면 확정한 단을 한 줄로', () => {
    expect(
      evidenceSummary({ ...BASE, settled_by: { tier: 'vlm', kind: 'vlm' } }),
    ).toBe('VLM의 답으로 확정')
  })

  it('경로가 여러 단이면 아래 단이 어떻게 됐는지 덧붙인다', () => {
    expect(
      evidenceSummary({
        ...BASE,
        settled_by: { tier: 'vlm', kind: 'vlm' },
        path: [
          { tier: 'ml', kind: 'ml', outcome: 'shadowed' },
          { tier: 'vlm', kind: 'vlm', outcome: 'settled' },
        ],
      }),
    ).toBe('VLM의 답으로 확정 · 다른 1단은 답했으나 확정 권한 없음')
  })

  it('실제로 확정한 단이 아닌 단의 라우터 «확정» 은 «답함» 으로 — 전용 모델이 주판정일 때', () => {
    expect(
      evidenceSummary({
        ...BASE,
        settled_by: { tier: 'ml', kind: 'ml' },
        path: [
          { tier: 'ml', kind: 'ml', outcome: 'shadowed' },
          { tier: 'vlm', kind: 'vlm', outcome: 'settled' },
        ],
      }),
    ).toBe('전용 모델의 답으로 확정 · 다른 1단은 답함')
  })

  it('장부가 없으면 지어내지 않고 그렇게 말한다', () => {
    expect(evidenceSummary({ ...BASE, ledger_recorded: false })).toBe(
      '결정 장부에 이 판정의 기록이 없어 경로를 알 수 없습니다',
    )
  })
})

describe('notableAnnotations', () => {
  it('operative:* 는 «실제로 쓴 결정» 으로 먼저, 나머지는 이름순', () => {
    const rows = notableAnnotations({
      'memory:distance': '0.12',
      'operative:source': 'vlm',
      'count:total': '4',
      'operative:stage': 'advisory',
    })
    expect(rows.map((r) => r.key)).toEqual([
      'operative:source',
      'operative:stage',
      'count:total',
      'memory:distance',
    ])
  })

  it('없으면 빈 목록', () => {
    expect(notableAnnotations(undefined)).toEqual([])
  })
})

describe('operativeRows', () => {
  it('실제로 쓴 결정을 말로 — 어휘에 없는 값은 그대로', () => {
    expect(
      operativeRows({ 'operative:verdict': 'NG', 'operative:source': 'ml', 'operative:stage': 'ml_primary', 'operative:posture': 'review_block', 'operative:class': 'scratch', 'ml:label': 'ng' }),
    ).toEqual([
      { label: '답을 쓴 판정원', value: '전용 모델' },
      { label: '쓴 답', value: 'NG' },
      { label: '불량 유형', value: 'scratch' },
      { label: '그때의 권한 단계', value: 'ML 주판정' },
      { label: '라인에 한 일', value: '멈추고 사람 확인을 기다림' },
    ])
    expect(operativeRows({ 'operative:stage': 'later', 'operative:posture': 'later' }).map((r) => r.value)).toEqual(['later', 'later'])
  })

  it('답이 없던 판정 — 기권과 실패를 가른다', () => {
    expect(operativeRows({ 'operative:verdict': 'none', 'operative:abstained': 'true' })[0].value).toBe('없음(기권)')
    expect(operativeRows({ 'operative:verdict': 'none' })[0].value).toBe('없음')
    expect(operativeRows(undefined)).toEqual([])
  })
})

describe('stepName', () => {
  it('아는 단은 이름만, 모르는 단은 서버 이름을 함께', () => {
    expect(stepName({ tier: 'memory', kind: 'system1' })).toBe('기억')
    expect(stepName({ tier: 'match', kind: 'system1' })).toBe('품번 대조')
    expect(stepName({ tier: 'x', kind: 'ml' })).toBe('전용 모델(x)')
  })
})

describe('tierText', () => {
  it('재판정으로 물을 수 있는 판정원 이름', () => {
    expect(tierText('vlm')).toBe('VLM 다시')
    expect(tierText('oracle')).toBe('더 센 판정자(오라클)')
    expect(tierText('ml')).toBe('전용 모델')
    expect(tierText('memory')).toBe('기억')
    expect(tierText('x')).toBe('x')
  })
})

describe('agreementText', () => {
  const base = { answered: 2, differing_tiers: [] as string[], votes: { OK: 3 } }
  it('만장일치', () => {
    expect(agreementText({ ...base, agreement: 'unanimous' })).toBe('답한 2곳 모두 원 판정과 같습니다')
  })
  it('갈림은 다른 판정원을 이름으로', () => {
    expect(
      agreementText({ agreement: 'split', answered: 2, differing_tiers: ['oracle', 'ml'], votes: { OK: 1, NG: 2 } }),
    ).toBe('더 센 판정자(오라클) · 전용 모델 이(가) 원 판정과 다릅니다')
  })
  it('아무도 답하지 못함', () => {
    expect(agreementText({ agreement: 'none_answered', answered: 0, differing_tiers: [], votes: { OK: 1 } })).toBe(
      '답한 판정원이 없습니다',
    )
  })
})

describe('abstainText', () => {
  it('아는 사유는 쉬운 말로, 실패는 원문을 따로, 모르는 사유는 그대로', () => {
    expect(abstainText('neighbors disagree')).toEqual({ text: '비슷한 사례들의 답이 갈림' })
    const raw = 'ml failed: MLoop /predict failed (404): {"title": "Model Not Found"}'
    expect(abstainText(raw)).toEqual({ text: '전용 모델 서버가 답하지 못함', raw })
    expect(abstainText('something new')).toEqual({ text: 'something new' })
  })
})

describe('opinionText', () => {
  it('답은 클래스와 신뢰도, 기권은 사유', () => {
    expect(opinionText({ tier: 'vlm', kind: 'vlm', status: 'answered', class: 'NG', confidence: 0.912 })).toBe('NG (91%)')
    expect(opinionText({ tier: 'ml', kind: 'ml', status: 'abstained', reason: 'ml disabled' })).toBe('기권 — 전용 모델이 꺼져 있음')
  })
})

describe('votesText', () => {
  it('클래스별 표를 이름순으로', () => {
    expect(votesText({ OK: 1, NG: 2 })).toBe('NG 2 · OK 1')
  })
})
