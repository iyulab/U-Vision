import { useEffect, useEffectEvent, useRef, useState } from 'react'

import { useResource } from '../hooks/useResource'

import { deleteLabel, LabelConflictError, listLabels, listResultDates, listResults, listSources, putLabel, referResult } from '../lib/api'
import { useLocalToday } from '../hooks/useToday'
import { getDeviceId } from '../lib/deviceIdentity'
import { localDayOf, utcDatesOfLocalDay } from '../lib/localDay'
import { classNameOf, labelMapOf, labelsOf, labelToneOf, operativeEventOf, undecidedText } from '../lib/labels'
import { hasReviewQueue, pendingReasons, pendingReviewCount, reviewStateOf } from '../lib/review'
import { unansweredText, vlmOpinionText } from '../lib/judgeSources'
import { classDistribution, percent, summarizeResults } from '../lib/resultSummary'
import { deviceOf, devicesOf, deviceText, filterResults, hoursOf, isFiltered, NO_FILTER, takenAt, verdictChoices } from '../lib/resultFilter'
import type { ResultFilter } from '../lib/resultFilter'
import { AnomalyImage } from './AnomalyImage'
import { ConfirmDialog } from './ConfirmDialog'
import { CountImage } from './CountImage'
import { DayNav } from './DayNav'
import { HeldCaptures } from './HeldCaptures'
import { EvidencePanel } from './EvidencePanel'
import type { RunWithPin } from '../hooks/usePin'
import { ResultsTable } from './ResultsTable'
import { classColorOf } from '../lib/labelColors'
import type { Scenario, StoredLabel, StoredResult } from '../lib/types'
import { termOf, verdictPillText } from '../lib/verification'
import { csvFileName, downloadCsv, resultsToCsv } from '../lib/csvExport'

/**
 * 한 화면의 결과 — 현지 하루에 걸친 폴더들에서 그 하루만 거른 것, 찍은 시각의 늦은 것부터. 라벨 · 사진 · 근거는 레코드가 든 폴더로
 * 찾아야 하므로 어느 폴더의 것인지 함께 둔다.
 */
async function loadResults(scenarioId: string, dates: string[], localDay: string) {
  const folders = await Promise.all(dates.map((d) => listResults(scenarioId, d)))
  const dateOf = new Map<string, string>()
  const results = folders.flatMap((items, i) =>
    items.filter((r) => {
      if (localDayOf(r.timestamp) !== localDay) return false
      dateOf.set(r.image_id, dates[i])
      return true
    }),
  )
  results.sort((a, b) => takenAt(b).getTime() - takenAt(a).getTime())
  return { results, dateOf }
}

/** `before` 앞에서 기록이 있는 가장 늦은 현지 하루 — 없으면 null. 폴더는 UTC 라 열어 보아야 어느 현지 하루인지 안다. */
async function latestDayBefore(scenarioId: string, before: string): Promise<string | null> {
  for (const folder of await listResultDates(scenarioId)) {
    if (folder > before) continue
    const days = (await listResults(scenarioId, folder)).map((r) => localDayOf(r.timestamp)).filter((d) => d !== '' && d < before)
    if (days.length > 0) return days.reduce((a, b) => (a > b ? a : b))
  }
  return null
}

/** 관리 화면이 처음 여는 날 — 오늘, 오늘 걸친 폴더에 기록이 없으면 기록이 있는 가장 늦은 날. */
async function openingDay(scenarioId: string, today: string): Promise<string> {
  const [latest] = await listResultDates(scenarioId)
  if (latest === undefined || utcDatesOfLocalDay(today).includes(latest)) return today
  return (await latestDayBefore(scenarioId, today)) ?? today
}

const loadLabels = async (scenarioId: string, dates: string[]) =>
  (await Promise.all(dates.map((d) => listLabels(scenarioId, d)))).flat()

/**
 * 결과 조회 — 영속화된 과거 검사 기록을 시나리오·날짜별로 본다(무인증 읽기).
 * 시나리오 select(활성 시나리오 default) → 하루(이 기기의 자정 ~ 자정) → 거르기 → 결과 목록 → 항목 클릭 → 상세.
 */
