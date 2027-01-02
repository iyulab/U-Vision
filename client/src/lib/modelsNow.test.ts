import { describe, expect, it } from 'vitest'

import { josa, modelsNow, type NowInput } from './modelsNow'
import type { ModelDuel, ModelDuelStatus, ModelSwapStatus, TrainingAutoStatus, TrainingRun } from './types'

const run = (over: Partial<TrainingRun> = {}): TrainingRun => ({
  run_id: 'r1', scenario_id: 's1', state: 'completed', export_id: 'e1', model_name: 'm', job_id: 'j', started_by: '',
  started_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:30:00Z', completed_at: '2026-12-01T00:30:00Z', ...over,
})
const auto = (over: Partial<TrainingAutoStatus> = {}): TrainingAutoStatus => ({ enabled: true, start: false, why: 'not_enough_labels', new_labels: 38, threshold: 50, min_interval_hours: 24, check_minutes: 10, ...over })
const duelOf = (over: Partial<ModelDuel> = {}): ModelDuel => ({ candidate: 'v4', champion: 'v3', passed: true, at: '2026-12-02T00:00:00Z', photos: 164, candidate_wrong: 8, champion_wrong: 13, rules: [], items: [], ...over })
const decided = (over: Partial<ModelDuel> = {}): ModelDuelStatus => ({ state: 'decided', photos_needed: 30, candidate: 'v4', champion: 'v3', duel: duelOf(over) })
const swapOf = (over: Partial<ModelSwapStatus> = {}): ModelSwapStatus => ({ mode: 'auto', events: [], ...over })

/** 쓰는 모델 v3 이 있고 라벨이 모이는 중인 설치. */
function input(over: { auto?: TrainingAutoStatus; runs?: TrainingRun[]; roles?: Record<string, string>; active?: string | null } & Partial<NowInput> = {}): NowInput {
  const { auto: a = auto(), runs = [run({ registered_version: 'v3' })], roles = { v3: 'serving' }, active = 'v3', ...rest } = over
  return {
    readiness: { scenario_id: 's1', classes: [{ id: 'OK', count: 31 }, { id: 'NG', count: 12 }], min_per_class: 30, build_ready: false, rebuild_min_new_labels: 50, active_version: active ?? undefined, new_labels_since_model: 38 },
    training: { enabled: true, provider: 'mloop', runs, checked_at: '2026-12-10T00:18:00Z', auto: a },
    models: { active_version: active, previous_version: null, versions: Object.keys(roles).map((version) => ({ version, scenario_id: 's1', model_name: 'm', created_at: '' })), roles } as unknown as NowInput['models'],
    duel: { state: 'no_candidate', photos_needed: 30, champion: 'v3' },
    swap: swapOf(),
    authority: { scenario_id: 's1', stage: 'advisory', previous_stage: null, updated_at: '', updated_by: '', reason: null, history: [] } as unknown as NowInput['authority'],
    ...rest,
  }
}
const withV4 = { roles: { v3: 'serving', v4: 'candidate' } }
const say = (over: Parameters<typeof input>[0] = {}) => modelsNow(input(over)).now!
const cells = (over: Parameters<typeof input>[0] = {}) => modelsNow(input(over)).cells

describe('전용 모델 서버가 답하지 않을 때', () => {
  const down = { role: 'ml', consecutive_failures: 2, last_error_at: '2026-12-10T00:10:00Z' }
  const primary = { scenario_id: 's1', stage: 'ml_primary', previous_stage: null, updated_at: '', updated_by: '', reason: null, history: [] } as unknown as NowInput['authority']

  it('모델이 판정하는 시나리오면 판정이 멈췄다고 먼저 말한다', () => {
    const now = say({ modelCalls: down, authority: primary })
    expect(now.now).toBe('전용 모델 서버가 답하지 않아 판정이 멈췄습니다.')
    expect(now.you.note).toContain('권한 단계')
  })

  it('VLM 이 판정하는 시나리오면 판정은 계속된다고 말한다', () => {
    expect(say({ modelCalls: down }).why).toContain('VLM 이 계속합니다')
    expect(say({ modelCalls: { ...down, consecutive_failures: 0, last_success_at: '2026-12-10T00:20:00Z' } }).tone).not.toBe('bad')
  })

  it('판정을 전용 모델에 맡겼는데 등록된 판이 없으면 «VLM 이 판정» 이라고 하지 않는다', () => {
    const over = { active: null, roles: {}, runs: [], authority: primary }
    expect(JSON.stringify(modelsNow(input(over)))).not.toContain('VLM 이 판정')
  })
})

