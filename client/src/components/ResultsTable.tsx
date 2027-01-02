import { useState } from 'react'

import { resultImageUrl } from '../lib/api'
import { isConflicted } from '../lib/audit'
import { agreementOf, decidedClassOf, latestOracleOpinion, operativeEventOf, sameClass, undecidedText } from '../lib/labels'
import { hasReviewQueue, reviewReasonOf, reviewStateOf, type ReviewState } from '../lib/review'
import { abstainText } from '../lib/evidence'
import { channelText, judgeCell, judgeColumns, judgeTitle, scoreText } from '../lib/judgeSources'
import type { JudgeSources, Scenario, StoredLabel, StoredResult } from '../lib/types'
import { deviceOf, deviceText } from '../lib/resultFilter'
import { verdictPillText } from '../lib/verification'
import { conflictBadgeLabel, DISPUTED_HELP } from './conflictBadge'

/** 한 번에 더 그리는 줄 수 — 하루 수천 건을 모두 그리면 태블릿에서 여는 데 수십 초가 걸린다. */
const ROWS_PER_STEP = 100

/**
 * 결과 표 — 썸네일 + 최종 판정 + 판정원별 열(단 순서, 수치는 뜻과 함께) + 검토 상태(④-A) + 사람 라벨
 * (인라인 — 시나리오의 라벨, 들어온 통로 표지). 표현 전용: 데이터·콜백은 컨테이너(ResultsBrowser)가 소유한다.
 */
