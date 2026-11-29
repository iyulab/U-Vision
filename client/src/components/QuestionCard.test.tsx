import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Question, Scenario } from '../lib/types'

const getNextQuestion = vi.fn()
const answerQuestion = vi.fn()
vi.mock('../lib/api', () => ({
  getNextQuestion: (...args: unknown[]) => getNextQuestion(...args),
  answerQuestion: (...args: unknown[]) => answerQuestion(...args),
  questionImageUrl: (s: string, q: string) => `/img/${s}/${q}`,
  // 오류 판정이 쓰는 클래스 — 이 시험은 실패 경로를 타지 않는다.
  ApiError: class ApiError extends Error {},
}))
vi.mock('../lib/deviceIdentity', () => ({ getDeviceId: () => 'device-1' }))

import { QuestionCard } from './QuestionCard'

afterEach(() => {
  cleanup()
  getNextQuestion.mockReset()
  answerQuestion.mockReset()
})

const surface = {
  scenario_id: 'flange',
  name: '플랜지 표면',
  criteria: 'c',
  type: 'classification',
  classes: [
    { id: 'OK', label: '정상' },
    { id: 'SCRATCH', label: '긁힘', must_catch: true },
    { id: 'DENT', label: '찍힘' },
  ],
} as Scenario

const confirm: Question = {
  question_id: 'q1', scenario_id: 'flange', date: '2026-11-29', image_id: 'img', form: 'confirm',
  choices: ['OK', 'SCRATCH', 'DENT'], predicted_class: 'SCRATCH', reason: 'random', created_at: 't',
}
const single: Question = { ...confirm, question_id: 'q2', form: 'single', predicted_class: undefined, reason: 'abstained' }

function serve(...questions: Question[]) {
  getNextQuestion.mockReset()
  for (const q of questions) getNextQuestion.mockResolvedValueOnce(q)
  getNextQuestion.mockResolvedValue(null)
  answerQuestion.mockResolvedValue({ question_id: 'x', recorded: 'label' })
}

describe('QuestionCard — 선별의 «○○가 맞나요?»', () => {
  it('예측 클래스를 묻고, «맞다» 는 그 클래스를 한 번에 답한다', async () => {
    serve(confirm)
    render(<QuestionCard scenario={surface} />)

    expect(await screen.findByText(/맞나요\?/)).toBeTruthy()
    expect(screen.getByText('긁힘')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '맞다' }))

    await waitFor(() => expect(answerQuestion).toHaveBeenCalledTimes(1))
    expect(answerQuestion.mock.calls[0][0]).toMatchObject({ question_id: 'q1', choice: 'SCRATCH', by: 'device-1' })
  })

  it('«아니다» 는 예측을 뺀 나머지 클래스를 보이고, 고르면 그 클래스로 답한다', async () => {
    serve(confirm)
    render(<QuestionCard scenario={surface} />)

    fireEvent.click(await screen.findByRole('button', { name: '아니다' }))

    expect(screen.getByText('그럼 이 사진은 무엇인가요?')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '긁힘' })).toBeNull() // 예측은 선택지에서 빠진다
    fireEvent.click(screen.getByRole('button', { name: '찍힘' }))
    await waitFor(() => expect(answerQuestion).toHaveBeenCalledTimes(1))
    expect(answerQuestion.mock.calls[0][0]).toMatchObject({ choice: 'DENT' })
  })

  it('«아니다» 뒤 «모르겠음» 은 기권이고 예측이 틀렸다는 표시를 싣는다', async () => {
    serve(confirm)
    render(<QuestionCard scenario={surface} />)

    fireEvent.click(await screen.findByRole('button', { name: '아니다' }))
    fireEvent.click(screen.getByRole('button', { name: '모르겠음' }))

    await waitFor(() => expect(answerQuestion).toHaveBeenCalledTimes(1))
    expect(answerQuestion.mock.calls[0][0]).toMatchObject({ abstain: true, rejected_predicted: true })
  })

  it('«다시 보기» 는 같은 문제의 첫 단계로 돌아가고, 처음의 «모르겠음» 은 거절을 싣지 않는다', async () => {
    serve(confirm)
    render(<QuestionCard scenario={surface} />)

    fireEvent.click(await screen.findByRole('button', { name: '아니다' }))
    fireEvent.click(screen.getByRole('button', { name: /다시 보기/ }))
    expect(screen.getByRole('button', { name: '맞다' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '모르겠음' }))

    await waitFor(() => expect(answerQuestion).toHaveBeenCalledTimes(1))
    const body = answerQuestion.mock.calls[0][0] as Record<string, unknown>
    expect(body.abstain).toBe(true)
    expect('rejected_predicted' in body).toBe(false)
  })

  it('예측이 없는 사진(기권 기록)은 클래스 전부를 보이는 «무엇인가요?» 다 — 다시 보기 · 맞다 는 없다', async () => {
    serve(single)
    render(<QuestionCard scenario={surface} />)

    expect(await screen.findByText('이 사진은 무엇인가요?')).toBeTruthy()
    for (const name of ['정상', '긁힘', '찍힘']) expect(screen.getByRole('button', { name })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '맞다' })).toBeNull()
    expect(screen.queryByRole('button', { name: /다시 보기/ })).toBeNull()
  })

  it('다음 문제로 넘어가면 «아니다» 단계가 처음으로 돌아간다', async () => {
    serve(confirm, { ...confirm, question_id: 'q3' })
    render(<QuestionCard scenario={surface} />)

    fireEvent.click(await screen.findByRole('button', { name: '아니다' }))
    fireEvent.click(screen.getByRole('button', { name: '찍힘' }))

    expect(await screen.findByRole('button', { name: '맞다' })).toBeTruthy() // q3 의 첫 단계
  })
})
