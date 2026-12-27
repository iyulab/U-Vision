import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as api from '../lib/api'
import type { Scenario } from '../lib/types'
import { DeleteScenarioDialog } from './DeleteScenarioDialog'

vi.mock('../lib/api', () => ({ getScenarioRecords: vi.fn() }))
afterEach(cleanup)

const scenario = { scenario_id: 'flange', name: '플랜지' } as unknown as Scenario
const open = () => {
  const onConfirm = vi.fn()
  render(<DeleteScenarioDialog scenario={scenario} onConfirm={onConfirm} onCancel={vi.fn()} />)
  return onConfirm
}
const button = () => screen.getByText('영구히 삭제') as HTMLButtonElement
const settled = () => waitFor(() => expect(screen.getByTestId('delete-records').textContent).not.toContain('세는 중'))

describe('DeleteScenarioDialog', () => {
  it('함께 지워질 기록 수와 기간을 보이고, 시나리오 id 를 적어야 지울 수 있다', async () => {
    vi.mocked(api.getScenarioRecords).mockResolvedValue({ records: 1234, first_date: '2026-11-01', last_date: '2026-12-26' })
    const onConfirm = open()
    expect(button().disabled).toBe(true)
    await settled()
    expect(screen.getByTestId('delete-records').textContent).toMatch(/1,234건\(11월 1일 .+ ~ 12월 27일 .+ 사이\)이 함께/)
    fireEvent.click(button())
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'flang' } })
    expect(button().disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'flange' } })
    fireEvent.click(button())
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('수를 읽지 못하면 «없음» 으로 말하지 않고 id 를 적게 한다', async () => {
    vi.mocked(api.getScenarioRecords).mockRejectedValue(new Error('끊김'))
    open()
    await settled()
    expect(screen.getByTestId('delete-records').textContent).toContain('읽지 못했습니다')
    expect(button().disabled).toBe(true)
  })

  it('기록이 없으면 바로 지울 수 있다', async () => {
    vi.mocked(api.getScenarioRecords).mockResolvedValue({ records: 0 })
    const onConfirm = open()
    await settled()
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(button())
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
