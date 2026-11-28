import { CLASS_ID, CLASS_LABEL } from './defectClasses'
import { isClassColor, type ClassAlert, type ClassColor } from './labelColors'
import type { Scenario, ScenarioClass } from './types'

/** 서버 클래스 설명 길이 상한(`EffectiveScenario.MaxClassDescription`)과 같다 — VLM 프롬프트에 실리므로 짧게 닫는다. */
export const MAX_CLASS_DESCRIPTION = 400

/** 서버 클래스 설명 규칙과 같다 — 앞뒤 공백 · 제어문자(줄바꿈 포함) 없이 1~400자. */
const CLASS_DESCRIPTION = /^(?=\S)[^\p{C}]{1,400}(?<=\S)$/u

/**
 * 다중 분류(`classification`) 시나리오인가 — 정상이 여럿이거나 품번 · 품종 · 판독처럼 값 중립인 클래스 중 하나를 고르는 유형.
 * 서버는 결과 v2 로만 이 유형을 받는다(v1 `/inspect` 는 거절).
 */
export function isClassification(scenario: Pick<Scenario, 'type'>): boolean {
  return scenario.type === 'classification'
}

/** 클래스 편집기의 한 줄 — 사용자가 치는 대로(문자열)다. 비어 있음이 «생략» 이라 숫자 · null 로 바꾸지 않는다. */
export interface ClassDraft {
  id: string
  label: string
  description: string
  /** 이 클래스를 아래 단(전용 ML · 기억)이 확정해도 되는가. */
  settleable: boolean
  /** 놓치면 안 되는 클래스인가 — 결과의 OK/NG 보기와 NG 재현율이 이 값을 따른다. */
  mustCatch: boolean
  /** 식별 색 토큰 — 비면(null) 화면이 클래스 순서대로 고른다. */
  color: ClassColor | null
  /** 이 클래스로 판정되면 운영 화면의 반응. */
  alert: ClassAlert
  /** 수정을 시작할 때 이미 저장돼 있던 클래스 — id 는 기준 이미지 폴더 · 기억의 이름이라 그 뒤로 고치지 않는다. */
  saved: boolean
}

/** 새 시나리오의 시작 모양 — 둘 이상이 필요하니 빈 줄 둘. */
export function emptyClassDrafts(): ClassDraft[] {
  return [blankClass(), blankClass()]
}

export function blankClass(): ClassDraft {
  return { id: '', label: '', description: '', settleable: false, mustCatch: false, color: null, alert: 'none', saved: false }
}

/** 저장된 시나리오 → 편집기 줄. 선별이 아니면 빈 줄 둘(유형을 선별로 바꿀 때의 시작점). */
export function classDraftsOf(scenario: Pick<Scenario, 'type' | 'classes'>): ClassDraft[] {
  if (!isClassification(scenario) || !scenario.classes?.length) return emptyClassDrafts()
  return scenario.classes.map(draftOf)
}

function draftOf(c: ScenarioClass): ClassDraft {
  return {
    id: c.id,
    label: c.label ?? '',
    description: c.description ?? '',
    settleable: c.settleable === true,
    mustCatch: c.must_catch === true,
    color: c.color !== undefined && isClassColor(c.color) ? c.color : null,
    alert: c.alert === 'notice' || c.alert === 'stop' ? c.alert : 'none',
    saved: true,
  }
}

/**
 * 검사(`inspection`)의 시작 줄 — 정상 `OK`(아래 단이 확정해도 됨) 하나와 불량 `NG`(꼭 잡을 값) 하나. 서버가 `classes` 없는 검사에서
 * 파생하는 값과 같아, 이 모양 그대로면 저장이 `classes` 를 보내지 않는다(파일이 그대로).
 */
export function emptyInspectionDrafts(): ClassDraft[] {
  return [
    { ...blankClass(), id: 'OK', settleable: true },
    { ...blankClass(), id: 'NG', mustCatch: true },
  ]
}

/**
 * 저장된 검사 시나리오 → 편집기 줄. 정상 줄(`OK`)이 맨 위 하나이고 나머지는 불량 유형이다. 검사의 확정 권한은 줄의 자리가 정한다 —
 * 정상은 언제나 확정 허용, 불량 유형은 언제나 꼭 잡을 값(서버 `Validate` 가 그 밖을 거절한다). 검사가 아니면 시작 줄(유형을 검사로 바꿀 때).
 */
export function inspectionDraftsOf(scenario: Pick<Scenario, 'type' | 'classes'>): ClassDraft[] {
  if ((scenario.type ?? 'inspection') !== 'inspection') return emptyInspectionDrafts()
  if (!scenario.classes?.length) return emptyInspectionDrafts().map((d) => ({ ...d, saved: true }))
  const ok = scenario.classes.find((c) => c.id === 'OK')
  const defects = scenario.classes.filter((c) => c.id !== 'OK')
  return [
    { ...(ok ? draftOf(ok) : { ...blankClass(), id: 'OK', saved: true }), settleable: true, mustCatch: false },
    ...defects.map((c) => ({ ...draftOf(c), settleable: false, mustCatch: true })),
  ]
}

