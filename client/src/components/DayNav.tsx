import { addDays, dayText } from '../lib/localDay'

const button = 'min-h-11 rounded-lg bg-slate-700 px-3 text-sm font-medium text-slate-200 hover:bg-slate-600 disabled:opacity-40'

/** 하루씩 건너가는 날짜 줄 — 이 기기의 하루(자정 ~ 자정)다. 오늘보다 뒤로는 가지 않는다. */
export function DayNav({ day, today, onChange }: { day: string; today: string; onChange: (day: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button className={button} onClick={() => onChange(addDays(day, -1))}>
        ‹ 앞날
      </button>
      <span data-testid="day" className="min-w-36 text-center text-sm font-bold text-white">
        {dayText(day, today)}
      </span>
      <button className={button} disabled={day >= today} onClick={() => onChange(addDays(day, 1))}>
        다음 날 ›
      </button>
      <input
        type="date"
        aria-label="날짜 고르기"
        value={day}
        max={today}
        onChange={(e) => {
          if (e.target.value && e.target.value <= today) onChange(e.target.value)
        }}
        className="min-h-11 rounded-lg border border-slate-600 bg-slate-900 px-2 text-sm text-white [color-scheme:dark]"
      />
      {day !== today && (
        <button className={button} onClick={() => onChange(today)}>
          오늘로
        </button>
      )}
    </div>
  )
}
