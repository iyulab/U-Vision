import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Scenario } from '../lib/types'

const getResultsSummary = vi.hoisted(() => vi.fn())
vi.mock('../lib/api', () => ({ getResultsSummary }))

import { TrendView } from './TrendView'

afterEach(cleanup)

const scenario = (id: string) => ({ scenario_id: id, name: id, type: 'inspection' }) as unknown as Scenario

describe('TrendView', () => {
  it('비율 막대는 시나리오가 달라도 한 눈금을 쓴다', async () => {
    const day = (id: string, ng: number) => ({ scenario_id: id, total: 100, hours: [{ start: '2026-12-31T03:00:00Z', total: 100, ng, missed: 0 }] })
    getResultsSummary.mockResolvedValueOnce({ scenarios: [day('a', 40), day('b', 4)] }).mockResolvedValue({ scenarios: [] })
    render(<TrendView scenarios={[scenario('a'), scenario('b')]} last="2026-12-31" onPick={vi.fn()} />)

    const tallest = (name: string) =>
      Math.max(...[...within(screen.getByRole('region', { name })).getAllByRole('button')].map((b) => parseFloat(b.querySelector<HTMLElement>('[style]')?.style.height || '0')))
    await waitFor(() => expect(tallest('a')).toBe(100))
    expect(tallest('b')).toBeCloseTo(10)
  })
})
