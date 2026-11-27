import { resultImageUrl } from '../lib/api'
import { agreementOf, decidedClassOf, latestOracleOpinion, sameClass } from '../lib/labels'
import { reviewStateOf, type ReviewState } from '../lib/review'
import type { MlResult, Scenario, StoredLabel, StoredResult } from '../lib/types'
import { verdictPillText } from '../lib/verification'
import { conflictBadgeLabel } from './conflictBadge'

/**
 * 결과 표 — 썸네일 + VLM 판정 + ML 교차검증(③) + 검토 상태(④-A) + 사람 라벨(인라인 — 시나리오의 라벨).
 * 표현 전용: 데이터·콜백은 컨테이너(ResultsBrowser)가 소유한다.
 */
export function ResultsTable({
  results,
  labels,
  date,
  onLabel,
  onSelect,
  scenarioType,
  labelSet,
  nameOf,
  toneOf = (value) => (value === 'OK' ? 'ok' : 'ng'),
  colorOf,
}: {
  results: StoredResult[]
  /** 사람 라벨 버튼 — 시나리오가 받는 라벨(`labelsOf`). */
  labelSet: string[]
  /** 클래스 값 → 표시 이름(`classNameOf`) — 라벨 버튼 · 유형 배지가 쓴다. 값 자체는 그대로 보낸다. */
  nameOf: (value: string) => string
  /** 라벨 버튼의 색(`labelToneOf`) — 기본은 OK 초록 · 나머지 빨강. 다중 분류는 꼭 잡을 값만 빨강. */
  toneOf?: (value: string) => 'ok' | 'ng'
  /** 클래스 → 식별 색(`classColorOf`) — 다중 분류에서만 준다. 주면 판정 알약 바탕이 클래스 색이고 OK/NG 는 작은 표지로 붙는다. */
  colorOf?: (classId: string) => string | undefined
  /** 시나리오 유형 — 오투입 확인이면 OK/NG 를 일치/불일치로 읽는다(저장값은 그대로). */
  scenarioType?: Scenario['type']
  labels: Map<string, StoredLabel>
  date: string
  /** label=null → 라벨 해제(삭제). 그 외 → 해당 라벨로 설정/정정. */
  onLabel: (imageId: string, label: string | null) => void
  /** 썸네일 클릭 → 확대 상세(48px 썸네일로는 미세 결함 판단 불가 — 확대 후 라벨). */
  onSelect: (result: StoredResult) => void
}) {
  // ③ ML 교차검증이 하나라도 있을 때만 ML/검토 컬럼을 띄운다(ML 비활성 = 기존 표와 동일).
  const hasMl = results.some((r) => r.ml != null)
  // ④-B 오라클 소견이 하나라도 있을 때만 오라클 컬럼(none 기본 비활성 = 기존 표와 동일).
  const hasOracle = results.some((r) => latestOracleOpinion(labels.get(r.image_id)) != null)
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-700 text-left text-xs text-slate-400">
            <th className="px-2 py-2">캡처</th>
            <th className="px-2 py-2">시각</th>
            <th className="px-2 py-2">AI 판정</th>
            <th className="px-2 py-2">신뢰도</th>
            {hasMl && <th className="px-2 py-2">ML 교차검증</th>}
            {hasOracle && <th className="px-2 py-2">오라클</th>}
            {hasMl && <th className="px-2 py-2">검토</th>}
            <th className="px-2 py-2">태블릿</th>
            <th className="px-2 py-2">사람 라벨</th>
            <th className="px-2 py-2">일치</th>
          </tr>
        </thead>
        <tbody>
          {results.map((r) => {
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
                  <button onClick={() => onSelect(r)} title="확대">
                    <img
                      src={resultImageUrl(r.scenario_id, date, r.image_id)}
                      alt="검사 캡처"
                      loading="lazy"
                      className="h-12 w-12 rounded bg-black object-cover hover:ring-2 hover:ring-emerald-400"
                    />
                  </button>
                </td>
                <td className="px-2 py-2 text-slate-300">{formatTime(r.timestamp)}</td>
                <td className="px-2 py-2">
                  <VerdictPill result={r} scenarioType={scenarioType} nameOf={nameOf} colorOf={colorOf} />
                  {r.alert === 'stop' || r.alert === 'notice' ? <AlertChip alert={r.alert} /> : null}
                </td>
                <td className="px-2 py-2 font-mono text-slate-400">
                  {(r.confidence * 100).toFixed(0)}%
                </td>
                {hasMl && (
                  <td className="px-2 py-2">
                    <MlCheck ml={r.ml} decided={decidedClassOf(r)} agreement={r.agreement} />
                  </td>
                )}
                {hasOracle && (
                  <td className="px-2 py-2">
                    <OracleCell opinion={latestOracleOpinion(labels.get(r.image_id))} decided={decidedClassOf(r)} />
                  </td>
                )}
                {hasMl && (
                  <td className="px-2 py-2">
                    <ReviewBadge state={review} />
                  </td>
                )}
                <td className="px-2 py-2 text-slate-400">{r.device_label || '—'}</td>
                <td className="px-2 py-2">
                  <div className="flex gap-1">
                    {labelSet.map((value) => (
                      <button
                        key={value}
                        onClick={() => onLabel(r.image_id, current === value ? null : value)}
                        className={`rounded px-2 py-1 text-xs font-bold ${
                          current === value
                            ? toneOf(value) === 'ok'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-red-600 text-white'
                            : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                        }`}
                      >
                        {nameOf(value)}
                      </button>
                    ))}
                  </div>
                  {conflictBadgeLabel(labels.get(r.image_id)) && (
                    <span className="ml-2 rounded-full bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-amber-300">
                      {conflictBadgeLabel(labels.get(r.image_id))}
                    </span>
                  )}
                </td>
                <td className="px-2 py-2">
                  <AgreementMark decided={decidedClassOf(r)} label={current} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/**
 * ③ ML 교차검증 셀 — 전용 ML 라벨·신뢰도 + VLM 과의 일치(✓/✗).
 * ML 비활성/실패 레코드(ml 부재)는 "—".
 */
function MlCheck({
  ml,
  decided,
  agreement,
}: {
  ml: MlResult | undefined
  /** 레코드가 판정한 클래스(`decidedClassOf`). */
  decided: string
  agreement: boolean | undefined
}) {
  if (ml == null) return <span className="text-slate-600">—</span>
  // agreement 는 서버가 산출(③). 누락된 구 레코드는 라벨 비교로 보강(class-agnostic).
  const agree = agreement ?? sameClass(ml.label, decided)
  return (
    <span className="inline-flex items-center gap-1 font-mono text-xs">
      <span className={agree ? 'text-slate-300' : 'text-amber-300'}>{ml.label.toUpperCase()}</span>
      <span className="text-slate-500">{(ml.confidence * 100).toFixed(0)}%</span>
      {agree ? (
        <span className="text-emerald-400" title="VLM 판정과 일치">
          ✓
        </span>
      ) : (
        <span className="text-amber-400" title="VLM 판정과 불일치(검토 가치)">
          ✗
        </span>
      )}
    </span>
  )
}

/**
 * ④-B 오라클 2차소견 셀 — 독립 고성능 모델의 비동기 소견 + VLM 과의 일치(✓/✗).
 * 오라클 미처리(소견 부재)는 "—". operative 라벨이 아니므로 큐 해소엔 영향 없음(표시 전용).
 */
function OracleCell({ opinion, decided }: { opinion: string | undefined; decided: string }) {
  if (opinion == null) return <span className="text-slate-600">—</span>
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
function ReviewBadge({ state }: { state: ReviewState }) {
  if (state === 'pending')
    return (
      <span className="inline-flex items-center rounded bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-amber-300">
        검토 대기
      </span>
    )
  if (state === 'reviewed')
    return (
      <span className="inline-flex items-center text-xs text-emerald-400" title="사람 확인으로 해소">
        검토됨
      </span>
    )
  return <span className="text-slate-600">—</span>
}

function AgreementMark({ decided, label }: { decided: string; label: string | undefined }) {
  const state = agreementOf(decided, label)
  if (state === 'unlabeled') return <span className="text-slate-600">—</span>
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
  result: Pick<StoredResult, 'verdict' | 'class'>
  scenarioType?: Scenario['type']
  nameOf: (value: string) => string
  colorOf?: (classId: string) => string | undefined
}) {
  const ng = result.verdict === 'NG'
  const pill = verdictPillText(result.verdict, result.class, scenarioType, nameOf)
  const identity = result.class !== undefined ? colorOf?.(result.class) : undefined
  return (
    <span
      className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-bold text-white ${
        identity ? '' : ng ? 'bg-red-600' : 'bg-emerald-600'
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

function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
