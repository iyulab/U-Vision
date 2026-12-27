import { useState } from 'react'

import { useResource } from '../hooks/useResource'
import { getScenarioRecords } from '../lib/api'
import { folderSpanText } from '../lib/localDay'
import type { Scenario } from '../lib/types'
import { ConfirmDialog } from './ConfirmDialog'

/**
 * 시나리오 삭제 확인 — 함께 지워질 판정 기록의 양을 먼저 보인다. 기록이 있거나 그 수를 읽지 못했으면 시나리오 id 를 적어야 지울 수 있다
 * (이름이 비슷한 시나리오를 잘못 지우면 되돌릴 길이 없다).
 */
export function DeleteScenarioDialog({
  scenario,
  onConfirm,
  onCancel,
}: {
  scenario: Scenario
  onConfirm: () => void
  onCancel: () => void
}) {
  const id = scenario.scenario_id
  const [typed, setTyped] = useState('')
  const { data, error, loading } = useResource(id, () => getScenarioRecords(id), '기록 수 로드 실패')
  const mustType = data?.records !== 0
  const span = data?.first_date && data.last_date ? `(${folderSpanText(data.first_date, data.last_date)} 사이)` : ''
  return (
    <ConfirmDialog
      title={`«${scenario.name}» 시나리오를 지울까요?`}
      confirmLabel="영구히 삭제"
      disabled={loading || (mustType && typed.trim() !== id)}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <p data-testid="delete-records" className="text-base font-bold">
        {loading
          ? '쌓인 기록을 세는 중…'
          : error
            ? `쌓인 기록이 몇 건인지 읽지 못했습니다 — ${error}`
            : data?.records === 0
              ? '쌓인 판정 기록이 없습니다.'
              : `판정 기록 ${data?.records.toLocaleString('ko-KR')}건${span}이 함께 지워집니다.`}
      </p>
      <p>사진 · 사람 라벨 · 기준 이미지를 비롯해 서버의 이 시나리오 폴더가 통째로 지워지고, 되돌릴 수 없습니다.</p>
      {!loading && mustType && (
        <label className="block space-y-1">
          <span>
            지우려면 시나리오 id <b className="select-all">{id}</b> 를 적으세요
          </span>
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            className="min-h-11 w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white focus:border-red-400 focus:outline-none"
          />
        </label>
      )}
    </ConfirmDialog>
  )
}
