import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { JudgesStatus, Scenario } from '../lib/types'

const getJudges = vi.fn<() => Promise<JudgesStatus>>()

vi.mock('../lib/api', () => ({
  getTrainingReadiness: () => Promise.reject(new Error('준비 없음')),
  getTraining: () => Promise.reject(new Error('학습 호출 없음')),
  listScenarioTypes: () => Promise.resolve(SCENARIO_TYPES),
  getMemory: () => Promise.reject(new Error('기억 꺼짐')),
  getJudges: () => getJudges(),
  getDatasetSummary: () => Promise.resolve({ datasets: [] }),
  listModels: () => Promise.resolve({ active_version: null, previous_version: null, versions: [] }),
  getAuthority: () => Promise.reject(new Error('권한 없음')),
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

  it('판정원 연결 상태는 탭을 열 때 PIN 을 묻지 않고, «확인» 을 누르면 PIN 으로 읽는다', async () => {
    const inspection = [{ scenario_id: 's1', name: '검사', type: 'inspection' }] as unknown as Scenario[]
    getJudges.mockResolvedValue({
      judges: [
        { role: 'vlm', provider: 'mock', enabled: true, simulated: true, consecutive_failures: 0 },
        { role: 'ml', provider: 'none', enabled: false, simulated: false, consecutive_failures: 0 },
      ],
    })
    const runWithPin = vi.fn(async (action: (pin: string) => Promise<void>) => {
      await action('1234')
      return 'ok' as const
    })

    render(<ModelsConsole scenarios={inspection} initialScenarioId="s1" runWithPin={runWithPin} />)

    expect(await screen.findByText(/«확인» 을 누르세요/)).toBeTruthy()
    expect(runWithPin).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '확인' }))
    expect((await screen.findByTestId('judge-vlm')).textContent).toContain('모의')
    expect(screen.getByTestId('judge-ml').textContent).toContain('꺼짐')
    expect(screen.getByRole('button', { name: '다시 확인' })).toBeTruthy()
  })
})
