import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { csvFileName, resultsToCsv } from './csvExport'
import type { StoredLabel, StoredResult } from './types'

const base: StoredResult = {
  scenario_id: 's',
  image_id: 'img_1',
  verdict: 'NG',
  findings: '좌측, "긁힘"\n2곳',
  confidence: 0.91,
  timestamp: '2026-10-22T09:00:00Z',
  image_file: 'img_1.jpg',
  device_id: 'dev',
  device_label: '라인1',
}

const CRLF = String.fromCharCode(13, 10)

beforeEach(() => vi.stubEnv('TZ', 'Asia/Seoul'))
afterEach(() => vi.unstubAllEnvs())

describe('resultsToCsv', () => {
  it('판정하지 못한 레코드 · 나중에 판정한 레코드가 있으면 그 사유와 시각의 열이 붙는다', () => {
    const lines = resultsToCsv(
      [{ ...base, findings: '', unjudged: 'vlm_unavailable' }, { ...base, image_id: 'img_2', findings: '', judged_at: '2026-12-30T05:00:00Z' }],
      new Map(),
    ).split(CRLF)
    expect(lines[0].endsWith(',unjudged,judged_at')).toBe(true)
    expect(lines[1].endsWith(',vlm_unavailable,')).toBe(true)
    expect(lines[2].endsWith(',,2026-12-30T05:00:00Z')).toBe(true)
  })

  it('전용 모델이 판정한 레코드에는 VLM 의 답과 이유가, 교차 확인이 빠졌으면 답하지 못한 쪽이 열로 붙는다', () => {
    const lines = resultsToCsv(
      [{ ...base, findings: '', vlm: { class: 'NG', confidence: 0.7, findings: '깨짐' } }, { ...base, image_id: 'img_2', findings: '', unanswered: 'vlm' }],
      new Map(),
    ).split(CRLF)
    expect(lines[0].endsWith(',vlm_label,vlm_confidence,vlm_findings,unanswered')).toBe(true)
    expect(lines[1].endsWith(',NG,0.7,깨짐,')).toBe(true)
    expect(lines[2].endsWith(',,,,vlm')).toBe(true)
  })

  it('기권 레코드가 있을 때만 abstained 열이 붙는다', () => {
    expect(resultsToCsv([base], new Map()).split(CRLF)[0].endsWith('human_label')).toBe(true)
    const lines = resultsToCsv([{ ...base, findings: '' }, { ...base, image_id: 'img_2', findings: '', abstained: true }], new Map()).split(CRLF)
    expect(lines[0].endsWith(',abstained')).toBe(true)
    expect(lines[1].endsWith(',false')).toBe(true)
    expect(lines[2].endsWith(',true')).toBe(true)
  })

  it('BOM · CRLF · 헤더, 쉼표 · 따옴표 · 줄바꿈은 감싼다', () => {
    const csv = resultsToCsv([base], new Map())
    expect(csv.startsWith('﻿image_id,timestamp,captured_at,local_time,verdict,confidence,')).toBe(true)
    expect(csv.endsWith('\r\n')).toBe(true)
    expect(csv).toContain('"좌측, ""긁힘""\n2곳"')
  })

  it('늦게 보낸 캡처는 찍은 시각을 이 기기의 시각으로 적는다', () => {
    const row = resultsToCsv([{ ...base, captured_at: '2026-10-21T15:03:05Z' }], new Map()).split('\r\n')[1]
    expect(row).toContain('2026-10-22T09:00:00Z,2026-10-21T15:03:05Z,2026-10-22 00:03:05,NG')
  })

  it('사람 라벨 · ML 열을 채운다', () => {
    const labels = new Map<string, StoredLabel>([['img_1', { image_id: 'img_1', label: 'OK', timestamp: 't' }]])
    const row = resultsToCsv([{ ...base, findings: '', ml: { label: 'ng', confidence: 0.8 }, agreement: true }], labels)
      .split('\r\n')[1]
    expect(row).toBe('img_1,2026-10-22T09:00:00Z,,2026-10-22 18:00:00,NG,0.91,,라인1,dev,ng,0.8,true,,OK')
  })

  it('반응(판정 시점 값)이 있는 레코드가 있으면 alert 열을 끝에 더하고, 없으면 열이 없다', () => {
    expect(resultsToCsv([base], new Map()).split('\r\n')[0]).not.toContain('alert')
    const [header, row] = resultsToCsv([{ ...base, findings: '', alert: 'stop' }], new Map()).slice(1).split('\r\n')
    expect(header.endsWith(',human_label,alert')).toBe(true)
    expect(row.endsWith(',stop')).toBe(true)
  })

  it('오투입 확인이면 일치/불일치 · 기대 품번 · 읽은 코드 열', () => {
    const csv = resultsToCsv([{ ...base, findings: '', expected_part: 'P-100', observed_code: 'P-200' }], new Map(), { type: 'verification' })
    const [header, row] = csv.slice(1).split('\r\n')
    expect(header).toContain('verdict,verdict_term,expected_part,observed_code,confidence')
    expect(row).toContain('NG,불일치,P-100,P-200,0.91')
  })

  it('불량 유형을 나눈 레코드가 있으면 class 열', () => {
    const scenario = { classes: [{ id: 'OK' }, { id: 'scratch', label: '긁힘' }, { id: 'dent' }] }
    const csv = resultsToCsv(
      [
        { ...base, findings: '', class: 'scratch' },
        { ...base, findings: '', class: 'dent' },
      ],
      new Map(),
      scenario,
    )
    const [header, scratch, dent] = csv.slice(1).split('\r\n')
    expect(header).toContain('verdict,class,class_label,confidence')
    expect(scratch).toContain('NG,scratch,긁힘,0.91')
    expect(dent).toContain('NG,dent,dent,0.91')
  })

  it('실제로 판정한 판정원과 모델 판은 아는 것만 싣는다', () => {
    const results = [{ ...base, image_id: 'a', findings: '', ml: { label: 'NG', confidence: 0.9, model_version: 'v2' } }, { ...base, image_id: 'b', findings: '', ml: undefined }]
    const [header, a, b] = resultsToCsv(results, new Map(), undefined, new Map([['a', { image_id: 'a', operative: 'ml', judges: [] }]])).slice(1).split('\r\n')
    expect(header.endsWith(',judged_by,ml_model_version')).toBe(true)
    expect(a.endsWith(',ml,v2')).toBe(true)
    expect(b.endsWith(',,')).toBe(true)
  })

  it('수식으로 실행될 셀은 막는다', () => {
    const row = resultsToCsv([{ ...base, findings: '=HYPERLINK("x")' }], new Map()).split('\r\n')[1]
    expect(row).toContain(`"'=HYPERLINK(""x"")"`)
  })

  it('파일 이름', () => {
    expect(csvFileName('pcb', '2026-10-22')).toBe('u-vision-pcb-2026-10-22.csv')
  })
})
