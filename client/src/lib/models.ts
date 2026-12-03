import { ApiError, promoteModel } from './api'
import { roleText } from './datasets'
import type { ModelList, ModelVersion } from './types'

export { roleText }

/**
 * 판을 서빙으로 올린다 — 승격과 되돌리기는 같은 동작이다(서빙 포인터를 옮긴다, 시안 ⑤). ML 이 판정 권한을 가진 단계에서 판이 바뀌면 서버가
 * 확인을 요구한다(409) — 그때는 오류가 아니라 `'ask'` 를 돌려 화면이 확인 상자를 열게 한다.
 */
export async function tryPromote(scenarioId: string, version: string, pin: string): Promise<'done' | 'ask'> {
  try {
    await promoteModel(scenarioId, version, pin)
    return 'done'
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) return 'ask'
    throw e
  }
}

/** 정확도 칸 — 학습기가 보고한 값. `accuracy` 가 있으면 그것, 없으면 첫 지표를 이름과 함께. 보고가 없으면 «—». */
export function accuracyText(metrics: ModelVersion['metrics']): string {
  if (!metrics) return '—'
  if (typeof metrics.accuracy === 'number') return metrics.accuracy.toFixed(2)
  const first = Object.entries(metrics)[0]
  return first ? `${first[0]} ${first[1].toFixed(2)}` : '—'
}

export interface VersionRow {
  version: ModelVersion
  role: string
}

/**
 * 목록 순서 — 서빙 · 되돌리기 대상 · 후보를 위에(대량이어도 접히지 않게, 시안 ⑧), 지난 판은 그 아래. 각 묶음 안에서는 새 판이 위.
 * 자격은 서버가 준 `roles` — 없으면(옛 서버) 포인터로 서빙 · 되돌리기 대상만 가리고 나머지는 지난 판으로 둔다(후보를 지어내지 않는다).
 */
export function versionRows(list: ModelList): VersionRow[] {
  const roleOf = (v: string) =>
    list.roles?.[v] ?? (v === list.active_version ? 'serving' : v === list.previous_version ? 'previous' : 'past')
  const rows = list.versions.map((version) => ({ version, role: roleOf(version.version) }))
  const number = (v: string) => Number.parseInt(v.replace(/^v/, ''), 10) || 0
  const pinned = (r: VersionRow) => (r.role === 'past' ? 1 : 0)
  return rows.sort((a, b) => pinned(a) - pinned(b) || number(b.version.version) - number(a.version.version))
}

/** 행의 동작 — 서빙 판은 없음, 후보는 «서빙으로 승격», 지난 판 · 되돌리기 대상은 «이 판으로 되돌리기»(같은 동작). */
export function actionText(role: string): string | null {
  if (role === 'serving') return null
  return role === 'candidate' ? '서빙으로 승격' : '이 판으로 되돌리기'
}
