import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '../lib/api'
import { getDeviceId } from '../lib/deviceIdentity'
import type { DecisionEvidence, InspectResultV2, Scenario, StoredResult } from '../lib/types'
import { ResultsBrowser } from './ResultsBrowser'

vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof api>()),
  listResultDates: vi.fn(),
  listResults: vi.fn(),
  listLabels: vi.fn(),
  listSources: vi.fn(),
  putLabel: vi.fn(),
  deleteLabel: vi.fn(),
  referResult: vi.fn(),
  listUnjudged: vi.fn(),
  judgeHeld: vi.fn(),
  getDecisionEvidence: vi.fn(),
}))

const scenario = { scenario_id: 'flange', name: '플랜지', criteria: '', min_sharpness: 0 } as unknown as Scenario

const record = (id: string, timestamp: string): StoredResult => ({
  scenario_id: 'flange',
  image_id: id,
  verdict: 'OK',
  findings: '',
  confidence: 0.96,
  timestamp,
  image_file: `${id}.jpg`,
  device_id: '',
  device_label: '',
})

// 한국의 12월 25일은 서버 폴더 12-24(그날 0~9시)와 12-25(9시 뒤)에 걸친다.
const folders: Record<string, StoredResult[]> = {
  '2026-12-25': [record('after-nine', '2026-12-25T01:00:00Z')],
  '2026-12-24': [record('before-nine', '2026-12-24T22:00:00Z'), record('yesterday', '2026-12-24T10:00:00Z')],
}

beforeEach(() => {
  vi.stubEnv('TZ', 'Asia/Seoul')
  vi.mocked(api.listResultDates).mockResolvedValue(['2026-12-25', '2026-12-24'])
  vi.mocked(api.listResults).mockImplementation(async (_s, date) => folders[date] ?? [])
  vi.mocked(api.listLabels).mockResolvedValue([])
  vi.mocked(api.listSources).mockResolvedValue([])
  vi.mocked(api.listUnjudged).mockResolvedValue({ total: 0, items: [] })
  vi.mocked(api.putLabel).mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

const shownImages = () => [...document.querySelectorAll('img')].map((i) => i.getAttribute('src') ?? '')

describe('ResultsBrowser — 현지 하루', () => {
  const open = () =>
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" lockedScenarioId="flange" startDay="2026-12-25" />)

  it('모르겠는 사진은 라벨 없이 그 사진이 든 폴더로 넘기고, 넘겼다고 보인다', async () => {
    vi.mocked(api.referResult).mockResolvedValue(undefined)
    open()
    const buttons = await screen.findAllByRole('button', { name: /모르겠음/ })
    fireEvent.click(buttons[1])
    expect(await screen.findByText(/다른 사람에게 넘겼습니다/)).toBeTruthy()
    expect(api.referResult).toHaveBeenCalledWith('flange', '2026-12-24', 'before-nine', getDeviceId())
    expect(api.putLabel).not.toHaveBeenCalled()
  })

  it('오전 9시 앞뒤의 기록을 최신 먼저 함께 보이고 어제 것은 뺀다', async () => {
    open()
    await waitFor(() => expect(shownImages()).toHaveLength(2))
    expect(shownImages()[0]).toContain('date=2026-12-25&image_id=after-nine')
    expect(shownImages()[1]).toContain('date=2026-12-24&image_id=before-nine')
    expect(api.listResultDates).not.toHaveBeenCalled()
  })

  it('라벨은 레코드가 든 폴더에 저장한다', async () => {
    open()
    await waitFor(() => expect(shownImages()).toHaveLength(2))
    const row = document.querySelector('img[src*="before-nine"]')!.closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: 'NG' }))
    await waitFor(() => expect(api.putLabel).toHaveBeenCalled())
    expect(vi.mocked(api.putLabel).mock.calls[0].slice(0, 4)).toEqual(['flange', '2026-12-24', 'before-nine', 'NG'])
  })
})

