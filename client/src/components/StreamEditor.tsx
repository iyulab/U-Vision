import { useEffect, useState, type ReactNode } from 'react'

import {
  KIND_TEXT,
  newRule,
  newSource,
  nextId,
  renameShape,
  ruleError,
  ruleSentence,
  shapeNameError,
  sourceError,
  type Point,
  type RuleDraft,
  type RuleKind,
  type SourceDraft,
  type StreamDraft,
} from '../lib/streamScenario'
import { StreamCanvas, type Drawing, type ShapeRef } from './StreamCanvas'

const FIELD =
  'w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none'
const BUTTON = 'min-h-11 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-600 disabled:opacity-40'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm text-slate-300">{label}</span>
      {children}
    </label>
  )
}

/** 영상 감시의 카메라 · 구역 · 선 · 규칙. 그리다 만 모양이 있으면 `onUnfinished(true)` — 저장하면 사라지므로 막는 것은 부르는 쪽이다. */
export function StreamEditor({
  value,
  onChange,
  onUnfinished,
}: {
  value: StreamDraft
  onChange: (d: StreamDraft) => void
  onUnfinished: (unfinished: boolean) => void
}) {
  const [drawing, setDrawing] = useState<{ source: string; shape: Drawing } | null>(null)
  const draw = (source: string, shape: Drawing | null) => {
    setDrawing(shape && { source, shape })
    onUnfinished(shape !== null)
  }
  const setRule = (index: number, patch: Partial<RuleDraft>) =>
    onChange({ ...value, rules: value.rules.map((r, i) => (i === index ? { ...r, ...patch } : r)) })

  return (
    <div className="space-y-5">
      <section aria-label="카메라" className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-200">1. 카메라와 볼 자리</h3>
        {value.sources.map((s, i) => (
          <SourceCard
            key={s.id}
            source={s}
            draft={value}
            drawing={drawing?.source === s.id ? drawing.shape : null}
            drawingElsewhere={drawing !== null && drawing.source !== s.id}
            onDrawing={(shape) => draw(s.id, shape)}
            onChange={(source) => onChange({ ...value, sources: value.sources.map((o, n) => (n === i ? source : o)) })}
            onRename={(kind, from, to) => onChange(renameShape(value, s.id, kind, from, to))}
            onRemove={() => {
              if (drawing?.source === s.id) draw(s.id, null)
              onChange({ ...value, sources: value.sources.filter((o) => o.id !== s.id) })
            }}
          />
        ))}
        <button type="button" className={BUTTON} onClick={() => onChange({ ...value, sources: [...value.sources, newSource(value.sources)] })}>
          + 카메라 추가
        </button>
      </section>

      <section aria-label="규칙" className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-200">2. 세거나 알릴 것</h3>
        {value.rules.map((r, i) => (
          <RuleCard
            key={i}
            rule={r}
            draft={value}
            onChange={(patch) => setRule(i, patch)}
            onRemove={() => onChange({ ...value, rules: value.rules.filter((_, n) => n !== i) })}
          />
        ))}
        <div className="flex flex-wrap gap-2">
          {(Object.keys(KIND_TEXT) as RuleKind[]).map((kind) => (
            <button key={kind} type="button" className={BUTTON} onClick={() => onChange({ ...value, rules: [...value.rules, newRule(kind, value)] })}>
              + {KIND_TEXT[kind]}
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}

function SourceCard({
  source,
  draft,
  drawing,
  drawingElsewhere,
  onDrawing,
  onChange,
  onRename,
  onRemove,
}: {
  source: SourceDraft
  draft: StreamDraft
  drawing: Drawing | null
  drawingElsewhere: boolean
  onDrawing: (d: Drawing | null) => void
  onChange: (s: SourceDraft) => void
  onRename: (kind: ShapeRef['kind'], from: string, to: string) => void
  onRemove: () => void
}) {
  const [selected, setSelected] = useState<ShapeRef | null>(null)
  const [photo, setPhoto] = useState<{ url: string; aspect: number } | null>(null)
  const [photoError, setPhotoError] = useState(false)
  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.url)), [photo])
  const inUse = draft.rules.some((r) => r.source === source.id)
  const error = source.cameraRef.trim() ? sourceError(source) : null

  function openPhoto(file: File | undefined) {
    if (!file) return
    setPhotoError(false)
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => setPhoto({ url, aspect: image.naturalWidth / image.naturalHeight })
    image.onerror = () => {
      URL.revokeObjectURL(url)
      setPhotoError(true)
    }
    image.src = url
  }

  function finish(d: Drawing) {
    onDrawing(null)
    if (d.kind === 'zone') {
      const id = nextId('zone', source.zones)
      onChange({ ...source, zones: [...source.zones, { id, polygon: d.points }] })
      setSelected({ kind: 'zone', id })
    } else {
      const id = nextId('line', source.lines)
      onChange({ ...source, lines: [...source.lines, { id, a: d.points[0], b: d.points[1] }] })
      setSelected({ kind: 'line', id })
    }
  }

  function movePoint(shape: ShapeRef, index: number, to: Point) {
    if (shape.kind === 'zone')
      onChange({
        ...source,
        zones: source.zones.map((z) => (z.id === shape.id ? { ...z, polygon: z.polygon.map((p, i) => (i === index ? to : p)) } : z)),
      })
    else onChange({ ...source, lines: source.lines.map((l) => (l.id === shape.id ? { ...l, [index === 0 ? 'a' : 'b']: to } : l)) })
  }

  const shapes: ShapeRef[] = [
    ...source.zones.map((z) => ({ kind: 'zone' as const, id: z.id })),
    ...source.lines.map((l) => ({ kind: 'line' as const, id: l.id })),
  ]

  return (
    <div data-testid={`source-${source.id}`} className="space-y-3 rounded-lg border border-slate-700 p-4">
      <Field label="카메라 별칭">
        <input value={source.cameraRef} onChange={(e) => onChange({ ...source, cameraRef: e.target.value })} placeholder="예: dock-1" className={FIELD} />
      </Field>
      <p className="text-xs text-slate-400">현장 장비의 설정에 적은 이름 그대로입니다. 카메라 주소와 비밀번호는 그 장비에만 둡니다.</p>

      <StreamCanvas
        source={source}
        selected={selected}
        onSelect={setSelected}
        drawing={drawing}
        onDrawing={onDrawing}
        onFinish={finish}
        onMovePoint={movePoint}
        photo={photo}
      />

      {drawing ? (
        <div className="space-y-2">
          <p role="status" className="text-sm text-emerald-300">
            {drawing.kind === 'line'
              ? drawing.points.length === 0
                ? '선이 시작할 자리를 누르세요.'
                : '선이 끝날 자리를 누르세요.'
              : drawing.points.length < 3
                ? `구역의 모서리를 차례로 누르세요(${drawing.points.length}개 찍음, 셋부터 구역이 됩니다).`
                : '모서리를 더 누르거나, 처음 점을 다시 눌러 끝내세요.'}
          </p>
          <div className="flex flex-wrap gap-2">
            {drawing.kind === 'zone' && (
              <button type="button" className={BUTTON} disabled={drawing.points.length < 3} onClick={() => finish(drawing)}>
                구역 끝내기
              </button>
            )}
            <button
              type="button"
              className={BUTTON}
              disabled={drawing.points.length === 0}
              onClick={() => onDrawing({ ...drawing, points: drawing.points.slice(0, -1) })}
            >
              마지막 점 지우기
            </button>
            <button type="button" className={BUTTON} onClick={() => onDrawing(null)}>
              그리기 취소
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={BUTTON} disabled={drawingElsewhere} onClick={() => onDrawing({ kind: 'zone', points: [] })}>
            구역 그리기
          </button>
          <button type="button" className={BUTTON} disabled={drawingElsewhere} onClick={() => onDrawing({ kind: 'line', points: [] })}>
            선 그리기
          </button>
          <label className={`${BUTTON} inline-flex cursor-pointer items-center`}>
            {photo ? '다른 사진 깔기' : '카메라 사진 깔기'}
            <input type="file" accept="image/*" className="sr-only" onChange={(e) => openPhoto(e.target.files?.[0])} />
          </label>
        </div>
      )}
      <p className="text-xs text-slate-400">
        {photoError
          ? '그 파일을 사진으로 열지 못했습니다.'
          : '사진은 따라 그리는 데만 쓰고 서버로 보내지 않습니다. 물건은 찾은 상자의 아래 가운데 점이 구역 안에 있을 때 셉니다.'}
      </p>

      {shapes.length > 0 && (
        <ul className="space-y-2">
          {shapes.map((shape, n) => {
            const usedBy = draft.rules.filter((r) => r.source === source.id && r[shape.kind] === shape.id).map((r) => r.id)
            const what = shape.kind === 'zone' ? '구역' : '선'
            const on = selected?.kind === shape.kind && selected.id === shape.id
            return (
              // 이름이 곧 id 라 이름으로 묶으면 한 글자마다 줄이 새로 그려져 입력을 놓친다 — 자리로 묶는다.
              <li key={`${shape.kind}-${n}`} className={`flex flex-wrap items-center gap-2 rounded-lg p-2 ${on ? 'bg-slate-700/60' : 'bg-slate-900/50'}`}>
                <span className="text-sm text-slate-300">{what}</span>
                <NameInput
                  label={`${what} ${n + 1} 이름`}
                  name={shape.id}
                  taken={shapes.filter((o) => o.kind === shape.kind && o.id !== shape.id).map((o) => o.id)}
                  onFocus={() => setSelected(shape)}
                  onRename={(to) => {
                    onRename(shape.kind, shape.id, to)
                    setSelected({ kind: shape.kind, id: to })
                  }}
                />
                <button type="button" className={BUTTON} aria-pressed={on} onClick={() => setSelected(on ? null : shape)}>
                  {on ? '고르기 끝' : '점 옮기기'}
                </button>
                {shape.kind === 'line' && (
                  <button
                    type="button"
                    className={BUTTON}
                    onClick={() => onChange({ ...source, lines: source.lines.map((l) => (l.id === shape.id ? { ...l, a: l.b, b: l.a } : l)) })}
                  >
                    방향 바꾸기
                  </button>
                )}
                <button
                  type="button"
                  className={BUTTON}
                  disabled={usedBy.length > 0}
                  onClick={() => {
                    setSelected(null)
                    onChange(
                      shape.kind === 'zone'
                        ? { ...source, zones: source.zones.filter((z) => z.id !== shape.id) }
                        : { ...source, lines: source.lines.filter((l) => l.id !== shape.id) },
                    )
                  }}
                >
                  지우기
                </button>
                {usedBy.length > 0 && <span className="w-full text-xs text-slate-400">규칙 {usedBy.join(' · ')} 이(가) 씁니다.</span>}
              </li>
            )
          })}
        </ul>
      )}
      {error && <p className="text-sm text-amber-300">{error}</p>}
      {draft.sources.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={BUTTON} disabled={inUse} onClick={onRemove}>
            이 카메라 빼기
          </button>
          {inUse && <span className="text-xs text-slate-400">이 카메라를 보는 규칙을 먼저 지우거나 옮기세요.</span>}
        </div>
      )}
    </div>
  )
}

