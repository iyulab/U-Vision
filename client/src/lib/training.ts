import type { TrainingAutoStatus, TrainingList, TrainingReadiness, TrainingRun } from './types'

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
  const left = r.selection?.untaught?.map((c) => nameOf(c.id)).join(' · ')
  if (r.active_version === undefined) {
    return r.build_ready
      ? { tone: 'ready', text: `첫 전용 모델을 빌드할 수 있습니다${left ? `(아직 빼는 클래스: ${left})` : ''} — ${perClass}` }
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

/** 학습기가 이만큼 답하지 않으면 콘솔이 «멈춤» 으로 본다(시안 ⑦ — 응답 없음 10분). */
export const STALL_MS = 10 * 60 * 1000

/**
 * 진행 중인 학습의 경과와 학습기의 마지막 응답 — `stalled` 는 학습기가 {@link STALL_MS} 넘게 답하지 않았다는 뜻이다(한 번도 답하지 않았으면
 * 시작 시각부터 잰다). 끝난 학습이면 `null`.
 */
export function trainingPulse(
  run: TrainingRun,
  now: number,
): { elapsedMin: number; seenAgoMin: number | null; stalled: boolean } | null {
  if (run.state !== 'queued' && run.state !== 'running') return null
  const started = Date.parse(run.started_at)
  const seen = run.learner_seen_at ? Date.parse(run.learner_seen_at) : null
  const quietSince = seen ?? started
  return {
    elapsedMin: Math.max(0, Math.floor((now - started) / 60000)),
    seenAgoMin: seen === null ? null : Math.max(0, Math.floor((now - seen) / 60000)),
    stalled: now - quietSince > STALL_MS,
  }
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
    return {
      tone: 'active',
      text: latest.cancel_requested_at ? '취소 요청됨 — 학습기가 멈추기를 기다립니다…' : latest.state === 'queued' ? '학습 대기 중…' : '학습 중…',
      active: true,
      candidate: null,
    }
  if (latest.state === 'cancelled')
    return { tone: 'done', text: `최근 학습을 취소했습니다${latest.cancelled_by ? ` (${latest.cancelled_by})` : ''}`, active: false, candidate: null }
  if (latest.state === 'failed' && latest.abandoned_by !== undefined)
    return {
      tone: 'failed',
      text: `최근 학습을 멈춘 것으로 처리했습니다${latest.abandoned_by ? ` (${latest.abandoned_by})` : ''} — 학습기 쪽 작업은 끝날 때까지 돌 수 있습니다`,
      active: false,
      candidate: null,
    }
  if (latest.state === 'failed')
    return { tone: 'failed', text: `최근 학습 실패${latest.message ? ` — ${latest.message}` : ''}`, active: false, candidate: null }
  const detail = [latest.registered_version && `후보 판 ${latest.registered_version}`, latest.experiment && `실험 ${latest.experiment}`, metricsText(latest.metrics)]
    .filter(Boolean)
    .join(' · ')
  return { tone: 'done', text: `최근 학습 완료${detail ? ` — ${detail}` : ''}`, active: false, candidate: latest.registered_version ?? null }
}

/** 학습 한 번을 누가 왜 시작했나 — 엔진이 스스로 시작했으면 그 근거, 사람이 시작했으면 `null`. */
export function autoStartText(run: TrainingRun, nameOf: (id: string) => string = (id) => id): string | null {
  const a = run.auto
  if (!a) return null
  if (a.why === 'first_build') return `자동 시작 — 두 클래스 이상이 기준 ${a.threshold}장을 채워 첫 모델`
  return a.why === 'new_class'
    ? `자동 시작 — 새로 배울 클래스(${(a.classes ?? []).map(nameOf).join(' · ')})가 기준 ${a.threshold}장을 채움`
    : `자동 시작 — 새 라벨 ${a.new_labels}장(기준 ${a.threshold}장)`
}

/** 시각을 «12월 4일 오후 3:20» 꼴로 — 기기 표준시. */
function when(iso: string): string {
  return new Date(iso).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

/**
 * 자동 재학습의 지금 판정을 학습 칸의 한 줄로 — 서버가 계산한 판정(`training.auto`)을 옮기기만 한다(콘솔이 따로 계산하지 않는다).
 * `warn` 은 마지막 자동 시작이 실패한 경우.
 */
export function autoLine(a: TrainingAutoStatus | undefined): { text: string; tone: 'on' | 'off' | 'warn' } | null {
  if (!a) return null
  if (!a.enabled) return { text: '자동 재학습 꺼짐 — 학습은 «학습 시작» 으로만 합니다(설정 UVision:Training:AutoRetrain).', tone: 'off' }
  const rule = `자동 재학습 켜짐 · ${a.check_minutes}분마다 점검 · 학습 사이 최소 ${a.min_interval_hours}시간`
  const now = autoNow(a)
  const failed = a.last_attempt?.outcome === 'failed' ? ` 마지막 자동 시작이 실패했습니다(${when(a.last_attempt.at)})${a.last_attempt.detail ? ` — ${a.last_attempt.detail}` : ''}.` : ''
  return { text: `${rule}. ${now}${failed}`, tone: failed ? 'warn' : 'on' }
}

function autoNow(a: TrainingAutoStatus): string {
  switch (a.why) {
    case 'in_flight':
      return '진행 중인 학습이 끝나면 다시 봅니다.'
    case 'interval':
      return a.next_eligible_at ? `${when(a.next_eligible_at)} 부터 다시 봅니다.` : '최소 간격이 지나면 다시 봅니다.'
    case 'new_labels':
      return `마지막 학습 이후 새 라벨 ${a.new_labels}장이 기준(${a.threshold}장)에 닿아 다음 점검에서 시작합니다.`
    case 'not_enough_labels':
      return `마지막 학습 이후 새 라벨 ${a.new_labels ?? 0}/${a.threshold}장 — 기준에 닿으면 스스로 시작합니다.`
    case 'first_build':
      return `두 클래스 이상이 기준 ${a.threshold}장을 채워 다음 점검에서 첫 모델을 학습합니다.`
    case 'new_class':
      return `모델이 아직 모르는 클래스가 기준 ${a.threshold}장을 채워 다음 점검에서 다시 학습합니다.`
    case 'first_build_not_ready':
      return `첫 모델은 두 클래스가 ${a.threshold}장씩 모이면 스스로 학습합니다(지금 둘째 클래스 ${a.new_labels ?? 0}장).`
    case 'basis_unknown':
      return '지금 모델이 어떤 데이터로 학습했는지 몰라 새 라벨을 셀 수 없습니다 — 스스로 시작하지 않습니다(«학습 시작» 으로).'
    default:
      return ''
  }
}

/** 마지막 학습이 이 목록을 읽기 1분 안에 끝났는가 — 두 시각 모두 서버의 것이라 기기 시계가 틀려도 같다. */
export function finishedJustNow(list: Pick<TrainingList, 'runs' | 'checked_at'>): boolean {
  const end = list.runs[0]?.completed_at
  return end !== undefined && !!list.checked_at && Date.parse(list.checked_at) - Date.parse(end) < 60_000
}