describe('ResultsBrowser — 다른 기기가 먼저 고친 라벨', () => {
  const open = async () => {
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" lockedScenarioId="flange" startDay="2026-12-25" />)
    await waitFor(() => expect(shownImages()).toHaveLength(2))
    return within(document.querySelector('img[src*="after-nine"]')!.closest('tr')!)
  }

  it('덮어쓰지 않고 지금 라벨을 보이며, «바꾸기» 를 눌러야 그 라벨을 보고 다시 쓴다', async () => {
    const row = await open()
    vi.mocked(api.putLabel).mockRejectedValueOnce(new api.LabelConflictError('OK', '2026-12-25T02:00:00Z', '바뀜'))
    fireEvent.click(row.getByRole('button', { name: 'NG' }))
    const dialog = await screen.findByTestId('confirm-dialog')
    expect(dialog.textContent).toContain('«OK» 로 정했습니다')
    expect(api.putLabel).toHaveBeenCalledTimes(1)

    fireEvent.click(within(dialog).getByText('«NG» 로 바꾸기'))
    await waitFor(() => expect(api.putLabel).toHaveBeenCalledTimes(2))
    expect(vi.mocked(api.putLabel).mock.calls.map((c) => c[6])).toEqual(['', 'OK'])
    expect(screen.queryByTestId('confirm-dialog')).toBeNull()
  })

  it('빠르게 두 번 고치면 앞 쓰기가 끝난 뒤 다음 것을 보낸다 — 자기 정정과 어긋나지 않게', async () => {
    const row = await open()
    let finish!: () => void
    vi.mocked(api.putLabel).mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
    fireEvent.click(row.getByRole('button', { name: 'NG' }))
    fireEvent.click(row.getByRole('button', { name: 'OK' }))
    await waitFor(() => expect(api.putLabel).toHaveBeenCalledTimes(1))
    finish()
    await waitFor(() => expect(api.putLabel).toHaveBeenCalledTimes(2))
    expect(vi.mocked(api.putLabel).mock.calls.map((c) => [c[3], c[6]])).toEqual([['NG', ''], ['OK', 'NG']])
  })
})

describe('ResultsBrowser — 감사에서 갈린 라벨', () => {
  it('지금 라벨을 다시 누르면 지우지 않고 그 답으로 정한다', async () => {
    vi.mocked(api.listLabels).mockImplementation(async (_s, folder) =>
      folder === '2026-12-25' ? [{ image_id: 'after-nine', label: 'NG', timestamp: 't', audit: { status: 'conflicted', at: 't' } }] : [])
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" lockedScenarioId="flange" startDay="2026-12-25" />)
    await screen.findByText('⚠ 라벨 갈림')
    fireEvent.click(within(document.querySelector('img[src*="after-nine"]')!.closest('tr')!).getByRole('button', { name: 'NG' }))

    await waitFor(() => expect(api.putLabel).toHaveBeenCalled())
    expect(vi.mocked(api.putLabel).mock.calls[0][3]).toBe('NG')
    expect(api.deleteLabel).not.toHaveBeenCalled()
    expect(screen.queryByText('⚠ 라벨 갈림')).toBeNull()
  })
})

describe('ResultsBrowser — 사진 창에서 이어 보고 정하기', () => {
  const pending = ['a', 'b', 'c'].map((id, i): StoredResult => ({ ...record(id, `2026-12-25T0${3 - i}:00:00Z`), requires_review: true, posture: 'review_block' }))
  const open = async (more = {}) => {
    vi.mocked(api.listResults).mockImplementation(async (_s, date) => (date === '2026-12-25' ? pending : []))
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" lockedScenarioId="flange" startDay="2026-12-25" {...more} />)
    await waitFor(() => expect(shownImages().length).toBeGreaterThan(0))
  }
  const detail = () => within(screen.getByTestId('result-detail'))
  const at = () => screen.getByTestId('detail-at').textContent

  it('라벨을 달아 «검토 대기만» 목록에서 빠져도 열린 사진과 순서는 그대로다', async () => {
    await open({ startReview: true })
    fireEvent.click(screen.getAllByTitle('확대')[0])
    expect(at()).toBe('1 / 3')
    fireEvent.click(detail().getByRole('button', { name: 'NG' }))
    await waitFor(() => expect(api.putLabel).toHaveBeenCalled())
    expect(vi.mocked(api.putLabel).mock.calls[0].slice(0, 4)).toEqual(['flange', '2026-12-25', 'a', 'NG'])
    expect(screen.getAllByTitle('확대')).toHaveLength(2)
    expect(detail().getByTestId('detail-label').textContent).toContain('NG')
    fireEvent.click(detail().getByRole('button', { name: '다음 ›' }))
    expect(at()).toBe('2 / 3')
    expect(detail().queryByTestId('detail-label')).toBeNull()
  })

  it('글쇠로도 넘기고 닫으며, 끝에서 멈춘다', async () => {
    await open()
    fireEvent.click(screen.getAllByTitle('확대')[1])
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(at()).toBe('3 / 3')
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(at()).toBe('2 / 3')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('result-detail')).toBeNull()
  })

  it('방금 판정한 것 가운데 볼 것만 열고, 누르면 이날 전부로 돌아간다', async () => {
    await open({ startOnly: ['b'] })
    expect(screen.getAllByTitle('확대')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '이날 전부 보기' }))
    expect(screen.getAllByTitle('확대')).toHaveLength(3)
  })

  it('전용 모델이 정한 판정에는 VLM 의 답과 이유가, 교차 확인이 빠졌으면 그 말이 있다', async () => {
    pending[0] = { ...pending[0], vlm: { class: 'NG', findings: '가장자리가 깨짐' } }
    pending[1] = { ...pending[1], unanswered: 'ml' }
    await open()
    fireEvent.click(screen.getAllByTitle('확대')[0])
    expect(screen.getByTestId('vlm-opinion').textContent).toContain('VLM 의 답: NG — 가장자리가 깨짐')
    fireEvent.click(detail().getByRole('button', { name: '다음 ›' }))
    expect(screen.queryByTestId('vlm-opinion')).toBeNull()
    expect(screen.getByTestId('unanswered').textContent).toContain('전용 모델이 답하지 못해')
  })
})