/**
 * 구역 · 선의 이름 — 쓸 수 있는 이름일 때만 넘긴다. 지우는 도중의 빈 이름이 넘어가면 그 구역을 보던 규칙이 «화면 전체» 가 되고,
 * 겹친 이름이 넘어가면 두 모양이 하나로 묶인다.
 */
function NameInput({
  label,
  name,
  taken,
  onFocus,
  onRename,
}: {
  label: string
  name: string
  taken: string[]
  onFocus: () => void
  onRename: (to: string) => void
}) {
  const [typing, setTyping] = useState<string | null>(null)
  const problem = typing === null ? null : shapeNameError(typing, taken)
  return (
    <span className="min-w-32 flex-1">
      <input
        aria-label={label}
        value={typing ?? name}
        onFocus={onFocus}
        onBlur={() => setTyping(null)}
        onChange={(e) => {
          setTyping(e.target.value)
          if (!shapeNameError(e.target.value, taken)) onRename(e.target.value)
        }}
        className={FIELD}
      />
      {problem && <span className="block text-xs text-amber-300">{problem} 그대로 두면 «{name}» 로 남습니다.</span>}
    </span>
  )
}

function RuleCard({
  rule,
  draft,
  onChange,
  onRemove,
}: {
  rule: RuleDraft
  draft: StreamDraft
  onChange: (patch: Partial<RuleDraft>) => void
  onRemove: () => void
}) {
  const source = draft.sources.find((s) => s.id === rule.source)
  const error = ruleError(rule, draft)
  const number = (value: string, label: string, set: (v: string) => void, placeholder?: string) => (
    <Field label={label}>
      <input inputMode="decimal" value={value} placeholder={placeholder} onChange={(e) => set(e.target.value)} className={FIELD} />
    </Field>
  )
  return (
    <div data-testid="stream-rule" role="group" aria-label={`규칙 ${rule.id}`} className="space-y-3 rounded-lg border border-slate-700 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-200">{KIND_TEXT[rule.kind]}</span>
        <button type="button" className={BUTTON} onClick={onRemove}>
          규칙 지우기
        </button>
      </div>
      <p className="rounded-lg bg-slate-900/60 px-3 py-2 text-sm text-slate-200">{ruleSentence(rule, draft)}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="무엇을 (검출 모델이 내는 이름)">
          <input value={rule.className} onChange={(e) => onChange({ className: e.target.value })} placeholder="예: box" className={FIELD} />
        </Field>
        {draft.sources.length > 1 && (
          <Field label="카메라">
            <select value={rule.source} onChange={(e) => onChange({ source: e.target.value, zone: '', line: '' })} className={FIELD}>
              {draft.sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.cameraRef.trim() || s.id}
                </option>
              ))}
            </select>
          </Field>
        )}
        {rule.kind === 'crossing' ? (
          <Field label="선">
            <select value={rule.line} onChange={(e) => onChange({ line: e.target.value })} className={FIELD}>
              <option value="">선을 고르세요</option>
              {source?.lines.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.id}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field label="어디서">
            <select value={rule.zone} onChange={(e) => onChange({ zone: e.target.value })} className={FIELD}>
              <option value="">화면 전체</option>
              {source?.zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.id}
                </option>
              ))}
            </select>
          </Field>
        )}
        {rule.kind === 'alarm' && (
          <>
            <Field label="조건">
              <select value={rule.bound} onChange={(e) => onChange({ bound: e.target.value as RuleDraft['bound'] })} className={FIELD}>
                <option value="max">이 개수 이하면</option>
                <option value="min">이 개수 이상이면</option>
              </select>
            </Field>
            {number(rule.count, '개수', (count) => onChange({ count }), '예: 1')}
            {number(rule.forSeconds, '몇 초 이어지면 경보', (forSeconds) => onChange({ forSeconds }))}
            {number(rule.clearSeconds, '몇 초 괜찮으면 풀림 (선택)', (clearSeconds) => onChange({ clearSeconds }), '비우면 위와 같음')}
          </>
        )}
        {rule.kind !== 'crossing' && (
          <div className="space-y-1">
            {number(
              rule.stable,
              rule.stableUnit === 'frames' ? '몇 프레임 그대로일 때 센 수로 칠까' : '몇 초 그대로일 때 센 수로 칠까',
              (stable) => onChange({ stable }),
              rule.kind === 'count' ? '비우면 5프레임' : '비우면 프레임마다',
            )}
          </div>
        )}
        <Field label="규칙 이름 (사건에 남음)">
          <input value={rule.id} onChange={(e) => onChange({ id: e.target.value })} className={`${FIELD} font-mono`} />
        </Field>
      </div>
      {error && <p className="text-sm text-amber-300">{error}</p>}
    </div>
  )
}
