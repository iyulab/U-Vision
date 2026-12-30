import { DetectionUnavailableError } from './api'
import type { InspectionPhase } from './capturePolicy'
import type { MlResult } from './types'

/** trigger 실행 중 에러를 표시 상태로 분류한 결과(③.5 E2). */
export interface TriggerErrorState {
  phase: InspectionPhase
  error: string | null
  /** `held` — 사진이 서버에 남아 판정원이 돌아오면 그 기록을 판정할 수 있다. */
  unavailable: { reason: string; mlHint?: MlResult; held?: boolean } | null
}

/**
 * trigger 중 발생한 에러를 phase/표시 상태로 분류(③.5 E2) — fail-closed(판정 불가)와
 * transient 오류를 구분한다. useInspection 의 catch 는 이 순수 함수를 호출하는 얇은 배선이다.
 */
export function classifyTriggerError(e: unknown): TriggerErrorState {
  if (e instanceof DetectionUnavailableError)
    return {
      phase: 'unavailable',
      error: null,
      unavailable: { reason: e.reason, mlHint: e.mlHint, held: e.record !== undefined },
    }
  return {
    phase: 'error',
    error: e instanceof Error ? e.message : '판정 실패',
    unavailable: null,
  }
}
