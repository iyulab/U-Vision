import type { Scenario, ScenarioInput } from './types'

/**
 * 영상 감시(`type: monitoring`) 시나리오의 편집 초안 — 고정 카메라마다 구역 · 선을 그리고, 그 안의 개수를 세거나 개수로 경보를 내는
 * 규칙을 적는다. 카메라 주소는 시나리오에 없다(별칭만, 실제 주소는 노드 로컬).
 */
export type Point = [number, number]

export interface ZoneDraft {
  id: string
  polygon: Point[]
}

export interface LineDraft {
  id: string
  a: Point
  b: Point
}

export interface SourceDraft {
  id: string
  cameraRef: string
  zones: ZoneDraft[]
  lines: LineDraft[]
}

/** 구역 안 개수 · 선을 지나간 수 · 개수 경보. 앞의 둘은 서버에서 같은 `count` 규칙이고 보는 자리가 다르다. */
export type RuleKind = 'count' | 'crossing' | 'alarm'

export interface RuleDraft {
  id: string
  kind: RuleKind
  source: string
  /** 구역 id — 비면 화면 전체. */
  zone: string
  line: string
  className: string
  /** 이만큼 그대로일 때만 센 수로 친다 — 비면 서버 기본. */
  stable: string
  stableUnit: 'seconds' | 'frames'
  /** 경보 조건 — `min`: 이상이면, `max`: 이하면. */
  bound: 'min' | 'max'
  count: string
  forSeconds: string
  clearSeconds: string
}

export interface StreamDraft {
  sources: SourceDraft[]
  rules: RuleDraft[]
}

export const KIND_TEXT: Record<RuleKind, string> = { count: '개수 세기', crossing: '지나간 수 세기', alarm: '개수 경보' }

/** 서버가 받는 모양(`StreamValidator`) — 저장에서 거절되기 전에 누른 자리에서 말하려고 같은 규칙을 둔다. */
const ID = /^[A-Za-z0-9_-]{1,64}$/
const CAMERA_REF = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const MAX_SECONDS = 86_400
const MAX_SOURCES = 16
const MAX_SHAPES = 16
const MAX_RULES = 64
export const MAX_POINTS = 64

/** 겹치지 않는 다음 이름 — `zone-1`, `zone-2` … */
export function nextId(prefix: string, taken: readonly { id: string }[]): string {
  for (let n = 1; ; n++) if (!taken.some((t) => t.id === `${prefix}-${n}`)) return `${prefix}-${n}`
}

export function newSource(taken: readonly SourceDraft[]): SourceDraft {
  return { id: nextId('cam', taken), cameraRef: '', zones: [], lines: [] }
}

export function newRule(kind: RuleKind, draft: StreamDraft): RuleDraft {
  const source = draft.sources.find((s) => kind !== 'crossing' || s.lines.length > 0) ?? draft.sources[0]
  return {
    id: nextId(kind, draft.rules),
    kind,
    source: source?.id ?? '',
    zone: kind === 'crossing' ? '' : (source?.zones[0]?.id ?? ''),
    line: kind === 'crossing' ? (source?.lines[0]?.id ?? '') : '',
    className: draft.rules.at(-1)?.className ?? '',
    stable: kind === 'crossing' ? '' : '1',
    stableUnit: 'seconds',
    bound: 'max',
    count: '',
    forSeconds: kind === 'alarm' ? '5' : '',
    clearSeconds: '',
  }
}

/** 새 시나리오의 시작 모양 — 카메라 하나, 그 화면 전체에서 세는 규칙 하나. */
export function emptyStream(): StreamDraft {
  const start: StreamDraft = { sources: [newSource([])], rules: [] }
  return { ...start, rules: [newRule('count', start)] }
}

const text = (n: number | null | undefined) => (n == null ? '' : String(n))
const point = (p: readonly number[]): Point => [p[0], p[1]]

export function streamDraftOf(s: Pick<Scenario, 'sources' | 'rules'>): StreamDraft {
  return {
    sources: (s.sources ?? []).map((src) => ({
      id: src.id,
      cameraRef: src.camera_ref,
      zones: (src.zones ?? []).map((z) => ({ id: z.id, polygon: z.polygon.map(point) })),
      lines: (src.lines ?? []).map((l) => ({ id: l.id, a: point(l.a), b: point(l.b) })),
    })),
    rules: (s.rules ?? []).map((r) => ({
      id: r.id,
      kind: r.kind === 'alarm' ? 'alarm' : r.line ? 'crossing' : 'count',
      source: r.source,
      zone: r.zone ?? '',
      line: r.line ?? '',
      className: r.class,
      stable: text(r.stable_seconds ?? r.stable_frames),
      stableUnit: r.stable_frames != null ? 'frames' : 'seconds',
      bound: r.min_count != null ? 'min' : 'max',
      count: text(r.min_count ?? r.max_count),
      forSeconds: text(r.for_seconds),
      clearSeconds: text(r.clear_seconds),
    })),
  }
}

