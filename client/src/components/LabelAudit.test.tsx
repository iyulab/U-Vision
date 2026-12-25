import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import * as api from '../lib/api'
import type { Scenario } from '../lib/types'
import { LabelAudit } from './LabelAudit'

vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof api>()),
  listAuditSample: vi.fn(),
  putAudit: vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('건너뛴 표본은 저장하지 않고, 마지막에 감사한 수와 따로 센다', async () => {
  vi.mocked(api.listAuditSample).mockResolvedValue(['a', 'b'])
  vi.mocked(api.putAudit).mockResolvedValue({ status: 'agree', prior_label: 'OK' } as never)
  const scenario = { scenario_id: 'flange', name: '플랜지', criteria: '', min_sharpness: 0 } as unknown as Scenario
  render(<LabelAudit scenarios={[scenario]} initialScenarioId="flange" />)

  fireEvent.click(await screen.findByRole('button', { name: '건너뛰기' }))
  expect(api.putAudit).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'OK' }))
  await waitFor(() => expect(vi.mocked(api.putAudit).mock.calls[0][2]).toBe('b'))
  fireEvent.click(await screen.findByRole('button', { name: /다음/ }))

  expect(screen.getByText(/감사 완료 — 1건/)).toBeTruthy()
  expect(screen.getByText(/건너뛴 1건은 저장하지 않았고/)).toBeTruthy()
})
