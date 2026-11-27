import type { ScenarioClass } from './types'

/**
 * 클래스 식별 색 — 서버 어휘(`ScenarioVocabulary.ClassColors`)와 같은 토큰 여덟. 빨강 · 노랑 · 초록은 상태 색(경보 · 주의 · 정상 ·
 * 검토 대기)이라 넣지 않는다. 값은 흰 글자와의 대비가 4.5:1 이상인 색으로 골랐다(5.2 ~ 7.9 — 계산값, 색약 구분은 미확인).
 */
export const CLASS_COLORS = {
  blue: '#2563eb',
  teal: '#0f766e',
  violet: '#7c3aed',
  pink: '#be185d',
  indigo: '#4338ca',
  cyan: '#0e7490',
  brown: '#92400e',
  slate: '#475569',
} as const

export type ClassColor = keyof typeof CLASS_COLORS

export const CLASS_COLOR_TOKENS = Object.keys(CLASS_COLORS) as ClassColor[]

/** 이 클래스로 판정되면 운영 화면의 반응 — 서버 어휘 `ScenarioVocabulary.Alerts`. */
export type ClassAlert = 'none' | 'notice' | 'stop'

export function isClassColor(value: string): value is ClassColor {
  return Object.hasOwn(CLASS_COLORS, value)
}

/** 클래스의 식별 색(색값) — 정하지 않았으면 클래스 순서대로 팔레트를 돈다. 모르는 클래스는 undefined. */
export function classColorOf(classes: readonly Pick<ScenarioClass, 'id' | 'color'>[], classId: string): string | undefined {
  const index = classes.findIndex((c) => c.id.toLowerCase() === classId.toLowerCase())
  if (index < 0) return undefined
  const token = classes[index].color
  return token !== undefined && isClassColor(token)
    ? CLASS_COLORS[token]
    : CLASS_COLORS[CLASS_COLOR_TOKENS[index % CLASS_COLOR_TOKENS.length]]
}

/** 편집기의 자동 색(정하지 않은 줄) — 저장 뒤 화면이 고를 색과 같다. */
export function autoColorAt(index: number): ClassColor {
  return CLASS_COLOR_TOKENS[index % CLASS_COLOR_TOKENS.length]
}