describe('ResultsBrowser — 상세와 읽기 실패', () => {
  const open = () =>
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" lockedScenarioId="flange" startDay="2026-12-25" />)

  it('OK 건도 이유를 보이고, 사람이 고친 건은 상세에서도 그렇다고 말한다', async () => {
    const ok = { ...record('ok', '2026-12-25T01:00:40Z'), findings: '표면이 고르다', captured_at: '2026-12-25T01:00:00Z' }
    vi.mocked(api.listResults).mockImplementation(async (_s, date) => (date === '2026-12-25' ? [ok] : []))
    vi.mocked(api.listLabels).mockImplementation(async (_s, date) =>
      date === '2026-12-25' ? [{ image_id: 'ok', label: 'NG', timestamp: '2026-12-25T02:00:00Z' }] : [],
    )
    open()
    await waitFor(() => expect(shownImages()).toHaveLength(1))
    expect(screen.getByText('오전 10:00:00')).toBeTruthy() // 운영 화면의 카드와 같은, 찍은 시각
    fireEvent.click(screen.getByTitle('확대'))
    expect(screen.getByText('표면이 고르다')).toBeTruthy()
    expect(screen.getByTestId('detail-label').textContent).toContain('«NG» 로 고쳤습니다')
  })

  it('읽지 못한 것을 «기록이 없습니다» 로 말하지 않고, 다시 읽을 수 있다', async () => {
    vi.mocked(api.listResults).mockRejectedValue(new TypeError('Failed to fetch'))
    open()
    await waitFor(() => expect(screen.getByTestId('results-unread')).toBeTruthy())
    expect(screen.queryByText(/검사 기록이 없습니다/)).toBeNull()
    expect(screen.queryByText(/Failed to fetch/)).toBeNull()

    vi.mocked(api.listResults).mockImplementation(async (_s, date) => folders[date] ?? [])
    fireEvent.click(screen.getByRole('button', { name: '다시 읽기' }))
    await waitFor(() => expect(shownImages()).toHaveLength(2))
  })
})

describe('ResultsBrowser — 검토 대기', () => {
  it('전용 모델이 없어도 기권한 판정을 세고 그것만 거른다', async () => {
    const held = { ...record('held', '2026-12-25T02:00:00Z'), verdict: 'NG', abstained: true, requires_review: true, posture: 'review_block' } as StoredResult
    vi.mocked(api.listResults).mockImplementation(async (_s, date) => (date === '2026-12-25' ? [record('plain', '2026-12-25T01:00:00Z'), held] : []))
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" />)
    await waitFor(() => expect(shownImages()).toHaveLength(2))
    expect(screen.getByText('검토 대기 1건')).toBeTruthy()
    expect(screen.getByTestId('review-reasons').textContent).toBe('기권 1')
    fireEvent.click(screen.getByLabelText('검토 대기만 보기'))
    expect(shownImages()).toHaveLength(1)
    expect(shownImages()[0]).toContain('held')
  })
})

