import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const changeAdminPin = vi.fn<(current: string, next: string) => Promise<void>>()
vi.mock('../lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/api')>()
  return { ApiError: real.ApiError, changeAdminPin: (c: string, n: string) => changeAdminPin(c, n) }
})

import { ApiError } from '../lib/api'
import { PinChangePanel } from './PinChangePanel'

afterEach(() => {
  cleanup()
  changeAdminPin.mockReset()
})

function fill(current: string, next: string, confirm = next) {
  fireEvent.change(screen.getByLabelText('현재 PIN'), { target: { value: current } })
  fireEvent.change(screen.getByLabelText('새 PIN'), { target: { value: next } })
  fireEvent.change(screen.getByLabelText('새 PIN 확인'), { target: { value: confirm } })
}

describe('PinChangePanel', () => {
  it('설치 설정의 PIN 이면 입력 칸 없이 화면에서 바꾸지 않는 이유만 보인다', () => {
    render(<PinChangePanel changeable={false} onChanged={() => {}} />)
    expect(screen.getByTestId('pin-change').textContent).toContain('ADMIN_PIN')
    expect(screen.queryByLabelText('현재 PIN')).toBeNull()
  })

  it('새 PIN 두 칸이 다르면 보내지 않는다', () => {
    render(<PinChangePanel changeable onChanged={() => {}} />)
    fill('1111', '2468', '2469')
    expect(screen.getByText('새 PIN 두 칸이 다릅니다.')).toBeTruthy()
    expect((screen.getByRole('button', { name: '바꾸기' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('바꾸면 이 기기는 새 PIN 을 기억한다', async () => {
    changeAdminPin.mockResolvedValue()
    const onChanged = vi.fn()
    render(<PinChangePanel changeable onChanged={onChanged} />)
    fill('1111', '2468')
    fireEvent.click(screen.getByRole('button', { name: '바꾸기' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith('2468'))
    expect(changeAdminPin).toHaveBeenCalledWith('1111', '2468')
    expect(screen.getByText('PIN 을 바꿨습니다.')).toBeTruthy()
  })

  it('틀린 현재 PIN 과 잠김을 다르게 말한다', async () => {
    const onChanged = vi.fn()
    render(<PinChangePanel changeable onChanged={onChanged} />)

    changeAdminPin.mockRejectedValueOnce(new ApiError(401, 'PIN 변경 실패 (401) 현재 PIN 이 맞지 않습니다.'))
    fill('0000', '2468')
    fireEvent.click(screen.getByRole('button', { name: '바꾸기' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('현재 PIN 이 맞지 않습니다'))

    changeAdminPin.mockRejectedValueOnce(
      new ApiError(429, 'PIN 변경 실패 (429) 관리자 PIN 이 3번 연달아 틀려 잠시 PIN 확인을 받지 않습니다 — 60초 뒤 다시 하세요.'),
    )
    fireEvent.click(screen.getByRole('button', { name: '바꾸기' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('60초 뒤 다시 하세요'))
    expect(screen.getByRole('alert').textContent).not.toContain('(429)')
    expect(onChanged).not.toHaveBeenCalled()
  })
})
