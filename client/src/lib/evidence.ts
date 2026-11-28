import type { DecisionEvidence, RejudgeOpinion, RejudgeSynthesis } from './types'

/** 경로 단의 결과(서버 어휘, 결과 v2 와 같다)를 사람이 읽는 말로 — 모르는 값은 그대로 보여 준다. */
export function outcomeText(outcome: string): string {
  switch (outcome) {
    case 'settled':
      return '확정'
    case 'shadowed':
      return '답했으나 확정 권한 없음'
    case 'escalated':
      return '놓치면 안 되는 값이라 위로'
    case 'abstained':
      return '기권'
    default:
      return outcome
  }
}

/** 판정자 종류(서버 어휘)를 사람이 읽는 말로. */
export function kindText(kind: string): string {
  switch (kind) {
    case 'vlm':
      return 'VLM'
    case 'ml':
      return '전용 ML'
    case 'system1':
      return 'system 1(기억·대조)'
    case 'human':
      return '사람'
    default:
      return kind
  }
}

/**
 * 근거 한 줄 요약 — 누가 확정했고 아래 단은 어떻게 됐는가. 장부가 없으면 경로를 지어내지 않고 그렇게 말한다(정직성).
 */
export function evidenceSummary(e: DecisionEvidence): string {
  // 기권(원장 D-128) — 확정한 단이 없는 것은 장부가 없어서가 아니다.
  if (e.abstained) return '판정원이 기권했습니다(«모름») — 아무도 확정하지 않았고 사람 확인을 기다립니다'
  if (!e.ledger_recorded || e.settled_by === undefined)
    return '결정 장부에 이 판정의 기록이 없어 경로를 알 수 없습니다'
  const head = `${kindText(e.settled_by.kind)}(${e.settled_by.tier} 단)이 확정`
  const others = (e.path ?? []).filter((s) => s.tier !== e.settled_by!.tier)
  if (others.length === 0) return head
  // 경로는 관찰 전용 라우터의 것이다 — 실제로 확정한 단(settled_by)이 아닌 단의 «settled» 는 «답했다» 는 뜻일 뿐이다
  // (예: 전용 모델이 주판정일 때 라우터는 꼭대기의 VLM 을 확정으로 적는다).
  const outcomes = [...new Set(others.map((s) => (s.outcome === 'settled' ? '답함' : outcomeText(s.outcome))))].join(' · ')
  return `${head} · 다른 ${others.length}단은 ${outcomes}`
}

/** 장부 annotation 을 표시 순서로 — 실제로 쓴 결정(`operative:*`)이 먼저, 나머지는 이름순. */
export function notableAnnotations(
  annotations: Readonly<Record<string, string>> | undefined,
): { key: string; value: string }[] {
  if (annotations === undefined) return []
  return Object.entries(annotations)
    .map(([key, value]) => ({ key, value }))
    .sort((a, b) => {
      const ao = a.key.startsWith('operative:') ? 0 : 1
      const bo = b.key.startsWith('operative:') ? 0 : 1
      return ao - bo || a.key.localeCompare(b.key, 'en')
    })
}

/** 재판정으로 물을 수 있는 판정원의 이름. */
export function tierText(tier: string): string {
  switch (tier) {
    case 'vlm':
      return 'VLM 다시'
    case 'oracle':
      return '더 센 판정자(오라클)'
    case 'ml':
      return '전용 ML'
    case 'memory':
      return '기억(system 1)'
    default:
      return tier
  }
}

/** 재판정의 결정적 요약(서버가 코드로 준 것)을 한 줄 문장으로 — 문장은 보는 쪽이 정한다. */
export function agreementText(s: RejudgeSynthesis, originalAbstained = false): string {
  // 원 판정원이 기권한 기록은 견줄 원 판정이 없다 — 답한 판정원끼리 같은지만 말한다.
  if (originalAbstained && s.agreement === 'unanimous') return `답한 ${s.answered}곳이 같은 답입니다(원 판정은 기권)`
  if (originalAbstained && s.agreement === 'split') return '답한 판정원끼리 답이 다릅니다(원 판정은 기권)'
  switch (s.agreement) {
    case 'unanimous':
      return `답한 ${s.answered}곳 모두 원 판정과 같습니다`
    case 'split':
      return `${s.differing_tiers.map(tierText).join(' · ')} 이(가) 원 판정과 다릅니다`
    case 'none_answered':
      return '답한 판정원이 없습니다'
    default:
      return s.agreement
  }
}

/** 판정원 하나의 소견 — 답은 «클래스 (신뢰도)», 기권은 사유. */
export function opinionText(o: RejudgeOpinion): string {
  if (o.status !== 'answered') return `기권 — ${o.reason ?? '사유 없음'}`
  const pct = o.confidence === undefined ? '' : ` (${(o.confidence * 100).toFixed(0)}%)`
  return `${o.class ?? '?'}${pct}`
}

/** 클래스별 표 수를 «NG 2 · OK 1» 로 — 이름순. */
export function votesText(votes: Readonly<Record<string, number>>): string {
  return Object.entries(votes)
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([cls, n]) => `${cls} ${n}`)
    .join(' · ')
}
