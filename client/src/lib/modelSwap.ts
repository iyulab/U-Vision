import type { ModelSwapEvent, ModelSwapStatus } from './types'

/** 이긴 판으로 엔진이 바꾸지 않는 까닭 — 바꿀 것이면(까닭 없음) `null`. */
export function whyNotText(why: string | undefined, version: string): string | null {
  switch (why) {
    case undefined:
      return null
    case 'authority':
      return '전용 모델이 판정 권한을 가진 단계라 바꾸는 것은 관리자가 정합니다.'
    case 'held':
      return '교체를 멈춰 두어 바꾸지 않습니다.'
    case 'won_while_held':
      return '교체를 멈춘 동안 이긴 판이라 스스로 바꾸지 않습니다. 쓰려면 관리자가 승격합니다.'
    case 'served_before':
      return `${version} 는 쓰다가 물러난 판이라 스스로 다시 쓰지 않습니다.`
    case 'unknown_training_data':
      return '무엇으로 학습했는지 기록이 없어 스스로 바꾸지 않습니다. 쓰려면 관리자가 승격합니다.'
    case 'newer_choice':
      return '겨룬 뒤에 관리자가 쓰는 판을 골라 그대로 둡니다.'
    default:
      return '쓰는 모델은 그대로이고, 바꾸려면 관리자가 승격합니다.'
  }
}

/** 지금 한 문장 — 엔진이 바꾸지 않는 설치(`off`)인데 한 일도 없으면 `null`. */
export function swapText(s: ModelSwapStatus): { tone: 'calm' | 'go' | 'warn'; text: string } | null {
  const { watch, winner } = s
  const watching = watch && !watch.outcome ? watch : null
  switch (s.mode) {
    case 'off':
      return s.events.length ? { tone: 'calm', text: '스스로 바꾸기가 꺼져 있습니다 — 쓰는 판은 관리자가 승격합니다.' } : null
    case 'person':
      return { tone: 'calm', text: '전용 모델이 판정 권한을 가진 단계입니다 — 바꾸기도 되돌리기도 관리자가 합니다.' }
    case 'held':
      return s.hold?.auto
        ? { tone: 'warn', text: '바꾼 판을 잇달아 되돌려 교체를 멈췄습니다. 배우고 겨루는 일은 계속하지만, 이긴 판이 나와도 바꾸지 않습니다.' }
        : { tone: 'warn', text: '관리자가 교체를 멈췄습니다. 배우고 겨루는 일은 계속하고, 나빠지면 되돌리는 일도 계속합니다.' }
  }
  if (winner && !winner.why_not) return { tone: 'go', text: `${winner.version} 가 겨루기를 이겼습니다 — 다음 점검에서 스스로 바꿉니다.` }
  if (watching)
    return {
      tone: 'go',
      text: `${watching.version} 로 바꾸고 지켜보는 중입니다 — 바꾼 뒤 답한 시험지 ${watching.photos} / ${watching.photos_target}장. 앞 판 ${watching.previous} 보다 나빠진 것이 분명하면 되돌립니다.`,
    }
  if (watch?.outcome === 'rolled_back') return { tone: 'warn', text: `${watch.version} 가 더 많이 틀려 ${watch.previous} 로 되돌렸습니다. ${watch.version} 는 스스로 다시 쓰지 않습니다.` }
  return { tone: 'calm', text: '겨루기를 이긴 판이 나오면 스스로 바꾸고, 바꾼 뒤 나빠지면 되돌립니다. 전용 모델은 의견만 내는 단계라 바뀌어도 OK/NG 는 그대로입니다.' }
}

const wrong = (e: ModelSwapEvent) =>
  e.photos === undefined ? '' : ` — 같은 시험지 ${e.photos}장에서 ${e.version} ${e.version_wrong}장, ${e.other} ${e.other_wrong}장 틀림`

/** 한 일 한 줄. */
export function eventText(e: ModelSwapEvent): string {
  switch (e.kind) {
    case 'swapped':
      return `${e.version} 로 교체${wrong(e)}`
    case 'kept':
      return `${e.version} 를 계속 쓰기로 함${wrong(e)}`
    case 'rolled_back':
      return `${e.version} 로 되돌림${wrong(e)}`
    case 'held':
      return e.auto ? '되돌림이 잇따라 교체를 멈춤' : `교체를 멈춤 — ${e.note}`
    case 'reopened':
      return `교체를 다시 엶 — ${e.note}`
    default:
      return e.kind
  }
}

/** 누가 했는가. */
export const eventBy = (e: ModelSwapEvent): string => (e.auto ? '엔진' : e.by || '관리자')
