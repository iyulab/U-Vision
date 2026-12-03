/**
 * 다시 읽기가 실패했을 때 칸 위에 거는 한 줄(시안 상태 «오류») — 오류와, 아래 값이 언제 읽은 것인지와 «다시 읽기». 아래 값은 흐리게 그리고
 * 바꾸는 단추는 막는다: 지금 서버의 상태가 아닐 수 있는 값 위에서 지우거나 승격하지 않게.
 */
export function StaleNote({ error, at, onRetry }: { error: string; at: Date; onRetry: () => void }) {
  const time = at.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
  return (
    <div data-testid="stale-note" className="flex flex-wrap items-center gap-3 text-sm text-red-300">
      <span>
        {error} — 마지막으로 읽은 값({time})을 흐리게 보입니다.
      </span>
      <button type="button" onClick={onRetry} className="rounded-lg bg-slate-700 px-3 py-1 text-slate-200">
        다시 읽기
      </button>
    </div>
  )
}
