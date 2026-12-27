import { useState } from 'react'

/**
 * 마지막으로 받은 값을 쥐고 있는다 — 지금 값이 없으면(`undefined` — 읽는 중이거나 읽지 못했다) 마지막 값을 돌려준다.
 * 한 번 읽힌 자원의 «다시 읽기» 가 실패했을 때 화면이 그 값을 잃지 않게 한다: 운영 화면이 시나리오 목록을 다시 읽다 서버에 닿지 못했다고
 * 돌던 카메라 화면을 내리지 않는다. 한 번도 받은 적이 없으면 `undefined` 그대로다. 다시 읽은 내용이 같으면 쥐고 있던 객체를 그대로
 * 준다 — 주기마다 읽어도 그것에 기대는 것(움직임 감지 worker)이 다시 만들어지지 않게.
 */
export function useLastGood<T>(value: T | undefined): T | undefined {
  const [last, setLast] = useState<T | undefined>(value)
  // 렌더 중에 맞춘다(effect 가 아니다) — 새 값이 온 그 렌더에서 곧바로 그 값을 쓴다.
  if (value === undefined || value === last || JSON.stringify(value) === JSON.stringify(last)) return last
  setLast(value)
  return value
}
