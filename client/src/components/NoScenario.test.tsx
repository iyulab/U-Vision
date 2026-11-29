import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { NoScenario } from './NoScenario'

afterEach(cleanup)

describe('NoScenario', () => {
  it('읽는 중에는 «불러오는 중» 만 보인다', () => {
    render(<NoScenario loaded={false} error={null} onAdmin={vi.fn()} onRetry={vi.fn()} />)
    expect(screen.getByText('불러오는 중…')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('읽었는데 하나도 없으면 «등록된 시나리오가 없다» 와 만들기 단추를 보인다', () => {
    const onAdmin = vi.fn()
    render(<NoScenario loaded error={null} onAdmin={onAdmin} onRetry={vi.fn()} />)
    expect(screen.getByText('등록된 검사 시나리오가 없습니다.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '관리에서 시나리오 만들기' }))
    expect(onAdmin).toHaveBeenCalled()
  })

  it('읽지 못했으면 «없다» 가 아니라 실패와 사유를 보이고, 다시 시도할 수 있다', () => {
    const onRetry = vi.fn()
    render(<NoScenario loaded error="목록 로드 실패" onAdmin={vi.fn()} onRetry={onRetry} />)
    expect(screen.getByText('검사 시나리오를 불러오지 못했습니다.')).toBeTruthy()
    expect(screen.getByText(/목록 로드 실패/)).toBeTruthy()
    // 저장된 설정도 없다 — 오프라인으로 촬영하려면 한 번은 연결돼야 한다.
    expect(screen.getByText(/저장된 설정도 없습니다/)).toBeTruthy()
    expect(screen.queryByText('등록된 검사 시나리오가 없습니다.')).toBeNull()
    expect(screen.queryByRole('button', { name: '관리에서 시나리오 만들기' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(onRetry).toHaveBeenCalled()
  })
})
