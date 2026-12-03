/**
 * 서비스 워커의 이동 요청(화면 열기 · 새로고침) 처리 — 네트워크가 먼저다.
 *
 * 앞단(로그인 관문 · 프록시)은 세션이 없으면 이동 요청을 로그인 화면으로 돌려보낸다. 미리 받아 둔 셸을 먼저 주면 그
 * 리다이렉트가 닿지 못해, 새로고침해도 로그인할 길이 없다. 그래서 서버가 답하면 그 답(리다이렉트 · 401 포함)을 그대로
 * 주고, 답하지 못할 때 — 망 없음 · 5xx · 4초 안에 무응답 — 만 셸로 열어 오프라인 시작을 지킨다. 응답은 캐시에 적지
 * 않는다(앞단의 로그인 페이지가 앱 화면으로 남지 않게).
 *
 * 이 함수는 빌드가 문자열로 서비스 워커에 옮겨 적는다(workbox `generateSW`) — 바깥 변수 · import 를 참조하면 안 된다.
 */
export async function navigationShell({ request }: { request: Request }): Promise<Response> {
  const { registration } = globalThis as unknown as { registration: { scope: string } }
  const network = fetch(request)
  const answered = network.catch(() => undefined)
  const response = await Promise.race([answered, new Promise<undefined>((done) => setTimeout(done, 4000))])
  if (response && response.status < 500) return response
  const shell = await caches.match(new URL('index.html', registration.scope).href, { ignoreSearch: true })
  return shell ?? response ?? network
}