export function ResultsBrowser({
  scenarios,
  initialScenarioId,
  lockedScenarioId,
  startDay,
  startHour = null,
  startReview = false,
  startOnly,
  runWithPin,
  openImageId,
  onPick,
}: {
  /** 관리자 PIN 러너 — 있으면(관리 콘솔) 판정 근거에 «다시 판정» 조작이 더해진다. 작업자 화면은 넘기지 않는다. */
  runWithPin?: RunWithPin
  scenarios: Scenario[]
  initialScenarioId: string | null
  /** 지정 시 시나리오를 이것으로 고정하고 시나리오 select 를 숨긴다(작업 화면의 이력) — 늘 오늘에서 시작한다. */
  lockedScenarioId?: string
  /** 처음 여는 현지 하루 · 시(하루 요약에서 건너올 때). */
  startDay?: string
  startHour?: number | null
  /** «검토 대기만 보기» 를 켠 채로 연다(하루 요약의 «사람 확인을 기다림»). */
  startReview?: boolean
  /** 이 기록들만 보인 채로 연다(남은 캡처를 판정한 뒤의 «볼 것 N건»). */
  startOnly?: string[]
  /** 지정 시 이 결과가 목록에 있으면 열린 채로 시작한다(미결 캡처 장부의 «결과 조회에서 열기»). 목록에 없으면 목록만 보인다. */
  openImageId?: string
  /** 시나리오를 고른 뒤 — 다른 탭도 그 시나리오로 열리게. */
  onPick?: (scenarioId: string) => void
}) {
  const [scenarioId, setScenarioId] = useState(
    () => lockedScenarioId ?? initialScenarioId ?? scenarios[0]?.scenario_id ?? '',
  )
  const scenario = scenarios.find((s) => s.scenario_id === scenarioId)
  const scenarioType = scenario?.type
  const nameOf = classNameOf(scenario)
  const today = useLocalToday()
  // 고르지 않았으면 작업 화면은 오늘(자정이 지나면 따라 바뀐다), 관리 화면은 기록이 있는 가장 늦은 날.
  const [pickedDay, setPickedDay] = useState<string | null>(startDay ?? null)
  const openingRes = useResource(
    pickedDay !== null || lockedScenarioId || !scenarioId ? null : `${scenarioId}|${today}`,
    () => openingDay(scenarioId, today),
    '날짜 목록 로드 실패',
  )
  const date = pickedDay ?? (lockedScenarioId ? today : (openingRes.data ?? ''))
  const folders = date ? utcDatesOfLocalDay(date) : []
  const [filter, setFilter] = useState<ResultFilter>({ ...NO_FILTER, hour: startHour })
  /** 빈 날에서 «기록이 있는 이전 날로» 를 눌렀는데 앞에 아무것도 없었다(그 뷰의 키). */
  const [nothingBefore, setNothingBefore] = useState<string | null>(null)
  const viewKey = scenarioId && date ? `${scenarioId}|${date}` : null
  const view = useResource(
    viewKey,
    async () => {
      const [found, labels] = await Promise.all([loadResults(scenarioId, folders, date), loadLabels(scenarioId, folders)])
      return { ...found, labels }
    },
    '결과 목록 로드 실패',
  )
  const results: StoredResult[] = view.data?.results ?? []
  const dateOf = (imageId: string) => view.data?.dateOf.get(imageId) ?? date
  // 판정원별 답은 따로 읽는다 — 실패해도 표는 그대로 두고 판정원 칸만 «근거를 읽지 못했습니다».
  const sourcesRes = useResource(
    viewKey,
    async () => (await Promise.all(folders.map((d) => listSources(scenarioId, d)))).flat(),
    '판정원 근거 로드 실패',
  )
  const sources = sourcesRes.data ? new Map(sourcesRes.data.map((s) => [s.image_id, s])) : undefined
  // 사람 라벨은 낙관적으로 고친다. 고친 목록은 «어느 뷰의 것인가»와 함께 두어, 저장이 늦게 실패해 다시 읽은 옛 뷰의
  // 라벨이 지금 뷰를 덮지 않게 한다.
  const [labelEdits, setLabelEdits] = useState<{ key: string; labels: StoredLabel[] } | null>(null)
  const labels: StoredLabel[] =
    labelEdits !== null && labelEdits.key === viewKey ? labelEdits.labels : (view.data?.labels ?? [])
  // 열어 본 사진과 이전 · 다음의 순서 — 연 때의 목록을 붙잡는다. 라벨을 달면 «검토 대기만» 목록에서 빠지는데, 넘기는 순서까지 바뀌면 안 된다.
  const [selected, setSelected] = useState<{ id: string; order: string[] } | null>(null)
  // 한 번만 — 목록이 처음 읽혔을 때 그 결과를 열고, 닫은 뒤 다시 열지 않는다(렌더 중에 맞춘다: 읽힌 그 렌더에서 바로 열린다).
  const [opened, setOpened] = useState(false)
  if (!opened && openImageId !== undefined && view.data) {
    setOpened(true)
    const found = results.find((r) => r.image_id === openImageId)
    if (found) setSelected({ id: found.image_id, order: results.map((r) => r.image_id) })
  }
  const [reviewOnly, setReviewOnly] = useState(startReview)
  const [only, setOnly] = useState<ReadonlySet<string> | null>(() => (startOnly ? new Set(startOnly) : null))
  const [labelError, setLabelError] = useState<string | null>(null)
  const [referred, setReferred] = useState<ReadonlySet<string>>(new Set())
  /** 라벨 쓰기는 한 번에 하나씩. */
  const writes = useRef<Promise<void>>(Promise.resolve())
  /**
   * 사람이 지금 라벨을 보고 정해야 하는 정정 — 보고 있던 라벨이 그 사이 바뀌어 서버가 쓰지 않았거나(`by` 없음), 화면에 보이는
   * 라벨을 다른 곳에서 정했다(`by` = 정한 장치).
   */
  const [conflict, setConflict] = useState<{
    key: string
    imageId: string
    wanted: string | null
    current: string
    at: string
    by?: string
  } | null>(null)
  const viewError = openingRes.error ?? view.error
  const error = labelError ?? viewError
  const loading = view.loading || openingRes.loading

  function changeScenario(id: string) {
    onPick?.(id)
    setScenarioId(id) // 고른 날은 그대로 — 같은 날의 다른 라인을 보러 온 것이다
    setFilter(NO_FILTER)
    setOnly(null)
    setLabelEdits(null)
    setLabelError(null)
  }

  function changeDay(d: string) {
    setPickedDay(d === today && lockedScenarioId ? null : d)
    setOnly(null)
    setLabelEdits(null)
    setLabelError(null)
  }

  /** 방금 판정한 것 가운데 볼 것만 — 거르기가 남아 있으면 «N건 보기» 를 눌렀는데 덜 보인다. */
  function lookAt(day: string, imageIds: string[]) {
    if (day !== date) changeDay(day)
    setFilter(NO_FILTER)
    setReviewOnly(false)
    setOnly(new Set(imageIds))
  }

  async function goToEarlierDay(key: string) {
    try {
      const day = await latestDayBefore(scenarioId, date)
      if (day === null) setNothingBefore(key)
      else changeDay(day)
    } catch (e) {
      setLabelError(e instanceof Error ? e.message : '날짜 목록 로드 실패')
    }
  }

  /** 표의 라벨 단추 — 다른 곳에서 정한 라벨이면 누가 언제 정했는지 보이고 한 번 묻는다. 내가 정한 것은 바로 고친다. */
  function requestLabel(imageId: string, wanted: string | null) {
    const label = labelMapOf(labels).get(imageId)
    const decision = operativeEventOf(label)
    // 지우기는 이 기기가 정한 것도 묻는다 — 이미 눌린 단추를 확인차 다시 누르면 라벨이 말없이 사라진다.
    if (viewKey !== null && label?.label && decision?.by && (wanted === null || decision.by !== getDeviceId()))
      setConflict({ key: viewKey, imageId, wanted, current: label.label, at: decision.at, by: decision.by })
    else handleLabel(imageId, wanted)
  }

  /** 의심은 가는데 답을 모르는 사진 — 라벨을 지어내지 않고 다른 사람의 사진 확인 줄로 넘긴다. */
  async function refer(imageId: string) {
    setLabelError(null)
    try {
      await referResult(scenarioId, dateOf(imageId), imageId, getDeviceId())
      setReferred((prev) => new Set(prev).add(imageId))
    } catch (e) {
      setLabelError(e instanceof Error ? e.message : '사진 넘기기 실패')
    }
  }

  /** 라벨을 정한 장치를 부르는 말 — 그날 기록에 있으면 태블릿 이름으로. */
  const deciderText = (by: string) => deviceText(results.find((r) => r.device_id === by && r.device_label)?.device_label ?? by)

  /** `seen` = 이 쓰기를 정할 때 보고 있던 라벨(없었으면 빈 문자열) — 그 사이 다른 기기가 바꿨으면 서버가 쓰지 않고 알린다. */
  function handleLabel(imageId: string, label: string | null, seen = labelMapOf(labels).get(imageId)?.label ?? '') {
    if (viewKey === null) return
    const key = viewKey // 호출 시점의 뷰 — 재동기화 가드용
    const others = labels.filter((l) => l.image_id !== imageId)
    // 낙관적 갱신.
    setLabelEdits({
      key,
      labels: label === null ? others : [...others, { image_id: imageId, label, timestamp: new Date().toISOString() }],
    })
    setLabelError(null)
    const recordDate = dateOf(imageId)
    // 빠르게 두 번 고치면 앞 쓰기가 닿은 뒤에 다음 것을 보낸다 — 순서가 뒤집히면 자기 정정이 «남의 정정» 으로 보인다.
    writes.current = writes.current.then(() => write(key, recordDate, imageId, label, seen))
  }

  async function write(key: string, recordDate: string, imageId: string, label: string | null, seen: string) {
    try {
      if (label === null) await deleteLabel(scenarioId, recordDate, imageId, getDeviceId(), seen)
      else await putLabel(scenarioId, recordDate, imageId, label, getDeviceId(), 'results', seen)
    } catch (e) {
      if (e instanceof LabelConflictError) setConflict({ key, imageId, wanted: label, current: e.currentLabel, at: e.changedAt })
      // 실패 시 서버 상태로 재동기화 — 뷰가 바뀌었으면 키가 달라 지금 뷰에 보이지 않는다.
      else setLabelError(e instanceof Error ? e.message : '라벨 저장 실패')
      loadLabels(scenarioId, folders)
        .then((l) => setLabelEdits((prev) => (prev === null || prev.key === key ? { key, labels: l } : prev)))
        .catch(() => {})
    }
  }

  if (scenarios.length === 0) {
    return (
      <p className="text-slate-400">
        등록된 시나리오가 없습니다. 시나리오를 만들고 검사를 실행하면 결과가 여기 쌓입니다.
      </p>
    )
  }

  const labelMap = labelMapOf(labels)
  const hasQueue = hasReviewQueue(results)
  const pending = pendingReviewCount(results, labelMap)
  const byClass = scenarioType === 'classification'
  const filtered = filterResults(only === null ? results : results.filter((r) => only.has(r.image_id)), labelMap, filter, byClass)
  // 요약과 판정 단추의 수는 고른 시간 · 태블릿의 것이다 — 목록은 1건인데 그날 전체의 수가 보이면 어느 쪽도 믿을 수 없다.
  const scope = filterResults(results, labelMap, { ...filter, verdict: '' }, byClass)
  // 검토할 것이 없던 날짜로 전환되면 토글 UI 가 사라지므로(끌 방법 없음) 필터를 무시해
  // 정상 결과가 "검토 대기 없음"에 가려지지 않게 한다.
  const shown =
    reviewOnly && hasQueue
      ? filtered.filter((r) => reviewStateOf(r, labelMap.get(r.image_id)) === 'pending')
      : filtered
  const detail = selected === null ? undefined : results.find((r) => r.image_id === selected.id)
  const at = selected === null ? -1 : selected.order.indexOf(selected.id)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        {!lockedScenarioId && (
          <label className="space-y-1">
            <span className="block text-xs text-slate-400">시나리오</span>
            <select
              value={scenarioId}
              onChange={(e) => changeScenario(e.target.value)}
              className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
            >
              {scenarios.map((s) => (
                <option key={s.scenario_id} value={s.scenario_id} className="bg-slate-800">
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {date && <DayNav day={date} today={today} onChange={changeDay} />}
        {shown.length > 0 && !loading && (
          <button
            onClick={() => downloadCsv(csvFileName(scenarioId, date), resultsToCsv(shown, labelMap, scenario))}
            className="ml-auto min-h-11 self-end rounded-lg bg-slate-700 px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-600"
          >
            CSV 내보내기 ({shown.length}건)
          </button>
        )}
      </div>

      {scenario && <HeldCaptures key={scenarioId} scenarios={[scenario]} onJudged={() => void Promise.all([view.reload(), sourcesRes.reload()])} onLook={(_, day, ids) => lookAt(day, ids)} />}

      {only !== null && !loading && (
        <div role="status" data-testid="only-these" className="flex flex-wrap items-center gap-3 text-sm text-amber-300">
          방금 판정한 것 가운데 사람이 볼 {only.size}건만 보고 있습니다
          <button onClick={() => setOnly(null)} className="min-h-11 rounded-lg bg-slate-700 px-4 font-medium text-slate-200 hover:bg-slate-600">
            이날 전부 보기
          </button>
        </div>
      )}

      {results.length > 0 && !loading && (
        <SummaryStrip
          results={scope}
          labels={labelMap}
          scenarioType={scenarioType}
          nameOf={nameOf}
          hasMustCatch={scenario?.classes?.some((c) => c.must_catch === true) ?? false}
        />
      )}

      {results.length > 0 && !loading && (
        <FilterBar
          results={results}
          scope={scope}
          labels={labelMap}
          filter={filter}
          onChange={setFilter}
          byClass={byClass}
          textOf={(v) => (v === 'OK' || v === 'NG' ? termOf(v, scenarioType) : nameOf(v))}
        />
      )}

      {/* ④-A 검토 큐 — 전용 모델이 없어도 기권 · 충돌은 사람을 기다린다. 사람이 라벨로 해소한다. */}
      {hasQueue && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span
            className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-bold ${
              pending > 0 ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-700 text-slate-400'
            }`}
          >
            검토 대기 {pending}건
          </span>
          <label className="inline-flex items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              checked={reviewOnly}
              onChange={(e) => setReviewOnly(e.target.checked)}
              className="h-4 w-4 accent-amber-500"
            />
            검토 대기만 보기
          </label>
          {pending > 0 && (
            <span data-testid="review-reasons" className="text-xs text-slate-400">
              {pendingReasons(results, labelMap)
                .map(([why, n]) => `${why} ${n}`)
                .join(' · ')}
            </span>
          )}
        </div>
      )}

      {error && <div className="rounded-lg bg-red-600/90 px-4 py-2 text-sm">{error}</div>}

      {loading ? (
        <p className="text-slate-400">불러오는 중…</p>
      ) : viewError ? (
        // 못 읽은 것과 없는 것은 다르다 — «기록이 없습니다» 로 말하면 지워진 것으로 읽힌다.
        <div className="space-y-3 text-slate-300" data-testid="results-unread">
          <p>기록을 읽지 못했습니다. 검사 기록은 서버에 그대로 있습니다 — 연결을 확인하고 다시 읽으세요.</p>
          <button
            onClick={() => void (openingRes.error ? openingRes.reload() : view.reload())}
            className="min-h-11 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-600"
          >
            다시 읽기
          </button>
        </div>
      ) : results.length === 0 ? (
        <div className="space-y-3 text-slate-400">
          <p>{nothingBefore === viewKey ? '이날과 그 앞에는 검사 기록이 없습니다.' : '이날에는 검사 기록이 없습니다.'}</p>
          {viewKey !== null && nothingBefore !== viewKey && (
            <button
              onClick={() => void goToEarlierDay(viewKey)}
              className="min-h-11 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-600"
            >
              기록이 있는 이전 날로
            </button>
          )}
        </div>
      ) : shown.length === 0 ? (
        <div className="space-y-3 text-slate-400">
          <p>
            {isFiltered(filter)
              ? `조건에 맞는 검사가 없습니다${reviewOnly && hasQueue ? ' — «검토 대기만 보기» 도 켜져 있습니다' : ''}.`
              : '검토 대기 중인 검사가 없습니다.'}
          </p>
          {(isFiltered(filter) || reviewOnly) && (
            <button
              onClick={() => {
                setFilter(NO_FILTER)
                setReviewOnly(false)
              }}
              className="min-h-11 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-600"
            >
              거르기 지우기
            </button>
          )}
        </div>
      ) : (
        <ResultsTable
          touch={lockedScenarioId !== undefined}
          key={`${viewKey}|${reviewOnly}|${filter.verdict}|${filter.hour}|${filter.device}`} // 다른 날 · 다른 거르기는 다시 첫 줄들부터
          scenarioType={scenarioType}
          labelSet={labelsOf(scenario)}
          nameOf={nameOf}
          toneOf={labelToneOf(scenario)}
          colorOf={scenarioType === 'classification' && scenario?.classes ? (id) => classColorOf(scenario.classes!, id) : undefined}
          results={shown}
          sources={sources}
          sourcesFailed={sourcesRes.error !== null}
          labels={labelMap}
          dateOf={dateOf}
          onLabel={requestLabel}
          onRefer={scenarioType === 'verification' || scenarioType === 'counting' ? undefined : (id) => void refer(id)}
          referred={referred}
          onSelect={(r) => setSelected({ id: r.image_id, order: shown.map((s) => s.image_id) })}
        />
      )}

      {conflict && conflict.key === viewKey && (
        <ConfirmDialog
          title={conflict.by === undefined ? '그 사이 라벨이 바뀌었습니다' : conflict.by === getDeviceId() ? '정한 라벨을 지울까요?' : '다른 곳에서 정한 라벨입니다'}
          confirmLabel={conflict.wanted === null ? (conflict.by === getDeviceId() ? '라벨 지우기' : '그래도 지우기') : `«${nameOf(conflict.wanted)}» 로 바꾸기`}
          cancelLabel="그대로 두기"
          onConfirm={() => {
            setConflict(null)
            handleLabel(conflict.imageId, conflict.wanted, conflict.current)
          }}
          onCancel={() => setConflict(null)}
        >
          <p>
            {conflict.by !== undefined
              ? `${deciderText(conflict.by)}에서 ${new Date(conflict.at).toLocaleString('ko-KR')}에 «${nameOf(conflict.current)}» 로 정했습니다.`
              : conflict.current === ''
              ? '이 화면을 연 뒤 다른 곳에서 라벨을 지웠습니다.'
              : `이 화면을 연 뒤 다른 곳에서 «${nameOf(conflict.current)}» 로 정했습니다(${new Date(conflict.at).toLocaleTimeString('ko-KR')}).`}{' '}
            아직 아무것도 바꾸지 않았습니다.
          </p>
        </ConfirmDialog>
      )}

      {selected && detail && (
        <ResultDetail
          scenarioType={scenarioType}
          nameOf={nameOf}
          result={detail}
          label={labelMap.get(detail.image_id)?.label}
          date={dateOf(detail.image_id)}
          runWithPin={runWithPin}
          labelSet={labelsOf(scenario)}
          toneOf={labelToneOf(scenario)}
          onLabel={(wanted) => requestLabel(detail.image_id, wanted)}
          at={at}
          total={selected.order.length}
          onGo={(to) => setSelected({ ...selected, id: selected.order[to] })}
          asking={conflict !== null}
          error={labelError}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  )
}

const CHOICE_TEXT: Record<string, string> = { held: '판단 보류', unjudged: '판정 못함', corrected: '사람이 고침' }

/** 거르기 — 그날 있는 값만 고르게 하고 건수를 함께 보인다. 태블릿 · 시간이 하나뿐이면 그 고르기는 없다. */
function FilterBar({
  results,
  scope,
  labels,
  filter,
  onChange,
  byClass,
  textOf,
}: {
  results: StoredResult[]
  /** 고른 시간 · 태블릿의 결과 — 판정마다의 건수는 여기서 센다. */
  scope: StoredResult[]
  labels: Map<string, StoredLabel>
  filter: ResultFilter
  onChange: (f: ResultFilter) => void
  byClass: boolean
  textOf: (value: string) => string
}) {
  const choices = verdictChoices(scope, labels, byClass)
  // 고른 값이 이날에는 없어도 단추 · 고르기는 남긴다 — 왜 비었는지 보이고 풀 수 있게.
  if (filter.verdict !== '' && !choices.some((c) => c.value === filter.verdict)) choices.push({ value: filter.verdict, count: 0 })
  const hours = hoursOf(results)
  if (filter.hour !== null && !hours.includes(filter.hour)) hours.push(filter.hour)
  const devices = devicesOf(results)
  if (filter.device !== '' && !devices.includes(filter.device)) devices.push(filter.device)
  const select = 'min-h-11 rounded-lg border border-slate-600 bg-slate-900 px-3 text-sm text-white'
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="거르기">
      {[{ value: '', count: scope.length }, ...choices].map((c) => (
        <button
          key={c.value}
          aria-pressed={filter.verdict === c.value}
          onClick={() => onChange({ ...filter, verdict: c.value })}
          className={`min-h-11 rounded-lg px-3 text-sm font-medium ${
            filter.verdict === c.value ? 'bg-slate-100 text-slate-900' : 'bg-slate-700 text-slate-200 hover:bg-slate-600'
          }`}
        >
          {c.value === '' ? '모두' : (CHOICE_TEXT[c.value] ?? textOf(c.value))} {c.count}
        </button>
      ))}
      {hours.length > 1 && (
        <select
          aria-label="시간대"
          className={select}
          value={filter.hour ?? ''}
          onChange={(e) => onChange({ ...filter, hour: e.target.value === '' ? null : Number(e.target.value) })}
        >
          <option value="">모든 시간</option>
          {hours.map((h) => (
            <option key={h} value={h}>
              {h}시 ~ {h + 1}시
            </option>
          ))}
        </select>
      )}
      {devices.length > 1 && (
        <select aria-label="태블릿" className={select} value={filter.device} onChange={(e) => onChange({ ...filter, device: e.target.value })}>
          <option value="">모든 태블릿</option>
          {devices.map((d) => (
            <option key={d} value={d}>
              {deviceText(d)}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

/** 고른 시간 · 태블릿(없으면 그날 전부)의 판정 요약 — 판정 거르기는 따르지 않는다(NG 만 보면 NG 비율이 늘 100% 가 된다). */
function SummaryStrip({
  results,
  labels,
  scenarioType,
  nameOf,
  hasMustCatch,
}: {
  results: StoredResult[]
  labels: Map<string, StoredLabel>
  scenarioType?: Scenario['type']
  nameOf: (value: string) => string
  /** 다중 분류 시나리오에 «꼭 잡을 값» 클래스가 있는가 — 없으면 OK/NG 보기가 늘 OK 라 건수를 보이지 않는다. */
  hasMustCatch?: boolean
}) {
  const s = summarizeResults(results, labels)
  const classification = scenarioType === 'classification'
  const distribution = classification ? classDistribution(results) : []
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm" aria-label="판정 요약">
      <div className="flex gap-2">
        <dt className="text-slate-400">검사</dt>
        <dd className="font-semibold text-white">{s.total}건</dd>
      </div>
      {/* 다중 분류의 OK/NG 는 «꼭 잡을 값인가» 보기라 OK 건수는 뜻이 없다 — 클래스 분포가 본체다. */}
      {!classification && (
        <div className="flex gap-2">
          <dt className="text-slate-400">{termOf('OK', scenarioType)}</dt>
          <dd className="font-semibold text-emerald-300">{s.ok}</dd>
        </div>
      )}
      {(!classification || hasMustCatch) && (
        <div className="flex gap-2">
          <dt className="text-slate-400">{classification ? '꼭 잡을 값' : termOf('NG', scenarioType)}</dt>
          <dd className="font-semibold text-red-300">
            {s.ng}
            {s.ngRate !== null && <span className="ml-1 font-normal text-slate-400">({percent(s.ngRate)})</span>}
          </dd>
        </div>
      )}
      {s.abstained > 0 && (
        <div className="flex gap-2" data-testid="abstained-count">
          <dt className="text-slate-400">판단 보류</dt>
          <dd className="font-semibold text-amber-300">{s.abstained}</dd>
        </div>
      )}
      {s.unjudged > 0 && (
        <div className="flex gap-2" data-testid="unjudged-count">
          <dt className="text-slate-400">판정 못함</dt>
          <dd className="font-semibold text-amber-300">{s.unjudged}</dd>
        </div>
      )}
      {distribution.length > 0 && (
        <div className="flex gap-2" data-testid="class-distribution">
          <dt className="text-slate-400">클래스 분포</dt>
          <dd className="text-slate-200">{distribution.map((d) => `${nameOf(d.id)} ${d.count}`).join(' · ')}</dd>
        </div>
      )}
      {!classification && s.defects.length > 0 && (
        <div className="flex gap-2">
          <dt className="text-slate-400">불량 유형</dt>
          <dd className="text-red-200">{s.defects.map((d) => `${nameOf(d.id)} ${d.count}`).join(' · ')}</dd>
        </div>
      )}
      {s.labeled > 0 && (
        <div className="flex gap-2">
          <dt className="text-slate-400">사람 확인</dt>
          <dd className="font-semibold text-white">
            {s.labeled}건
            <span className={`ml-1 font-normal ${s.corrected > 0 ? 'text-amber-300' : 'text-slate-400'}`}>
              (판정과 다름 {s.corrected})
            </span>
          </dd>
        </div>
      )}
    </dl>
  )
}

function ResultDetail({
  result,
  label,
  date,
  onClose,
  scenarioType,
  nameOf,
  runWithPin,
  labelSet,
  toneOf,
  onLabel,
  at,
  total,
  onGo,
  asking,
  error,
}: {
  labelSet: string[]
  toneOf: (value: string) => 'ok' | 'ng'
  /** null = 라벨 해제. */
  onLabel: (label: string | null) => void
  /** 연 때의 목록에서 몇 번째인가(0부터) — 이전 · 다음으로 넘긴다. */
  at: number
  total: number
  onGo: (to: number) => void
  /** 라벨이 부딪혀 묻는 창이 위에 떠 있다 — 그동안 글쇠로 넘기지 않는다. */
  asking: boolean
  error: string | null
  scenarioType?: Scenario['type']
  nameOf: (value: string) => string
  result: StoredResult
  /** 이 건의 사람 라벨 — 자동 판정과 다르면 상세에도 그렇다고 말한다. */
  label?: string
  date: string
  runWithPin?: RunWithPin
  onClose: () => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const go = (to: number) => {
    if (to < 0 || to >= total) return
    onGo(to)
    if (scroller.current) scroller.current.scrollTop = 0 // 다음 사진은 사진부터 본다
  }
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (asking || (e.target instanceof HTMLElement && e.target.closest('input, select, textarea'))) return
    if (e.key === 'ArrowLeft') go(at - 1)
    else if (e.key === 'ArrowRight') go(at + 1)
    else if (e.key === 'Escape') onClose()
  })
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [])
  const undecided = undecidedText(result)
  const ng = undecided === undefined && result.verdict === 'NG'
  const corrected = label !== undefined && (undecided !== undefined || label.toLowerCase() !== (result.class ?? result.verdict).toLowerCase())
  const labelText = label === 'OK' || label === 'NG' ? termOf(label, scenarioType) : nameOf(label ?? '')
  return (
    <div
      className="fixed inset-0 z-20 flex items-center justify-center bg-black/70 p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="검사 기록"
        data-testid="result-detail"
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-slate-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
        <div className="flex items-center justify-between">
          <VerdictPill
            verdict={result.verdict}
            defect={result.class === undefined ? undefined : nameOf(result.class)}
            scenarioType={scenarioType}
            undecided={undecided}
            large
          />
          <button
            onClick={onClose}
            className="min-h-11 rounded-lg bg-slate-700 px-4 py-1.5 text-sm font-medium text-slate-200 hover:bg-slate-600"
          >
            닫기
          </button>
        </div>

        {label !== undefined && (
          <p
            data-testid="detail-label"
            className={`rounded-lg px-3 py-2 text-base font-semibold ${corrected ? 'bg-amber-700 text-white' : 'bg-slate-700 text-slate-100'}`}
          >
            {corrected ? `사람이 «${labelText}» 로 고쳤습니다 — 위는 자동 판정입니다` : `사람이 확인했습니다 — «${labelText}»`}
          </p>
        )}

        {result.count ? (
          <CountImage key={result.image_id} scenarioId={result.scenario_id} date={date} imageId={result.image_id} count={result.count} />
        ) : (
          <AnomalyImage key={result.image_id} scenarioId={result.scenario_id} date={date} imageId={result.image_id} />
        )}

        {result.unlisted_anomaly && (
          <p className="text-center text-sm font-semibold text-amber-300">🔍 기준에 없는 이상 · {result.unlisted_anomaly}</p>
        )}
        {result.findings && (
          <div className={`rounded-lg p-3 text-sm leading-snug ${ng ? 'bg-red-600/20 text-red-200' : 'bg-slate-700/60 text-slate-200'}`}>
            {result.findings}
          </div>
        )}

        {result.vlm && (
          <p data-testid="vlm-opinion" className="rounded-lg bg-slate-700/60 p-3 text-sm leading-snug text-slate-200">
            {vlmOpinionText(result.vlm, nameOf)} <span className="text-slate-400">(판정은 전용 모델이 했습니다)</span>
          </p>
        )}
        {result.unanswered && (
          <p data-testid="unanswered" className="text-sm font-semibold text-amber-300">
            {unansweredText(result.unanswered)}
          </p>
        )}

        <EvidencePanel key={result.image_id} scenarioId={result.scenario_id} date={date} imageId={result.image_id} runWithPin={runWithPin} />

        <dl className="grid grid-cols-2 gap-2 text-sm">
          {/* 어느 판정원의 수치인지는 판정 근거(위)가 말한다 — 여기서는 퍼센트(확률처럼 읽힘)로 쓰지 않는다. */}
          {undecided === undefined && (
            <>
              <dt className="text-slate-400">확신</dt>
              <dd className="text-right font-mono text-emerald-400">{result.confidence.toFixed(2)}</dd>
            </>
          )}
          <dt className="text-slate-400">촬영</dt>
          <dd className="text-right text-slate-200">{formatDateTime(result.captured_at ?? result.timestamp)}</dd>
          {result.captured_at && (
            <>
              <dt className="text-slate-400">서버가 받음</dt>
              <dd className="text-right text-slate-200">{formatDateTime(result.timestamp)}</dd>
            </>
          )}
          {result.judged_at && (
            <>
              <dt className="text-slate-400">나중에 판정함</dt>
              <dd className="text-right text-slate-200">{formatDateTime(result.judged_at)}</dd>
            </>
          )}
          <dt className="text-slate-400">태블릿</dt>
          <dd className="text-right text-slate-200">
            {deviceText(deviceOf(result))}
          </dd>
          {result.expected_part && (
            <>
              <dt className="text-slate-400">기대 품번</dt>
              <dd className="min-w-0 break-all text-right font-mono text-slate-200">{result.expected_part}</dd>
              <dt className="text-slate-400">읽은 코드</dt>
              <dd className="min-w-0 break-all text-right font-mono text-slate-200">{result.observed_code ?? '—'}</dd>
            </>
          )}
          <dt className="text-slate-400">이미지 ID</dt>
          <dd className="min-w-0 break-all text-right font-mono text-xs text-slate-400">{result.image_id}</dd>
        </dl>
      </div>
      {/* 넘기고 정하는 단추는 늘 같은 자리에 — 사진을 여닫지 않고 이어서 본다. */}
      <div className="space-y-2 border-t border-slate-700 bg-slate-800 px-4 py-3">
        {error && <p className="text-sm text-red-300">{error}</p>}
        <div className="flex flex-wrap items-center justify-center gap-2" role="group" aria-label="사람 라벨">
          {labelSet.map((value) => (
            <button
              key={value}
              aria-pressed={label === value}
              onClick={() => onLabel(label === value ? null : value)}
              className={`min-h-11 min-w-16 rounded-lg px-4 text-sm font-bold ${
                label === value ? (toneOf(value) === 'ok' ? 'bg-emerald-700 text-white' : 'bg-red-600 text-white') : 'bg-slate-700 text-slate-200 hover:bg-slate-600'
              }`}
            >
              {nameOf(value)}
            </button>
          ))}
        </div>
        {total > 1 && (
          <div className="flex items-center justify-between gap-3">
            <button
              onClick={() => go(at - 1)}
              disabled={at <= 0}
              className="min-h-11 rounded-lg bg-slate-700 px-5 text-sm font-medium text-slate-200 hover:bg-slate-600 disabled:opacity-40"
            >
              ‹ 이전
            </button>
            <span data-testid="detail-at" className="text-sm text-slate-300">
              {at + 1} / {total}
            </span>
            <button
              onClick={() => go(at + 1)}
              disabled={at >= total - 1}
              className="min-h-11 rounded-lg bg-slate-700 px-5 text-sm font-medium text-slate-200 hover:bg-slate-600 disabled:opacity-40"
            >
              다음 ›
            </button>
          </div>
        )}
      </div>
      </div>
    </div>
  )
}

function VerdictPill({
  verdict,
  defect,
  large,
  scenarioType,
  undecided,
}: {
  verdict: 'OK' | 'NG'
  /** 레코드 클래스의 표시 이름 — 시나리오가 NG 를 유형으로 나눌 때만 있다. */
  defect?: string
  large?: boolean
  scenarioType?: Scenario['type']
  /** 판정이 없는 레코드 — verdict(NG) 대신 이 말을 보인다. */
  undecided?: string
}) {
  const ng = verdict === 'NG'
  // defect 는 이미 표시 이름이다 — 문구 규칙(다중 분류는 클래스 이름이 본문)만 같은 함수를 쓴다.
  const pill = verdictPillText(verdict, defect, scenarioType, (v) => v, undecided)
  return (
    <span
      className={`inline-flex items-center rounded-lg font-bold text-white ${
        undecided !== undefined ? 'bg-amber-700' : ng ? 'bg-red-600' : 'bg-emerald-700'
      } ${large ? 'px-4 py-1.5 text-lg' : 'px-2.5 py-1 text-sm'}`}
    >
      {pill.text}
      {pill.detail !== undefined && <span className="ml-1.5 font-normal">· {pill.detail}</span>}
    </span>
  )
}

function formatDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('ko-KR')
}
