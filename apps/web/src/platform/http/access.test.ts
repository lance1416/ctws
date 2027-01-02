import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SESSION_REQUIRED = 'urn:ctws:problem:session-required'
const ACCESS_REQUIRED = 'urn:ctws:problem:access-required'
const RAY = { 'cf-ray': '8f0c0f0f0f0f0f0f-LHR' }

const problem = (status: number, type?: string, headers = {}) =>
  new Response(JSON.stringify({ type, title: 'No' }), { status, headers })
const open = (headers = {}) => new Response('{"open":true}', { headers })
/** As the browser gives a way to another page that it was told not to follow. */
const sentOn = () =>
  ({
    type: 'opaqueredirect',
    status: 0,
    ok: false,
    headers: new Headers(),
    text: async () => '',
  }) as Response

const fetched = vi.fn<typeof fetch>()
let page: { window: EventTarget; document: EventTarget & { visibilityState: string } }
let net: { onLine: boolean }

/** The modules as a page just opened has them. */
async function opened() {
  const api = await import('./api')
  const { api: table } = await import('@ctws/contracts')
  return {
    ...api,
    ...(await import('./access')),
    ask: () => api.call(table.auth.registration).catch((e: unknown) => e),
  }
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  page = {
    window: Object.assign(new EventTarget(), { location: { pathname: '/' } }),
    document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  }
  net = { onLine: true }
  vi.stubGlobal('window', page.window)
  vi.stubGlobal('document', page.document)
  vi.stubGlobal('navigator', net)
  vi.stubGlobal('fetch', fetched.mockReset())
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('what a request was answered by', () => {
  it('says that it is no page, and is not sent on to another host', async () => {
    fetched.mockResolvedValue(open())
    await (await opened()).ask()
    const [, sent] = fetched.mock.calls[0]!
    expect(new Headers(sent!.headers).get('x-requested-with')).toBe('XMLHttpRequest')
    expect(sent!.redirect).toBe('manual')
  })

  it('is signed out of CTWS only by the server’s own word', async () => {
    const { ask, isSignedOut, hasAccessEnded } = await opened()
    fetched.mockResolvedValue(problem(401, SESSION_REQUIRED, RAY))
    expect(isSignedOut(await ask())).toBe(true)
    fetched.mockResolvedValue(problem(401, 'urn:ctws:problem:invalid-credentials'))
    expect(isSignedOut(await ask())).toBe(false)
    expect(hasAccessEnded()).toBe(false)
  })

  it.each([
    ['a 401 of Cloudflare', () => new Response('<html>', { status: 401, headers: RAY })],
    ['a 401 with a problem of somebody else', () => problem(401, 'about:blank', RAY)],
    ['the server, which Access did not vouch to', () => problem(403, ACCESS_REQUIRED)],
  ])('%s: Access ended the session', async (_, answer) => {
    const { ask, AccessEndedError, isSignedOut, hasAccessEnded, accessEndedWhy } = await opened()
    fetched.mockResolvedValue(answer())
    const error = await ask()
    expect(error).toBeInstanceOf(AccessEndedError)
    expect(isSignedOut(error)).toBe(false)
    expect(hasAccessEnded()).toBe(true)
    expect(accessEndedWhy()).toBe(
      'Cloudflare Access ended your session. Nothing can be saved until you sign in again.',
    )
  })

  it('a way to a sign-in is Access’s where the page came through Cloudflare', async () => {
    const { ask, AccessEndedError, accessEndedWhy } = await opened()
    fetched.mockResolvedValueOnce(open(RAY)).mockResolvedValueOnce(sentOn())
    await ask()
    expect(await ask()).toBeInstanceOf(AccessEndedError)
    expect(accessEndedWhy()).toContain('Cloudflare Access')
  })

  it('a stranger’s 401 is not said to be Cloudflare’s', async () => {
    const { ask, accessEndedWhy } = await opened()
    fetched.mockResolvedValue(new Response('no', { status: 401 }))
    await ask()
    expect(accessEndedWhy()).toBe(
      'The sign-in page in front of CTWS ended your session. Nothing can be saved until you sign in again.',
    )
  })

  it.each([403, 404, 502, 503])('a %i is none of it', async (status) => {
    const { ask, hasAccessEnded, ApiError } = await opened()
    fetched.mockResolvedValue(new Response('<html>', { status, headers: RAY }))
    expect(await ask()).toBeInstanceOf(ApiError)
    expect(hasAccessEnded()).toBe(false)
  })
})

describe('a request with no answer', () => {
  const cut = () => Promise.reject(new TypeError('Failed to fetch'))

  it('behind Cloudflare it is asked why: a file may be turned away while it is sent', async () => {
    const { ask, hasAccessEnded, problemText } = await opened()
    fetched.mockResolvedValueOnce(open(RAY))
    await ask()
    fetched.mockImplementationOnce(cut)
    fetched.mockResolvedValueOnce(new Response('', { status: 401, headers: RAY }))
    const error = await ask()
    expect(hasAccessEnded()).toBe(true)
    expect(problemText(error)).toContain('Cloudflare Access ended your session.')
  })

  it('behind nothing, or offline, nothing more is asked', async () => {
    const { ask, hasAccessEnded, problemText, UNREACHABLE } = await opened()
    fetched.mockImplementation(cut)
    expect(problemText(await ask())).toBe(UNREACHABLE)
    expect(fetched).toHaveBeenCalledTimes(1)
    fetched.mockResolvedValueOnce(open(RAY))
    await ask()
    net.onLine = false
    await ask()
    expect(fetched).toHaveBeenCalledTimes(3)
    expect(hasAccessEnded()).toBe(false)
  })
})

describe('after the end', () => {
  const ENDED = () => new Response('', { status: 401, headers: RAY })

  async function ended() {
    const all = await opened()
    const back = vi.fn()
    all.onAccessBack(back)
    fetched.mockImplementation(async () => ENDED())
    await all.ask()
    fetched.mockClear()
    return { ...all, back }
  }

  it('the page looks whether the server answers again, and tells of it once', async () => {
    const { hasAccessEnded, back } = await ended()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fetched).toHaveBeenCalledTimes(2)
    expect(fetched.mock.calls[0]![1]).toMatchObject({ method: 'HEAD', redirect: 'manual' })
    expect(hasAccessEnded()).toBe(true)
    fetched.mockImplementation(async () => open(RAY))
    page.window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(hasAccessEnded()).toBe(false)
    expect(back).toHaveBeenCalledOnce()
    fetched.mockClear()
    await vi.advanceTimersByTimeAsync(60_000)
    page.window.dispatchEvent(new Event('focus'))
    expect(fetched).not.toHaveBeenCalled()
  })

  it('a tab out of sight asks nothing until it is come back to', async () => {
    const { hasAccessEnded } = await ended()
    page.document.visibilityState = 'hidden'
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetched).not.toHaveBeenCalled()
    fetched.mockImplementation(async () => open(RAY))
    page.document.visibilityState = 'visible'
    page.document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(hasAccessEnded()).toBe(false)
  })

  it('looks again after a time offline', async () => {
    const { hasAccessEnded } = await ended()
    net.onLine = false
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetched).not.toHaveBeenCalled()
    net.onLine = true
    fetched.mockImplementation(async () => open(RAY))
    page.window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(hasAccessEnded()).toBe(false)
  })

  it('a server that fails, or a proxy in its place, is not the server’s answer', async () => {
    const { ask, hasAccessEnded } = await ended()
    for (const status of [403, 502, 503]) {
      fetched.mockImplementation(async () => new Response('<html>', { status }))
      await ask()
      expect(hasAccessEnded()).toBe(true)
    }
    fetched.mockImplementation(async () => problem(503, 'urn:ctws:problem:internal'))
    await ask()
    expect(hasAccessEnded()).toBe(true)
  })

  it('an answer from before the end, or before the return, changes nothing', async () => {
    const { ask, hasAccessEnded, back } = await opened().then(async (all) => {
      const back = vi.fn()
      all.onAccessBack(back)
      return { ...all, back }
    })
    const late: ((res: Response) => void)[] = []
    fetched.mockImplementation(() => new Promise((done) => late.push(done)))
    const [first, second] = [ask(), ask()]
    fetched.mockImplementation(async () => ENDED())
    await ask()
    late[0]!(open(RAY))
    await first
    expect(hasAccessEnded()).toBe(true)
    fetched.mockImplementation(async () => open(RAY))
    await ask()
    late[1]!(ENDED())
    await second
    expect(hasAccessEnded()).toBe(false)
    expect(back).toHaveBeenCalledOnce()
  })
})
