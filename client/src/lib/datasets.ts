import { formatBytes } from './dataVolume'
import type { DatasetSummary, TrainingReadiness } from './types'

/**
 * 데이터셋 칸의 문구(시안 `flywheel-console.html` ③) — 서빙 · 되돌리기 대상 · 후보 판의 학습 근거는 지울 수 없다
 * (그 판이 무엇으로 배웠는지 되돌아가 재현할 수 있어야 한다). 지울 수 있는지는 서버가 정하고(`deletable`), 여기서는 이유를 말로 바꾼다.
 */
const ROLE_TEXT: Record<string, string> = {
  serving: '서빙',
  previous: '되돌리기 대상',
  candidate: '후보',
  past: '지난 판',
}

export function roleText(role: string): string {
  return ROLE_TEXT[role] ?? role
}

/** «쓰인 모델» 칸 — «v3 (서빙) · v4 (후보)», 없으면 «쓰이지 않음». */
export function usedByText(d: Pick<DatasetSummary, 'used_by' | 'training'>): string {
  if (d.training) return ['지금 배우는 중', ...d.used_by.map((u) => `${u.version} (${roleText(u.role)})`)].join(' · ')
  if (d.used_by.length === 0) return '쓰이지 않음'
  return d.used_by.map((u) => `${u.version} (${roleText(u.role)})`).join(' · ')
}

/** 지울 수 없을 때의 이유 — 지울 수 있으면 null. */
export function deleteBlockedReason(d: Pick<DatasetSummary, 'used_by' | 'deletable' | 'training'>): string | null {
  if (d.deletable) return null
  if (d.training) return '이 데이터셋으로 배우는 중이라 지울 수 없습니다 — 학습이 끝나거나 취소된 뒤에 지웁니다.'
  const keeping = d.used_by.filter((u) => u.role !== 'past').map((u) => `${u.version}(${roleText(u.role)})`)
  return `${keeping.join(' · ')} 의 학습 근거라 지울 수 없습니다 — 그 판이 무엇으로 배웠는지 되돌아가 재현할 수 있어야 합니다.`
}

/**
 * 일괄 지우기의 대상 — 어느 판도 학습 근거로 가리키지 않는 것만(시안 ⑧ «쓰이지 않는 것만»). 지난 판의 근거는 서버가 지우게 두더라도
 * 한꺼번에 지우지 않는다: 한 건씩 보고 지우라는 뜻이다.
 */
export function unusedDatasets(ds: DatasetSummary[]): DatasetSummary[] {
  return ds.filter((d) => d.deletable && d.used_by.length === 0)
}

/** 일괄 지우기 확인 문장 — 개수와 용량 합계(크기를 모르는 것이 섞이면 «이상»). */
export function bulkDeleteText(ds: Pick<DatasetSummary, 'size_bytes'>[]): string {
  const known = ds.filter((d) => d.size_bytes !== undefined)
  const bytes = known.reduce((sum, d) => sum + (d.size_bytes ?? 0), 0)
  const size = known.length === 0 ? '' : `(합계 ${formatBytes(bytes)}${known.length < ds.length ? ' 이상' : ''})`
  return `쓰이지 않는 데이터셋 ${ds.length}개${size}를 지울까요? 학습 입력의 사본만 지워지고 판정 기록 · 라벨은 그대로입니다.`
}

export interface SelectionPreview {
  /** «지금 만들면 — 클래스 2개 · 선정 30장(OK 20 · NG 10)» */
  included: string
  /** «제외 7장: 감사 충돌 2 · 정상 상한 초과 5» — 뺀 것이 없으면 null. */
  excluded: string | null
  /** 표본이 기준에 못 미쳐 이번에 가르치지 않는 클래스 — 없으면 null. */
  waiting: string | null
  /** 검토 건(판정원이 엇갈렸거나 검토가 필요했던 건)을 상한 없이 넣었다는 한 줄 — 없으면 null. */
  hardNegatives: string | null
  /** 선정이 비었으면 true — 만들 것이 없다. */
  empty: boolean
}

/**
 * 만들기 전 미리보기 — 학습 준비의 `classes`(선정 뒤 클래스별 수)와 `selection`(다음 export 가 남길 선정 기록, 같은 값)으로.
 * `selection` 이 없으면(옛 서버) 뺀 수는 말하지 않는다.
 */
export function selectionPreview(r: Pick<TrainingReadiness, 'classes' | 'selection' | 'min_per_class'>, nameOf: (id: string) => string): SelectionPreview {
  // 기준에 못 미친 클래스는 이번에 가르치지 않는다 — 센 수에는 있지만 만들어질 데이터셋에는 없다.
  const untaught = r.selection?.untaught ?? []
  const taught = r.classes.filter((c) => !untaught.some((u) => u.id === c.id))
  const total = taught.reduce((sum, c) => sum + c.count, 0)
  const parts = taught.map((c) => `${nameOf(c.id)} ${c.count}`).join(' · ')
  const included = `지금 만들면 — 클래스 ${taught.length}개 · 선정 ${total}장${parts ? `(${parts})` : ''}`
  const s = r.selection
  let excluded: string | null = null
  let hardNegatives: string | null = null
  const waiting = untaught.length
    ? `이번에 가르치지 않는 클래스: ${untaught.map((c) => `${nameOf(c.id)} ${c.count}/${r.min_per_class}장`).join(' · ')} — 다 모일 때까지 그 사진은 VLM 이 맡습니다.`
    : null
  if (s) {
    const reasons: [string, number][] = [
      ['감사 충돌이 풀리지 않은 라벨', s.dropped_conflicted],
      [`정상 상한 초과(불량 쪽의 ${s.ok_ratio_cap}배까지)`, s.dropped_ok_over_cap],
      ['선언에서 지운 클래스의 라벨', s.dropped_undeclared ?? 0],
      ['모델을 겨룰 시험지로 뗀 라벨', s.held_for_exam ?? 0],
    ]
    const shown = reasons.filter(([, n]) => n > 0)
    const dropped = shown.reduce((sum, [, n]) => sum + n, 0)
    if (dropped > 0) excluded = `제외 ${dropped}장: ${shown.map(([what, n]) => `${what} ${n}`).join(' · ')}`
    if (s.dropped_conflicted > 0) excluded += ' — 감사 충돌은 «결과 조회» 의 «라벨 갈림» 에서 맞는 답을 누르면 풀립니다'
    if (s.hard_negatives > 0) hardNegatives = `판정원이 엇갈렸거나 검토가 필요했던 ${s.hard_negatives}장은 상한 없이 넣습니다.`
  }
  return { included, excluded, waiting, hardNegatives, empty: total === 0 }
}
