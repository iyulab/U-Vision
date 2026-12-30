import { describe, expect, it } from 'vitest'

import { lineRow, strictnessNote } from './strictness'
import type { StrictnessReport } from './types'

const report: StrictnessReport = { scenario_id: 's', date: '2026-12-30', window_days: 112, miss_limit: 0.05, defects: 80, normals: 200, defects_needed: 59, lines: [] }

describe('strictness', () => {
  it('선 한 줄을 서버가 센 그대로 옮긴다', () => {
    expect(lineRow({ threshold: 0.05, missed: 1, passed: 150, miss_upper_95: 0.06, state: 'unknown' }, report)).toEqual({
      threshold: '5% 미만', passed: '150 / 200 (75.0%)', missed: '1 / 80 (1.3%)', state: 'unknown',
    })
    expect(lineRow({ threshold: 0.5, missed: 0, passed: 0, state: 'held' }, { defects: 0, normals: 0 })).toMatchObject({ passed: '—', missed: '—' })
  })

  it('불량이 모자라면 몇 개가 필요한지 말하고, 찼으면 말하지 않는다', () => {
    expect(strictnessNote({ ...report, defects: 12 })).toContain('59개는 있어야')
    expect(strictnessNote(report)).not.toContain('59개')
  })

  it('모델 판을 가려 셌을 때만 «지금 모델» 이라 말한다', () => {
    expect(strictnessNote(report)).not.toContain('지금 모델')
    expect(strictnessNote({ ...report, model: 'sha' })).toContain('지금 모델이 답한 것만')
  })
})
