import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { navigationShell } from './navigationShell'

const SCOPE = 'https://host/u-vision/'
const shell = new Response('shell')
const request = { url: SCOPE, mode: 'navigate' } as unknown as Request

let match: ReturnType<typeof vi.fn>

beforeEach(() => {
  match = vi.fn(async () => shell)
  vi.stubGlobal('caches', { match })
  vi.stubGlobal('registration', { scope: SCOPE })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('navigationShell', () => {
  it('returns what the network answers, so a front proxy can send the browser to its login page', async () => {
    // 이동 요청의 리다이렉트는 서비스 워커에서 status 0 인 opaqueredirect 로 온다.
    const redirect = { status: 0, type: 'opaqueredirect' } as unknown as Response
    vi.stubGlobal('fetch', vi.fn(async () => redirect))

    expect(await navigationShell({ request })).toBe(redirect)
    expect(match).not.toHaveBeenCalled()
  })

  it.each([200, 401, 403, 404])('passes a %i answer through', async (status) => {
    const answer = new Response('x', { status })
    vi.stubGlobal('fetch', vi.fn(async () => answer))

    expect(await navigationShell({ request })).toBe(answer)
  })

  it('opens the precached shell when the network fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))))

    expect(await navigationShell({ request })).toBe(shell)
    expect(match).toHaveBeenCalledWith(`${SCOPE}index.html`, { ignoreSearch: true })
  })

  it.each([500, 502, 503, 504])('opens the precached shell when the server side answers %i', async (status) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status })))

    expect(await navigationShell({ request })).toBe(shell)
  })

  it('opens the precached shell when the network does not answer in time', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))

    const answer = navigationShell({ request })
    await vi.advanceTimersByTimeAsync(4000)

    expect(await answer).toBe(shell)
  })

  it('keeps the network answer when there is no precached shell', async () => {
    match.mockResolvedValue(undefined)
    const down = new Response('down', { status: 502 })
    vi.stubGlobal('fetch', vi.fn(async () => down))

    expect(await navigationShell({ request })).toBe(down)
  })
})
