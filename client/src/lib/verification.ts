import { classColorOf } from './labelColors'
import type { InspectResult, InspectResultV2, Scenario, ScenarioClass } from './types'

/**
 * 검사 시나리오의 클래스에 반응(`alert`)이 하나라도 정해졌으면 그 클래스 목록, 아니면 null — 배지가 판정된 클래스의 반응 · 식별 색을
 * 풀 때 쓴다. 다중 분류 · 오투입 확인은 대상이 아니다.
 */
export function reactionClassesOf(scenario: Pick<Scenario, 'type' | 'classes'>): ScenarioClass[] | null {
  if (scenario.type !== undefined && scenario.type !== null && scenario.type !== 'inspection') return null
  const classes = scenario.classes ?? []
  return classes.some((c) => c.alert === 'notice' || c.alert === 'stop') ? classes : null
}

/** 오투입 확인 시나리오인가 — 기대 품번을 받아 결과 v2 경로로 판정한다. */
export function isVerification(scenario: Pick<Scenario, 'type'>): boolean {
  return scenario.type === 'verification'
}

/**
 * 결과 v2 → 운영 화면의 판정 결과. 운영 화면은 OK/NG 축으로 상태를 다루므로 좋은 쪽(OK · 일치)만 OK 에, 불일치 ·
 * 불량 유형은 모두 NG 쪽(놓치면 안 되는 값)에 두고, 표시용 클래스(`class_label`)를 함께 싣는다.
 *
 * 다중 분류(`classes` 를 주면)는 클래스가 값 중립이라 이름으로 선악을 가릴 수 없다 — 서버가 결과 v2 의 `verdict` 로 OK/NG 보기
 * (꼭 잡을 값이면 NG, 아니면 OK)를 싣는다. 이 함수는 그 값을 읽기만 하고, 답에 없으면 NG(안전한 쪽 — 차단)다.
 * `classes` 는 표시 이름(`class_name`, 시나리오가 붙인 이름 없으면 id)을 풀 때만 쓴다.
 */
export function toInspectResult(v2: InspectResultV2, classes?: ScenarioClass[], palette?: ScenarioClass[]): InspectResult {
  // 기권 — 판정이 없다. 클래스 · 색 · 반응 없이 fail-closed 보기(NG)와 검토 대기만 옮긴다.
  if (v2.abstained)
    return {
      verdict: 'NG',
      abstained: true,
      findings: v2.findings ?? '',
      confidence: 0,
      timestamp: v2.timestamp,
      image_id: v2.decision_id,
      requires_review: true,
      ...(v2.ml ? { ml: v2.ml } : {}),
      posture: v2.posture ?? 'review_block',
    }
  const decided =
    classes && v2.class !== undefined
      ? classes.find((c) => c.id.toLowerCase() === v2.class!.toLowerCase())
      : undefined
  const verdict = classes ? (v2.verdict ?? 'NG') : v2.class === 'OK' || v2.class === 'MATCH' ? 'OK' : 'NG'
  return {
    verdict,
    ...(classes ? { class_name: decided?.label ?? decided?.id ?? v2.class ?? '?' } : {}),
    ...(classes && decided ? { class_color: classColorOf(classes, decided.id) } : {}),
    // 검사 클래스의 식별 색(반응 때문에 v2 로 부른 검사) — OK/NG 는 이름 규칙 그대로, 색만 시나리오 것을 쓴다.
    ...(!classes && palette && v2.class !== undefined ? colorOf(palette, v2.class) : {}),
    ...(v2.alert === 'notice' || v2.alert === 'stop' ? { alert: v2.alert } : {}),
    findings: v2.findings ?? '',
    confidence: v2.confidence ?? 0,
    timestamp: v2.timestamp,
    image_id: v2.decision_id,
    requires_review: v2.requires_review,
    ...(v2.ml ? { ml: v2.ml } : {}),
    ...(v2.agreement !== undefined ? { agreement: v2.agreement } : {}),
    posture: v2.posture,
    contested_by: v2.contested_by,
    class_label: v2.class,
    ...(v2.unlisted_anomaly ? { unlisted_anomaly: v2.unlisted_anomaly } : {}),
    ...(v2.vlm ? { vlm: v2.vlm } : {}),
    ...(v2.unanswered ? { unanswered: v2.unanswered } : {}),
    ...(v2.settled_by ? { settled_by: v2.settled_by } : {}),
  }
}

