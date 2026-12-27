import { josa } from './modelsNow'
import type { ModelAutomationRules, ModelHistoryEvent } from './types'

export type HistoryGroup = '학습' | '겨루기' | '교체' | '되돌림' | '멈춤'

/** 거르기의 종류 — 모르는 사건(서버가 더 지은 것)은 «전부» 에서만 보인다. */
export function groupOf(kind: string): HistoryGroup | null {
  if (kind.startsWith('train_')) return '학습'
  if (kind.startsWith('duel_')) return '겨루기'
  if (kind === 'swapped' || kind === 'kept' || kind === 'promoted') return '교체'
  if (kind === 'rolled_back') return '되돌림'
  return kind === 'held' || kind === 'reopened' ? '멈춤' : null
}

const numbers = (e: ModelHistoryEvent) =>
  e.photos === undefined ? '' : ` — 같은 시험지 ${e.photos.toLocaleString()}장에서 ${e.version} ${e.version_wrong}장, ${e.other} ${e.other_wrong}장 틀림`

/** 한 일 한 줄. `photosOf` 는 데이터셋 id → 장수(지웠으면 undefined). */
export function historyText(e: ModelHistoryEvent, photosOf: (exportId: string) => number | undefined, nameOf: (id: string) => string = (id) => id): string {
  const v = e.version ?? ''
  switch (e.kind) {
    case 'train_started':
      return e.start
        ? e.start.why === 'first_build'
          ? `첫 모델 학습 시작 — 두 클래스 이상이 ${e.start.threshold}장을 채움`
          : e.start.why === 'new_class'
            ? `학습 시작 — 새로 배울 클래스(${(e.start.classes ?? []).map(nameOf).join(' · ')})가 ${e.start.threshold}장을 채움`
            : `학습 시작 — 새 라벨 ${e.start.new_labels}장이 기준(${e.start.threshold}장)에 닿음`
        : '학습 시작'
    case 'train_finished': {
      const photos = e.export_id ? photosOf(e.export_id) : undefined
      const facts = [photos !== undefined && `라벨 ${photos}장`, e.minutes !== undefined && (e.minutes < 1 ? '1분 안쪽' : `${e.minutes}분`)].filter(Boolean)
      return `${v ? `${v} ` : ''}학습 끝${facts.length ? ` — ${facts.join(', ')}` : ''}`
    }
    case 'train_failed':
      return `${e.auto ? '학습 실패' : '학습을 멈춘 것으로 처리함'}${e.note ? ` — ${e.note}` : ''}`
    case 'train_cancelled':
      return '학습을 취소함'
    case 'train_not_started':
      return `학습을 시작하지 못함${e.note ? ` — ${e.note}` : ''}`
    case 'duel_passed':
      return `${v} 겨루기 통과${numbers(e)}`
    case 'duel_lost':
      return `${josa(v, '은', '는')} 교체하지 않음${numbers(e)}`
    case 'swapped':
      return `${josa(v, '으로', '로')} 교체${numbers(e)}`
    case 'kept':
      return `${josa(v, '을', '를')} 계속 쓰기로 함${numbers(e)}`
    case 'rolled_back':
      return `${josa(v, '으로', '로')} 되돌림${numbers(e)}`
    case 'promoted':
      return `${josa(v, '을', '를')} 쓰기로 고름${e.other ? ` — 앞 모델 ${e.other}` : ''}`
    case 'held':
      return e.auto ? '되돌림이 잇따라 교체를 멈춤' : `교체를 멈춤 — ${e.note}`
    case 'reopened':
      return `교체를 다시 엶 — ${e.note}`
    default:
      return e.kind
  }
}

/** 누가 했는가. */
export const whoOf = (e: ModelHistoryEvent): string => (e.auto ? '엔진' : e.by || '관리자')

export interface RuleRow {
  name: string
  value: string
  /** 바꾸는 곳 — 시나리오가 정하는 값이거나 설치 설정의 이름. */
  where: string
}

/** 스스로 움직이는 규칙의 지금 값 — 읽기 전용이다. */
export function ruleRows(r: ModelAutomationRules): RuleRow[] {
  const setting = (name: string) => `설치 설정 ${name}`
  return [
    { name: '클래스를 가르치는 데 필요한 라벨', value: `${r.min_per_class}장`, where: '시나리오' },
    { name: '새 라벨이 이만큼 모이면 배운다', value: `${r.rebuild_min_new_labels}장`, where: '시나리오' },
    { name: '스스로 배우기', value: r.auto_retrain ? '켜짐' : '꺼짐', where: setting('AutoRetrain') },
    { name: '학습 사이 최소 간격', value: `${r.min_interval_hours}시간`, where: setting('AutoRetrainMinIntervalHours') },
    { name: '점검하는 주기', value: `${r.check_minutes}분`, where: setting('AutoRetrainCheckMinutes') },
    { name: '겨루기에 필요한 시험지', value: `${r.duel_min_photos}장`, where: setting('DuelMinPhotos') },
    { name: '새 모델의 오답률이 높아도 되는 한도', value: `${Number((r.duel_margin * 100).toFixed(2))}%p`, where: setting('DuelMargin') },
    { name: '이긴 모델로 스스로 바꾸기', value: r.auto_swap ? '켜짐' : '꺼짐', where: setting('AutoSwap') },
    { name: '바꾼 뒤 앞 모델과 견주는 시험지', value: `${r.watch_photos}장까지`, where: '필요한 시험지의 4배' },
    {
      name: '교체를 멈추는 잇단 되돌림',
      value: r.hold_after_rollbacks > 0 ? `${r.hold_window_days}일 안 ${r.hold_after_rollbacks}번` : '멈추지 않음',
      where: setting('AutoSwapHoldAfterRollbacks'),
    },
  ]
}
