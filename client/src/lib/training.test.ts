import { describe, expect, it } from 'vitest'

import { autoLine, autoStartText, metricsText, readinessLine, trainingLine, trainingPulse } from './training'
import type { TrainingAutoStatus, TrainingReadiness, TrainingRun } from './types'

const base: TrainingReadiness = {
  scenario_id: 's',
  classes: [
    { id: 'OK', count: 40 },
    { id: 'NG', count: 12 },
  ],
  min_per_class: 30,
  rebuild_min_new_labels: 30,
}

describe('readinessLine', () => {
  it('클래스별 개수를 표시 이름으로 보인다', () => {
    const line = readinessLine({ ...base, build_ready: false }, (id) => (id === 'NG' ? '불량' : id))
    expect(line.text).toContain('OK 40/30 · 불량 12/30')
  })

  it('모델 없음 — 기준 미달이면 라벨이 더 필요, 닿으면 빌드 가능', () => {
    expect(readinessLine({ ...base, build_ready: false })).toEqual({
      tone: 'pending',
      text: '전용 모델 빌드까지 사람 확인 라벨이 더 필요합니다 — OK 40/30 · NG 12/30',
    })
    expect(readinessLine({ ...base, build_ready: true }).tone).toBe('ready')
    const partly = { ok_ratio_cap: 3, hard_negatives: 0, dropped_conflicted: 0, dropped_ok_over_cap: 0, untaught: [{ id: 'dent', count: 2 }] }
    expect(readinessLine({ ...base, build_ready: true, selection: partly }).text).toContain('첫 전용 모델을 빌드할 수 있습니다(아직 빼는 클래스: dent)')
  })

  it('모델 있음 — 새 라벨 수와 재빌드 제안', () => {
    expect(readinessLine({ ...base, active_version: 'v2', new_labels_since_model: 31, rebuild_suggested: true })).toEqual({
      tone: 'ready',
      text: '모델 v2 이후 새 라벨 31건 — 재빌드를 제안합니다(기준 30건)',
    })
    expect(readinessLine({ ...base, active_version: 'v2', new_labels_since_model: 3, rebuild_suggested: false }).tone).toBe('pending')
  })

  it('지운 클래스의 라벨이 빠졌으면 그 수를 덧붙이고, 없으면 문구가 그대로다', () => {
    expect(readinessLine({ ...base, build_ready: false, dropped_undeclared: 3 }).text).toMatch(/ · 지운 클래스의 라벨 3건 제외$/)
    expect(readinessLine({ ...base, build_ready: false }).text).not.toContain('지운 클래스')
  })

  it('모델이 배운 데이터셋을 모르면 세지 않는다', () => {
    expect(readinessLine({ ...base, active_version: 'v1' }).text).toContain('셀 수 없습니다')
  })
})

describe('trainingLine', () => {
  const base = { run_id: 'r', scenario_id: 's', export_id: 'e', job_id: 'j', model_name: 'uv-s', started_by: '', started_at: 't', updated_at: 't' }

  it('기록이 없으면 null', () => {
    expect(trainingLine([])).toBeNull()
  })

  it('진행 중(대기 · 학습 중)은 active', () => {
    expect(trainingLine([{ ...base, state: 'queued' }])).toMatchObject({ active: true, tone: 'active', text: '학습 대기 중…' })
    expect(trainingLine([{ ...base, state: 'running' }])).toMatchObject({ active: true, text: '학습 중…' })
  })

  it('완료는 후보 판 · 실험 · 지표를 담고 후보를 돌려준다', () => {
    const line = trainingLine([{ ...base, state: 'completed', registered_version: 'v2', experiment: 'exp-9', metrics: { macro_accuracy: 0.5 } }])
    expect(line).toMatchObject({ active: false, tone: 'done', candidate: 'v2' })
    expect(line?.text).toBe('최근 학습 완료 — 후보 판 v2 · 실험 exp-9 · 정확도 0.500')
  })

  it('실패는 이유를 담는다 · 최근 것만 본다', () => {
    const line = trainingLine([{ ...base, state: 'failed', message: '왜' }, { ...base, state: 'completed', registered_version: 'v1' }])
    expect(line).toMatchObject({ tone: 'failed', candidate: null })
    expect(line?.text).toBe('최근 학습 실패 — 왜')
  })
})