export function ResultsTable({
  results,
  sources,
  sourcesFailed = false,
  labels,
  dateOf,
  onLabel,
  onSelect,
  scenarioType,
  labelSet,
  nameOf,
  toneOf = (value) => (value === 'OK' ? 'ok' : 'ng'),
  colorOf,
  touch = false,
  onRefer,
  referred,
}: {
  results: StoredResult[]
  /** 판정마다 판정원별 답(`GET /results/sources`, image_id → 답) — 읽는 중이면 undefined. */
  sources?: Map<string, JudgeSources>
  /** 판정원별 답을 읽지 못했다 — 표는 그대로, 판정원 칸만 그렇게 말한다. */
  sourcesFailed?: boolean
  /** 사람 라벨 버튼 — 시나리오가 받는 라벨(`labelsOf`). */
  labelSet: string[]
  /** 클래스 값 → 표시 이름(`classNameOf`) — 라벨 버튼 · 유형 배지가 쓴다. 값 자체는 그대로 보낸다. */
  nameOf: (value: string) => string
  /** 라벨 버튼의 색(`labelToneOf`) — 기본은 OK 초록 · 나머지 빨강. 다중 분류는 꼭 잡을 값만 빨강. */
  toneOf?: (value: string) => 'ok' | 'ng'
  /** 클래스 → 식별 색(`classColorOf`) — 다중 분류에서만 준다. 주면 판정 알약 바탕이 클래스 색이고 OK/NG 는 작은 표지로 붙는다. */
  colorOf?: (classId: string) => string | undefined
  /** 작업자 화면(장갑 낀 손) — 라벨 단추를 44px 이상으로. 관리 화면의 같은 표는 빽빽하게 둔다. */
  touch?: boolean
  /** «모르겠음» — 다른 사람의 사진 확인 줄로 넘긴다. 사진 하나로 묻지 않는 유형이면 주지 않는다. */
  onRefer?: (imageId: string) => void
  /** 이 화면에서 넘긴 사진들. */
  referred?: ReadonlySet<string>
  /** 시나리오 유형 — 오투입 확인이면 OK/NG 를 일치/불일치로 읽는다(저장값은 그대로). */
  scenarioType?: Scenario['type']
  labels: Map<string, StoredLabel>
  /** 레코드가 든 서버 날짜 폴더 — 사진 주소에 쓴다. 현지 하루를 보일 때는 행마다 다를 수 있다. */
  dateOf: (imageId: string) => string
  /** label=null → 라벨 해제(삭제). 그 외 → 해당 라벨로 설정/정정. */
  onLabel: (imageId: string, label: string | null) => void
  /** 썸네일 클릭 → 확대 상세(48px 썸네일로는 미세 결함 판단 불가 — 확대 후 라벨). */
  onSelect: (result: StoredResult) => void
}) {
  const [limit, setLimit] = useState(ROWS_PER_STEP)
  const rows = results.slice(0, limit)
  const hasMl = results.some((r) => r.ml != null)
  // ④-A 검토 컬럼 — 검토를 요구한 판정이 하나라도 있을 때(ML 교차검증 · 코드와 맞섬 · 기권 · 계수 흔들림). ML 이 있을 때만 두면
  // ML 없이 멈춘 판정(코드와 맞섬 · 기권)이 표에서 «검토 대기» 로 보이지 않는다.
  const hasReview = hasReviewQueue(results)
  // 판정원 열 — 그 날 근거에 나온 단만(꺼진 판정원은 열이 없다). 근거가 하나도 없으면(옛 기록 · 읽는 중 · 실패) VLM 열 하나와,
  // 레코드에 ML 답이 있으면 전용 모델 열을 둔다 — 칸은 «이 열이 생기기 전 기록» 으로 정직하게.
  const fromSources = sources ? judgeColumns(sources.values()) : []
  const columns =
    fromSources.length > 0
      ? fromSources
      : [...(hasMl ? [{ tier: 'ml', kind: 'ml' }] : []), { tier: 'vlm', kind: 'vlm' }]
  // ④-B 오라클 소견이 하나라도 있을 때만 오라클 컬럼(none 기본 비활성 = 기존 표와 동일).
  const hasOracle = results.some((r) => latestOracleOpinion(labels.get(r.image_id)) != null)
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-700 text-left text-xs text-slate-400">
            <th className="px-2 py-2">캡처</th>
            <th className="px-2 py-2">시각</th>
            <th className="px-2 py-2">최종</th>
            {columns.map((c) => (
              <th key={c.tier} className="min-w-28 px-2 py-2" data-testid="judge-column">
                {judgeTitle(c.tier, c.kind)}
              </th>
            ))}
            {hasOracle && <th className="px-2 py-2">오라클</th>}
            {hasReview && <th className="px-2 py-2">검토</th>}
            <th className="whitespace-nowrap px-2 py-2">태블릿</th>
            <th className="whitespace-nowrap px-2 py-2">사람 라벨</th>
            <th className="px-2 py-2">일치</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const current = labels.get(r.image_id)?.label
            const review = reviewStateOf(r, labels.get(r.image_id))
            return (
              <tr
                key={r.image_id}
                className={`border-b border-slate-800 hover:bg-slate-800/50 ${
                  review === 'pending' ? 'bg-amber-500/5' : ''
                }`}
              >
                <td className="px-2 py-2">
                  <button onClick={() => onSelect(r)} title="확대" className="block h-12 w-12">
                    <img
                      src={resultImageUrl(r.scenario_id, dateOf(r.image_id), r.image_id)}
                      alt="검사 캡처"
                      loading="lazy"
                      className="h-12 w-12 rounded bg-black object-cover hover:ring-2 hover:ring-emerald-400"
                    />
                  </button>
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-slate-300">{captureTime(r)}</td>
                <td className="px-2 py-2">
                  <VerdictPill result={r} scenarioType={scenarioType} nameOf={nameOf} colorOf={colorOf} />
                  {r.alert === 'stop' || r.alert === 'notice' ? <AlertChip alert={r.alert} /> : null}
                </td>
                {columns.map((c) => (
                  <td key={c.tier} className="px-2 py-2" data-testid={`judge-${c.tier}`}>
                    <JudgeCellView
                      tier={c.tier}
                      source={sources?.get(r.image_id)}
                      loading={sources === undefined && !sourcesFailed}
                      failed={sourcesFailed}
                      record={r}
                      nameOf={nameOf}
                      paint={(cls) => colorOf?.(cls) ?? (toneOf(cls) === 'ok' ? '#047857' : '#dc2626')}
                    />
                  </td>
                ))}
                {hasOracle && (
                  <td className="px-2 py-2">
                    <OracleCell opinion={latestOracleOpinion(labels.get(r.image_id))} decided={decidedClassOf(r)} />
                  </td>
                )}
                {hasReview && (
                  <td className="px-2 py-2">
                    <ReviewBadge state={review} reason={reviewReasonOf(r)} />
                  </td>
                )}
                <td className="min-w-20 break-keep px-2 py-2 text-slate-400">{deviceText(deviceOf(r))}</td>
                <td className="px-2 py-2">
                  <div className={`flex ${touch ? 'gap-3' : 'gap-1'}`}>
                    {labelSet.map((value) => (
                      <button
                        key={value}
                        onClick={() => onLabel(r.image_id, current === value && !isConflicted(labels.get(r.image_id)) ? null : value)}
                        className={`rounded font-bold ${touch ? 'min-h-11 min-w-14 px-3 text-sm' : 'min-h-6 px-2 py-1 text-xs'} ${
                          current === value
                            ? toneOf(value) === 'ok'
                              ? 'bg-emerald-700 text-white'
                              : 'bg-red-600 text-white'
                            : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                        }`}
                      >
                        {nameOf(value)}
                      </button>
                    ))}
                  </div>
                  {onRefer && current === undefined && (
                    referred?.has(r.image_id) ? (
                      <span className="mt-1 block text-xs text-sky-300">다른 사람에게 넘겼습니다 — 사진 확인에서 묻습니다</span>
                    ) : (
                      <button
                        onClick={() => onRefer(r.image_id)}
                        className={`mt-1 whitespace-nowrap rounded bg-slate-800 text-slate-300 ring-1 ring-slate-600 hover:bg-slate-700 ${touch ? 'min-h-11 px-3 text-sm' : 'min-h-6 px-2 py-1 text-xs'}`}
                      >
                        모르겠음 — 다른 사람에게
                      </button>
                    )
                  )}
                  {channelText(operativeEventOf(labels.get(r.image_id))) && (
                    <span className="mt-1 block text-xs text-slate-400" data-testid="label-channel">
                      {channelText(operativeEventOf(labels.get(r.image_id)))}
                    </span>
                  )}
                  {conflictBadgeLabel(labels.get(r.image_id)) && (
                    <span title={DISPUTED_HELP} className="ml-2 rounded-full bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-amber-300">
                      {conflictBadgeLabel(labels.get(r.image_id))}
                    </span>
                  )}
                </td>
                <td className="px-2 py-2">
                  {/* 판정이 없는 기록은 견줄 것이 없다 — 사람 라벨이 곧 답이다. */}
                  {undecidedText(r) === undefined && <AgreementMark decided={decidedClassOf(r)} label={current} />}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {rows.length < results.length && (
        <div className="flex flex-wrap items-center gap-3 py-3 text-sm text-slate-400">
          <span>
            {results.length}건 중 최신 {rows.length}건을 보이고 있습니다.
          </span>
          <button
            onClick={() => setLimit((n) => n + ROWS_PER_STEP)}
            className="rounded-lg bg-slate-700 px-4 py-2 font-medium text-slate-200 hover:bg-slate-600"
          >
            {Math.min(ROWS_PER_STEP, results.length - rows.length)}건 더 보기
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * 판정원 한 칸 — 실제로 답을 쓴 단은 «확정», 답만 한 단(권한 없음)은 흐리게 «관찰», 기권은 사유, 그 판정에 없던 단은 «묻지 않음».
 * 장부 줄이 없는 판정(옛 기록)은 레코드에 남은 전용 모델 답만 보이고 나머지는 «이 열이 생기기 전 기록».
 */
function JudgeCellView({
  tier,
  source,
  loading,
  failed,
  record,
  nameOf,
  paint,
}: {
  tier: string
  source: JudgeSources | undefined
  loading: boolean
  failed: boolean
  record: StoredResult
  nameOf: (value: string) => string
  /** 클래스 칩의 바탕 — 최종 칸과 같은 규칙(식별 색, 없으면 OK 초록 · 나머지 빨강). */
  paint: (cls: string) => string
}) {
  // 판정하지 못한 기록에는 장부 줄이 없다 — «열이 생기기 전» 이 아니다.
  if (record.unjudged !== undefined) return <span className="text-xs text-slate-400">답 없음</span>
  if (failed) return <span className="text-xs text-slate-400">근거를 읽지 못했습니다</span>
  if (loading) return <span className="text-xs text-slate-400">…</span>
  const cell = judgeCell(source, tier)
  switch (cell.state) {
    case 'no_record':
      return tier === 'ml' && record.ml ? (
        <Answer cls={record.ml.label} score={scoreText(record.ml.confidence, 'probability')} nameOf={nameOf} paint={paint} />
      ) : (
        <span className="text-xs text-slate-400">이 열이 생기기 전 기록</span>
      )
    case 'not_asked':
      return <span className="text-xs text-slate-400">묻지 않음</span>
    case 'abstained':
      return (
        <span className="flex flex-col text-xs text-slate-300">
          기권
          {cell.detail && <span className="hidden text-slate-400 sm:inline">{abstainText(cell.detail).text}</span>}
        </span>
      )
    default:
      return (
        <Answer
          cls={cell.cls}
          score={cell.score}
          nameOf={nameOf}
          paint={paint}
          mark={cell.state === 'decided' ? '확정' : '관찰'}
          dim={cell.state === 'observed'}
        />
      )
  }
}

function Answer({
  cls,
  score,
  nameOf,
  paint,
  mark,
  dim = false,
}: {
  cls: string | undefined
  score: string | null
  nameOf: (value: string) => string
  paint: (cls: string) => string
  mark?: '확정' | '관찰'
  dim?: boolean
}) {
  return (
    <span className={`flex flex-col gap-0.5 text-xs ${dim ? 'opacity-60' : ''}`}>
      <span className="inline-flex items-center gap-1">
        <span
          className={`rounded px-1.5 py-0.5 font-semibold text-white ${cls === undefined ? 'bg-slate-700' : ''} ${
            mark === '확정' ? 'ring-2 ring-white' : ''
          }`}
          style={cls === undefined ? undefined : { background: paint(cls) }}
        >
          {cls === undefined ? '?' : nameOf(cls)}
        </span>
        {mark && <span className="rounded border border-slate-600 px-1 text-[10px] text-slate-400">{mark}</span>}
      </span>
      {/* 좁은 폭에서는 칩만 — 숫자 줄은 접는다. */}
      {score && <span className="hidden text-slate-400 sm:inline">{score}</span>}
    </span>
  )
}

/**
 * ④-B 오라클 2차소견 셀 — 독립 고성능 모델의 비동기 소견 + VLM 과의 일치(✓/✗).
 * 오라클 미처리(소견 부재)는 "—". operative 라벨이 아니므로 큐 해소엔 영향 없음(표시 전용).
 */
function OracleCell({ opinion, decided }: { opinion: string | undefined; decided: string }) {
  if (opinion == null) return <span className="text-slate-400">—</span>
  const agree = sameClass(opinion, decided)
  return (
    <span className="inline-flex items-center gap-1 font-mono text-xs">
      <span className={agree ? 'text-slate-300' : 'text-amber-300'}>{opinion.toUpperCase()}</span>
      {agree ? (
        <span className="text-emerald-400" title="VLM 판정과 일치">
          ✓
        </span>
      ) : (
        <span className="text-amber-400" title="VLM 판정과 불일치(2차 검증 가치)">
          ✗
        </span>
      )}
    </span>
  )
}

/** ④-A 검토 상태 배지 — 대기(amber)/검토됨(emerald)/자동확정(—). */
function ReviewBadge({ state, reason }: { state: ReviewState; reason: string }) {
  if (state === 'pending')
    return (
      <span className="inline-flex items-center rounded bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-amber-300">
        검토 대기 · {reason}
      </span>
    )
  if (state === 'reviewed')
    return (
      <span className="inline-flex items-center text-xs text-emerald-400" title="사람 확인으로 해소">
        검토됨
      </span>
    )
  return <span className="text-slate-400">—</span>
}

function AgreementMark({ decided, label }: { decided: string; label: string | undefined }) {
  const state = agreementOf(decided, label)
  if (state === 'unlabeled') return <span className="text-slate-400">—</span>
  return state === 'match' ? (
    <span className="text-emerald-400" title="AI 판정과 일치">
      ✓
    </span>
  ) : (
    <span className="text-amber-400" title="AI 판정과 불일치(검토 가치)">
      ✗
    </span>
  )
}

/** 판정 당시 클래스의 반응 — 레코드에 남은 값이라 나중에 시나리오 설정을 바꿔도 그대로다. */
function AlertChip({ alert }: { alert: 'notice' | 'stop' }) {
  return (
    <span
      className={`ml-1 inline-flex rounded px-1.5 py-0.5 text-xs font-semibold text-white ${
        alert === 'stop' ? 'bg-red-600' : 'bg-amber-600'
      }`}
      data-testid="alert-chip"
    >
      {alert === 'stop' ? '⛔ 경보' : '⚠ 주의'}
    </span>
  )
}

function VerdictPill({
  result,
  scenarioType,
  nameOf,
  colorOf,
}: {
  result: Pick<StoredResult, 'verdict' | 'class' | 'abstained' | 'unjudged'>
  scenarioType?: Scenario['type']
  nameOf: (value: string) => string
  colorOf?: (classId: string) => string | undefined
}) {
  const ng = result.verdict === 'NG'
  const undecided = undecidedText(result)
  const pill = verdictPillText(result.verdict, result.class, scenarioType, nameOf, undecided)
  const identity = result.class !== undefined ? colorOf?.(result.class) : undefined
  return (
    <span
      className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-bold text-white ${
        undecided !== undefined ? 'bg-amber-700' : identity ? '' : ng ? 'bg-red-600' : 'bg-emerald-700'
      }`}
      style={identity ? { background: identity } : undefined}
    >
      {identity && ng && <span className="mr-1 rounded bg-red-600 px-1 font-semibold">NG</span>}
      {pill.text}
      {/* 불량 유형 — 시나리오가 NG 를 유형으로 나눌 때만 레코드에 있다. */}
      {pill.detail !== undefined && <span className="ml-1 font-normal">· {pill.detail}</span>}
    </span>
  )
}

/** 찍은 시각(운영 화면의 카드와 같은 시각) — 판정된 날과 다른 날에 찍었으면 날짜도. */
function captureTime(r: StoredResult): string {
  if (!r.captured_at) return formatTime(r.timestamp)
  const taken = new Date(r.captured_at)
  return taken.toDateString() === new Date(r.timestamp).toDateString() ? formatTime(r.captured_at) : taken.toLocaleString('ko-KR')
}

function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