// 검사는 OK/NG 가 상태색으로 읽힌다 — 자동 팔레트로 OK 를 다른 색으로 칠하지 않고, 사람이 색을 정한 클래스만 그 색을 쓴다.
function colorOf(palette: ScenarioClass[], classId: string): { class_color?: string } {
  const decided = palette.find((c) => c.id.toLowerCase() === classId.toLowerCase())
  const color = decided?.color ? classColorOf(palette, decided.id) : undefined
  return color ? { class_color: color } : {}
}

/**
 * 판정 배지 문구 — 오투입 확인은 일치/불일치, 검사는 OK/NG, 기권은 «판단 보류». 다중 분류의 클래스는 값 중립이라 «꼭 잡을 값» 이 아니어도
 * 좋다는 뜻의 ✅ 를 붙이지 않는다(폐기 등급이 초록 체크로 읽힌다).
 */
export function verdictLabel(
  result: Pick<InspectResult, 'verdict' | 'class_label' | 'class_name' | 'abstained'>,
): string {
  if (result.abstained) return '⚠ 판단 보류'
  if (result.class_name !== undefined) return result.verdict === 'NG' ? `❌ ${result.class_name}` : result.class_name
  if (result.class_label === 'MATCH') return '✅ 일치'
  if (result.class_label === 'MISMATCH') return '❌ 불일치'
  return result.verdict === 'NG' ? '❌ NG' : '✅ OK'
}

/** 짧은 판정 문구(목록용) — 오투입은 일치/불일치, 검사는 OK/NG, 기권은 «판단 보류». */
export function shortVerdictLabel(
  result: Pick<InspectResult, 'verdict' | 'class_label' | 'class_name' | 'abstained'>,
): string {
  if (result.abstained) return '판단 보류'
  if (result.class_name !== undefined) return result.class_name
  if (result.class_label === 'MATCH') return '일치'
  if (result.class_label === 'MISMATCH') return '불일치'
  return result.verdict
}

/**
 * 결과 표 · 상세의 판정 알약 문구 — 본문 `text` 와 덧붙이는 `detail`. 검사 · 오투입 확인은 OK/NG(일치/불일치)가 본문이고 NG 가
 * 유형으로 나뉘면 그 유형이 덧붙는다. **다중 분류는 클래스가 본체**라 클래스 이름이 본문이다(저장된 OK/NG 는 «꼭 잡을 값인가»
 * 보기일 뿐이라 알약 색만 정한다). 레코드에 클래스가 없으면(옛 레코드) OK/NG 로 돌아간다.
 */
export function verdictPillText(
  verdict: string,
  decidedClass: string | undefined,
  scenarioType: Scenario['type'] | undefined,
  nameOf: (value: string) => string,
  /** 판정이 없는 레코드면 그 말(`undecidedText`) — verdict(NG)는 판정이 아니라 안전한 쪽 보기다. */
  undecided?: string,
): { text: string; detail?: string } {
  if (undecided !== undefined) return { text: undecided }
  if (scenarioType === 'classification' && decidedClass !== undefined) return { text: nameOf(decidedClass) }
  return {
    text: termOf(verdict, scenarioType),
    ...(verdict === 'NG' && decidedClass !== undefined ? { detail: nameOf(decidedClass) } : {}),
  }
}

/**
 * 저장된 OK/NG 값(판정 · 사람 라벨)을 시나리오 유형의 말로 — 오투입 확인은 일치/불일치. 저장값은 바꾸지 않는다:
 * 라벨 · 일치 판정 · 메트릭은 계속 OK/NG 축으로 돈다.
 */
export function termOf(value: string, scenarioType?: Scenario['type']): string {
  if (scenarioType !== 'verification') return value
  if (value === 'OK') return '일치'
  if (value === 'NG') return '불일치'
  return value
}
