import type { Scenario, StoredLabel, StoredResult } from './types'
import { termOf } from './verification'

/**
 * 시나리오가 받는 사람 라벨 — 서버 `EffectiveScenario.Labels` 와 같은 규칙. 불량 유형을 선언한 검사는 클래스 id,
 * 그 밖(이분 판정 검사 · 오투입 확인 · 시나리오를 모름)은 OK/NG.
 */
export function labelsOf(scenario: Pick<Scenario, 'type' | 'classes'> | undefined): string[] {
  if (!scenario || scenario.type === 'verification' || !scenario.classes?.length) return ['OK', 'NG']
  return scenario.classes.map((c) => c.id)
}

/**
 * 클래스 값(판정 · 라벨 · 유형 id)을 화면에 보일 이름으로 — 시나리오가 표시 이름을 붙인 클래스는 그 이름, 그 밖은
 * 시나리오 유형의 말(오투입 확인의 일치/불일치, 나머지는 값 그대로). 저장값은 바꾸지 않는다. 대소문자만 다른 값(ML 의 `ng`)은
 * 선언된 클래스 · OK/NG 의 철자로 보인다(같은 클래스다 — `sameClass`).
 */
export function classNameOf(scenario: Pick<Scenario, 'type' | 'classes'> | undefined): (value: string) => string {
  return (value) => {
    const declared = scenario?.classes?.find((c) => sameClass(c.id, value))
    if (declared) return declared.label ?? termOf(declared.id, scenario?.type)
    return termOf(BINARY.find((b) => sameClass(b, value)) ?? value, scenario?.type)
  }
}

const BINARY = ['OK', 'NG', 'MATCH', 'MISMATCH']

/**
 * 라벨 버튼의 색 — `'ok'`(초록) · `'ng'`(빨강). 검사 · 오투입 확인은 값이 `OK` 면 초록, 나머지(불량 유형 · NG)는 빨강이다.
 * 다중 분류는 클래스에 이름으로 정해진 선악이 없다 — **꼭 잡을 값** 클래스만 빨강이고 나머지는 초록이다(결과의 OK/NG 보기와 같다).
 */
export function labelToneOf(
  scenario: Pick<Scenario, 'type' | 'classes'> | undefined,
): (value: string) => 'ok' | 'ng' {
  if (scenario?.type === 'classification')
    return (value) => (scenario.classes?.find((c) => sameClass(c.id, value))?.must_catch === true ? 'ng' : 'ok')
  // 오투입 확인의 판정원 답은 `MATCH` · `MISMATCH` 다(사람 라벨은 저장값 OK/NG) — 좋은 쪽은 `MATCH` 도 같다.
  if (scenario?.type === 'verification') return (value) => (sameClass(value, 'OK') || sameClass(value, 'MATCH') ? 'ok' : 'ng')
  return (value) => (sameClass(value, 'OK') ? 'ok' : 'ng')
}

/** 판정이 없는 레코드인가 — 판정원이 기권했거나 아직 판정하지 못했다. 이때 verdict(NG)는 판정이 아니다. */
export function undecidedText(r: Pick<StoredResult, 'abstained' | 'unjudged'>): string | undefined {
  if (r.unjudged !== undefined) return '판정 못함'
  return r.abstained ? '판단 보류' : undefined
}

/** 레코드가 판정한 클래스 — 불량 유형 시나리오면 `class`, 그 밖은 `verdict` 가 곧 클래스다. */
export function decidedClassOf(r: Pick<StoredResult, 'verdict' | 'class'>): string {
  return r.class ?? r.verdict
}

/** 클래스 이름이 같은가 — ML 은 소문자(`ng`)로 답하기도 해 대소문자를 무시한다(서버 일치 비교와 같다). */
export function sameClass(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

/**
 * operative(사람) 라벨 = history 에서 라벨(`label`)과 거둠(`retract`) 가운데 마지막이 라벨일 때 그 라벨 — 거둔 라벨은 효력이 없다.
 * 이력에 둘 다 없으면 flat label, 그것도 없으면 undefined.
 */
export function operativeLabel(l: StoredLabel | undefined): string | undefined {
  if (!l) return undefined
  const last = [...(l.history ?? [])].reverse().find((e) => e.mode === 'label' || e.mode === 'retract')
  if (last?.mode === 'retract') return undefined
  return last?.label ?? l.label
}

/**
 * 오라클(④-B) 최신 2차 소견 = history 최신 mode:'oracle' 이벤트, 없으면 undefined.
 * operative 가 아니다(D2 위계) — operativeLabel 과 대조해 사람 라벨러 계통편향을 표면화한다.
 */
export function latestOracleOpinion(l: StoredLabel | undefined): string | undefined {
  if (!l) return undefined
  return [...(l.history ?? [])].reverse().find((e) => e.mode === 'oracle')?.label
}

/** 라벨 배열을 image_id → 라벨 맵으로(표 병합용). */
export function labelMapOf(labels: StoredLabel[]): Map<string, StoredLabel> {
  return new Map(labels.map((l) => [l.image_id, l]))
}

/** 판정 클래스와 사람 라벨의 일치 상태(문자열 비교 — 임의 클래스 집합에 일반적). */
export function agreementOf(decided: string, label: string | undefined): 'match' | 'mismatch' | 'unlabeled' {
  if (label === undefined) return 'unlabeled'
  return label === decided ? 'match' : 'mismatch'
}

/** 지금 라벨을 정한 이벤트(마지막 «label») — 누가 · 언제 · 어느 통로로. */
export const operativeEventOf = (label: StoredLabel | undefined) => label?.history?.filter((e) => e.mode === 'label').at(-1)
