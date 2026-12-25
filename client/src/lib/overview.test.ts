import { describe, expect, it } from 'vitest'

import { overview } from './overview'
import type { AuthorityState, ModelDuel, ModelDuelStatus, ModelList, ModelSwapStatus, TrainingList, TrainingReadiness, TrainingRun } from './types'

const readiness = (over: Partial<TrainingReadiness> = {}): TrainingReadiness => ({
  scenario_id: 's1',
  classes: [
    { id: 'OK', count: 30 },
    { id: 'NG', count: 12 },
  ],
  min_per_class: 20,
  build_ready: false,
  rebuild_min_new_labels: 50,
  ...over,
})

const run = (over: Partial<TrainingRun> = {}): TrainingRun => ({
  run_id: 'r1',
  scenario_id: 's1',
  state: 'completed',
  export_id: 'e1',
  model_name: 'm',
  job_id: 'j',
  started_by: '',
  started_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  ...over,
})

const training = (runs: TrainingRun[], enabled = true): TrainingList => ({ enabled, provider: enabled ? 'mloop' : 'none', runs, checked_at: null })

const models = (over: Partial<ModelList> = {}): ModelList =>
  ({ active_version: null, previous_version: null, versions: [], ...over }) as ModelList

const authority = (over: Partial<AuthorityState> = {}): AuthorityState =>
  ({ scenario_id: 's1', stage: 'advisory', previous_stage: null, updated_at: '', updated_by: '', reason: null, history: [], ...over }) as AuthorityState

describe('개요 — 다섯 칸', () => {
  it('라벨 · 데이터셋 · 학습 · 모델 판 · 권한 칸이 상태 칩과 함께 있다', () => {
    const { cells } = overview({
      readiness: readiness(),
      datasets: { datasets: [] },
      training: training([]),
      models: models(),
      authority: authority(),
    })
    expect(cells.map((c) => [c.title, c.chip])).toEqual([
      ['라벨', '부족'],
      ['데이터셋', '없음'],
      ['학습', '없음'],
      ['모델 판', '없음'],
      ['권한', '의견(현재 기본)'],
    ])
    expect(cells[0].detail).toBe('학습에 쓸 확정 라벨 42장 · 클래스 2개 · 가장 적은 클래스 12/20')
  })

  it('학습기가 꺼져 있으면 «꺼짐» 칩(오류가 아니다)과 켜는 설정의 이름 — 연결 상태로 간다', () => {
    const cell = overview({ readiness: undefined, datasets: undefined, training: training([], false), models: undefined, authority: undefined }).cells[2]
    expect(cell.chip).toBe('꺼짐')
    expect(cell.tone).toBe('off')
    expect(cell.detail).toContain('UVision:Training:Provider')
    expect(cell.target).toBe('judges')
  })

  it('ML 에 권한을 주는 다음 단계를 서버가 막으면 권한 칸이 «막힘» 과 그 이유', () => {
    const cell = overview({
      readiness: undefined,
      datasets: undefined,
      training: undefined,
      models: undefined,
      authority: authority({ ml_authority_blocked: 'ML 판정원이 켜져 있지 않습니다' }),
    }).cells[4]
    expect(cell.chip).toBe('막힘')
    expect(cell.detail).toContain('ML 판정원이 켜져 있지 않습니다')
  })

  it('권한 칩은 다음 단계로 가는 격상 신호의 상태 — 신호를 못 읽었으면 단계 이름', () => {
    const base = { readiness: undefined, datasets: undefined, training: undefined, models: undefined, authority: authority() }
    expect(overview({ ...base, signal: 'insufficient' }).cells[4].chip).toBe('표본 부족')
    expect(overview({ ...base, signal: 'eligible' }).cells[4].chip).toBe('격상 신호 충족')
    expect(overview(base).cells[4].chip).toBe('의견(현재 기본)')
  })

  it('읽지 못한 칸은 «읽는 중» — 값을 지어내지 않는다', () => {
    const { cells, next } = overview({ readiness: undefined, datasets: undefined, training: undefined, models: undefined, authority: undefined })
    expect(cells.every((c) => c.chip === '—')).toBe(true)
    expect(next).toBeNull()
  })
})

