import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Scenario } from '../lib/types'

const getAuthority = vi.fn()
const getMetrics = vi.fn()
const listModels = vi.fn()
const promoteAuthority = vi.fn()
const demoteAuthority = vi.fn()

vi.mock('../lib/api', () => ({
  getAuthority: (id: string) => getAuthority(id),
  getMetrics: (id: string, date: string, days: number) => getMetrics(id, date, days),
  promoteAuthority: (...args: unknown[]) => promoteAuthority(...args),
  demoteAuthority: (...args: unknown[]) => demoteAuthority(...args),
  listScenarioTypes: () => Promise.resolve(SCENARIO_TYPES),
  listModels: () => listModels(),
}))

import { SCENARIO_TYPES } from '../lib/scenarioTypes.fixture'
import { AuthorityPanel } from './AuthorityPanel'

afterEach(() => {
  cleanup()
  getAuthority.mockReset()
  getMetrics.mockReset()
  promoteAuthority.mockReset()
  demoteAuthority.mockReset()
})

// 서버가 주는 근거 창 · 기준(설치 설정값) — 패널은 이 값을 그대로 쓴다.
const EVIDENCE = {
  window_days: 30, min_window: 50, min_ng_samples: 59, min_ok_samples: 30,
  recall_floor: 0.95, false_alarm_ceiling: 0.1, agreement_floor: 0.9,
}

const scenarios = [
  { scenario_id: 'photo', name: '1라인 외관' },
  { scenario_id: 'watch', name: '창고 감시', type: 'monitoring' },
  { scenario_id: 'verify', name: '오투입', type: 'verification' },
] as unknown as Scenario[]

