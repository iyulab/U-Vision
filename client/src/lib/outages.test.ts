import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { outageLines } from './outages'

beforeEach(() => void vi.stubEnv('TZ', 'Asia/Seoul'))
afterEach(() => void vi.unstubAllEnvs())

const base = { role: 'vlm', started_at: '2026-12-28T00:12:00Z', last_failed_at: '2026-12-28T01:38:00Z', failures: 12 }

it('곧 돌아온 고장은 언제부터 언제까지로 말한다', () => {
  expect(outageLines([{ ...base, ended_at: '2026-12-28T01:40:00Z' }], '2026-12-28')).toEqual(['AI 판정 서버 — 09:12 ~ 10:40 답하지 않음(실패 12건).'])
})

it('마지막 실패 뒤 한참 부르지 않았으면 돌아온 때를 아는 척하지 않고, 다른 날의 시각에는 날짜를 붙인다', () => {
  expect(outageLines([{ ...base, ended_at: '2026-12-28T23:00:00Z' }], '2026-12-28')).toEqual([
    'AI 판정 서버 — 09:12부터 답하지 않음(실패 12건, 마지막 10:38). 그 뒤 처음 답한 때는 12-29 08:00입니다.',
  ])
})

it('끝나지 않은 고장은 다시 닿았는지까지만 말한다', () => {
  expect(outageLines([{ ...base, role: 'ml' }, { ...base, reachable_at: '2026-12-28T02:00:00Z' }], '2026-12-28')).toEqual([
    '전용 모델 서버 — 09:12부터 답하지 않음(실패 12건, 마지막 10:38). 아직 다시 답한 적이 없습니다.',
    'AI 판정 서버 — 09:12부터 답하지 않음(실패 12건, 마지막 10:38). 11:00에 다시 닿았지만 아직 판정해 보지 않았습니다.',
  ])
})

it('같은 분 안에 돌아왔으면 구간으로 쓰지 않는다', () => {
  expect(outageLines([{ ...base, last_failed_at: base.started_at, failures: 1, ended_at: '2026-12-28T00:12:40Z' }], '2026-12-28')).toEqual([
    'AI 판정 서버 — 09:12에 잠깐 답하지 않음(실패 1건).',
  ])
})
