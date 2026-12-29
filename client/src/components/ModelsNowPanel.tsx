import { NOTHING, type NowAction, type NowCell, type ModelsNow, type NowTarget } from '../lib/modelsNow'

const TONE: Record<ModelsNow['tone'], string> = {
  go: 'border-emerald-500/50 bg-emerald-950/30',
  wait: 'border-sky-500/50 bg-sky-950/30',
  bad: 'border-red-500/60 bg-red-950/30',
  hold: 'border-amber-500/60 bg-amber-950/30',
  off: 'border-slate-600 bg-slate-800/50',
}

const CELL: Record<NowCell['state'], string> = {
  idle: 'border-slate-700',
  active: 'border-sky-400 bg-sky-950/30',
  done: 'border-slate-700',
  error: 'border-red-500/60',
  stopped: 'border-amber-500/60',
}

/**
 * 학습 · 모델 탭 맨 위(시안 `auto-flywheel.html` F1 · F2 · S2 · S3) — 지금 한 문장, 내가 할 일 하나, 한 바퀴의 네 칸. 칸을 누르면 그 칸으로 간다.
 */
export function ModelsNowPanel({
  now,
  cells,
  onGo,
  onAct,
  canTrain,
  staleSince,
  failed = false,
  onRetry,
}: {
  now: ModelsNow | null
  cells: NowCell[]
  onGo: (target: NowTarget) => void
  onAct: (action: NowAction) => void
  /** 학습을 시작할 수 있는가(관리 PIN 을 받을 수 있는 화면인가). */
  canTrain: boolean
  /** 다시 읽기가 실패해 마지막으로 읽은 값으로 그렸으면 그 값을 읽은 시각. */
  staleSince: Date | null
  /** 읽지 못했고 보일 마지막 값도 없는 것이 있다. */
  failed?: boolean
  onRetry?: () => void
}) {
  const stale = staleSince !== null
  const action = now?.you.action && (now.you.action.do !== 'train' || canTrain) ? now.you.action : null
  return (
    <section aria-label="지금" className="space-y-3 break-keep">
      {(stale || failed) && (
        <div data-testid="models-error" className="flex flex-wrap items-center gap-3 rounded-lg bg-red-500/15 px-4 py-2 text-sm text-red-300">
          <span>
            서버를 읽지 못했습니다.
            {stale && ` 아래는 ${staleSince.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })} 에 읽은 값입니다.`}
          </span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="rounded-lg bg-slate-700 px-3 py-1 text-slate-200">
              다시 읽기
            </button>
          )}
        </div>
      )}
      <div className={`space-y-3 ${stale ? 'opacity-60' : ''}`} inert={stale}>
        {now ? (
          <div data-testid="models-now" className={`grid gap-4 rounded-2xl border p-4 md:grid-cols-[minmax(0,1fr)_18rem] ${TONE[now.tone]}`}>
            <div className="min-w-0 space-y-1">
              <p className="text-lg font-semibold text-white">{now.now}</p>
              <p className="text-sm text-slate-300">{now.why}</p>
            </div>
            <div data-testid="models-you" className="space-y-1 border-t border-slate-600/60 pt-3 text-sm md:border-t-0 md:border-l md:pt-0 md:pl-4">
              <p className="text-xs text-slate-400">모델 일에서 내가 할 일</p>
              <p className="font-semibold text-white">{now.you.title}</p>
              {now.you.note && <p className="text-slate-300">{now.you.note}</p>}
              {action && (
                <button
                  type="button"
                  onClick={() => onAct(action)}
                  className={`mt-1 rounded-lg px-3 py-1.5 font-semibold ${now.you.title === NOTHING ? 'bg-slate-700 text-slate-200' : 'bg-sky-700 text-white'}`}
                >
                  {action.label}
                </button>
              )}
            </div>
          </div>
        ) : (
          !failed && (
            <div aria-busy="true" className="space-y-2 rounded-2xl border border-slate-700 bg-slate-800/50 p-4 text-sm text-slate-400">
              읽는 중
              <div className="h-4 w-3/5 rounded bg-slate-700/60" />
              <div className="h-4 w-2/5 rounded bg-slate-700/60" />
            </div>
          )
        )}
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {cells.map((c) => {
            const { target } = c
            const body = (
              <>
                <span className="text-xs font-semibold text-slate-400">{c.title}</span>
                <span className="text-lg font-semibold text-white">{c.value}</span>
                {c.gauge && (
                  <span role="img" aria-label={`${c.gauge.value} / ${c.gauge.of}`} className="my-1 block h-1.5 w-full overflow-hidden rounded-full bg-slate-700">
                    <i className="block h-full bg-sky-400" style={{ width: `${c.gauge.of > 0 ? Math.min(100, (c.gauge.value / c.gauge.of) * 100) : 100}%` }} />
                  </span>
                )}
                <span className="text-xs text-slate-400">{c.detail}</span>
              </>
            )
            const box = `flex w-full min-w-0 flex-col justify-start rounded-xl border p-3 text-left ${CELL[c.state]}`
            return target ? (
              <button key={c.key} type="button" data-testid={`models-${c.key}`} aria-current={c.state === 'active' ? 'step' : undefined} onClick={() => onGo(target)} className={`${box} hover:border-slate-400`}>
                {body}
              </button>
            ) : (
              <div key={c.key} data-testid={`models-${c.key}`} aria-current={c.state === 'active' ? 'step' : undefined} className={box}>
                {body}
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