describe('지금 한 문장과 내가 할 일', () => {
  it('라벨이 모이는 중이면 몇 장 남았는지 — 할 일은 «없음»', () => {
    const now = say()
    expect(now.now).toBe('새 라벨이 12장 더 모이면 스스로 다시 배웁니다.')
    expect(now.you).toMatchObject({ title: '없음', action: { do: 'questions' } })
  })

  it('근거를 다 읽기 전에는 말하지 않고, 읽지 못한 겨루기 · 교체는 기다리지 않는다', () => {
    for (const key of ['readiness', 'training', 'models', 'duel', 'swap'] as const) expect(modelsNow(input({ [key]: undefined })).now, key).toBeNull()
    expect(modelsNow(input({ duel: undefined, swap: undefined, failed: new Set(['duel', 'swap']) })).now).not.toBeNull()
  })

  it('배우는 중이면 까닭과 지난 시간, 학습기가 오래 답하지 않으면 그것이 할 일이다', () => {
    const active = run({ state: 'running', started_at: '2026-12-10T00:00:00Z', learner_seen_at: '2026-12-10T00:17:30Z', auto: { why: 'new_labels', new_labels: 50, threshold: 50 } })
    expect(say({ runs: [active] }).why).toBe('새 라벨 50장이 기준(50장)에 닿아 18분 전에 시작했습니다. 쓰는 모델은 v3 그대로입니다.')
    expect(say({ runs: [{ ...active, learner_seen_at: '2026-12-10T00:01:00Z' }] })).toMatchObject({ tone: 'bad', you: { action: { do: 'go', target: 'judges' } } })
  })

  it('이긴 모델은 스스로 바꾸고, 권한 있는 단계 · 멈춘 교체에서는 사람을 기다린다', () => {
    const winner = (why_not?: string) => ({ ...withV4, duel: decided(), swap: swapOf({ mode: why_not === 'authority' ? 'person' : why_not ? 'held' : 'auto', winner: { version: 'v4', why_not } }) })
    const own = say(winner())
    expect(own.now).toBe('v4 가 겨루기를 이겼습니다.')
    expect(own.why).toBe('같은 시험지 164장에서 v4 는 8장, v3 은 13장을 틀렸습니다. 다음 점검(10분 안)에 스스로 바꿉니다.')
    expect(own.you.title).toBe('없음')
    const person = say(winner('authority'))
    expect(person.now).toBe('v4 가 이겼습니다. 이 시나리오는 사람이 바꿉니다.')
    expect(person.you).toMatchObject({ title: 'v4 로 바꿀지 정하기', action: { do: 'go', target: 'models' } })
    expect(say(winner('won_while_held')).you.title).toBe('v4 로 바꿀지 정하기')
    // 쓰다가 물러난 판은 기다리는 일이 아니다
    expect(say({ ...winner('served_before'), swap: swapOf({ winner: { version: 'v4', why_not: 'served_before' } }) }).now).toContain('스스로 다시 배웁니다')
  })

  it('시험지가 모자라면 장수를, 놓치면 안 되는 클래스가 없으면 그 이름을 말한다', () => {
    const waiting = (over: Partial<ModelDuelStatus>) => say({ ...withV4, duel: { state: 'waiting', photos_needed: 30, candidate: 'v4', champion: 'v3', ...over }, nameOf: (id) => (id === 'NG' ? '불량' : id) })
    expect(waiting({ photos: 19 })).toMatchObject({ now: 'v4 를 다 배웠지만 겨룰 시험지가 11장 모자랍니다.', you: { title: '시험 문제 11장 풀기', action: { do: 'questions' } } })
    expect(waiting({ photos: 40, missing_classes: ['NG'] }).now).toBe('v4 를 다 배웠지만 시험지에 «불량» 사진이 없습니다.')
  })

  it('바꾸고 지켜보는 중 · 되돌림은 다음 학습이 시작될 때까지 맨 위에 있다', () => {
    const base = { active: 'v4', roles: { v3: 'previous', v4: 'serving' }, duel: { state: 'no_candidate', photos_needed: 30, champion: 'v4', duel: duelOf() } as ModelDuelStatus }
    const watch = { version: 'v4', previous: 'v3', since: '', photos: 9, photos_target: 120, judged: 0 }
    expect(say({ ...base, swap: swapOf({ watch }) }).now).toBe('v4 로 바꿨습니다. 같은 시험지에서 덜 틀렸습니다.')

    const item = (i: number, candidate: string, champion: string) => ({ date: 'd', image_id: `i${i}`, truth: 'NG', candidate, champion })
    const undone = swapOf({
      watch: { ...watch, outcome: 'rolled_back' },
      live: duelOf({ photos: 3, candidate_wrong: 2, champion_wrong: 1, items: [item(1, 'OK', 'NG'), item(2, 'OK', 'OK'), item(3, 'NG', 'NG')] }),
      events: [{ at: '2026-12-05T00:00:00Z', kind: 'rolled_back', auto: true, by: 'engine', version: 'v3', other: 'v4' }],
    })
    const back = say({ swap: undone })
    expect(back).toMatchObject({ tone: 'bad', now: 'v4 가 더 많이 틀려 v3 으로 되돌렸습니다.', you: { title: '갈린 사진 1장 살펴보기' } })
    expect(say({ swap: undone, runs: [run({ started_at: '2026-12-06T00:00:00Z' })] }).tone).toBe('go')
  })

  it('진 모델이 있으면 그대로 둔다고 말하고, 잇단 되돌림으로 멈췄으면 그것이 먼저다', () => {
    const lost = { ...withV4, duel: decided({ passed: false, candidate_wrong: 15, champion_wrong: 8 }) }
    expect(say(lost)).toMatchObject({ now: '새 모델 v4 가 v3 을 이기지 못해 그대로 둡니다.', you: { title: '없음' } })
    expect(say({ ...lost, swap: swapOf({ mode: 'held', hold: { at: '', by: 'engine', auto: true, note: '' } }) }).you.title).toBe('이유를 보고 교체를 다시 열기')
    expect(say({ ...lost, swap: swapOf({ mode: 'held', hold: { at: '', by: 'kim', auto: false, note: '조명 공사' } }) }).why).toContain('«조명 공사»')
  })

  it('학습을 시작하지 못했거나 실패했으면 바로 다시 시도할 수 있다', () => {
    const attempt = auto({ why: 'interval', next_eligible_at: '2026-12-11T00:00:00Z', last_attempt: { at: '2026-12-10T00:00:00Z', outcome: 'failed', detail: '연결 거부' } })
    const down = say({ auto: attempt })
    expect(down.why).toContain('(연결 거부)')
    expect(down.you.action).toEqual({ do: 'train', label: '지금 다시 시도' })
    // 그 뒤에 시작한 학습이 있으면 옛 실패다
    expect(say({ auto: attempt, runs: [run({ started_at: '2026-12-10T00:05:00Z' })] }).tone).toBe('go')
    expect(say({ runs: [run({ state: 'failed', message: '메모리 부족' })] })).toMatchObject({ tone: 'bad', why: expect.stringContaining('메모리 부족') })
  })

  it('자동 학습 · 학습기가 꺼졌거나 모의면 그렇다고 말한다', () => {
    const base = input()
    const ready = { ...base.readiness!, new_labels_since_model: 53, rebuild_suggested: true }
    expect(say({ auto: auto({ enabled: false }), readiness: ready }).you.action).toEqual({ do: 'train', label: '학습 시작' })
    const off = say({ training: { enabled: false, provider: 'none', runs: [], checked_at: null }, readiness: ready })
    expect(off.why).toContain('UVision:Training:Provider')
    expect(off.you.action).toMatchObject({ target: 'datasets' })
    expect(say({ training: { ...base.training!, provider: 'mock' } }).now).toBe('모의 학습기라 실제로 배우지 않습니다.')
  })

  it('첫 모델 앞에서는 모자란 장수를, 근거를 모르는 모델이면 직접 한 번 배우라고 한다', () => {
    const empty = { active: null, roles: {}, runs: [], auto: auto({ why: 'first_build_not_ready', new_labels: 12, threshold: 30 }), duel: { state: 'no_champion', photos_needed: 30 } as ModelDuelStatus }
    const short = (counts: number[], opening: number) => ({
      ...empty,
      readiness: { ...input().readiness!, classes: counts.map((count, i) => ({ id: ['OK', 'scratch', 'dent'][i], count })), opening: { id: ['OK', 'scratch', 'dent'][opening], count: counts[opening] } },
    })
    // 아주 드문 dent 는 첫 모델을 막지 않는다 — 모자란 장수에 넣지 않는다.
    expect(say(short([31, 12, 1], 1))).toMatchObject({ now: '첫 모델까지 라벨 18장이 남았습니다.', you: { title: '문제 풀기' } })
    expect(say(short([5, 12, 1], 0)).now).toBe('첫 모델까지 라벨 43장이 남았습니다.')
    expect(cells(short([31, 30, 1], 1))[0]).toMatchObject({ value: '30 / 30장', detail: '첫 모델 — 두 클래스가 기준에 닿음' })
    expect(cells(short([31, 12, 1], 1))[0]).toMatchObject({ value: '12 / 30장', detail: '첫 모델까지 «scratch»' })
    expect(say({ ...empty, roles: { v1: 'candidate' } })).toMatchObject({ now: '첫 모델 v1 을 다 배웠습니다.', you: { title: 'v1 을 쓸지 정하기' } })
    expect(say({ auto: auto({ why: 'basis_unknown', new_labels: undefined }) }).now).toBe('v3 이 무엇으로 배웠는지 몰라 새 라벨을 셀 수 없습니다.')
  })

  it('쓰는 모델이 배우지 않은 클래스를 말하고, 그 클래스가 기준을 채우면 다시 배운다고 한다', () => {
    const base = input()
    const partly = { ...base.models!, versions: base.models!.versions.map((v) => ({ ...v, classes: ['OK'] })) }
    expect(say({ models: partly }).why).toContain('아직 모르는 클래스가 있습니다(«NG» 12 / 30장). 그 사진은 VLM 이 맡습니다.')
    expect(say().why).not.toContain('모르는 클래스') // 무엇을 배웠는지 기록이 없는 판
    expect(say({ auto: auto({ why: 'new_class', new_labels: 30, threshold: 30 }) }).now).toBe('라벨이 모여 곧 스스로 배웁니다.')
  })

  it('겨루지 않는 설치의 후보는 사람을 기다리지만, 쓰는 판보다 앞선 후보는 아니다', () => {
    const off: ModelDuelStatus = { state: 'off', photos_needed: 30 }
    expect(say({ ...withV4, duel: off, swap: swapOf({ mode: 'off' }) }).you.title).toBe('v4 를 쓸지 정하기')
    expect(say({ roles: { v2: 'candidate', v3: 'serving' }, duel: off }).you.title).toBe('없음')
  })

  it('조용할 때 권한을 올릴 신호가 찼으면 그것이 할 일이다 — 서버가 막은 단계는 권하지 않는다', () => {
    expect(say({ signal: 'eligible' }).you).toMatchObject({ title: '권한 단계를 올릴지 정하기', action: { target: 'authority' } })
    const blocked = { ...input().authority!, ml_authority_blocked: 'ML 없음' }
    expect(say({ signal: 'eligible', authority: blocked }).you.title).toBe('없음')
  })
})

