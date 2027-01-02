import { useState } from 'react'

import { useResource } from '../hooks/useResource'
import { getScenarioRecords } from '../lib/api'

const TYPES = [
  ['inspection', '검사 (OK / NG)'],
  ['verification', '오투입 확인 (기대 품번과 일치 / 불일치)'],
  ['counting', '개수 세기 (기대 개수와 견줌)'],
  ['classification', '다중 분류 (여러 클래스 중 하나를 고름)'],
] as const

/** 사진이 아니라 고정 카메라 영상을 본다 — 저장된 사진 시나리오를 이것으로 바꿀 일은 없어 새로 만들 때만 고른다. */
const MONITORING = ['monitoring', '영상 감시 (고정 카메라 · 개수와 경보)'] as const

/**
 * 유형 고르기 — 판정 기록이 있는 시나리오는 유형을 바꿀 수 없다(지난 기록이 새 유형의 뜻으로 읽힌다). 다 채운 뒤 저장에서 거절되지 않게
 * 누른 자리에서 말하고, 적던 내용으로 새 시나리오를 만드는 길을 준다.
 */
export function ScenarioTypeField({
  scenarioId,
  type,
  originalType,
  onPick,
  onCopyAs,
}: {
  /** 고치는 시나리오 — 새로 만들 때는 없다. */
  scenarioId: string | undefined
  type: string
  originalType: string | undefined
  onPick: (type: string) => void
  /** 적던 내용을 새 시나리오의 초안으로 옮긴다. */
  onCopyAs: (type: string) => void
}) {
  const { data } = useResource(scenarioId ?? null, () => getScenarioRecords(scenarioId!), '기록 수 로드 실패')
  // 기록 수를 읽지 못했으면 막지 않는다 — 저장에서 서버가 판정한다.
  const records = data?.records ?? 0
  const [refused, setRefused] = useState<string | null>(null)
  const pick = (value: string) => {
    if (records > 0 && value !== originalType) setRefused(value)
    else {
      setRefused(null)
      onPick(value)
    }
  }
  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        {(scenarioId ? TYPES : [...TYPES, MONITORING]).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => pick(value)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              type === value ? 'bg-emerald-700 text-white' : 'bg-slate-900 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {refused !== null && (
        <div role="alert" className="space-y-2 rounded-lg border border-amber-500/60 bg-amber-950/40 p-3 text-sm text-amber-100">
          <p>
            판정 기록이 {records}건 있어 유형을 바꿀 수 없습니다 — 지난 기록이 새 유형의 뜻으로 읽힙니다. 이름 · 기준 · 촬영 설정을 옮겨 새
            시나리오로 만들 수 있습니다. 기준 이미지는 옮기지 않습니다.
          </p>
          <button
            type="button"
            onClick={() => {
              setRefused(null)
              onCopyAs(refused)
            }}
            className="min-h-11 rounded-lg bg-slate-700 px-4 py-2 font-medium text-white hover:bg-slate-600"
          >
            이 내용으로 새 시나리오 만들기
          </button>
        </div>
      )}
    </>
  )
}