/** 초안 → 서버 필드. 그 규칙에 뜻이 없는 칸은 싣지 않는다(서버가 거절한다). */
export function streamFieldsOf(d: StreamDraft): Required<Pick<ScenarioInput, 'sources' | 'rules'>> {
  return {
    sources: d.sources.map((s) => ({
      id: s.id,
      camera_ref: s.cameraRef.trim(),
      ...(s.zones.length > 0 ? { zones: s.zones.map((z) => ({ id: z.id.trim(), polygon: z.polygon })) } : {}),
      ...(s.lines.length > 0 ? { lines: s.lines.map((l) => ({ id: l.id.trim(), a: l.a, b: l.b })) } : {}),
    })),
    rules: d.rules.map((r) => ({
      id: r.id.trim(),
      kind: r.kind === 'alarm' ? 'alarm' : 'count',
      source: r.source,
      ...(r.kind === 'crossing' ? { line: r.line } : r.zone ? { zone: r.zone } : {}),
      class: r.className.trim(),
      ...(r.kind !== 'crossing' && r.stable.trim()
        ? r.stableUnit === 'frames'
          ? { stable_frames: Number(r.stable) }
          : { stable_seconds: Number(r.stable) }
        : {}),
      ...(r.kind === 'alarm'
        ? {
            ...(r.bound === 'min' ? { min_count: Number(r.count) } : { max_count: Number(r.count) }),
            for_seconds: Number(r.forSeconds),
            ...(r.clearSeconds.trim() ? { clear_seconds: Number(r.clearSeconds) } : {}),
          }
        : {}),
    })),
  }
}

const seconds = (v: string) => v.trim() !== '' && Number(v) > 0 && Number(v) <= MAX_SECONDS
const whole = (v: string, min: number) => /^\d+$/.test(v.trim()) && Number(v) >= min && Number(v) <= 100_000

function areaOf(p: readonly Point[]): number {
  return Math.abs(p.reduce((sum, a, i) => sum + a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1], 0)) / 2
}

/** 규칙 하나가 저장될 수 없는 까닭 — 괜찮으면 null. */
export function ruleError(r: RuleDraft, d: StreamDraft): string | null {
  const source = d.sources.find((s) => s.id === r.source)
  if (!ID.test(r.id.trim())) return '이름은 영문 · 숫자 · _ - 로 적습니다.'
  if (d.rules.filter((o) => o.id.trim() === r.id.trim()).length > 1) return `이름이 겹칩니다: ${r.id}`
  if (!source) return '볼 카메라를 고르세요.'
  if (!r.className.trim()) return '무엇을 셀지 적으세요 — 검출 모델이 내는 이름 그대로입니다.'
  // eslint-disable-next-line no-control-regex
  if (r.className.trim().length > 64 || /[\u0000-\u001f\u007f]/.test(r.className)) return '셀 것의 이름은 64자 이하 한 줄입니다.'
  if (r.kind === 'crossing') return source.lines.some((l) => l.id === r.line) ? null : '지나가는 것을 셀 선을 그리고 고르세요.'
  if (r.zone && !source.zones.some((z) => z.id === r.zone)) return `이 카메라에 없는 구역입니다: ${r.zone}`
  if (r.stable.trim() && !(r.stableUnit === 'frames' ? whole(r.stable, 1) : seconds(r.stable)))
    return r.stableUnit === 'frames' ? '안정 구간은 1 이상의 프레임 수입니다.' : '안정 구간은 0보다 큰 초입니다.'
  if (r.kind === 'count') return null
  if (!whole(r.count, r.bound === 'min' ? 1 : 0))
    return r.bound === 'min' ? '경보를 낼 개수는 1 이상의 정수입니다.' : '경보를 낼 개수는 0 이상의 정수입니다(0 = 하나도 없을 때).'
  if (!seconds(r.forSeconds)) return '몇 초 이어지면 경보를 낼지 적으세요.'
  if (r.clearSeconds.trim() && !seconds(r.clearSeconds)) return '풀리는 시간은 0보다 큰 초입니다.'
  return null
}

