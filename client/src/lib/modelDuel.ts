import { sameClass } from './labels'
import type { DuelItem, DuelRule, ModelDuel, ModelDuelStatus } from './types'

/** 시험지 한 장의 갈래 — 새 판만 맞힘 · 쓰던 판만 맞힘 · 둘 다 틀림 · 둘 다 맞힘. */
export type DuelSide = 'candidate' | 'champion' | 'none' | 'both'

/** 화면에 놓는 순서 — 갈린 사진을 먼저, 둘 다 맞힌 것을 끝에. */
export const DUEL_SIDES: readonly DuelSide[] = ['candidate', 'champion', 'none', 'both']

export function sideOf(item: DuelItem): DuelSide {
  const candidate = sameClass(item.candidate, item.truth)
  const champion = sameClass(item.champion, item.truth)
  return candidate ? (champion ? 'both' : 'candidate') : champion ? 'champion' : 'none'
}

/** 사진을 네 갈래로 — 합은 늘 시험지 장수다. */
export function bySide(items: readonly DuelItem[]): Record<DuelSide, DuelItem[]> {
  const sides: Record<DuelSide, DuelItem[]> = { candidate: [], champion: [], none: [], both: [] }
  for (const item of items) sides[sideOf(item)].push(item)
  return sides
}

/** 비율을 %p 로 — 소수 한 자리, 끝의 0 은 뗀다. */
function points(ratio: number): string {
  return `${Number((ratio * 100).toFixed(1))}%p`
}

/** 규칙 하나를 «값과 허용» 이 함께 읽히는 문장으로 — 통과 · 탈락이 같은 모양이다. */
export function ruleText(rule: DuelRule, duel: Pick<ModelDuel, 'candidate' | 'champion'>, nameOf: (id: string) => string): string {
  switch (rule.rule) {
    case 'photos':
      return `시험지 ${rule.value.toLocaleString()}장 — 필요한 장수 ${rule.limit.toLocaleString()}장`
    case 'error_margin':
      return rule.value > 0
        ? `오답률: ${duel.candidate} 쪽이 ${duel.champion} 보다 높더라도 많아야 ${points(rule.value)} — 허용 ${points(rule.limit)}`
        : `오답률: ${duel.candidate} 쪽이 ${duel.champion} 보다 높지 않은 것이 분명함 — 허용 ${points(rule.limit)}`
    case 'must_catch':
      return rule.photos
        ? `놓치면 안 되는 «${nameOf(rule.class ?? '')}» ${rule.photos}장 중 ${duel.candidate} ${rule.value}장, ${duel.champion} ${rule.limit}장 잡음`
        : `놓치면 안 되는 «${nameOf(rule.class ?? '')}» 사진이 시험지에 없음`
    case 'worse':
      return `${duel.candidate} 만 틀린 사진 ${rule.value}장, ${duel.champion} 만 틀린 사진 ${rule.limit}장${rule.passed ? '' : ' — 우연으로 보기 어렵습니다'}`
    case 'worse_miss':
      return `놓치면 안 되는 «${nameOf(rule.class ?? '')}» ${rule.photos ?? 0}장: ${duel.candidate} 만 놓침 ${rule.value}장, ${duel.champion} 만 놓침 ${rule.limit}장${rule.passed ? '' : ' — 우연으로 보기 어렵습니다'}`
    default:
      return rule.rule
  }
}

/** 결과가 아직 없을 때 지금 무엇을 기다리는지 한 줄 — 겨루지 않는 설치(`off`)와 끝난 겨루기(`decided`)는 `null`. */
export function duelWaitText(s: ModelDuelStatus, nameOf: (id: string) => string): string | null {
  switch (s.state) {
    case 'simulated':
      return '모의 학습기 · 모의 판정원의 판은 겨루지 않습니다 — 사진을 실제로 읽지 않습니다.'
    case 'no_champion':
      return '쓰는 판이 아직 없어 겨룰 상대가 없습니다. 첫 판을 승격하면 다음 판부터 겨룹니다.'
    case 'no_candidate':
      return `쓰는 판 ${s.champion} 보다 새 판이 없습니다. 새 판이 올라오면 스스로 겨룹니다.`
    case 'waiting': {
      const short = Math.max(0, s.photos_needed - (s.photos ?? 0))
      const missing = s.missing_classes?.map((id) => `«${nameOf(id)}»`).join(' · ')
      return [
        `${s.candidate} 는 버리지 않고 기다립니다.`,
        `시험지 ${s.photos ?? 0} / ${s.photos_needed}장${short > 0 ? ` — ${short}장 모자랍니다` : ''}.`,
        missing ? `놓치면 안 되는 ${missing} 사진이 시험지에 한 장도 없습니다.` : '',
        '문제 큐에서 시험 문제를 풀면 채워집니다.',
      ]
        .filter(Boolean)
        .join(' ')
    }
    case 'ready':
      return `${s.candidate} 와 ${s.champion} 를 시험지 ${s.photos ?? 0}장으로 겨룹니다 — 다음 점검에서 시작합니다.`
    case 'failed':
      return `${s.candidate} 와 ${s.champion} 를 겨루지 못했습니다${s.last_attempt ? ` — ${s.last_attempt.detail}` : ''}. 다음 점검에서 다시 합니다.`
    default:
      return null
  }
}
