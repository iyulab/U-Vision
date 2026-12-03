import type { DatasetSummary, TrainingReadiness } from './types'

/**
 * 데이터셋 칸의 문구(시안 `flywheel-console.html` ③, 원장 D-153 ⒞) — 서빙 · 되돌리기 대상 · 후보 판의 학습 근거는 지울 수 없다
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
export function usedByText(d: Pick<DatasetSummary, 'used_by'>): string {
  if (d.used_by.length === 0) return '쓰이지 않음'
  return d.used_by.map((u) => `${u.version} (${roleText(u.role)})`).join(' · ')
}

/** 지울 수 없을 때의 이유 — 지울 수 있으면 null. */
export function deleteBlockedReason(d: Pick<DatasetSummary, 'used_by' | 'deletable'>): string | null {
  if (d.deletable) return null
  const keeping = d.used_by.filter((u) => u.role !== 'past').map((u) => `${u.version}(${roleText(u.role)})`)
  return `${keeping.join(' · ')} 의 학습 근거라 지울 수 없습니다 — 그 판이 무엇으로 배웠는지 되돌아가 재현할 수 있어야 합니다.`
}

export interface SelectionPreview {
  /** «지금 만들면 — 클래스 2개 · 선정 30장(OK 20 · NG 10)» */
  included: string
  /** «제외 7장: 감사 충돌 2 · 정상 상한 초과 5» — 뺀 것이 없으면 null. */
  excluded: string | null
  /** 검토 건(판정원이 엇갈렸거나 검토가 필요했던 건)을 상한 없이 넣었다는 한 줄 — 없으면 null. */
  hardNegatives: string | null
  /** 선정이 비었으면 true — 만들 것이 없다. */
  empty: boolean
}

/**
 * 만들기 전 미리보기 — 학습 준비의 `classes`(선정 뒤 클래스별 수)와 `selection`(다음 export 가 남길 선정 기록, 같은 값)으로.
 * `selection` 이 없으면(옛 서버) 뺀 수는 말하지 않는다.
 */
export function selectionPreview(r: Pick<TrainingReadiness, 'classes' | 'selection'>, nameOf: (id: string) => string): SelectionPreview {
  const total = r.classes.reduce((sum, c) => sum + c.count, 0)
  const parts = r.classes.map((c) => `${nameOf(c.id)} ${c.count}`).join(' · ')
  const included = `지금 만들면 — 클래스 ${r.classes.length}개 · 선정 ${total}장${parts ? `(${parts})` : ''}`
  const s = r.selection
  let excluded: string | null = null
  let hardNegatives: string | null = null
  if (s) {
    const reasons: [string, number][] = [
      ['감사 충돌이 풀리지 않은 라벨', s.dropped_conflicted],
      [`정상 상한 초과(불량 쪽의 ${s.ok_ratio_cap}배까지)`, s.dropped_ok_over_cap],
      ['선언에서 지운 클래스의 라벨', s.dropped_undeclared ?? 0],
    ]
    const shown = reasons.filter(([, n]) => n > 0)
    const dropped = shown.reduce((sum, [, n]) => sum + n, 0)
    if (dropped > 0) excluded = `제외 ${dropped}장: ${shown.map(([what, n]) => `${what} ${n}`).join(' · ')}`
    if (s.hard_negatives > 0) hardNegatives = `판정원이 엇갈렸거나 검토가 필요했던 ${s.hard_negatives}장은 상한 없이 넣습니다.`
  }
  return { included, excluded, hardNegatives, empty: total === 0 }
}
