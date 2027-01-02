import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'

import { MAX_POINTS, type Point, type SourceDraft } from '../lib/streamScenario'

/** 그리는 중인 모양 — 끝내기 전에는 초안에 들지 않는다. */
export interface Drawing {
  kind: 'zone' | 'line'
  points: Point[]
}

export interface ShapeRef {
  kind: 'zone' | 'line'
  id: string
}

const WIDTH = 1600
const STEP = 0.01
const clamp = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000

/** 선을 «들어옴» 으로 넘는 쪽의 화살표 끝 — a 에서 b 를 바라보아 오른쪽(y 는 아래로). */
function inwardArrow(a: Point, b: Point, height: number): { from: Point; to: Point } {
  const [ax, ay, bx, by] = [a[0] * WIDTH, a[1] * height, b[0] * WIDTH, b[1] * height]
  const length = Math.hypot(bx - ax, by - ay) || 1
  const from: Point = [(ax + bx) / 2, (ay + by) / 2]
  return { from, to: [from[0] - ((by - ay) / length) * 90, from[1] + ((bx - ax) / length) * 90] }
}

/**
 * 카메라 화면 위의 구역과 선 — 빈 곳을 눌러 점을 찍고, 고른 모양의 점을 끌어 옮긴다. 좌표는 화면에 대한 비율(0~1)이라 카메라
 * 해상도와 상관없다.
 */