describe('ResultsBrowser — 판정하지 못한 캡처', () => {
  const waiting = {
    ...record('waiting', '2026-12-25T02:00:00Z'),
    verdict: 'NG',
    unjudged: 'vlm_unavailable',
    requires_review: true,
    posture: 'review_block',
  } as StoredResult

  it('NG 로 읽히지 않고, 상세는 까닭을 말하며 재판정을 내지 않는다', async () => {
    vi.mocked(api.listResults).mockImplementation(async (_s, date) => (date === '2026-12-25' ? [record('plain', '2026-12-25T01:00:00Z'), waiting] : []))
    vi.mocked(api.getDecisionEvidence).mockResolvedValue({
      image_id: 'waiting', scenario_id: 'flange', date: '2026-12-25', class: 'NG', unjudged: 'vlm_unavailable', confidence: 0, ledger_recorded: false,
    } as unknown as DecisionEvidence)
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" runWithPin={vi.fn()} />)
    await waitFor(() => expect(shownImages()).toHaveLength(2))
    expect(screen.getByTestId('unjudged-count').textContent).toBe('판정 못함1')
    expect(screen.getByTestId('review-reasons').textContent).toBe('판정 못함 1')
    fireEvent.click(screen.getByRole('button', { name: '판정 못함 1' }))
    expect(shownImages()).toHaveLength(1)
    fireEvent.click(screen.getByTitle('확대'))
    fireEvent.click(await screen.findByText(/판정 근거/))
    expect(await screen.findByText(/아직 판정되지 않았습니다 — AI 판정 서버/)).toBeTruthy()
    expect(screen.queryByText('다시 판정', { exact: false, selector: 'button' })).toBeNull()
    expect(screen.queryByText('확신')).toBeNull()
  })

  it('이 시나리오에 남은 것을 눌러 판정하면 목록을 다시 읽는다', async () => {
    let judged = false
    const item = { scenario_id: 'flange', date: '2026-12-25', image_id: 'waiting', reason: 'vlm_unavailable', taken_at: '2026-12-25T02:00:00Z' }
    vi.mocked(api.listUnjudged).mockImplementation(async () => (judged ? { total: 0, items: [] } : { total: 1, items: [item] }))
    vi.mocked(api.judgeHeld).mockImplementation(async () => {
      judged = true
      return { class: 'OK' } as InspectResultV2
    })
    vi.mocked(api.listResults).mockImplementation(async (_s, date) =>
      date === '2026-12-25' ? [judged ? record('waiting', '2026-12-25T02:00:00Z') : waiting] : [],
    )
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" />)
    expect(await screen.findByTestId('unjudged-count')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: '1건 다시 판정' }))
    await waitFor(() => expect(screen.queryByTestId('unjudged-count')).toBeNull())
    expect(screen.getByText('남은 캡처를 모두 판정했습니다')).toBeTruthy()
  })
})

