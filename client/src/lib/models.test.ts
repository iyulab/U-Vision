import { describe, expect, it, vi } from 'vitest'

const promoteModel = vi.fn()
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  promoteModel: (...a: unknown[]) => promoteModel(...a),
}))

import { ApiError } from './api'
import { accuracyText, actionText, tryPromote, versionRows } from './models'
import type { ModelList, ModelVersion } from './types'

const v = (version: string, extra: Partial<ModelVersion> = {}): ModelVersion => ({
  version,
  scenario_id: 's',
  model_name: `m-${version}`,
  endpoint: null,
  export_id: null,
  metrics: null,
  created_at: '2026-12-01T00:00:00Z',
  created_by: '',
  note: null,
  ...extra,
})

describe('versionRows', () => {
  it('서빙 · 되돌리기 대상 · 후보를 위에, 지난 판은 아래 — 각 묶음 안에서는 새 판(숫자로 견줌)이 위', () => {
    const list: ModelList = {
      active_version: 'v9',
      previous_version: 'v8',
      versions: ['v1', 'v8', 'v9', 'v10'].map((x) => v(x)),
      roles: { v1: 'past', v8: 'previous', v9: 'serving', v10: 'candidate' },
    }
    expect(versionRows(list).map((r) => `${r.version.version}:${r.role}`)).toEqual(['v10:candidate', 'v9:serving', 'v8:previous', 'v1:past'])
  })

  it('자격이 없는 옛 서버에서는 포인터로 서빙 · 되돌리기 대상만 가리고 후보를 지어내지 않는다', () => {
    const list: ModelList = { active_version: 'v2', previous_version: 'v1', versions: [v('v1'), v('v2'), v('v3')] }
    expect(versionRows(list).map((r) => r.role)).toEqual(['serving', 'previous', 'past'])
  })
})

describe('칸 문구', () => {
  it('정확도는 accuracy 를, 없으면 첫 지표를 이름과 함께, 보고가 없으면 «—»', () => {
    expect(accuracyText({ accuracy: 0.953 })).toBe('0.95')
    expect(accuracyText({ f1: 0.9 })).toBe('f1 0.90')
    expect(accuracyText(null)).toBe('—')
  })

  it('승격과 되돌리기는 같은 동작의 두 이름이고 서빙 판에는 동작이 없다', () => {
    expect(actionText('serving')).toBeNull()
    expect(actionText('candidate')).toBe('서빙으로 승격')
    expect(actionText('previous')).toBe('이 판으로 되돌리기')
    expect(actionText('past')).toBe('이 판으로 되돌리기')
  })
})

describe('tryPromote', () => {
  it('409 는 오류가 아니라 확인 요청이다 — 그 밖의 실패는 그대로 던진다', async () => {
    promoteModel.mockResolvedValueOnce(undefined)
    expect(await tryPromote('s', 'v2', '1234')).toBe('done')
    promoteModel.mockRejectedValueOnce(new ApiError(409, '확인 필요'))
    expect(await tryPromote('s', 'v2', '1234')).toBe('ask')
    promoteModel.mockRejectedValueOnce(new ApiError(404, '없음'))
    await expect(tryPromote('s', 'v9', '1234')).rejects.toThrow('없음')
  })
})
