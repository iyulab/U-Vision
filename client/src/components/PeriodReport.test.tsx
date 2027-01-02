import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '../lib/api'
import * as csv from '../lib/csvExport'
import { boundsOfLocalDay } from '../lib/localDay'
import type { Scenario, StoredResult } from '../lib/types'
import { PeriodReport } from './PeriodReport'

vi.mock('../lib/api', async (original) => ({ ...(await original<typeof api>()), getResultsSummary: vi.fn(), listResults: vi.fn(), listLabels: vi.fn(), listSources: vi.fn() }))
vi.mock('../lib/csvExport', async (original) => ({ ...(await original<typeof csv>()), downloadCsv: vi.fn() }))

const flange = { scenario_id: 'flange', name: '플랜지', type: 'inspection' } as unknown as Scenario
const day = { scenario_id: 'flange', total: 10, ok: 7, ng: 2, abstained: 1, unjudged: 0, labeled: 4, corrected: 1, corrected_to_ng: 1, corrected_to_ok: 0, pending: 0, hours: [], classes: [] }

const view = () => render(<PeriodReport scenarios={[flange]} last="2026-12-31" today="2027-01-02" />)
const pick = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  vi.mocked(api.getResultsSummary).mockReset().mockImplementation(async (from, to) => ({ from, to, scenarios: [day] }))
  vi.mocked(api.listResults).mockReset().mockResolvedValue([])
  vi.mocked(api.listLabels).mockReset().mockResolvedValue([])
  vi.mocked(api.listSources).mockReset().mockResolvedValue([])
  vi.mocked(csv.downloadCsv).mockReset()
})
afterEach(cleanup)

describe('PeriodReport', () => {
  it('고른 날들만 읽어 합계와 사람이 고친 비율을 보인다', async () => {
    view()
    pick('시작일', '2026-12-29')
    expect(api.getResultsSummary).not.toHaveBeenCalled()
    press('뽑기')
    const card = within(await screen.findByRole('region', { name: '플랜지' }))
    expect(card.getByText('30건')).toBeTruthy()
    expect(card.getByText('6건 · 판정이 난 27건의 22.2%')).toBeTruthy()
    expect(card.getByText('3건 · 확인한 것의 25%')).toBeTruthy()
    expect(vi.mocked(api.getResultsSummary).mock.calls.map((c) => c[0])).toEqual(['2026-12-31', '2026-12-30', '2026-12-29'].map((d) => boundsOfLocalDay(d).from))
  })

  it('다 읽기 전에는 합계를 보이지 않고, 못 읽은 날에서 잇는다', async () => {
    vi.mocked(api.getResultsSummary).mockResolvedValueOnce({ from: '', to: '', scenarios: [day] }).mockRejectedValueOnce(new Error('x'))
    view()
    press('뽑기')
    await screen.findByText(/12월 30일.*읽지 못했습니다/)
    expect(screen.queryByRole('region', { name: '플랜지' })).toBeNull()
    press('다시 읽기')
    expect(within(await screen.findByRole('region', { name: '플랜지' })).getByText('70건')).toBeTruthy()
  })

  it('뒤집힌 기간과 너무 긴 기간은 까닭을 말하고 읽지 않는다', () => {
    view()
    pick('시작일', '2027-01-01')
    expect(screen.getByRole('alert').textContent).toContain('늦습니다')
    pick('시작일', '2026-01-01')
    expect(screen.getByRole('alert').textContent).toContain('92일까지')
    expect(screen.getByRole('button', { name: '뽑기' }).hasAttribute('disabled')).toBe(true)
  })

  it('기록 CSV 는 기간의 날을 모두 모으고, 하루라도 못 읽으면 만들지 않는다', async () => {
    const at = (id: string, d: string) => ({ image_id: id, timestamp: new Date(`${d}T12:00:00`).toISOString(), verdict: 'OK' }) as unknown as StoredResult
    const all = [at('late', '2026-12-31'), at('early', '2026-12-30'), at('outside', '2026-12-29')]
    vi.mocked(api.listResults).mockImplementation(async (_s, folder) => all.filter((r) => r.timestamp.startsWith(folder)))
    view()
    pick('시작일', '2026-12-30')
    press('뽑기')
    await screen.findByRole('region', { name: '플랜지' })
    press(/기록 CSV/)
    await waitFor(() => expect(csv.downloadCsv).toHaveBeenCalled())
    const [name, text] = vi.mocked(csv.downloadCsv).mock.calls[0]
    expect(name).toBe('u-vision-flange-2026-12-30_2026-12-31.csv')
    expect(text.split('\r\n').slice(1, -1).map((l) => l.split(',')[0])).toEqual(['late', 'early'])

    vi.mocked(api.listResults).mockRejectedValue(new Error('x'))
    press(/기록 CSV/)
    expect((await screen.findByRole('alert')).textContent).toContain('만들지 않았습니다')
    expect(csv.downloadCsv).toHaveBeenCalledTimes(1)
  })
})