describe('AuthorityPanel', () => {
  it('스트림 감시 시나리오는 권한 사다리 대신 이유를 보이고 서버를 부르지 않는다', async () => {
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="watch" runWithPin={vi.fn()} />)

    expect(await screen.findByTestId('stream-only')).toBeTruthy()
    expect(screen.queryByText(/단계로 내리기$/)).toBeNull()
    expect(getAuthority).not.toHaveBeenCalled()
  })

  // 유형만이 아니라 설치(ML 이 꺼짐)와 시나리오도 본다 — 서버가 격상 요청의 409 와 같은 판정을 응답에 싣는다.
  it('서버가 ML 에 판정 권한을 줄 수 없다고 하면 격상 단추 대신 그 이유를 보인다 — 사진 판정 유형이어도(ML 이 꺼진 설치)', async () => {
    getAuthority.mockResolvedValue({
      stage: 'advisory',
      history: [],
      evidence: EVIDENCE,
      ml_authority_blocked: '이 엔진에는 ML 판정원이 켜져 있지 않습니다(UVision:Ml:Provider = none)',
    })
    getMetrics.mockResolvedValue({})
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)

    expect((await screen.findByTestId('no-ml-judge')).textContent).toContain('ML 판정원이 켜져 있지 않습니다')
    expect(screen.queryByText(/단계로 올리기$/)).toBeNull()
    expect(screen.getByText(/단계로 내리기$/)).toBeTruthy()
  })

  it('shadow 에서 advisory 로 올리는 것은 ML 판정원이 없어도 된다(판정 권한을 주지 않는 단계)', async () => {
    getAuthority.mockResolvedValue({ stage: 'shadow', history: [], evidence: EVIDENCE, ml_authority_blocked: 'ML 없음' })
    getMetrics.mockResolvedValue({})
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)

    expect(await screen.findByText(/단계로 올리기$/)).toBeTruthy()
    expect(screen.queryByTestId('no-ml-judge')).toBeNull()
  })

  it('사진 판정 시나리오는 그대로 단계를 읽는다', async () => {
    getAuthority.mockResolvedValue({ stage: 'advisory', history: [], evidence: EVIDENCE })
    getMetrics.mockResolvedValue({})
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)

    expect(await screen.findByText(/단계로 내리기$/)).toBeTruthy()
    expect(screen.queryByTestId('stream-only')).toBeNull()
    expect(getAuthority).toHaveBeenCalledWith('photo')
  })

  it('창의 날 수는 서버가 준 값을 쓰고, 기준을 설정값 그대로 보인다', async () => {
    getAuthority.mockResolvedValue({ stage: 'co_primary', history: [], evidence: { ...EVIDENCE, window_days: 14, recall_floor: 0.9 } })
    getMetrics.mockResolvedValue({ promotion_eligible: null })
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)

    const criteria = await screen.findByTestId('evidence-criteria')
    expect(criteria.textContent).toContain('최근 14일')
    expect(criteria.textContent).toContain('재현율 ≥ 0.9')
    expect(criteria.textContent).toContain('자동 격하도 같은 창에서 마지막 격상 뒤의 판정만')
    await waitFor(() => expect(getMetrics).toHaveBeenCalledWith('photo', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), 14))
  })

  it('격상 근거를 최근 30일 창 집계로 읽어 읽기 전용으로 보이고, 표본 부족을 «적격» 으로 읽지 않는다', async () => {
    getAuthority.mockResolvedValue({ stage: 'advisory', history: [], evidence: EVIDENCE })
    getMetrics.mockResolvedValue({
      labeled_ng: 12, labeled_ok: 80, ml_ng_scored: 10, ml_ng_hits: 9, ml_ng_recall: 0.9,
      ml_ok_scored: 40, ml_false_alarms: 12, ml_false_alarm_rate: 0.3, promotion_eligible: null,
    })
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)

    const box = await screen.findByTestId('promotion-evidence')
    expect(box.textContent).toContain('12 / 80')
    expect(box.textContent).toContain('9/10 (90.0 %)')
    expect(box.textContent).toContain('12/40 (30.0 %)')
    expect(screen.getByTestId('promotion-signal').textContent).toContain('표본 부족')
    expect(screen.getByTestId('promotion-signal').textContent).toContain('적격이라는 뜻이 아닙니다')
    expect(getMetrics).toHaveBeenCalledWith('photo', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), 30)
  })

  it('기준마다 설정값 · 지금 · 충족을 보이고, 표본 부족 · 미달 · 잴 수 없음을 가른다', async () => {
    getAuthority.mockResolvedValue({ stage: 'advisory', history: [], evidence: EVIDENCE })
    getMetrics.mockResolvedValue({
      promotion_checks: [
        { rule: 'defect_samples', value: 26, limit: 59, met: false },
        { rule: 'recall', value: 0.88, limit: 0.95, met: false },
        { rule: 'false_alarm', value: 0.04, limit: 0.1, met: true },
        { rule: 'agreement', limit: 0.9 },
      ],
    })
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)

    expect((await screen.findByTestId('check-defect_samples')).textContent).toMatch(/≥ 59건26건부족$/)
    expect(screen.getByTestId('check-recall').textContent).toMatch(/≥ 95\.0 %88\.0 %미달$/)
    expect(screen.getByTestId('check-false_alarm').textContent).toMatch(/≤ 10\.0 %4\.0 %충족$/)
    expect(screen.getByTestId('check-agreement').textContent).toMatch(/≥ 90\.0 %—아직 모름$/)
  })

  it('놓치면 안 되는 분류가 없으면 «표본 부족» 이라 하지 않고 두 판정원을 견준 수를 보인다', async () => {
    getAuthority.mockResolvedValue({ stage: 'co_primary', history: [], evidence: EVIDENCE })
    getMetrics.mockResolvedValue({
      labeled_ng: 0, labeled_ok: 41,
      promotion_checks: [{ rule: 'judged', value: 60, limit: 50, met: true }, { rule: 'agreement', value: 0.8, limit: 0.9, met: false }],
      classification: { ml_vs_vlm: { compared: 41, ml_better: 2, vlm_better: 5 } },
    })
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)

    expect((await screen.findByTestId('promotion-evidence')).textContent).toContain('41 · 2 / 5')
    const signal = screen.getByTestId('promotion-signal').textContent
    expect(signal).toContain('놓치면 안 되는 분류가 없어')
    expect(signal).not.toContain('표본 부족')
    const criteria = screen.getByTestId('evidence-criteria').textContent
    expect(criteria).not.toMatch(/불량|재현율/)
    expect(criteria).toContain('VLM 이 분명히 더 맞히면')
  })

  it('신호가 읽는 모델 판과 그 표본을 보이고, 신호가 비어 있으면 모델을 다시 지었을 때의 정상 상태임을 말한다', async () => {
    getAuthority.mockResolvedValue({ stage: 'advisory', history: [], evidence: EVIDENCE })
    getMetrics.mockResolvedValue({
      labeled_ng: 120, labeled_ok: 300, promotion_eligible: null,
      promotion_basis: { model: '0123456789abcdef', ng_scored: 8, ok_scored: 21 },
    })
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)

    const box = await screen.findByTestId('promotion-evidence')
    expect(box.textContent).toContain('0123456789ab · 불량 8 / 정상 21')
    expect(screen.getByTestId('promotion-basis-note').textContent).toContain('새 판이 표본을 채울 때까지')
  })

  it('판 정보가 없는 응답(옛 행 · 신원을 보고하지 않는 서버)에는 모델 판 줄도 안내도 없다', async () => {
    getAuthority.mockResolvedValue({ stage: 'advisory', history: [], evidence: EVIDENCE })
    getMetrics.mockResolvedValue({ labeled_ng: 5, promotion_eligible: null })
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)

    await screen.findByTestId('promotion-evidence')
    expect(screen.queryByTestId('promotion-basis-note')).toBeNull()
  })

  // 근거 없는 격상 — 서버도 확인 없이는 409 로 거절하므로 콘솔은 미리 «알고 하는가» 를 묻고, 확인했을 때만 확인 표지를 보낸다.
  const runWithPin = async (action: (pin: string) => Promise<void>) => {
    await action('1234')
    return 'ok' as const
  }

  it('신호가 «적격» 이 아니면 격상 단추가 바로 보내지 않고 확인을 묻는다 — 확인하면 확인 표지와 함께 보낸다', async () => {
    getAuthority.mockResolvedValue({ stage: 'advisory', history: [], evidence: EVIDENCE })
    getMetrics.mockResolvedValue({ promotion_eligible: null })
    promoteAuthority.mockResolvedValue(undefined)
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={runWithPin} />)

    fireEvent.click(await screen.findByText(/단계로 올리기$/))
    expect(await screen.findByTestId('acknowledge-box')).toBeTruthy()
    expect(promoteAuthority).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('근거 없이 격상 확정'))
    await waitFor(() => expect(promoteAuthority).toHaveBeenCalledTimes(1))
    expect(promoteAuthority).toHaveBeenCalledWith('photo', 'co_primary', '1234', 'console', undefined, true)
  })

  it('쓰는 모델 판이 없는 시나리오의 판정을 통째로 맡기려 하면 판정 불가로 끝난다고 말한다', async () => {
    getAuthority.mockResolvedValue({ stage: 'co_primary', history: [], evidence: EVIDENCE })
    getMetrics.mockResolvedValue({ promotion_eligible: null })
    listModels.mockResolvedValue({ active_version: null, previous_version: null, versions: [] })
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={runWithPin} />)

    fireEvent.click(await screen.findByText(/단계로 올리기$/))
    expect((await screen.findByTestId('no-model-warning')).textContent).toContain('판정 불가')
  })

  it('취소하면 아무것도 보내지 않는다', async () => {
    getAuthority.mockResolvedValue({ stage: 'advisory', history: [], evidence: EVIDENCE })
    getMetrics.mockResolvedValue({ promotion_eligible: false })
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={runWithPin} />)

    fireEvent.click(await screen.findByText(/단계로 올리기$/))
    fireEvent.click(await screen.findByText('취소'))
    expect(screen.queryByTestId('acknowledge-box')).toBeNull()
    expect(promoteAuthority).not.toHaveBeenCalled()
  })

  it('신호가 «적격» 이면 확인 없이 바로 보낸다(확인 표지 없음)', async () => {
    getAuthority.mockResolvedValue({ stage: 'advisory', history: [], evidence: EVIDENCE })
    getMetrics.mockResolvedValue({ promotion_eligible: true })
    promoteAuthority.mockResolvedValue(undefined)
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={runWithPin} />)

    await screen.findByTestId('promotion-evidence')
    fireEvent.click(screen.getByText(/단계로 올리기$/))
    await waitFor(() => expect(promoteAuthority).toHaveBeenCalledTimes(1))
    expect(promoteAuthority).toHaveBeenCalledWith('photo', 'co_primary', '1234', 'console', undefined)
    expect(screen.queryByTestId('acknowledge-box')).toBeNull()
  })

  it('내리기 단추가 어느 단계로 가는지 말하고, 적은 까닭이 이력에 남도록 함께 보낸다', async () => {
    getAuthority.mockResolvedValue({
      stage: 'advisory',
      history: [{ from: 'co_primary', to: 'advisory', at: '2026-12-03T02:00:00Z', by: 'console', mode: 'demote-manual', reason: '새 조명' }],
      evidence: EVIDENCE,
    })
    getMetrics.mockResolvedValue({})
    demoteAuthority.mockResolvedValue(undefined)
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={runWithPin} />)

    fireEvent.change(await screen.findByLabelText(/까닭/), { target: { value: ' 렌즈 교체 ' } })
    fireEvent.click(screen.getByText('«그림자(기록만)» 단계로 내리기'))
    await waitFor(() => expect(demoteAuthority).toHaveBeenCalledWith('photo', '1234', 'console', '렌즈 교체'))
    expect(screen.getByText('새 조명')).toBeTruthy()
  })

  it('자동 격하 이력은 서버가 적은 근거를 함께 보인다', async () => {
    getAuthority.mockResolvedValue({
      stage: 'advisory',
      history: [
        { from: 'co_primary', to: 'advisory', at: '2026-12-03T02:00:00Z', by: 'system', mode: 'demote-auto',
          reason: '최근 30일 창: ML 불량 재현율 0.85 — VLM 0.95 이나 바닥 0.95 보다 낮음 (ML 을 물은 판정 120건)' },
      ],
      evidence: EVIDENCE,
    })
    getMetrics.mockResolvedValue({})
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)
    expect(await screen.findByText(/ML 불량 재현율 0.85/)).toBeTruthy()
    expect(screen.getByText(/동등 — 불일치 시 차단 → 의견\(기본\) · 자동으로 내림 ·/)).toBeTruthy()
  })

  it('지금 단계와 다음 단계가 라인에서 하는 일을 말한다', async () => {
    getAuthority.mockResolvedValue({ stage: 'advisory', history: [], evidence: EVIDENCE })
    getMetrics.mockResolvedValue({})
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)
    expect((await screen.findByTestId('stage-hint')).textContent).toContain('라인은 계속 갑니다')
    expect(screen.getByTestId('next-stage-hint').textContent).toContain('촬영을 멈춥니다')
  })

  it('근거 없이 올린 단계에 머무는 동안은 현재 단계 곁에서 그 사실을 말하고, 내리면 사라진다', async () => {
    const up = { from: 'advisory', to: 'co_primary', at: '2026-11-06T02:00:00Z', by: 'console', mode: 'promote', reason: null,
      acknowledged_unverified: true, unverified_basis: ['signal_insufficient'] }
    const toggle = { from: 'co_primary', to: 'co_primary', at: '2026-11-07T02:00:00Z', by: 'console', mode: 'auto-release-on', reason: null }
    const down = { from: 'co_primary', to: 'advisory', at: '2026-11-08T02:00:00Z', by: 'console', mode: 'demote', reason: null }
    getMetrics.mockResolvedValue({})
    getAuthority.mockResolvedValue({ stage: 'co_primary', history: [up, toggle], evidence: EVIDENCE })
    const view = render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)
    expect((await screen.findByTestId('standing-unverified')).textContent).toContain('근거 없이 올림')
    view.unmount()

    getAuthority.mockResolvedValue({ stage: 'advisory', history: [up, down], evidence: EVIDENCE })
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)
    await screen.findByText(/전이 이력/)
    expect(screen.queryByTestId('standing-unverified')).toBeNull()
  })

  it('단계를 바꾼 적이 없으면 없다고 말한다', async () => {
    getMetrics.mockResolvedValue({})
    getAuthority.mockResolvedValue({ stage: 'shadow', history: [], evidence: EVIDENCE })
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)
    expect((await screen.findByTestId('no-history')).textContent).toContain('바꾼 적이 없습니다')
  })

  it('전이 이력에서 확인하고 올린 격상에만 «근거 없이 올림» 표지를 보인다', async () => {
    getAuthority.mockResolvedValue({
      stage: 'co_primary',
      history: [
        { from: 'shadow', to: 'advisory', at: '2026-11-06T01:00:00Z', by: 'console', mode: 'promote', reason: null },
        { from: 'advisory', to: 'co_primary', at: '2026-11-06T02:00:00Z', by: 'console', mode: 'promote', reason: null,
          acknowledged_unverified: true, unverified_basis: ['signal_insufficient'] },
      ],
      evidence: EVIDENCE,
    })
    getMetrics.mockResolvedValue({})
    render(<AuthorityPanel scenarios={scenarios} initialScenarioId="photo" runWithPin={vi.fn()} />)

    await screen.findByText(/전이 이력/)
    const marks = screen.getAllByTestId('unverified-mark')
    expect(marks).toHaveLength(1)
    expect(marks[0].textContent).toContain('표본 부족')
  })
})
