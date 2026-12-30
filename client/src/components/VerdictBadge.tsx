import { useNow } from '../hooks/useNow'
import type { InspectionPhase } from '../hooks/useInspection'
import type { QueueCause } from '../lib/queueSender'
import type { InspectResult } from '../lib/types'
import { badgeSourceLine, unansweredText, vlmOpinionText } from '../lib/judgeSources'
import { verdictLabel } from '../lib/verification'
import { reviewBandText } from './verdictBadgeText'

/**
 * 판정의 근거 한 줄 — 결과 v2 로 판정해 확정한 판정원을 알면 «확정: VLM · AI 자기평가 0.96 (보정되지 않은 값)» ·
 * «확정: 전용 모델 · 확률 0.91». v1 로 판정한 화면은 판정원을 모르므로 출처를 지어내지 않고 «확신» 만 — 퍼센트로 쓰지 않는다
 * (VLM 의 자기평가는 보정되지 않은 값이라 확률처럼 읽히면 안 된다).
 */
function ConfidenceLine({ result }: { result: InspectResult }) {
  // 기권은 판정이 아니라 수치가 없다 — 무엇을 해야 하는지만 말한다.
  if (result.abstained)
    return (
      <p className="mt-2 rounded-lg bg-black/30 px-3 py-1 text-sm text-white" data-testid="confidence-line">
        판정원이 판단하지 못했습니다 — 사람이 확인해 정해 주세요
      </p>
    )
  const source = badgeSourceLine(result)
  if (!source)
    return (
      <p className="mt-2 text-sm text-white/80" data-testid="confidence-line">
        확신 {result.confidence.toFixed(2)}
      </p>
    )
  return (
    <p className="mt-2 rounded-lg bg-black/30 px-3 py-1 text-sm text-white" data-testid="confidence-line">
      확정: <b>{source.who}</b> · <span className={source.uncalibrated ? 'text-amber-200' : ''}>{source.score}</span>
      {source.uncalibrated && <span className="ml-1 text-white/70">(보정되지 않은 값)</span>}
    </p>
  )
}

/**
 * 판정 결과 대형 배지 — 작업자가 멀리서도 OK/NG 를 즉시 인식하도록.
 * 판정 진행 중에는 진행 표시, 결과가 있으면 배지 + 소견.
 */
