import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError, INSPECT_TIMEOUT_MS, NetworkError, inspectImageV2, demoteAuthority, getAdminStatus, getAnomalyMap, listAuditSample, putAudit, questionImageUrl, setupAdmin, judgeHeld } from './api'

function mockFetch(status: number, body: unknown) {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('inspect api', () => {
  it('서버가 매달려 응답이 없으면 한도 뒤에 NetworkError — 캡처는 큐에 남아 다시 간다', async () => {
    vi.useFakeTimers()
    try {
      // 취소 신호가 와야만 끝나는 fetch — 응답이 영영 오지 않는 서버.
      vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })))
      const pending = inspectImageV2(new Blob(['x']), 's', 'dev', '', {}, undefined, 'cap-1')
      const settled = pending.then(() => null, (e: unknown) => e)

      await vi.advanceTimersByTimeAsync(INSPECT_TIMEOUT_MS - 1)
      let early = true
      void settled.then(() => { early = false })
      await Promise.resolve()
      expect(early).toBe(true) // 한도 전에는 기다린다

      await vi.advanceTimersByTimeAsync(2)
      expect(await settled).toBeInstanceOf(NetworkError)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('audit api', () => {
  it('putAudit → {status, prior_label}', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ status: 'conflicted', prior_label: 'OK' }),
      text: async () => '',
    } as Response))

    const out = await putAudit('s', '2026-06-09', 'img_a', 'NG', 'dev')
    expect(out.status).toBe('conflicted')
    expect(out.prior_label).toBe('OK')
  })

  it('listAuditSample → image_id 배열', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, status: 200,
      json: async () => ['img_a', 'img_b'],
      text: async () => '',
    } as Response))

    expect(await listAuditSample('s', '2026-06-09')).toEqual(['img_a', 'img_b'])
  })
})

describe('admin setup api', () => {
  it('getAdminStatus → setup_required 반영', async () => {
    vi.stubGlobal('fetch', mockFetch(200, { pin_configured: false, setup_required: true }))
    const status = await getAdminStatus()
    expect(status.setup_required).toBe(true)
    expect(status.pin_configured).toBe(false)
  })

  it('setupAdmin 204 → 성공(무예외)', async () => {
    vi.stubGlobal('fetch', mockFetch(204, null))
    await expect(setupAdmin('tok', '9999')).resolves.toBeUndefined()
  })

  it('setupAdmin 401 → ApiError(상태 보존)', async () => {
    vi.stubGlobal('fetch', mockFetch(401, { detail: 'bad token' }))
    const err = await setupAdmin('wrong', '9999').catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(401)
  })
})

describe('getAnomalyMap', () => {
  it('404 는 오류가 아니라 «지도 없음»(null)', async () => {
    vi.stubGlobal('fetch', mockFetch(404, { detail: '이상 지도 없음' }))
    expect(await getAnomalyMap('s', '2026-10-27', 'img_1')).toBeNull()
  })

  it('200 → 지도, 그 밖의 실패는 던진다', async () => {
    const map = { encoder: 'e', rows: 1, columns: 1, distances: [0.1], patch_score: 0.1, global_score: 0.01, bank_size: 3 }
    vi.stubGlobal('fetch', mockFetch(200, map))
    expect(await getAnomalyMap('s', 'd', 'i')).toEqual(map)

    vi.stubGlobal('fetch', mockFetch(500, { detail: 'x' }))
    await expect(getAnomalyMap('s', 'd', 'i')).rejects.toBeInstanceOf(ApiError)
  })
})

describe('questionImageUrl', () => {
  it('문제 id 와 시나리오 id 만으로 만든다 — 사진의 출처(결과 · 기준 이미지)가 주소에 드러나지 않는다', () => {
    const url = questionImageUrl('s 1', 'q/2')
    expect(url).toMatch(/\/questions\/image\?scenario_id=s%201&question_id=q%2F2$/)
    expect(url).not.toMatch(/references|results|\/ok|\/ng|date=/)
  })
})

describe('오류 문구', () => {
  it('서버의 ProblemDetails 는 detail 만 보이고 원시 JSON 을 운영자 화면에 싣지 않는다', async () => {
    vi.stubGlobal('fetch', mockFetch(409, { type: 'https://tools.ietf.org/html/rfc9110#section-15.5.10', title: 'Conflict', status: 409, detail: '이미 shadow 단계다' }))

    const err = await demoteAuthority('s', '1234', 'console').catch((e) => e)

    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(409)
    expect(err.message).toBe('단계 격하 실패 (409) 이미 shadow 단계다')
    expect(err.message).not.toContain('rfc9110')
  })

  it('JSON 이 아니거나 detail 이 없으면 본문 그대로(예전 동작)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, text: async () => 'plain failure' } as Response))
    const plain = await demoteAuthority('s', '1234', 'console').catch((e) => e)
    expect(plain.message).toBe('단계 격하 실패 (500) plain failure')

    vi.stubGlobal('fetch', mockFetch(500, { title: 'x' }))
    const noDetail = await demoteAuthority('s', '1234', 'console').catch((e) => e)
    expect(noDetail.message).toContain('"title":"x"')
  })
})


describe('판정 불가 응답', () => {
  afterEach(() => vi.unstubAllGlobals())
  const answer = (decision_id: string) =>
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ detection_unavailable: true, reason: 'vlm_unavailable', decision_id, timestamp: 't1' }), { status: 503 }))

  it('서버에 남은 레코드를 알려 주고, 레코드가 없는 응답이면 지어내지 않는다', async () => {
    answer('img_1')
    await expect(judgeHeld({ scenario_id: 's', date: 'd', image_id: 'img_1' })).rejects.toMatchObject({
      reason: 'vlm_unavailable',
      record: { imageId: 'img_1', timestamp: 't1' },
    })
    answer('dec_1')
    await expect(judgeHeld({ scenario_id: 's', date: 'd', image_id: 'img_1' })).rejects.toMatchObject({ record: undefined })
  })
})
