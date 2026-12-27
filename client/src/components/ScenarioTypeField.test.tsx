import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as api from '../lib/api'
import { ScenarioTypeField } from './ScenarioTypeField'

vi.mock('../lib/api', () => ({ getScenarioRecords: vi.fn() }))
afterEach(cleanup)

const open = () => {
  const onPick = vi.fn()
  const onCopyAs = vi.fn()
  render(<ScenarioTypeField scenarioId="flange" type="inspection" originalType="inspection" onPick={onPick} onCopyAs={onCopyAs} />)
  return { onPick, onCopyAs }
}
const press = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe('ScenarioTypeField', () => {
  it('기록이 있으면 누른 자리에서 막고 새 시나리오로 만드는 길을 준다', async () => {
    vi.mocked(api.getScenarioRecords).mockResolvedValue({ records: 12 })
    const { onPick, onCopyAs } = open()
    await vi.waitFor(() => {
      press(/다중 분류/)
      expect(screen.getByRole('alert').textContent).toContain('12건')
    })
    onPick.mockClear()
    press(/개수 세기/)
    expect(onPick).not.toHaveBeenCalled()
    press(/새 시나리오 만들기/)
    expect(onCopyAs).toHaveBeenCalledWith('counting')
  })

  it('기록이 없으면 그대로 바꾼다', async () => {
    vi.mocked(api.getScenarioRecords).mockResolvedValue({ records: 0 })
    const { onPick } = open()
    press(/다중 분류/)
    expect(onPick).toHaveBeenCalledWith('classification')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