describe('metricsText', () => {
  it('정확도 · log_loss 만, 없으면 빈 문자열', () => {
    expect(metricsText(undefined)).toBe('')
    expect(metricsText({ other: 1 })).toBe('')
    expect(metricsText({ macro_accuracy: 1, log_loss: 0.02256444 })).toBe('정확도 1.000 · log_loss 0.0226')
  })
})

describe('trainingPulse', () => {
  const base = { run_id: 'r', scenario_id: 's', export_id: 'e', job_id: 'j', model_name: 'm', started_by: '', updated_at: '2026-12-03T10:00:00Z' }
  const t0 = Date.parse('2026-12-03T10:00:00Z')

  it('끝난 학습은 null', () => {
    expect(trainingPulse({ ...base, state: 'completed', started_at: '2026-12-03T10:00:00Z' }, t0)).toBeNull()
  })

  it('학습기가 한 번도 답하지 않았으면 시작부터 잰다', () => {
    const run = { ...base, state: 'queued', started_at: '2026-12-03T10:00:00Z' } as const
    expect(trainingPulse(run, t0 + 9 * 60000)).toEqual({ elapsedMin: 9, seenAgoMin: null, stalled: false })
    expect(trainingPulse(run, t0 + 11 * 60000)?.stalled).toBe(true)
  })

  it('마지막 응답이 10분 안이면 오래 돌아도 멈춤이 아니다', () => {
    const run = { ...base, state: 'running', started_at: '2026-12-03T10:00:00Z', learner_seen_at: '2026-12-03T11:55:00Z' } as const
    expect(trainingPulse(run, t0 + 120 * 60000)).toEqual({ elapsedMin: 120, seenAgoMin: 5, stalled: false })
  })
})

describe('자동 재학습 — 서버 판정을 옮긴 한 줄', () => {
  const status = (over: Partial<TrainingAutoStatus> = {}): TrainingAutoStatus => ({
    enabled: true,
    start: false,
    why: 'not_enough_labels',
    new_labels: 12,
    threshold: 30,
    min_interval_hours: 24,
    check_minutes: 10,
    ...over,
  })

  it('켜져 있으면 규칙과 지금의 판정 — 새 라벨 수와 기준', () => {
    expect(autoLine(status())).toEqual({
      text: '자동 재학습 켜짐 · 10분마다 점검 · 학습 사이 최소 24시간. 마지막 학습 이후 새 라벨 12/30장 — 기준에 닿으면 스스로 시작합니다.',
      tone: 'on',
    })
    expect(autoLine(status({ start: true, why: 'new_labels', new_labels: 31 }))?.text).toContain('새 라벨 31장이 기준(30장)에 닿아 다음 점검에서 시작합니다')
    expect(autoLine(status({ why: 'basis_unknown', new_labels: undefined }))?.text).toContain('스스로 시작하지 않습니다')
  })

  it('마지막 자동 시작이 실패했으면 그 사정을 경고로', () => {
    const line = autoLine(status({ why: 'interval', next_eligible_at: '2026-12-05T03:00:00Z', last_attempt: { at: '2026-12-04T03:00:00Z', outcome: 'failed', detail: '학습기가 학습을 시작하지 못했다: 연결 거부' } }))
    expect(line?.tone).toBe('warn')
    expect(line?.text).toContain('마지막 자동 시작이 실패했습니다')
    expect(line?.text).toContain('연결 거부')
  })

  it('꺼져 있으면 그렇다고, 판정이 없으면 줄도 없다', () => {
    expect(autoLine(status({ enabled: false }))?.tone).toBe('off')
    expect(autoLine(undefined)).toBeNull()
  })

  it('엔진이 시작한 학습만 근거를 보인다', () => {
    const run = { run_id: 'r', scenario_id: 's', state: 'completed', export_id: 'e', model_name: 'm', started_by: '', started_at: '', updated_at: '' } as TrainingRun
    expect(autoStartText(run)).toBeNull()
    expect(autoStartText({ ...run, auto: { why: 'new_labels', new_labels: 31, threshold: 30 } })).toBe('자동 시작 — 새 라벨 31장(기준 30장)')
    expect(autoStartText({ ...run, auto: { why: 'first_build', new_labels: 64, threshold: 30 } })).toBe('자동 시작 — 두 클래스 이상이 기준 30장을 채워 첫 모델')
    expect(autoStartText({ ...run, auto: { why: 'new_class', new_labels: 31, threshold: 30, classes: ['dent'] } }, () => '찍힘')).toBe(
      '자동 시작 — 새로 배울 클래스(찍힘)가 기준 30장을 채움',
    )
  })
})
