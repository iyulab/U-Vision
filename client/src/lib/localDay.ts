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