/** 카메라 하나가 저장될 수 없는 까닭 — 괜찮으면 null. */
export function sourceError(s: SourceDraft): string | null {
  const ref = s.cameraRef.trim()
  if (!ref) return '카메라 별칭을 적으세요.'
  if (/[:/@]/.test(ref)) return '카메라 주소나 비밀번호는 여기 적지 않습니다 — 장비의 설정에 적은 별칭만 적으세요.'
  if (!CAMERA_REF.test(ref)) return '별칭은 영문이나 숫자로 시작하고 영문 · 숫자 · . _ - 만 씁니다(64자 이하).'
  for (const [what, shapes] of [['구역', s.zones], ['선', s.lines]] as const) {
    if (shapes.length > MAX_SHAPES) return `${what}은 카메라마다 ${MAX_SHAPES}개까지입니다.`
    if (shapes.some((z) => !ID.test(z.id.trim()))) return `${what} 이름은 영문 · 숫자 · _ - 로 적습니다.`
    if (new Set(shapes.map((z) => z.id.trim())).size !== shapes.length) return `${what} 이름이 겹칩니다.`
  }
  const flat = s.zones.find((z) => z.polygon.length < 3 || areaOf(z.polygon) < 1e-9)
  if (flat) return `구역 ${flat.id} 의 꼭짓점이 한 줄 위에 있습니다.`
  const dot = s.lines.find((l) => l.a[0] === l.b[0] && l.a[1] === l.b[1])
  return dot ? `선 ${dot.id} 의 두 끝이 같은 자리입니다.` : null
}

/** 저장을 막는 첫 까닭 — 괜찮으면 null. */
export function streamDraftError(d: StreamDraft): string | null {
  if (d.sources.length === 0) return '카메라가 하나는 있어야 합니다.'
  if (d.sources.length > MAX_SOURCES) return `카메라는 ${MAX_SOURCES}개까지입니다.`
  if (d.rules.length === 0) return '규칙이 하나는 있어야 합니다.'
  if (d.rules.length > MAX_RULES) return `규칙은 ${MAX_RULES}개까지입니다.`
  for (const s of d.sources) {
    const e = sourceError(s)
    if (e) return `카메라 ${s.cameraRef.trim() || s.id}: ${e}`
  }
  for (const r of d.rules) {
    const e = ruleError(r, d)
    if (e) return `규칙 ${r.id}: ${e}`
  }
  return null
}

/** 구역 · 선의 이름으로 쓸 수 없는 까닭 — 괜찮으면 null. */
export function shapeNameError(name: string, taken: readonly string[]): string | null {
  if (!ID.test(name)) return '이름은 영문 · 숫자 · _ - 로 적습니다.'
  return taken.includes(name) ? '이미 있는 이름입니다.' : null
}

/** 구역이나 선의 이름을 바꾸면 그것을 보는 규칙도 따라간다. */
export function renameShape(d: StreamDraft, sourceId: string, kind: 'zone' | 'line', from: string, to: string): StreamDraft {
  const rename = <T extends { id: string }>(shapes: T[]) => shapes.map((z) => (z.id === from ? { ...z, id: to } : z))
  return {
    sources: d.sources.map((s) =>
      s.id !== sourceId ? s : kind === 'zone' ? { ...s, zones: rename(s.zones) } : { ...s, lines: rename(s.lines) },
    ),
    rules: d.rules.map((r) => (r.source === sourceId && r[kind] === from ? { ...r, [kind]: to } : r)),
  }
}

/**
 * 저장할 `outputs`(API 로 «이 사건만 보낸다» 고 정한 목록) — 규칙이 사라지거나 종류가 바뀌어 맞지 않게 된 줄만 뺀다. 고칠 것이 없으면
 * `undefined`(생략 = 그대로). 남는 것이 없으면 null — 목록을 비우면 서버가 받지 않으므로 저장할 수 없다.
 */
export function outputsAfter(saved: Scenario['outputs'], d: StreamDraft): ScenarioInput['outputs'] | null | undefined {
  if (!saved || saved.length === 0) return undefined
  const kept = saved.filter((o) => {
    if (!o.rule) return true
    const rule = d.rules.find((r) => r.id.trim() === o.rule)
    return rule !== undefined && (rule.kind === 'alarm') === o.event.startsWith('alarm_')
  })
  return kept.length === saved.length ? undefined : kept.length > 0 ? kept : null
}

/** 규칙을 말로 — «구역 rack — «box» 수가 1개 이하로 5초 이어지면 경보를 낸다». */
export function ruleSentence(r: RuleDraft, d: StreamDraft): string {
  const camera = d.sources.length > 1 ? `${d.sources.find((s) => s.id === r.source)?.cameraRef || r.source} ` : ''
  const what = `«${r.className.trim() || '…'}»`
  if (r.kind === 'crossing') return `${camera}선 ${r.line || '…'} — 지나는 ${what} 수를 들어옴 · 나감으로 나눠 센다.`
  const where = `${camera}${r.zone ? `구역 ${r.zone}` : '화면 전체'}`
  const steady = r.stable.trim() ? `${r.stable}${r.stableUnit === 'frames' ? '프레임' : '초'}` : '5프레임'
  if (r.kind === 'count') return `${where} — ${what} 수를 세고, 바뀐 수가 ${steady} 그대로면 알린다.`
  const when = r.bound === 'max' && r.count.trim() === '0' ? '하나도 없이' : `${r.count || '…'}개 ${r.bound === 'min' ? '이상으로' : '이하로'}`
  return `${where} — ${what} ${when} ${r.forSeconds || '…'}초 이어지면 경보를 낸다.`
}
