import { useRef, useState } from 'react'

import { deleteReference, listReferences, referenceUrl, uploadReference } from '../lib/api'
import type { PinRunResult } from '../hooks/usePin'
import { useResource } from '../hooks/useResource'
import type { Reference, ScenarioClass } from '../lib/types'
import { emptyClassNotice, groupByClass, missingReferenceNotice, splitReferences } from '../lib/references'

interface ReferenceGalleryProps {
  scenarioId: string
  /** 변경(업로드·삭제)을 PIN 과 함께 실행하는 중앙 러너(콘솔 소유). */
  runWithPin: (action: (pin: string) => Promise<void>) => Promise<PinRunResult>
  /**
   * 시나리오가 선언한 불량 유형의 이름(표시 이름, 없으면 id) — NG 기준의 유형 입력이 제안한다. 선언한 유형으로 적으면
   * 판정 모델이 기준 이미지를 그 유형 id 와 잇는다(자유 설명도 그대로 받는다).
   */
  defectNames?: string[]
  /** 시나리오 유형 — 검사(inspection)에 기준이 하나도 없으면 안내를 띄우고, 다중 분류(classification)는 클래스마다 구획을 둔다. */
  scenarioType?: string
  /** 다중 분류가 선언한 클래스(저장된 것) — 클래스마다 한 구획이고 업로드는 그 클래스 id 로 간다. */
  classes?: ScenarioClass[]
}

/**
 * 기준 이미지 갤러리(S-D) — OK/NG 기준 이미지 업로드·미리보기·삭제.
 * few-shot 판정 결합은 서버가 inspect 시 수행한다(판정 효과는 M0.1 게이트).
 * 변경은 시나리오 저장/삭제와 동일한 lazy-PIN 메커니즘({@link runWithPin})을 거친다.
 */
export function ReferenceGallery({
  scenarioId,
  runWithPin,
  defectNames = [],
  scenarioType,
  classes = [],
}: ReferenceGalleryProps) {
  // 목록은 시나리오 id 를 키로 읽는다 — 시나리오가 바뀌면 이전 시나리오의 목록 · 오류가 남지 않는다.
  const list = useResource(scenarioId, () => listReferences(scenarioId), '목록 로드 실패')
  const refs: Reference[] = list.data ?? []
  const loaded = list.data !== undefined
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const error = mutationError ?? list.error

  async function mutate(action: (pin: string) => Promise<void>) {
    setBusy(true)
    setMutationError(null)
    try {
      const result = await runWithPin(action)
      if (result === 'ok') await list.reload()
      else if (result === 'unauthorized') setMutationError('PIN 이 올바르지 않습니다. 다시 시도하세요.')
      // 'cancelled' → 조용히 무시
    } catch (e) {
      setMutationError(e instanceof Error ? e.message : '요청 실패')
    } finally {
      setBusy(false)
    }
  }

  if (scenarioType === 'classification') {
    const { groups, orphans } = groupByClass(refs, classes)
    const classNotice = emptyClassNotice(groups, loaded)
    return (
      <div className="space-y-4 rounded-lg border border-slate-700 p-4" data-testid="class-reference-gallery">
        <h3 className="text-sm font-semibold text-slate-200">기준 이미지 (클래스별)</h3>
        {error && <p className="text-sm text-red-400">{error}</p>}
        {classNotice && <p className="text-sm text-amber-400">{classNotice}</p>}
        {groups.map(({ cls, items }) => (
          <Group
            key={cls.id}
            title={cls.label ?? cls.id}
            hint={cls.label ? cls.id : undefined}
            label={cls.id}
            items={items}
            scenarioId={scenarioId}
            busy={busy}
            onUpload={(file) => mutate((pin) => uploadReference(scenarioId, file, cls.id, undefined, pin).then(() => {}))}
            onDelete={(refId) => mutate((pin) => deleteReference(scenarioId, cls.id, refId, pin))}
          />
        ))}
        {orphans > 0 && (
          <p className="text-xs text-slate-400">
            선언에서 빠진 클래스의 기준 이미지 {orphans}장이 저장소에 남아 있습니다 — 그 클래스를 다시 선언하면 이 화면에 나타납니다.
          </p>
        )}
      </div>
    )
  }

  const { ok, ng } = splitReferences(refs)
  const notice = missingReferenceNotice(refs, loaded, scenarioType)

  return (
    <div className="space-y-4 rounded-lg border border-slate-700 p-4">
      <h3 className="text-sm font-semibold text-slate-200">기준 이미지</h3>
      {error && <p className="text-sm text-red-400">{error}</p>}
      {notice && <p className="text-sm text-amber-400">{notice}</p>}

      <Group
        title="OK 기준"
        label="ok"
        items={ok}
        scenarioId={scenarioId}
        busy={busy}
        onUpload={(file) => mutate((pin) => uploadReference(scenarioId, file, 'ok', undefined, pin).then(() => {}))}
        onDelete={(refId) => mutate((pin) => deleteReference(scenarioId, 'ok', refId, pin))}
      />
      <Group
        title="NG 기준"
        label="ng"
        items={ng}
        scenarioId={scenarioId}
        busy={busy}
        withLabel
        suggestions={defectNames}
        onUpload={(file, ngLabel) =>
          mutate((pin) => uploadReference(scenarioId, file, 'ng', ngLabel, pin).then(() => {}))
        }
        onDelete={(refId) => mutate((pin) => deleteReference(scenarioId, 'ng', refId, pin))}
      />
    </div>
  )
}

