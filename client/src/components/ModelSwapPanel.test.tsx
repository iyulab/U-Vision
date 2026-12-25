import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ModelSwapStatus } from '../lib/types'

const holdModelSwap = vi.fn()
vi.mock('../lib/api', () => ({ resultImageUrl: () => 'about:blank', holdModelSwap: (...args: unknown[]) => holdModelSwap(...args) }))

import { ModelSwapPanel } from './ModelSwapPanel'

afterEach(cleanup)
beforeEach(() => {
  holdModelSwap.mockReset().mockResolvedValue(undefined)
})

const onChanged = vi.fn()
function show(data: ModelSwapStatus) {
  return render(
    <ModelSwapPanel
      scenarioId="s1"
      nameOf={(id) => id}
      swap={{ data, error: null, loading: false, stale: null, reload: () => Promise.resolve() }}
      runWithPin={async (action) => {
        await action('1234')
        return 'ok'
      }}
      onChanged={onChanged}
    />,
  )
}
const now = () => screen.getByTestId('swap-now').textContent

describe('ModelSwapPanel', () => {
  it('지켜보는 중이면 몇 장까지 봤는지, 되돌렸으면 두 판의 틀린 수와 함께 말한다', () => {
    show({ mode: 'auto', events: [], watch: { version: 'v2', previous: 'v1', since: '', photos: 9, photos_target: 120, judged: 0 } })
    expect(now()).toContain('9 / 120장')
    cleanup()
    show({
      mode: 'auto',
      watch: { version: 'v2', previous: 'v1', since: '', photos: 60, photos_target: 120, judged: 60, outcome: 'rolled_back' },
      events: [{ at: '2026-12-25T00:00:00Z', kind: 'rolled_back', auto: true, by: 'engine', version: 'v1', other: 'v2', photos: 60, version_wrong: 3, other_wrong: 9 }],
    })
    expect(now()).toContain('v1 로 되돌렸습니다')
    expect(screen.getByText(/v1 3장, v2 9장 틀림/).textContent).toContain('엔진')
  })

  it('멈춘 교체는 메모를 적어야 다시 연다', async () => {
    show({ mode: 'held', hold: { at: '2026-12-25T00:00:00Z', by: 'engine', auto: true, note: '' }, events: [] })
    expect(now()).toContain('잇달아 되돌려')
    fireEvent.click(screen.getByRole('button', { name: '교체 다시 열기' }))
    const yes = screen.getByRole('button', { name: '다시 열기' }) as HTMLButtonElement
    expect(yes.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('무엇을 확인했나요'), { target: { value: ' 조명 복구 ' } })
    fireEvent.click(yes)
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(holdModelSwap).toHaveBeenCalledWith('s1', false, '조명 복구', '1234')
  })

  it('서버가 거절하면 까닭을 보이고 적은 메모를 남긴다', async () => {
    holdModelSwap.mockRejectedValue(new Error('이미 교체를 멈췄습니다.'))
    show({ mode: 'auto', events: [] })
    fireEvent.click(screen.getByRole('button', { name: '교체 멈추기' }))
    fireEvent.change(screen.getByLabelText('왜 멈추나요'), { target: { value: '공사' } })
    fireEvent.click(screen.getByRole('button', { name: '멈추기' }))
    expect(await screen.findByText('이미 교체를 멈췄습니다.')).toBeTruthy()
    expect((screen.getByLabelText('왜 멈추나요') as HTMLTextAreaElement).value).toBe('공사')
  })

  it('사람이 정하는 단계에는 단추가 없고, 꺼진 설치에는 칸이 없다', () => {
    show({ mode: 'person', events: [] })
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    expect(show({ mode: 'off', events: [] }).container.innerHTML).toBe('')
  })
})
