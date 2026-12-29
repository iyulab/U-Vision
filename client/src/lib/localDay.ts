/**
 * 현지 하루 — 작업자가 말하는 «오늘» 은 기기의 현지 날짜인데, 서버의 날짜 폴더는 수신 시각의 UTC 날짜다. 한국(UTC+9)의 하루는
 * 폴더 둘에 걸치므로, 폴더 하나만 읽으면 오전 9시에 그날 새벽부터의 기록이 사라져 보인다. 걸친 폴더를 모두 읽고 시각으로 거른다.
 */

/** 그 시각의 현지 날짜 `YYYY-MM-DD`. 읽을 수 없는 시각이면 빈 문자열. */
export function localDayOf(at: Date | string): string {
  const d = typeof at === 'string' ? new Date(at) : at
  if (Number.isNaN(d.getTime())) return ''
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** 현지 하루에 걸친 서버 날짜 폴더(UTC 날짜), 늦은 것 먼저 — 하나 또는 둘. */
export function utcDatesOfLocalDay(day: string): string[] {
  const [y, m, d] = day.split('-').map(Number)
  const first = new Date(y, m - 1, d).toISOString().slice(0, 10)
  const last = new Date(new Date(y, m - 1, d + 1).getTime() - 1).toISOString().slice(0, 10)
  return first === last ? [first] : [last, first]
}

/** 현지 하루의 자정(그날의 시작). */
const midnight = (day: string, plus = 0): Date => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d + plus)
}

export const addDays = (day: string, n: number): string => localDayOf(midnight(day, n))

/** 현지 하루의 시작(포함) · 끝(제외) 시각 — 서머타임이 바뀌는 날은 24시간이 아니다. */
export const boundsOfLocalDay = (day: string): { from: string; to: string } => ({
  from: midnight(day).toISOString(),
  to: midnight(day, 1).toISOString(),
})

/** 그 현지 하루의 시차(분, 동쪽이 +) — 서버에 «이 기기의 하루로 세라» 고 알리는 값. */
export const utcOffsetOf = (day: string): number => 0 - midnight(day).getTimezoneOffset()

/** 서버 날짜 폴더들(UTC 하루, 양 끝 포함)이 이 기기 시각으로 언제부터 언제까지인가 — «12월 1일 오전 9:00 ~ 12월 4일 오전 9:00». */
export function folderSpanText(first: string, last: string): string {
  const text = (at: number) =>
    new Date(at).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  return `${text(Date.parse(`${first}T00:00:00Z`))} ~ ${text(Date.parse(`${last}T00:00:00Z`) + 86_400_000)}`
}

/** 문장 속에서 부르는 짧은 이름 — «12월 26일(토)». */
export function shortDayText(day: string): string {
  const at = midnight(day)
  return `${at.getMonth() + 1}월 ${at.getDate()}일(${at.toLocaleDateString('ko-KR', { weekday: 'short' })})`
}

/** 화면에 부르는 이름 — «12월 27일 (일) · 어제». */
export function dayText(day: string, today: string): string {
  const name = midnight(day).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' })
  return day === today ? `${name} · 오늘` : day === addDays(today, -1) ? `${name} · 어제` : name
}