function Group({
  title,
  hint,
  label,
  items,
  scenarioId,
  busy,
  withLabel = false,
  suggestions = [],
  onUpload,
  onDelete,
}: {
  title: string
  /** 제목 옆에 흐리게 붙는 보조 글(다중 분류의 클래스 id). */
  hint?: string
  /** 서버가 서빙 · 업로드 · 삭제 경로에서 받는 값 — 검사는 'ok' · 'ng', 다중 분류는 클래스 id. */
  label: string
  items: Reference[]
  scenarioId: string
  busy: boolean
  withLabel?: boolean
  suggestions?: string[]
  onUpload: (file: File, ngLabel?: string) => void
  onDelete: (refId: string) => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [ngLabel, setNgLabel] = useState('')
  // 지운 파일은 되돌릴 수 없어 한 번 묻는다. 단추는 늘 보인다 — 태블릿에는 마우스를 올리는 동작이 없다.
  const [asking, setAsking] = useState<string | null>(null)

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) onUpload(file, withLabel ? ngLabel.trim() || undefined : undefined)
    e.target.value = '' // 같은 파일 재선택 허용
    setNgLabel('')
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-slate-400">{title}</span>
        {hint && <span className="font-mono text-[10px] text-slate-400">{hint}</span>}
        {withLabel && (
          <input
            value={ngLabel}
            onChange={(e) => setNgLabel(e.target.value)}
            placeholder="불량 유형(선택)"
            list={suggestions.length > 0 ? `defect-names-${scenarioId}` : undefined}
            className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
          />
        )}
        {withLabel && suggestions.length > 0 && (
          <datalist id={`defect-names-${scenarioId}`}>
            {suggestions.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
          className="rounded bg-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-600 disabled:opacity-40"
        >
          + 추가
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png"
          className="hidden"
          onChange={pick}
        />
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-slate-400">없음</p>
      ) : (
        <div className="flex flex-wrap gap-4 pt-2">
          {items.map((r, i) => (
            <div key={r.ref_id} className="relative">
              <img
                src={referenceUrl(scenarioId, label, r.ref_id)}
                alt={r.ng_label ?? r.ref_id}
                className="h-16 w-16 rounded object-cover"
              />
              {r.ng_label && (
                <span className="absolute inset-x-0 bottom-0 truncate rounded-b bg-black/70 px-1 text-[10px] text-white">
                  {r.ng_label}
                </span>
              )}
              {asking === r.ref_id ? (
                <span className="absolute inset-0 flex flex-col overflow-hidden rounded text-xs font-semibold text-white">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setAsking(null)
                      onDelete(r.ref_id)
                    }}
                    className="flex-1 bg-red-600"
                  >
                    지우기
                  </button>
                  <button type="button" onClick={() => setAsking(null)} className="flex-1 bg-slate-700">
                    취소
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setAsking(r.ref_id)}
                  className="absolute -right-2 -top-2 h-7 w-7 rounded-full bg-slate-700 text-sm text-white hover:bg-red-600"
                  aria-label={`기준 이미지 ${i + 1} 지우기`}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