/** 검사 편집기 줄의 거부 사유 — 서버 검사 분기와 같다(정상 줄 맨 위 · 불량 유형 하나 이상 · OK 는 유형이 아님 + 줄 공통 규칙). */
export function inspectionDraftsError(drafts: ClassDraft[]): string | null {
  const [ok, ...defects] = drafts
  if (ok?.id !== 'OK') return '정상(OK) 줄이 맨 위에 있어야 한다'
  if (defects.length === 0) return '불량 유형이 하나 이상 있어야 한다'
  if (defects.some((d) => d.id.trim().toUpperCase() === 'OK')) return 'OK 는 불량 유형이 아니다'
  return rowsError(drafts)
}

/**
 * 검사 저장이 보낼 `classes` — 수정 시작 때의 줄과 같으면 보내지 않는다(undefined: 서버가 저장된 값 · 파생 OK/NG 를 그대로 둔다).
 * 시작 줄이 파생값과 같아 아무것도 고치지 않은 저장과 새 시나리오의 기본 줄은 `classes` 를 파일에 쓰지 않는다.
 */
export function inspectionClassesToSend(drafts: ClassDraft[], original: ClassDraft[]): ScenarioClass[] | undefined {
  const next = classesOfInspectionDrafts(drafts)
  return JSON.stringify(next) === JSON.stringify(classesOfInspectionDrafts(original)) ? undefined : next
}

/** 검사 편집기 줄 → 시나리오 `classes` — 확정 권한은 줄의 자리로 정해 보낸다(화면이 플래그를 바꿀 수 없다). */
export function classesOfInspectionDrafts(drafts: ClassDraft[]): ScenarioClass[] {
  return classesOfDrafts(drafts.map((d, i) => ({ ...d, settleable: i === 0, mustCatch: i > 0 })))
}

/**
 * 서버가 거부할 입력을 보내기 전에 사유와 함께 막는다 — 사유가 없으면 null. 서버 `EffectiveScenario.Validate` 의
 * 선별 분기와 같은 규칙이다(둘 이상 · id 형식 · 겹침 · 표시 이름 · 설명 · settleable 과 must_catch 동시 금지).
 */
export function classDraftsError(drafts: ClassDraft[]): string | null {
  if (drafts.length < 2) return '클래스는 둘 이상이어야 한다'
  return rowsError(drafts)
}

/** 줄 공통 규칙 — id 형식 · 표시 이름 · 설명 · 플래그 동시 금지 · id · 표시 이름 겹침. */
function rowsError(drafts: ClassDraft[]): string | null {
  for (const d of drafts) {
    const id = d.id.trim()
    if (!CLASS_ID.test(id)) return `클래스 id 는 영문 · 숫자 · '_' · '-' 로 64자까지: ${id === '' ? '(빈 칸)' : id}`
    const label = d.label.trim()
    if (label !== '' && !CLASS_LABEL.test(label)) return `표시 이름은 1~32자, ',' · '=' 없이: ${id}`
    const description = d.description.trim()
    if (description !== '' && !CLASS_DESCRIPTION.test(description))
      return `설명은 ${MAX_CLASS_DESCRIPTION}자까지, 줄바꿈 없이: ${id}`
    if (d.settleable && d.mustCatch) return `확정 허용과 꼭 잡을 값은 함께 켤 수 없다: ${id}`
  }
  const ids = drafts.map((d) => d.id.trim().toLowerCase())
  if (new Set(ids).size !== ids.length) return '클래스 id 가 겹친다(대소문자 무시)'
  const labels = drafts.map((d) => d.label.trim().toLowerCase()).filter((l) => l !== '')
  if (new Set(labels).size !== labels.length) return '표시 이름이 겹친다'
  return null
}

/** 편집기 줄 → 시나리오 `classes`. 비운 표시 이름 · 설명은 보내지 않고, 꺼진 플래그도 보내지 않는다(저장 파일을 간결하게). */
export function classesOfDrafts(drafts: ClassDraft[]): ScenarioClass[] {
  return drafts.map((d) => {
    const label = d.label.trim()
    const description = d.description.trim()
    return {
      id: d.id.trim(),
      ...(label !== '' ? { label } : {}),
      ...(description !== '' ? { description } : {}),
      ...(d.settleable ? { settleable: true } : {}),
      ...(d.mustCatch ? { must_catch: true } : {}),
      ...(d.color !== null ? { color: d.color } : {}),
      ...(d.alert !== 'none' ? { alert: d.alert } : {}),
    }
  })
}

/** 저장된 시나리오와 편집기 줄이 같은가 — 같으면 classes 를 다시 보내지 않는다(서버는 생략하면 저장된 값을 그대로 둔다). */
export function sameClassDrafts(a: ClassDraft[], b: ClassDraft[]): boolean {
  return JSON.stringify(classesOfDrafts(a)) === JSON.stringify(classesOfDrafts(b))
}

/** 목록 배지용 요약 — «품번 A · 품번 B» 처럼 표시 이름이 있으면 그 이름. */
export function classSummary(scenario: Pick<Scenario, 'classes'>): string {
  return (scenario.classes ?? []).map((c) => c.label ?? c.id).join(' · ')
}
