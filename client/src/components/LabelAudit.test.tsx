import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import * as api from '../lib/api'
import type { Scenario } from '../lib/types'
import { LabelAudit } from './LabelAudit'

vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof api>()),
  listAuditSample: vi.fn(),
  listResults: vi.fn(),
  putAudit: vi.fn(),
  putLabel: vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('건너뛴 표본은 저장하지 않고, 마지막에 감사한 수와 따로 센다', async () => {
  // 현지 하루가 폴더 둘에 걸치는 곳에서도 표본은 한 번씩만 — 다른 날의 것은 빼고, 제출은 그 사진이 든 폴더로 한다.
  const now = new Date()
  const folder = now.toISOString().slice(0, 10)
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12).toISOString()
  vi.mocked(api.listAuditSample).mockImplementation(async (_, f) => (f === folder ? ['old', 'a', 'b'] : []))
  vi.mocked(api.listResults).mockResolvedValue([
    { image_id: 'old', timestamp: yesterday },
    { image_id: 'a', timestamp: now.toISOString() },
    { image_id: 'b', timestamp: now.toISOString() },
  ] as never)
  vi.mocked(api.putAudit).mockResolvedValue({ status: 'agree', prior_label: 'OK' } as never)
  const scenario = { scenario_id: 'flange', name: '플랜지', criteria: '', min_sharpness: 0 } as unknown as Scenario
  render(<LabelAudit scenarios={[scenario]} initialScenarioId="flange" />)

  fireEvent.click(await screen.findByRole('button', { name: '건너뛰기' }))
  expect(api.putAudit).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'OK' }))
  await waitFor(() => expect(vi.mocked(api.putAudit).mock.calls[0].slice(1, 3)).toEqual([folder, 'b']))
  fireEvent.click(await screen.findByRole('button', { name: '다음' }))

  expect(screen.getByText(/감사 완료 — 1건/)).toBeTruthy()
  expect(screen.getByText(/건너뛴 1건은 저장하지 않았고/)).toBeTruthy()
})

it('답이 갈리면 그 자리에서 정할 수 있고, 직전 답이 맞아도 확정으로 저장한다', async () => {
  const now = new Date()
  const folder = now.toISOString().slice(0, 10)
  vi.mocked(api.listAuditSample).mockImplementation(async (_, f) => (f === folder ? ['a'] : []))
  vi.mocked(api.listResults).mockResolvedValue([{ image_id: 'a', timestamp: now.toISOString() }] as never)
  vi.mocked(api.putAudit).mockResolvedValue({ status: 'conflicted', prior_label: 'NG' } as never)
  vi.mocked(api.putLabel).mockResolvedValue(undefined as never)
  const scenario = { scenario_id: 'flange', name: '플랜지', criteria: '', min_sharpness: 0 } as unknown as Scenario
  render(<LabelAudit scenarios={[scenario]} initialScenarioId="flange" />)

  fireEvent.click(await screen.findByRole('button', { name: 'OK' }))
  fireEvent.click(await screen.findByRole('button', { name: /직전 답 «NG»/ }))

  expect(await screen.findByText('«NG» 로 정했습니다.')).toBeTruthy()
  expect(vi.mocked(api.putLabel).mock.calls[0].slice(0, 4)).toEqual(['flange', folder, 'a', 'NG'])
})
