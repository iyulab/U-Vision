import type { OverviewCell, OverviewNext, OverviewTarget, OverviewTone } from '../lib/overview'

const CHIP: Record<OverviewTone, string> = {
  ok: 'bg-emerald-500/15 text-emerald-300',
  wait: 'bg-slate-700 text-slate-300',
  warn: 'bg-amber-500/20 text-amber-200',
  off: 'bg-slate-700/60 text-slate-400',
}

/**
 * 학습 · 모델 탭 맨 위(시안 ①) — 다음 걸음 하나와 다섯 칸. 칸을 누르면 그 칸으로 간다(권한은 권한 탭). 막힌 칸은 이유와 설치자 설정의 이름을
 * 보이고 켜는 단추는 없다 — 판정원 · 학습기를 켜고 끄는 것은 설치자의 설정 파일이다.
 */
export function OverviewPanel({
  cells,
  next,
  onGo,
  stale = false,
  failed = false,
  onRetry,
}: {
  cells: OverviewCell[]
  next: OverviewNext | null
  onGo: (target: OverviewTarget) => void
  /** 어느 칸의 다시 읽기가 실패해 마지막으로 읽은 값으로 그렸는가 — 흐리게 하고 알린다(시안 상태 «오류»). */
  stale?: boolean
  /** 어느 칸이 읽지 못했고 보일 마지막 값도 없다. */
  failed?: boolean
  /** 개요가 읽는 것을 모두 다시 읽는다. */
  onRetry?: () => void
}) {
  return (
    <section aria-label="개요" className={`space-y-3 ${stale ? 'opacity-60' : ''}`}>
      {(stale || failed) && (
        <div data-testid="overview-error" className="flex flex-wrap items-center gap-3 text-xs text-red-300">
          <span>{stale ? '서버에 닿지 못한 칸이 있어 마지막으로 읽은 개요를 흐리게 보입니다.' : '서버에 닿지 못한 칸이 있습니다.'}</span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="rounded-lg bg-slate-700 px-3 py-1 text-slate-200">
              다시 읽기
            </button>
          )}
        </div>
      )}
      {next && (
        <div data-testid="overview-next" className="flex flex-wrap items-center gap-3 rounded-2xl border border-sky-500/50 bg-sky-950/30 p-4 text-sm">
          <p className="min-w-0 flex-1 text-sky-100">
            <b>다음 걸음</b> — {next.text}
          </p>
          {next.action && (
            <button
              type="button"
              onClick={() => onGo(next.action!.target)}
              className="rounded-lg bg-sky-600 px-3 py-1.5 font-semibold text-white"
            >
              {next.action.label}
            </button>
          )}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {cells.map((c) => {
          const body = (
            <>
              <span className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-200">{c.title}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs ${CHIP[c.tone]}`}>{c.chip}</span>
              </span>
              <span className="mt-1 block text-xs text-slate-400">{c.detail}</span>
            </>
          )
          // 단추는 내용을 세로 가운데에 둔다 — 칸마다 내용 길이가 달라 위에 붙인다.
          const box = 'flex w-full flex-col justify-start rounded-xl border border-slate-700 bg-slate-800/50 p-3 text-left text-sm'
          return c.target ? (
            <button key={c.key} type="button" data-testid={`overview-${c.key}`} onClick={() => onGo(c.target!)} className={`${box} hover:border-slate-500`}>
              {body}
            </button>
          ) : (
            <div key={c.key} data-testid={`overview-${c.key}`} className={box}>
              {body}
            </div>
          )
        })}
      </div>
    </section>
  )
}
