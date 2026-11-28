import { describe, expect, it, vi } from 'vitest'

import type { QueuedCapture } from './captureQueue'
import { sendCapture } from './captureSend'

const api = vi.hoisted(() => ({
  inspectImageV2: vi.fn(async () => ({ decision_id: 'img_2', scenario_id: 's', timestamp: 't', class: 'MATCH' })),
}))
vi.mock('./api', () => api)

const item = (extra: Partial<QueuedCapture> = {}): QueuedCapture => ({
  id: 'cap-1',
  bytes: new Uint8Array([1]).buffer,
  type: 'image/jpeg',
  scenarioId: 's',
  deviceId: 'd',
  deviceLabel: 'l',
  capturedAt: '2026-10-22T01:00:00.000Z',
  ...extra,
})

describe('sendCapture', () => {
  it('검사도 v2 로, 큐 항목 id 를 멱등 키로 넘긴다', async () => {
    api.inspectImageV2.mockClear()
    api.inspectImageV2.mockResolvedValueOnce({ decision_id: 'img_1', scenario_id: 's', timestamp: 't', class: 'NG', findings: '긁힘' } as never)
    const result = await sendCapture(item())
    expect(api.inspectImageV2).toHaveBeenCalledWith(expect.any(Blob), 's', 'd', 'l', {}, '2026-10-22T01:00:00.000Z', 'cap-1')
    expect(result).toMatchObject({ verdict: 'NG', findings: '긁힘', image_id: 'img_1' })
  })

  it('기권은 판정이 아니다 — NG 보기 · 판단 보류 · 검토 대기로 푼다(클래스 · 반응 없음)', async () => {
    api.inspectImageV2.mockResolvedValueOnce({
      decision_id: 'img_5', scenario_id: 's', timestamp: 't', abstained: true, verdict: 'NG',
      findings: '대상이 보이지 않는다', requires_review: true, posture: 'review_block', reason: 'vlm_abstained',
    } as never)
    const result = await sendCapture(item({ reactions: { classes: [{ id: 'OK', alert: 'notice' }, { id: 'NG', alert: 'stop' }] } }))
    expect(result).toMatchObject({ verdict: 'NG', abstained: true, posture: 'review_block', requires_review: true, image_id: 'img_5' })
    expect(result.alert).toBeUndefined()
    expect(result.class_label).toBeUndefined()
  })

  it('다중 분류는 v1 이 아니라 v2 로 보내고, 결과를 캡처 때 선언한 클래스로 푼다', async () => {
    api.inspectImageV2.mockClear()
    api.inspectImageV2.mockResolvedValueOnce({ decision_id: 'img_3', scenario_id: 's', timestamp: 't', class: 'reject', verdict: 'NG' } as never)
    const result = await sendCapture(item({ classification: { classes: [{ id: 'A100' }, { id: 'reject', label: '불량', must_catch: true }] } }))
    expect(api.inspectImageV2).toHaveBeenCalledWith(expect.any(Blob), 's', 'd', 'l', {}, '2026-10-22T01:00:00.000Z', 'cap-1')
    expect(result).toMatchObject({ verdict: 'NG', class_name: '불량', image_id: 'img_3' })
  })

  it('반응이 정해진 검사는 v2 로 — OK/NG 는 이름 규칙, 반응을 받는다', async () => {
    api.inspectImageV2.mockClear()
    api.inspectImageV2.mockResolvedValueOnce({ decision_id: 'img_4', scenario_id: 's', timestamp: 't', class: 'OK', alert: 'notice' } as never)
    const result = await sendCapture(item({ reactions: { classes: [{ id: 'OK', alert: 'notice' }, { id: 'NG' }] } }))
    expect(api.inspectImageV2).toHaveBeenCalledWith(expect.any(Blob), 's', 'd', 'l', {}, '2026-10-22T01:00:00.000Z', 'cap-1')
    expect(result).toMatchObject({ verdict: 'OK', alert: 'notice', image_id: 'img_4' })
  })

  it('오투입 확인은 v2 로, 같은 키로', async () => {
    await sendCapture(item({ expectedPart: 'P-100', observedCode: 'P-100' }))
    expect(api.inspectImageV2).toHaveBeenCalledWith(
      expect.any(Blob), 's', 'd', 'l', { expectedPart: 'P-100', observedCode: 'P-100' }, '2026-10-22T01:00:00.000Z', 'cap-1')
  })
})
