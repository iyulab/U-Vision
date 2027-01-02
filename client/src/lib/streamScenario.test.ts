import { describe, expect, it } from 'vitest'

import {
  emptyStream,
  newRule,
  outputsAfter,
  renameShape,
  ruleSentence,
  streamDraftError,
  streamDraftOf,
  streamFieldsOf,
  type StreamDraft,
} from './streamScenario'

const saved = {
  sources: [
    {
      id: 'cam1',
      camera_ref: 'dock-1',
      zones: [{ id: 'rack', polygon: [[0, 0], [1, 0], [1, 1]] }],
      lines: [{ id: 'door', a: [0, 0.5], b: [1, 0.5] }],
    },
    { id: 'cam2', camera_ref: 'dock-2' },
  ],
  rules: [
    { id: 'stock', kind: 'count', source: 'cam1', zone: 'rack', class: 'box', stable_seconds: 1.5 },
    { id: 'whole', kind: 'count', source: 'cam2', class: 'box', stable_frames: 8 },
    { id: 'pass', kind: 'count', source: 'cam1', line: 'door', class: 'person' },
    { id: 'low', kind: 'alarm', source: 'cam1', zone: 'rack', class: 'box', max_count: 0, for_seconds: 5, clear_seconds: 2 },
    { id: 'crowd', kind: 'alarm', source: 'cam2', class: 'person', min_count: 3, for_seconds: 10 },
  ],
}

const filled = (): StreamDraft => {
  const d = emptyStream()
  d.sources[0].cameraRef = 'dock-1'
  d.rules[0].className = 'box'
  return d
}

describe('영상 감시 초안', () => {
  it('저장된 정의는 열었다 저장해도 그대로다', () => {
    const d = streamDraftOf(saved)
    expect(streamDraftError(d)).toBeNull()
    expect(streamFieldsOf(d)).toEqual(saved)
  })

  it('새 초안은 카메라 별칭과 셀 것만 적으면 저장할 수 있다', () => {
    expect(streamDraftError(emptyStream())).toContain('별칭')
    expect(streamDraftError(filled())).toBeNull()
    expect(streamFieldsOf(filled())).toEqual({
      sources: [{ id: 'cam-1', camera_ref: 'dock-1' }],
      rules: [{ id: 'count-1', kind: 'count', source: 'cam-1', class: 'box', stable_seconds: 1 }],
    })
  })

  it('카메라 주소를 적으면 별칭만 적으라고 한다', () => {
    const d = filled()
    d.sources[0].cameraRef = 'rtsp://user:pw@10.0.0.1/1'
    expect(streamDraftError(d)).toMatch(/주소나 비밀번호는 여기 적지 않습니다/)
  })

  it.each([
    ['개수가 비면', { count: '' }, /0 이상의 정수/],
    ['«이상» 에 0 이면', { bound: 'min', count: '0' }, /1 이상의 정수/],
    ['시간이 0 이면', { count: '1', forSeconds: '0' }, /몇 초/],
    ['없는 구역이면', { count: '1', zone: 'gone' }, /없는 구역/],
    ['소수 프레임이면', { count: '1', stable: '1.5', stableUnit: 'frames' }, /프레임 수/],
  ] as const)('경보 규칙 — %s 저장을 막는다', (_, patch, why) => {
    const d = filled()
    d.rules.push({ ...newRule('alarm', d), ...patch })
    expect(streamDraftError(d)).toMatch(why)
  })

  it('지나간 수는 그린 선이 있어야 한다', () => {
    const d = filled()
    d.rules = [newRule('crossing', d)]
    expect(streamDraftError(d)).toMatch(/선을 그리고/)
  })

  it('한 줄 위의 구역과 길이 없는 선은 막는다', () => {
    const flat = filled()
    flat.sources[0].zones = [{ id: 'z', polygon: [[0, 0], [0.5, 0.5], [1, 1]] }]
    expect(streamDraftError(flat)).toMatch(/한 줄 위/)
    const dot = filled()
    dot.sources[0].lines = [{ id: 'l', a: [0.5, 0.5], b: [0.5, 0.5] }]
    expect(streamDraftError(dot)).toMatch(/같은 자리/)
  })

  it('구역 이름을 바꾸면 그 카메라의 규칙만 따라간다', () => {
    const d = streamDraftOf(saved)
    const out = renameShape(d, 'cam1', 'zone', 'rack', 'shelf')
    expect(out.rules.map((r) => r.zone)).toEqual(['shelf', '', '', 'shelf', ''])
    expect(streamDraftError(out)).toBeNull()
  })

  it('내보낼 사건 목록은 없어진 규칙의 줄만 빠진다', () => {
    const d = streamDraftOf(saved)
    const outputs = [{ event: 'alarm_raised', rule: 'low' }, { event: 'source_state' }]
    expect(outputsAfter(undefined, d)).toBeUndefined()
    expect(outputsAfter(outputs, d)).toBeUndefined()
    const without = { ...d, rules: d.rules.filter((r) => r.id !== 'low') }
    expect(outputsAfter(outputs, without)).toEqual([{ event: 'source_state' }])
    expect(outputsAfter([outputs[0]], without)).toBeNull()
  })

  it('규칙을 말로 읽어 준다', () => {
    const d = streamDraftOf(saved)
    expect(ruleSentence(d.rules[3], d)).toBe('dock-1 구역 rack — «box» 하나도 없이 5초 이어지면 경보를 낸다.')
    expect(ruleSentence(d.rules[1], d)).toContain('8프레임 그대로면')
  })
})
