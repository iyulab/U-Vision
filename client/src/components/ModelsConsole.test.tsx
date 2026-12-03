import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Scenario } from '../lib/types'

vi.mock('../lib/api', () => ({
  getTrainingReadiness: () => Promise.reject(new Error('준비 없음')),
  getTraining: () => Promise.reject(new Error('학습 호출 없음')),
  listScenarioTypes: () => Promise.resolve(SCENARIO_TYPES),
}))

import { SCENARIO_TYPES } from '../lib/scenarioTypes.fixture'
import { ModelsConsole } from './ModelsConsole'

afterEach(cleanup)

describe('ModelsConsole', () => {
  it('학습하지 않는 유형은 학습 칸 대신 서버가 준 이유를 보인다', async () => {
    const verification = [{ scenario_id: 's1', name: '오투입', type: 'verification' }] as unknown as Scenario[]

    render(<ModelsConsole scenarios={verification} initialScenarioId="s1" />)

    expect((await screen.findByTestId('not-trainable')).textContent).toContain('기대 품번에 상대적')
    expect(screen.queryByText(/학습 시작/)).toBeNull()
  })
})
