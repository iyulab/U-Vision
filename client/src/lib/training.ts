import type { TrainingReadiness, TrainingRun } from './types'

/** 학습 준비 신호를 한 줄로 — 메트릭 탭이 보인다. `ready` 는 관리자가 할 일이 생긴 상태다. */
export function readinessLine(
  r: TrainingReadiness,
  nameOf: (id: string) => string = (id) => id,
): { tone: 'ready' | 'pending'; text: string } {
  const line = readinessCore(r, nameOf)
  // 지운 클래스의 라벨은 학습에 들지 않는다 — 수를 덧붙여 «왜 표본이 줄었나» 를 화면에서 읽게 한다.
  return r.dropped_undeclared === undefined
    ? line
    : { ...line, text: `${line.text} · 지운 클래스의 라벨 ${r.dropped_undeclared}건 제외` }
}

function readinessCore(
  r: TrainingReadiness,
  nameOf: (id: string) => string,
): { tone: 'ready' | 'pending'; text: string } {
  const perClass = r.classes.map((c) => `${nameOf(c.id)} ${c.count}/${r.min_per_class}`).join(' · ')
  if (r.active_version === undefined) {
    return r.build_ready
      ? { tone: 'ready', text: `첫 전용 모델을 빌드할 수 있습니다 — ${perClass}` }
      : { tone: 'pending', text: `전용 모델 빌드까지 사람 확인 라벨이 더 필요합니다 — ${perClass}` }
  }
  if (r.new_labels_since_model === undefined)
    return { tone: 'pending', text: `모델 ${r.active_version} — 학습한 데이터셋 기록이 없어 새 라벨을 셀 수 없습니다` }
  return r.rebuild_suggested
    ? {
        tone: 'ready',
        text: `모델 ${r.active_version} 이후 새 라벨 ${r.new_labels_since_model}건 — 재빌드를 제안합니다(기준 ${r.rebuild_min_new_labels}건)`,
      }
    : {
        tone: 'pending',
        text: `모델 ${r.active_version} 이후 새 라벨 ${r.new_labels_since_model}건(재빌드 기준 ${r.rebuild_min_new_labels}건)`,
      }
}

/** 학습 한 번의 지표 한 줄 — 서버가 준 것 가운데 사람이 읽을 둘만(정확도 · log_loss). 없으면 빈 문자열. */
export function metricsText(metrics: TrainingRun['metrics']): string {
  if (!metrics) return ''
  const parts: string[] = []
  if (typeof metrics.macro_accuracy === 'number') parts.push(`정확도 ${metrics.macro_accuracy.toFixed(3)}`)
  if (typeof metrics.log_loss === 'number') parts.push(`log_loss ${metrics.log_loss.toFixed(4)}`)
  return parts.join(' · ')
}

/**
 * 최근 학습의 한 줄 — `active` 는 학습기가 아직 일하는 중이라는 뜻이고(콘솔이 다시 읽는다 · 새 학습을 막는다), `candidate` 는 완료해
 * 등록된 후보 판이다(승격은 사람이 한다). 기록이 없으면 `null`.
 */
export function trainingLine(
  runs: readonly TrainingRun[],
): { tone: 'active' | 'done' | 'failed'; text: string; active: boolean; candidate: string | null } | null {
  const latest = runs[0]
  if (!latest) return null
  if (latest.state === 'queued' || latest.state === 'running')
    return { tone: 'active', text: latest.state === 'queued' ? '학습 대기 중…' : '학습 중…', active: true, candidate: null }
  if (latest.state === 'failed')
    return { tone: 'failed', text: `최근 학습 실패${latest.message ? ` — ${latest.message}` : ''}`, active: false, candidate: null }
  const detail = [latest.registered_version && `후보 판 ${latest.registered_version}`, latest.experiment && `실험 ${latest.experiment}`, metricsText(latest.metrics)]
    .filter(Boolean)
    .join(' · ')
  return { tone: 'done', text: `최근 학습 완료${detail ? ` — ${detail}` : ''}`, active: false, candidate: latest.registered_version ?? null }
}