describe('ResultsBrowser — 날짜와 거르기', () => {
  it('관리 화면은 기록이 있는 가장 늦은 현지 하루를 열고, 하루씩 건너간다', async () => {
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" />)
    await waitFor(() => expect(shownImages()).toHaveLength(2))
    expect(screen.getByTestId('day').textContent).toContain('12월 25일')
    fireEvent.click(screen.getByRole('button', { name: '‹ 전날' }))
    await waitFor(() => expect(shownImages()).toHaveLength(1))
    expect(shownImages()[0]).toContain('image_id=yesterday')
  })

  it('빈 날에서는 기록이 있는 이전 날로 바로 가고, 그 앞에 없으면 그렇다고 말한다', async () => {
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" lockedScenarioId="flange" startDay="2026-12-27" />)
    fireEvent.click(await screen.findByRole('button', { name: '기록이 있는 이전 날로' }))
    await waitFor(() => expect(screen.getByTestId('day').textContent).toContain('12월 25일'))
    fireEvent.change(screen.getByLabelText('날짜 고르기'), { target: { value: '2026-12-20' } })
    fireEvent.click(await screen.findByRole('button', { name: '기록이 있는 이전 날로' }))
    await waitFor(() => expect(screen.getByText('이날과 그 앞에는 검사 기록이 없습니다.')).toBeTruthy())
  })

  it('판정으로 거르고, 다른 날에 그 값이 없으면 거르기를 지울 수 있다', async () => {
    const ng = { ...record('bad', '2026-12-25T03:00:00Z'), verdict: 'NG' } as StoredResult
    vi.mocked(api.listResults).mockImplementation(async (_s, date) => (date === '2026-12-25' ? [...folders[date], ng] : (folders[date] ?? [])))
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" lockedScenarioId="flange" startDay="2026-12-25" />)
    await waitFor(() => expect(shownImages()).toHaveLength(3))
    const bar = within(screen.getByRole('group', { name: '거르기' }))
    fireEvent.click(bar.getByRole('button', { name: 'NG 1' }))
    expect(shownImages()).toHaveLength(1)
    expect(shownImages()[0]).toContain('bad')
    fireEvent.click(screen.getByRole('button', { name: '‹ 전날' }))
    fireEvent.click(await screen.findByRole('button', { name: '거르기 지우기' }))
    await waitFor(() => expect(shownImages()).toHaveLength(1))
    expect(shownImages()[0]).toContain('yesterday')
  })

  it('시간이나 태블릿으로 거르면 요약과 단추의 수도 그만큼이다 · 이름 없는 태블릿은 끝 네 자리로 부른다', async () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
    const ng = { ...record('bad', '2026-12-25T03:00:00Z'), verdict: 'NG', device_id: id } as StoredResult
    const named = { ...record('named', '2026-12-25T03:01:00Z'), device_id: 'x', device_label: '1호기' } as StoredResult
    vi.mocked(api.listResults).mockImplementation(async (_s, date) => (date === '2026-12-25' ? [...folders[date], ng, named] : (folders[date] ?? [])))
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" lockedScenarioId="flange" startDay="2026-12-25" />)
    await waitFor(() => expect(shownImages()).toHaveLength(4))
    expect(screen.getByRole('option', { name: '이름 없는 태블릿 950e' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('태블릿'), { target: { value: '1호기' } })
    expect(shownImages()).toHaveLength(1)
    expect(screen.getByLabelText('판정 요약').textContent).toContain('검사1건')
    const bar = within(screen.getByRole('group', { name: '거르기' }))
    expect(bar.getByRole('button', { name: '모두 1' })).toBeTruthy()
    expect(bar.queryByRole('button', { name: /^NG/ })).toBeNull()
  })

  it('하루 요약에서 건너오면 그 시간대만 보인다', async () => {
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" startDay="2026-12-25" startHour={7} />)
    await waitFor(() => expect(shownImages()).toHaveLength(1))
    expect(shownImages()[0]).toContain('before-nine')
  })
})

describe('ResultsBrowser — 다른 곳에서 정한 라벨', () => {
  const labelledBy = (by: string) =>
    vi.mocked(api.listLabels).mockImplementation(async (_s, date) =>
      date === '2026-12-25'
        ? [
            {
              image_id: 'after-nine',
              label: 'NG',
              timestamp: '2026-12-25T02:00:00Z',
              history: [{ label: 'NG', by, at: '2026-12-25T02:00:00Z', mode: 'label' }],
            },
          ]
        : [],
    )
  const pressOk = async () => {
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" lockedScenarioId="flange" startDay="2026-12-25" />)
    await waitFor(() => expect(shownImages()).toHaveLength(2))
    const row = document.querySelector('img[src*="after-nine"]')!.closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: 'OK' }))
  }

  it('누가 정했는지 보이고, «바꾸기» 를 눌러야 쓴다', async () => {
    labelledBy('11111111-2222-3333-4444-55555555950e')
    await pressOk()
    const dialog = await screen.findByTestId('confirm-dialog')
    expect(dialog.textContent).toContain('이름 없는 태블릿 950e')
    expect(dialog.textContent).toContain('«NG»')
    expect(api.putLabel).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: /바꾸기/ }))
    await waitFor(() => expect(api.putLabel).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.putLabel).mock.calls[0]).toEqual(expect.arrayContaining(['after-nine', 'OK', 'NG']))
  })

  it('이 태블릿에서 정한 것은 묻지 않고 고친다', async () => {
    labelledBy(getDeviceId())
    await pressOk()
    await waitFor(() => expect(api.putLabel).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('confirm-dialog')).toBeNull()
  })

  it('이미 정해진 값을 다시 누르면 이 태블릿이 정한 것이라도 지우기 전에 묻는다', async () => {
    labelledBy(getDeviceId())
    const remove = vi.spyOn(api, 'deleteLabel').mockResolvedValue(undefined as never)
    render(<ResultsBrowser scenarios={[scenario]} initialScenarioId="flange" lockedScenarioId="flange" startDay="2026-12-25" />)
    await waitFor(() => expect(shownImages()).toHaveLength(2))
    const row = document.querySelector('img[src*="after-nine"]')!.closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: 'NG' }))
    const dialog = await screen.findByTestId('confirm-dialog')
    expect(dialog.textContent).toContain('정한 라벨을 지울까요?')
    expect(remove).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: '라벨 지우기' }))
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1))
  })
})
