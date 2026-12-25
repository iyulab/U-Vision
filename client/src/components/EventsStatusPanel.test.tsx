import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import * as api from '../lib/api'
import { EventsStatusPanel } from './EventsStatusPanel'

vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof api>()),
  getEventsStatus: vi.fn(),
  retryDeadEvents: vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('포기한 사건이 있는 받는 곳만 다시 보내기를 내고, 보낸 뒤 수를 다시 읽는다', async () => {
  const hook = (name: string, dead: number) => ({ name, pending: 0, dead })
  vi.mocked(api.getEventsStatus)
    .mockResolvedValueOnce({ enabled: true, webhooks: [hook('mes', 3), hook('erp', 0)] })
    .mockResolvedValue({ enabled: true, webhooks: [hook('mes', 0), hook('erp', 0)] })
  vi.mocked(api.retryDeadEvents).mockResolvedValue(3)
  render(
    <EventsStatusPanel
      runWithPin={async (action) => {
        await action('1234')
        return 'ok'
      }}
    />,
  )

  fireEvent.click(await screen.findByRole('button', { name: '다시 보내기' }))
  expect(await screen.findByText(/mes: 3건을 다시 보냅니다/)).toBeTruthy()
  expect(api.retryDeadEvents).toHaveBeenCalledWith('mes', '1234')
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: '다시 보내기' })).toBeNull())
})