export function StreamCanvas({
  source,
  selected,
  onSelect,
  drawing,
  onDrawing,
  onFinish,
  onMovePoint,
  photo,
}: {
  source: SourceDraft
  selected: ShapeRef | null
  onSelect: (shape: ShapeRef) => void
  drawing: Drawing | null
  onDrawing: (d: Drawing) => void
  /** 모양이 완성됐다(구역은 처음 점을 다시 누름, 선은 둘째 점). */
  onFinish: (d: Drawing) => void
  onMovePoint: (shape: ShapeRef, index: number, to: Point) => void
  /** 따라 그릴 배경 사진 — 이 기기에서만 보인다. */
  photo: { url: string; aspect: number } | null
}) {
  const svg = useRef<SVGSVGElement>(null)
  const [dragging, setDragging] = useState<number | null>(null)
  const height = Math.round(WIDTH / (photo?.aspect ?? 16 / 9))
  const at = ([x, y]: Point) => `${x * WIDTH},${y * height}`

  function pointOf(e: ReactPointerEvent): Point {
    const box = svg.current!.getBoundingClientRect()
    return [clamp((e.clientX - box.left) / box.width), clamp((e.clientY - box.top) / box.height)]
  }

  function addPoint(e: ReactPointerEvent) {
    if (!drawing) return
    const p = pointOf(e)
    const last = drawing.points.at(-1)
    if (last && last[0] === p[0] && last[1] === p[1]) return
    const next = { ...drawing, points: [...drawing.points, p] }
    if (drawing.kind === 'line' && next.points.length === 2) onFinish(next)
    else if (next.points.length <= MAX_POINTS) onDrawing(next)
  }

  function nudge(e: KeyboardEvent, shape: ShapeRef, index: number, p: Point) {
    const move: Record<string, Point> = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }
    const d = move[e.key]
    if (!d) return
    e.preventDefault()
    onMovePoint(shape, index, [clamp(p[0] + d[0]), clamp(p[1] + d[1])])
  }

  const isSelected = (kind: ShapeRef['kind'], id: string) => selected?.kind === kind && selected.id === id
  const pick = (shape: ShapeRef) => !drawing && onSelect(shape)
  const zone = selected?.kind === 'zone' ? source.zones.find((z) => z.id === selected.id) : undefined
  const line = selected?.kind === 'line' ? source.lines.find((l) => l.id === selected.id) : undefined
  const handles: Point[] = drawing ? [] : (zone?.polygon ?? (line ? [line.a, line.b] : []))

  return (
    <svg
      ref={svg}
      role="group"
      aria-label={`카메라 ${source.cameraRef || source.id} 화면`}
      viewBox={`0 0 ${WIDTH} ${height}`}
      onPointerDown={addPoint}
      className={`block w-full rounded-lg bg-slate-900 ring-1 ring-slate-700 ${drawing ? 'cursor-crosshair' : ''}`}
      style={{ touchAction: drawing ? 'none' : undefined }}
    >
      {photo ? (
        <image href={photo.url} width={WIDTH} height={height} preserveAspectRatio="none" />
      ) : (
        [1, 2].map((i) => (
          <g key={i} className="stroke-slate-800" strokeWidth={3}>
            <line x1={(WIDTH * i) / 3} x2={(WIDTH * i) / 3} y1={0} y2={height} />
            <line y1={(height * i) / 3} y2={(height * i) / 3} x1={0} x2={WIDTH} />
          </g>
        ))
      )}

      {source.zones.map((z) => (
        <g key={`zone-${z.id}`} onPointerDown={() => pick({ kind: 'zone', id: z.id })}>
          <polygon
            points={z.polygon.map(at).join(' ')}
            className={isSelected('zone', z.id) ? 'fill-emerald-400/25 stroke-emerald-300' : 'fill-sky-400/15 stroke-sky-400'}
            strokeWidth={6}
          />
          <ShapeName at={[Math.min(...z.polygon.map((p) => p[0])) * WIDTH, Math.min(...z.polygon.map((p) => p[1])) * height]} text={z.id} />
        </g>
      ))}

      {source.lines.map((l) => {
        const arrow = inwardArrow(l.a, l.b, height)
        return (
          <g
            key={`line-${l.id}`}
            onPointerDown={() => pick({ kind: 'line', id: l.id })}
            className={isSelected('line', l.id) ? 'stroke-emerald-300' : 'stroke-amber-400'}
          >
            <line x1={l.a[0] * WIDTH} y1={l.a[1] * height} x2={l.b[0] * WIDTH} y2={l.b[1] * height} stroke="transparent" strokeWidth={60} />
            <line x1={l.a[0] * WIDTH} y1={l.a[1] * height} x2={l.b[0] * WIDTH} y2={l.b[1] * height} strokeWidth={8} />
            <line x1={arrow.from[0]} y1={arrow.from[1]} x2={arrow.to[0]} y2={arrow.to[1]} strokeWidth={6} />
            <circle cx={arrow.to[0]} cy={arrow.to[1]} r={12} className="fill-amber-400" stroke="none" />
            <ShapeName at={arrow.to} text={`${l.id} 들어옴`} leftward={arrow.to[0] < arrow.from[0]} />
          </g>
        )
      })}

      {drawing && (
        <g className="pointer-events-none">
          <polyline points={drawing.points.map(at).join(' ')} fill="none" className="stroke-emerald-300" strokeWidth={6} strokeDasharray="18 12" />
          {drawing.points.map((p, i) => (
            <circle key={i} cx={p[0] * WIDTH} cy={p[1] * height} r={i === 0 ? 18 : 12} className="fill-emerald-300" />
          ))}
        </g>
      )}
      {drawing?.kind === 'zone' && drawing.points.length >= 3 && (
        <circle
          data-testid="close-zone"
          cx={drawing.points[0][0] * WIDTH}
          cy={drawing.points[0][1] * height}
          r={45}
          fill="transparent"
          className="cursor-pointer"
          onPointerDown={(e) => {
            e.stopPropagation()
            onFinish(drawing)
          }}
        />
      )}

      {selected &&
        handles.map((p, i) => (
          <circle
            key={i}
            role="button"
            tabIndex={0}
            aria-label={`${selected.id} 점 ${i + 1} — 끌거나 화살표 키로 옮기기`}
            cx={p[0] * WIDTH}
            cy={p[1] * height}
            r={22}
            strokeWidth={34}
            className="cursor-move fill-white stroke-emerald-400/30 focus:stroke-emerald-300 focus:outline-none"
            style={{ touchAction: 'none' }}
            onPointerDown={(e) => {
              e.stopPropagation()
              e.currentTarget.setPointerCapture?.(e.pointerId)
              setDragging(i)
            }}
            onPointerMove={(e) => dragging === i && onMovePoint(selected, i, pointOf(e))}
            onPointerUp={() => setDragging(null)}
            onPointerCancel={() => setDragging(null)}
            onKeyDown={(e) => nudge(e, selected, i, p)}
          />
        ))}
    </svg>
  )
}

/** 모양의 이름 — 화면 밖으로 나가지 않게 안쪽에 둔다. `leftward` 면 점의 왼쪽에 적는다(선 위에 겹치지 않게). */
function ShapeName({ at, text, leftward = false }: { at: Point; text: string; leftward?: boolean }) {
  const width = text.length * 26 + 40
  const left = leftward && at[0] > width
  return (
    <text
      x={left ? at[0] - 20 : Math.min(Math.max(at[0] + 14, 14), WIDTH - width)}
      textAnchor={left ? 'end' : 'start'}
      y={Math.max(at[1] + 52, 52)}
      className="pointer-events-none fill-white stroke-slate-900"
      style={{ fontSize: 44, fontWeight: 600, paintOrder: 'stroke', strokeWidth: 10 }}
    >
      {text}
    </text>
  )
}