describe('한 바퀴의 네 칸', () => {
  it('지금 칸 하나만 강조하고, 라벨 칸의 수는 문장과 같은 판정에서 온다', () => {
    const calm = cells()
    expect(calm.map((c) => [c.title, c.value, c.state])).toEqual([
      ['라벨', '38 / 50장', 'active'],
      ['학습', 'v3 끝', 'done'],
      ['겨루기', '대기', 'idle'],
      ['서빙', 'v3', 'done'],
    ])
    expect(calm[0].gauge).toEqual({ value: 38, of: 50 })
    const waiting = cells({ ...withV4, duel: { state: 'waiting', photos_needed: 30, photos: 19, candidate: 'v4', champion: 'v3' } })
    expect(waiting.filter((c) => c.state === 'active').map((c) => c.key)).toEqual(['duel'])
  })

  it('셀 수 없는 라벨은 0 이 아니라 «셀 수 없음», 읽지 못한 칸은 «읽지 못했습니다»', () => {
    expect(cells({ auto: auto({ why: 'basis_unknown', new_labels: undefined }) })[0]).toMatchObject({ value: '셀 수 없음', state: 'stopped' })
    expect(cells({ duel: undefined, failed: new Set(['duel']) })[2]).toMatchObject({ detail: '읽지 못했습니다', state: 'error' })
  })
})

it('조사는 판 번호를 읽는 소리를 따른다', () => {
  expect(['v1', 'v3', 'v4', 'v7', 'v10'].map((v) => `${josa(v, '이', '가')} / ${josa(v, '으로', '로')}`)).toEqual([
    'v1 이 / v1 로', 'v3 이 / v3 으로', 'v4 가 / v4 로', 'v7 이 / v7 로', 'v10 이 / v10 으로',
  ])
})
