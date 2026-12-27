import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { useLastGood } from './useLastGood'

afterEach(cleanup)

describe('useLastGood', () => {
  it('한 번도 받은 적이 없으면 undefined 다', () => {
    const { result } = renderHook(({ v }: { v: string[] | undefined }) => useLastGood(v), { initialProps: { v: undefined } })
    expect(result.current).toBeUndefined()
  })

  it('값을 잃으면(다시 읽기 실패) 마지막으로 받은 값을 돌려준다', () => {
    const first = ['a']
    const { result, rerender } = renderHook(({ v }: { v: string[] | undefined }) => useLastGood(v), { initialProps: { v: first as string[] | undefined } })
    expect(result.current).toBe(first)
    rerender({ v: undefined })
    expect(result.current).toBe(first)
  })

  it('다시 읽은 내용이 같으면 같은 객체를 준다', () => {
    const first = [{ id: 'a' }]
    const { result, rerender } = renderHook(({ v }) => useLastGood(v), { initialProps: { v: first } })
    rerender({ v: [{ id: 'a' }] })
    expect(result.current).toBe(first)
  })

  it('새 값이 오면 그 렌더에서 곧바로 새 값이다', () => {
    const first = ['a']
    const second = ['a', 'b']
    const { result, rerender } = renderHook(({ v }: { v: string[] | undefined }) => useLastGood(v), { initialProps: { v: first as string[] | undefined } })
    rerender({ v: undefined })
    rerender({ v: second })
    expect(result.current).toBe(second)
    rerender({ v: undefined })
    expect(result.current).toBe(second)
  })
})