export function VerdictBadge({
  result,
  phase,
  queueCause = null,
  waitingSince = null,
  corrected,
}: {
  result: InspectResult | null
  phase: InspectionPhase
  /** 캡처가 큐에 남은 이유 — 작업자가 할 일이 달라 문구를 가른다(`QueueCause`). */
  queueCause?: QueueCause | null
  /** 판정을 기다리기 시작한(찍은) 시각(ms) — 오래 걸리면 화면이 멈춘 것인지 기다리는 것인지 흐른 초로 보인다. */
  waitingSince?: number | null
  /** 사람이 이 판정을 고친 이름 — 큰 판이 고치기 전 답만 말하지 않게. */
  corrected?: string
}) {
  const busy = phase === 'capturing' || phase === 'uploading'
  const now = useNow(phase === 'uploading' && waitingSince !== null)
  const waited = waitingSince !== null ? Math.floor((now - waitingSince) / 1000) : 0

  if (busy) {
    return (
      <div className="flex w-full justify-center">
        <div className="rounded-2xl bg-black/70 px-8 py-4 text-lg font-medium text-white backdrop-blur">
          {phase === 'capturing' ? '캡처 중…' : `판정 중…${waited > 0 ? ` ${waited}초` : ''}`}
        </div>
      </div>
    )
  }

  if (phase === 'unavailable') return null

  if (phase === 'queued') {
    const server = queueCause === 'server'
    const refused = queueCause === 'refused'
    return (
      <div className="flex w-full justify-center">
        <div
          data-testid="queued-badge"
          className={`flex flex-col items-center rounded-2xl px-8 py-4 text-center text-white backdrop-blur ${server || refused ? 'bg-amber-800/95' : 'bg-slate-700/90'}`}
        >
          <span className="text-lg font-semibold">
            {refused ? '접속이 거절됐습니다 — 캡처 저장됨' : server ? '서버가 받지 못했습니다 — 캡처 저장됨' : '오프라인 — 캡처 저장됨'}
          </span>
          <span className="mt-1 text-sm text-white/80">
            {refused
              ? '로그인이 끝났거나 접속 권한이 없습니다. 화면을 새로고침하면 로그인 화면이 열립니다 — 캡처는 기기에 남아 다시 보냅니다.'
              : server
                ? '서버에는 닿지만 판정 · 저장을 하지 못했습니다. 기기에 남겨 두고 다시 보냅니다. 다음 품목을 계속하세요.'
                : '연결되면 자동으로 판정합니다. 다음 품목을 계속하세요.'}
          </span>
        </div>
      </div>
    )
  }

  if (!result) return null

  const ng = result.verdict === 'NG'
  // 다중 분류는 클래스가 본체라 바탕이 클래스 식별 색이다(OK/NG 는 이름 앞 표지로). 반응(주의 · 경보)은 바탕이 아니라
  // 따로 붙는 표지가 알린다 — 상태 색과 식별 색을 섞지 않는다.
  const identity = result.class_color
  return (
    <div className="flex w-full justify-center">
      <div
        className={`flex max-w-2xl flex-col items-center rounded-2xl px-10 py-6 text-center backdrop-blur ${
          result.abstained ? 'bg-amber-700/90' : identity ? '' : ng ? 'bg-red-600/85' : 'bg-emerald-700/90'
        }`}
        style={identity ? { background: `${identity}e6` } : undefined}
        data-testid="verdict-badge"
      >
        {result.alert && (
          <p
            className={`mb-2 rounded-full px-4 py-1 text-base font-bold text-white ${
              result.alert === 'stop' ? 'bg-red-600' : 'bg-amber-700'
            }`}
            data-testid="alert-mark"
          >
            {result.alert === 'stop' ? '⛔ 경보' : '⚠ 주의 — 품목을 확인하세요'}
          </p>
        )}
        {/* 다중 분류의 클래스 이름은 길 수 있다(32자까지) — 길면 글자를 줄이고 줄바꿈을 허용한다. */}
        <div
          className={`break-words font-black tracking-tight text-white ${
            (result.class_name?.length ?? 0) > 8 ? 'text-5xl' : 'text-7xl'
          }`}
        >
          {verdictLabel(result)}
        </div>
        {corrected && (
          <p className="mt-2 rounded-lg bg-white px-3 py-1 text-xl font-bold text-slate-900" data-testid="corrected-mark">
            사람이 {result.abstained ? '정함' : '고침'} → {corrected}
          </p>
        )}
        {/* 소견은 NG 에서 크게(이유를 알아야 분리한다), OK 에서는 작게 — 둘 다 판정의 근거라 숨기지 않는다. */}
        {result.findings && (
          <p className={ng ? 'mt-3 text-base leading-snug text-white/95' : 'mt-2 text-sm leading-snug text-white/85'}>
            {result.findings}
          </p>
        )}
        {!result.findings && result.vlm && <p className="mt-2 text-sm leading-snug text-white/85">{vlmOpinionText(result.vlm)}</p>}
        <ConfidenceLine result={result} />
        {result.unanswered && (
          <p data-testid="unanswered" className="mt-2 rounded-lg bg-amber-700 px-3 py-1 text-sm font-semibold text-white">
            {unansweredText(result.unanswered)}
          </p>
        )}
        {reviewBandText(result) && (
          <p className="mt-3 rounded-2xl bg-amber-700 px-4 py-1 text-sm font-semibold text-white">
            {reviewBandText(result)}
          </p>
        )}
      </div>
    </div>
  )
}
