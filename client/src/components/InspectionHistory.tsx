import type { InspectResult } from '../lib/types'
import { shortVerdictLabel } from '../lib/verification'

const RECENT_LIMIT = 5

/**
 * 최근 검사 스트립(인메모리·휘발). 영속 당일 목록("오늘 이력")이 진실 원천이며
 * 이것은 연속 플로우 중 직전 몇 건의 즉각 피드백용 보조 표시다(새로고침 시 소멸).
 */
export function InspectionHistory({
  items,
  corrected,
  onOpen,
}: {
  items: InspectResult[]
  /** 이 화면에서 고친 라벨의 이름(image_id →) — 판정 옆에 함께 보인다. */
  corrected?: ReadonlyMap<string, string>
  /** 그 판정을 이력에서 연다 — 없으면 줄이 단추가 아니다. */
  onOpen?: (imageId: string) => void
}) {
  const recent = items.slice(0, RECENT_LIMIT)
  if (recent.length === 0) return null

  return (
    <div className="w-full max-w-44 justify-self-end rounded-xl bg-black/60 p-2 text-xs text-white backdrop-blur">
      <div className="px-1 pb-1 font-semibold text-white/70">최근</div>
      <ul className="space-y-1">
        {recent.map((it) => {
          const fixed = corrected?.get(it.image_id)
          const row = (
            <>
              <span className={`min-w-0 break-words text-left ${it.verdict === 'NG' ? 'text-red-400' : 'text-emerald-400'}`}>
                <span className={fixed ? 'line-through opacity-70' : ''}>{shortVerdictLabel(it)}</span>
                {fixed && <span className="ml-1 font-semibold text-white">→ {fixed}</span>}
                {it.late && <span className="ml-1 text-[10px] text-amber-300">지연</span>}
              </span>
              <span className="shrink-0 text-white/70">{formatTime(it.captured_at ?? it.timestamp)}</span>
            </>
          )
          const box = 'flex w-full flex-wrap items-center justify-between gap-x-2 rounded-md bg-white/5 px-2'
          return (
            <li key={it.image_id}>
              {onOpen ? (
                <button type="button" onClick={() => onOpen(it.image_id)} className={`${box} min-h-11 hover:bg-white/15`}>
                  {row}
                </button>
              ) : (
                <div className={`${box} py-1`}>{row}</div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}
