import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DatasetSummaryList } from '../lib/types'

const getDatasetSummary = vi.fn<(id: string) => Promise<DatasetSummaryList>>()
const deleteDataset = vi.fn<(id: string, exportId: string, pin: string) => Promise<void>>()
const exportDataset = vi.fn()

vi.mock('../lib/api', () => ({
  deleteDataset: (id: string, exportId: string, pin: string) => deleteDataset(id, exportId, pin),
  exportDataset: (...a: unknown[]) => exportDataset(...a),
  downloadDataset: vi.fn(),
}))

import { useResource } from '../hooks/useResource'
import type { TrainingReadiness } from '../lib/types'
import { DatasetsPanel } from './DatasetsPanel'

/** 탭이 하는 것처럼 목록을 읽어 넘긴다. */
function Harness(props: { readiness: TrainingReadiness | null; runWithPin?: typeof runWithPin }) {
  const list = useResource('datasets|s1', () => getDatasetSummary('s1'), '데이터셋 목록 조회 실패')
  return <DatasetsPanel scenarioId="s1" list={list} nameOf={(id) => id} onChanged={() => void list.reload()} {...props} />
}

const runWithPin = vi.fn(async (action: (pin: string) => Promise<void>) => {
  await action('1234')
  return 'ok' as const
})

const LIST: DatasetSummaryList = {
  datasets: [
    { export_id: 'e-new', created_at: '2026-12-03T05:06:00Z', total: 30, classes: [], warnings: [], used_by: [], deletable: true, size_bytes: 2048 },
    { export_id: 'e-serving', created_at: '2026-12-01T05:06:00Z', total: 25, classes: [], warnings: [], used_by: [{ version: 'v2', role: 'serving' }], deletable: false, size_bytes: 1024 },
  ],
}

beforeEach(() => {
  getDatasetSummary.mockReset()
  deleteDataset.mockReset()
  exportDataset.mockReset()
  runWithPin.mockClear()
})
afterEach(cleanup)

describe('DatasetsPanel', () => {
  it('서빙 판의 학습 근거는 지우기가 꺼지고 이유가 보인다', async () => {
    getDatasetSummary.mockResolvedValue(LIST)

    render(<Harness readiness={null} runWithPin={runWithPin} />)

    const serving = await screen.findByTestId('dataset-e-serving')
    expect(serving.textContent).toContain('v2 (서빙)')
    expect(serving.textContent).toContain('1 KB')
    const del = [...serving.querySelectorAll('button')].find((b) => b.textContent === '지우기') as HTMLButtonElement
    expect(del.disabled).toBe(true)
    expect(screen.getByTestId('dataset-e-serving-notes').textContent).toContain('학습 근거라 지울 수 없습니다')
  })

  it('지우기는 확인 상자를 거쳐 PIN 으로 지우고 목록을 다시 읽는다', async () => {
    getDatasetSummary.mockResolvedValueOnce(LIST).mockResolvedValueOnce({ datasets: [LIST.datasets[1]] })
    deleteDataset.mockResolvedValue()

    render(<Harness readiness={null} runWithPin={runWithPin} />)

    const row = await screen.findByTestId('dataset-e-new')
    fireEvent.click([...row.querySelectorAll('button')].find((b) => b.textContent === '지우기')!)
    const box = await screen.findByTestId('dataset-delete-box')
    expect(deleteDataset).not.toHaveBeenCalled()
    fireEvent.click([...box.querySelectorAll('button')].find((b) => b.textContent === '지우기')!)

    await waitFor(() => expect(deleteDataset).toHaveBeenCalledWith('s1', 'e-new', '1234'))
    await waitFor(() => expect(screen.queryByTestId('dataset-e-new')).toBeNull())
  })

  it('만들기는 먼저 선정 미리보기를 보이고 «만든다» 에서만 만든다', async () => {
    getDatasetSummary.mockResolvedValue({ datasets: [] })
    exportDataset.mockResolvedValue({ export_id: 'e-1', total: 12 })

    render(
      <Harness
        readiness={{ scenario_id: 's1', classes: [{ id: 'OK', count: 8 }, { id: 'NG', count: 4 }], min_per_class: 5, rebuild_min_new_labels: 50, selection: { ok_ratio_cap: 2, hard_negatives: 0, dropped_conflicted: 1, dropped_ok_over_cap: 0 } }}
        runWithPin={runWithPin}
      />,
    )

    expect(await screen.findByText(/아직 데이터셋이 없습니다/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '데이터셋 만들기' }))
    const box = await screen.findByTestId('dataset-create-box')
    expect(box.textContent).toContain('선정 12장(OK 8 · NG 4)')
    expect(box.textContent).toContain('제외 1장')
    expect(exportDataset).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '만든다' }))
    await waitFor(() => expect(exportDataset).toHaveBeenCalledWith('s1', '1234'))
    expect(await screen.findByText(/e-1 를 만들었습니다/)).toBeTruthy()
  })

  it('목록을 못 읽으면 오류와 다시 읽기를 보인다', async () => {
    getDatasetSummary.mockRejectedValue(new Error('망 오류'))

    render(<Harness readiness={null} />)

    expect(await screen.findByRole('button', { name: '다시 읽기' })).toBeTruthy()
  })
})
