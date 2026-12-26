import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { InspectResult } from '../lib/types'

const putLabel = vi.fn()
const deleteLabel = vi.fn()
vi.mock('../lib/api', async (original) => ({
  LabelConflictError: (await original<typeof import('../lib/api')>()).LabelConflictError,
  putLabel: (...args: unknown[]) => putLabel(...args),
  deleteLabel: (...args: unknown[]) => deleteLabel(...args),
}))
vi.mock('../lib/deviceIdentity', () => ({ getDeviceId: () => 'device-1' }))

import { LabelConflictError } from '../lib/api'
import { QuickCorrection } from './QuickCorrection'

afterEach(() => {
  cleanup()
  putLabel.mockReset()
  deleteLabel.mockReset()
})

const result: InspectResult = {
  image_id: 'img_1',
  verdict: 'OK',
  findings: '',
  confidence: 0.96,
  timestamp: '2026-11-28T06:30:00.0000000Z',
}
const names: Record<string, string> = { OK: 'OK', scratch: '긁힘', no_hole: '구멍 없음' }

function renderIt() {
  render(
    <QuickCorrection
      scenarioId="flange"
      result={result}
      labels={['OK', 'scratch', 'no_hole']}
      nameOf={(v) => names[v] ?? v}
    />,
  )
}

describe('QuickCorrection 운영 화면 즉시 보정', () => {
  it('«아니요, 실은…» → 판정과 다른 클래스만 고를 수 있다', () => {
    renderIt()
    fireEvent.click(screen.getByText('아니요, 실은…'))
    expect(screen.getByText('긁힘')).toBeTruthy()
    expect(screen.getByText('구멍 없음')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'OK' })).toBeNull()
  })

  it('고르면 통로 operator 로 라벨을 남기고, 학습에만 쓰인다고 말한다 · 되돌리기는 라벨을 지운다', async () => {
    putLabel.mockResolvedValue(undefined)
    deleteLabel.mockResolvedValue(undefined)
    renderIt()
    fireEvent.click(screen.getByText('아니요, 실은…'))
    fireEvent.click(screen.getByText('긁힘'))

    expect(await screen.findByText(/성능 평가에는 쓰이지 않습니다/)).toBeTruthy()
    expect(putLabel).toHaveBeenCalledWith('flange', '2026-11-28', 'img_1', 'scratch', 'device-1', 'operator', '')

    fireEvent.click(screen.getByText('되돌리기'))
    expect(await screen.findByText('아니요, 실은…')).toBeTruthy()
    expect(deleteLabel).toHaveBeenCalledWith('flange', '2026-11-28', 'img_1', 'device-1', 'scratch') // 거둔 장치가 이력에 남는다
  })

  it('기권이면 고칠 판정이 없다 — «무엇인가요? 정하기» 로 모든 클래스를 고른다', async () => {
    putLabel.mockResolvedValue(undefined)
    render(
      <QuickCorrection
        scenarioId="flange"
        result={{ ...result, verdict: 'NG', abstained: true }}
        labels={['OK', 'scratch']}
        nameOf={(v) => names[v] ?? v}
      />,
    )
    expect(screen.getByText(/판정원이 모릅니다/)).toBeTruthy()
    fireEvent.click(screen.getByText('정하기'))
    expect(screen.getByRole('button', { name: 'OK' })).toBeTruthy()
    fireEvent.click(screen.getByText('긁힘'))
    expect(await screen.findByText(/정했습니다/)).toBeTruthy()
    expect(putLabel).toHaveBeenCalledWith('flange', '2026-11-28', 'img_1', 'scratch', 'device-1', 'operator', '')
  })

  it('저장 실패는 사유와 «다시» — 흐름은 막지 않는다', async () => {
    putLabel.mockRejectedValueOnce(new Error('라벨 저장 실패 (500)'))
    renderIt()
    fireEvent.click(screen.getByText('아니요, 실은…'))
    fireEvent.click(screen.getByText('구멍 없음'))
    expect(await screen.findByText(/저장하지 못했습니다 — 라벨 저장 실패 \(500\)/)).toBeTruthy()

    putLabel.mockResolvedValueOnce(undefined)
    fireEvent.click(screen.getByText('다시'))
    expect(await screen.findByText(/고쳤습니다/)).toBeTruthy()
    expect(putLabel).toHaveBeenLastCalledWith('flange', '2026-11-28', 'img_1', 'no_hole', 'device-1', 'operator', '')
  })

  it('이미 다른 라벨이 있으면 덮지 않고 묻는다 — 바꾼 뒤의 되돌리기는 그 라벨로 돌린다', async () => {
    putLabel.mockRejectedValueOnce(new LabelConflictError('no_hole', '2026-11-28T06:31:00Z', '바뀜'))
    renderIt()
    fireEvent.click(screen.getByText('아니요, 실은…'))
    fireEvent.click(screen.getByText('긁힘'))
    expect(await screen.findByText(/로 바꿀까요/)).toBeTruthy()
    expect(screen.getByTestId('quick-correction').textContent).toContain('이미 구멍 없음')

    putLabel.mockResolvedValue(undefined)
    fireEvent.click(screen.getByText('바꾸기'))
    fireEvent.click(await screen.findByText('되돌리기'))
    expect(await screen.findByText('아니요, 실은…')).toBeTruthy()
    expect(putLabel.mock.calls.slice(1).map((c) => [c[3], c[6]])).toEqual([['scratch', 'no_hole'], ['no_hole', 'scratch']])
    expect(deleteLabel).not.toHaveBeenCalled()
  })

  it('되돌리는 사이 다른 곳에서 바뀌었으면 건드리지 않고, 되돌리기 실패의 «다시» 는 되돌리기다', async () => {
    putLabel.mockResolvedValue(undefined)
    deleteLabel.mockRejectedValueOnce(new Error('끊김'))
    deleteLabel.mockRejectedValueOnce(new LabelConflictError('no_hole', '2026-11-28T06:31:00Z', '바뀜'))
    renderIt()
    fireEvent.click(screen.getByText('아니요, 실은…'))
    fireEvent.click(screen.getByText('긁힘'))
    fireEvent.click(await screen.findByText('되돌리기'))
    expect(await screen.findByText(/되돌리지 못했습니다 — 끊김/)).toBeTruthy()
    fireEvent.click(screen.getByText('다시'))
    expect(await screen.findByText(/되돌리지 않았습니다/)).toBeTruthy()
    expect(putLabel).toHaveBeenCalledTimes(1)
    expect(deleteLabel).toHaveBeenCalledTimes(2)
  })
})