describe('개요 — 다음 걸음 하나', () => {
  it('학습 준비 · 학습 기록 · 모델 판 가운데 하나라도 못 읽었으면 다음 걸음을 말하지 않는다', () => {
    const all = { readiness: readiness({ build_ready: true }), datasets: undefined, training: training([], false), models: models(), authority: undefined }
    expect(overview(all).next).not.toBeNull()
    expect(overview({ ...all, training: undefined }).next).toBeNull() // «학습기가 꺼진 설치» 를 지어내지 않는다
    expect(overview({ ...all, models: undefined }).next).toBeNull() // 기다리는 후보를 못 본 채 «학습 시작» 을 말하지 않는다
    expect(overview({ ...all, readiness: undefined }).next).toBeNull()
  })

  it('첫 모델을 권할 때 기준과 클래스별 수를 근거로 보인다', () => {
    const { next } = overview({ readiness: readiness({ build_ready: true, classes: [{ id: 'OK', count: 31 }, { id: 'NG', count: 22 }] }), datasets: undefined, training: training([]), models: models(), authority: undefined })
    expect(next?.text).toBe('클래스마다 확정 라벨이 기준(20장)을 넘었습니다(OK 31 · NG 22) — 학습을 시작할 수 있습니다.')
  })

  it('후보가 있으면 근거(정확도 · 서빙 판 · 데이터셋)와 함께 «모델 판 보기»', () => {
    const { next } = overview({
      readiness: readiness({ active_version: 'v3' }),
      datasets: undefined,
      training: training([run({ registered_version: 'v4' })]),
      models: models({
        active_version: 'v3',
        versions: [
          { version: 'v4', scenario_id: 's1', model_name: 'm', export_id: 'ds-4', metrics: { accuracy: 0.95 }, created_at: '' },
          { version: 'v3', scenario_id: 's1', model_name: 'm', metrics: { accuracy: 0.93 }, created_at: '' },
        ],
        roles: { v4: 'candidate', v3: 'serving' },
      } as unknown as Partial<ModelList>),
      authority: undefined,
    })
    expect(next?.text).toBe('후보 v4 가 승격을 기다립니다(학습기 보고 정확도 0.95 · 서빙 중 v3 는 0.93 · 근거 데이터셋 ds-4). 서빙에는 아직 쓰이지 않습니다.')
    expect(next?.action).toEqual({ target: 'models', label: '모델 판 보기' })
  })

  it('후보와 서빙 판이 겨뤘으면 그 결과가 근거이고, 다른 짝의 결과는 쓰지 않는다', () => {
    let status: ModelDuelStatus = { state: 'decided', photos_needed: 30, candidate: 'v4', champion: 'v3' }
    const say = (over: Partial<ModelDuel>, swap?: ModelSwapStatus) =>
      overview({
        readiness: readiness({ active_version: 'v3' }),
        datasets: undefined,
        training: training([run({ registered_version: 'v4' })]),
        models: models({ active_version: 'v3', versions: [], roles: { v4: 'candidate', v3: 'serving' } } as unknown as Partial<ModelList>),
        authority: undefined,
        duel: { ...status, duel: { candidate: 'v4', champion: 'v3', photos: 57, candidate_wrong: 2, champion_wrong: 8, passed: true, ...over } as ModelDuel },
        swap,
      }).next?.text
    expect(say({})).toBe('후보 v4 가 겨루기를 통과해 승격을 기다립니다(같은 시험지 57장에서 2장 틀림, 서빙 중 v3 는 8장). 서빙에는 아직 쓰이지 않습니다.')
    expect(say({ passed: false, candidate_wrong: 9 })).toContain('겨루기에서 탈락했습니다(같은 시험지 57장에서 9장 틀림')
    expect(say({ champion: 'v2' })).not.toContain('겨루기')
    expect(say({}, { mode: 'auto', events: [], winner: { version: 'v4' } })).toContain('다음 점검에서 스스로 바꿉니다')
    expect(say({}, { mode: 'person', events: [], winner: { version: 'v4', why_not: 'authority' } })).toContain('승격을 기다립니다')
    expect(say({}, { mode: 'auto', events: [], winner: { version: 'v4', why_not: 'served_before' } })).not.toContain('v4')
    expect(say({}, { mode: 'held', events: [], hold: { at: '', by: 'engine', auto: true, note: '' } })).toContain('교체를 멈췄습니다')
    status = { ...status, state: 'ready', photos: 144 }
    expect(say({ candidate: 'v2' }, { mode: 'auto', events: [] })).toContain('다음 점검에서 시작합니다')
  })

  it('학습 중이면 그것이 다음 걸음이다(후보보다 먼저)', () => {
    const { next } = overview({
      readiness: readiness(),
      datasets: undefined,
      training: training([run({ state: 'running' })]),
      models: models({ roles: { v1: 'candidate' } } as Partial<ModelList>),
      authority: undefined,
    })
    expect(next?.action?.target).toBe('training')
  })

  it('최근 학습이 실패했으면 연결 상태로', () => {
    const { next } = overview({ readiness: readiness(), datasets: undefined, training: training([run({ state: 'failed', message: '연결 거부' })]), models: models(), authority: undefined })
    expect(next?.text).toContain('연결 거부')
    expect(next?.action).toEqual({ target: 'judges', label: '연결 상태 보기' })
  })

  it('라벨이 모였으면 — 학습기가 켜져 있으면 학습, 꺼져 있으면 데이터셋을 받아 수동 학습 후 후보 등록', () => {
    const ready = readiness({ build_ready: true })
    expect(overview({ readiness: ready, datasets: undefined, training: training([]), models: models(), authority: undefined }).next?.action?.target).toBe('training')
    const off = overview({ readiness: ready, datasets: undefined, training: training([], false), models: models(), authority: undefined }).next
    expect(off?.action?.target).toBe('datasets')
    expect(off?.text).toContain('«후보 등록»')
  })

  it('서빙 판 뒤 새 라벨이 재학습 기준을 넘으면 그 근거로 학습을 권한다', () => {
    const { next } = overview({
      readiness: readiness({ active_version: 'v2', new_labels_since_model: 61, rebuild_suggested: true }),
      datasets: undefined,
      training: training([run()]),
      models: models({ active_version: 'v2' }),
      authority: undefined,
    })
    expect(next?.text).toBe('v2 이후 새 라벨 61장이 재학습 기준(50장)을 넘었습니다 — 학습을 시작할 수 있습니다.')
  })

  it('라벨이 모자라면 갈 곳 없이 필요한 수를, 할 일이 없으면 그렇다고 말한다', () => {
    expect(overview({ readiness: readiness(), datasets: undefined, training: training([]), models: models(), authority: undefined }).next).toEqual({
      text: '라벨이 더 필요합니다 — 클래스마다 20장(지금 OK 30 · NG 12). 라벨은 작업자의 확인 질문 답과 결과 조회의 확정으로 쌓입니다.',
      action: null,
    })
    const idle = overview({
      readiness: readiness({ active_version: 'v2', new_labels_since_model: 3, rebuild_suggested: false }),
      datasets: undefined,
      training: training([run()]),
      models: models({ active_version: 'v2' }),
      authority: undefined,
    }).next
    expect(idle?.text).toBe('할 일 없음 — 서빙 v2. 새 라벨이 50장 쌓이면 재학습을 권합니다(지금 3장).')
    expect(idle?.action).toBeNull()
  })

  it('자동 재학습이 켜져 있으면 «학습할 때» 는 서버의 판정 — 서빙 판 기준의 재빌드 신호와 달라도', () => {
    const auto = (over: object) => ({ ...training([run()]), auto: { enabled: true, start: false, why: 'not_enough_labels', new_labels: 5, threshold: 50, min_interval_hours: 24, check_minutes: 10, ...over } }) as TrainingList
    // 서빙 판 이후로는 61장이지만 마지막 학습이 배운 데이터 이후로는 5장 — 서버 판정을 따른다
    const r = readiness({ active_version: 'v2', new_labels_since_model: 61, rebuild_suggested: true })
    const idle = overview({ readiness: r, datasets: undefined, training: auto({}), models: models({ active_version: 'v2' }), authority: undefined }).next
    expect(idle?.text).toBe('할 일 없음 — 서빙 v2. 마지막 학습 이후 새 라벨 5장, 50장이 쌓이면 스스로 재학습합니다.')

    const soon = overview({ readiness: r, datasets: undefined, training: auto({ start: true, why: 'new_labels', new_labels: 52 }), models: models({ active_version: 'v2' }), authority: undefined }).next
    expect(soon?.text).toBe('마지막 학습 이후 새 라벨 52장이 재학습 기준(50장)을 넘었습니다 — 다음 점검(10분 안)에 스스로 재학습합니다.')

    const failed = overview({
      readiness: r, datasets: undefined, models: models({ active_version: 'v2' }), authority: undefined,
      training: auto({ why: 'interval', last_attempt: { at: '2026-12-04T00:00:00Z', outcome: 'failed', detail: '연결 거부' } }),
    }).next
    expect(failed?.action).toEqual({ target: 'judges', label: '연결 상태 보기' })
  })
})
