import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '../lib/api'
import type { Scenario, StoredResult } from '../lib/types'
import { ResultsBrowser } from './ResultsBrowser'

vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof api>()),
  listResultDates: vi.fn(),
  listResults: vi.fn(),
  listLabels: vi.fn(),
  listSources: vi.fn(),
  putLabel: vi.fn(),
  deleteLabel: vi.fn(),
}))

const scenario = { scenario_id: 'flange', name: '플랜지', criteria: '', min_sharpness: 0 } as unknown as Scenario

const record = (id: string, timestamp: string): StoredResult => ({
  scenario_id: 'flange',
  image_id: id,
  verdict: 'OK',
  findings: '',
  confidence: 0.96,
  timestamp,
  image_file: `${id}.jpg`,
  device_id: '',
  device_label: '',
})

// 한국의 12월 25일은 서버 폴더 12-24(그날 0~9시)와 12-25(9시 뒤)에 걸친다.
const folders: Record<string, StoredResult[]> = {
  '2026-12-25': [record('after-nine', '2026-12-25T01:00:00Z')],
  '2026-12-24': [record('before-nine', '2026-12-24T22:00:00Z'), record('yesterday', '2026-12-24T10:00:00Z')],
}

beforeEach(() => {
  vi.stubEnv('TZ', 'Asia/Seoul')
  vi.mocked(api.listResultDates).mockResolvedValue(['2026-12-25', '2026-12-24'])
  vi.mocked(api.listResults).mockImplementation(async (_s, date) => folders[date] ?? [])
  vi.mocked(api.listLabels).mockResolvedValue([])
  vi.mocked(api.listSources).mockResolvedValue([])
  vi.mocked(api.putLabel).mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

const shownImages = () => [...document.querySelectorAll('img')].map((i) => i.getAttribute('src') ?? '')

describe('ResultsBrowser — 현지 하루', () => {
  const open = () =>
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" lockedScenarioId="flange" lockedLocalDay="2026-12-25" />)

  it('오전 9시 앞뒤의 기록을 최신 먼저 함께 보이고 어제 것은 뺀다', async () => {
    open()
    await waitFor(() => expect(shownImages()).toHaveLength(2))
    expect(shownImages()[0]).toContain('date=2026-12-25&image_id=after-nine')
    expect(shownImages()[1]).toContain('date=2026-12-24&image_id=before-nine')
    expect(api.listResultDates).not.toHaveBeenCalled()
  })

  it('라벨은 레코드가 든 폴더에 저장한다', async () => {
    open()
    await waitFor(() => expect(shownImages()).toHaveLength(2))
    const row = document.querySelector('img[src*="before-nine"]')!.closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: 'NG' }))
    await waitFor(() => expect(api.putLabel).toHaveBeenCalled())
    expect(vi.mocked(api.putLabel).mock.calls[0].slice(0, 4)).toEqual(['flange', '2026-12-24', 'before-nine', 'NG'])
  })
})

describe('ResultsBrowser — 검토 대기', () => {
  it('전용 모델이 없어도 기권한 판정을 세고 그것만 거른다', async () => {
    const held = { ...record('held', '2026-12-25T02:00:00Z'), verdict: 'NG', abstained: true, requires_review: true, posture: 'review_block' } as StoredResult
    vi.mocked(api.listResults).mockResolvedValue([record('plain', '2026-12-25T01:00:00Z'), held])
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" />)
    await waitFor(() => expect(shownImages()).toHaveLength(2))
    expect(screen.getByText('검토 대기 1건')).toBeTruthy()
    expect(screen.getByTestId('review-reasons').textContent).toBe('기권 1')
    fireEvent.click(screen.getByLabelText('검토 대기만 보기'))
    expect(shownImages()).toHaveLength(1)
    expect(shownImages()[0]).toContain('held')
  })
})

describe('ResultsBrowser — 날짜 고르기', () => {
  it('서버의 날짜 폴더 하나를 거르지 않고 보이고, 그 날짜가 UTC 임을 적는다', async () => {
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" />)
    await waitFor(() => expect(shownImages()).toHaveLength(1))
    fireEvent.change(screen.getByLabelText('날짜 (UTC)'), { target: { value: '2026-12-24' } })
    await waitFor(() => expect(shownImages()).toHaveLength(2))
    expect(shownImages().every((s) => s.includes('date=2026-12-24&'))).toBe(true)
  })
})
