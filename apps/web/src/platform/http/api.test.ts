import { api } from '@ctws/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  accountIsShown,
  ApiError,
  call,
  callForFile,
  create,
  everyPage,
  forThisAccount,
  OutdatedPageError,
  outlives,
  problemText,
  UNREACHABLE,
} from './api'
import { OFFLINE_WHY } from './online'

afterEach(() => {
  vi.unstubAllGlobals()
})

const ME = {
  id: '0190a7c2-6f00-7000-8000-000000000001',
  email: 'p@example.com',
  timezone: 'UTC',
  workspaceId: '0190a7c2-6f00-7000-8000-000000000002',
  role: 'member',
  name: null,
  givenName: null,
  middleName: null,
  familyName: null,
  username: null,
  avatarId: null,
  photos: false,
  linkCards: false,
  outsidePictures: false,
  theme: null,
  wrapUpAt: '18:00',
  now: '2026-10-01T00:00:00.000Z',
  clockPinned: false,
  migrationReport: null,
  passwordChangedAt: null,
  singleKeyShortcuts: true,
  vimKeys: false,
  outlineShown: true,
  readableLines: false,
  sourceView: false,
  teams: [],
  teamsOffered: false,
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const RESOURCE = {
  id: '0190a7c2-6f00-7000-8000-000000000003',
  owner: { type: 'project', id: '0190a7c2-6f00-7000-8000-000000000004' },
  url: 'https://example.com/repo',
  name: 'Repository',
  rank: 'a0',
  pinnedRank: null,
  preview: null,
  previewState: 'none',
  createdAt: '2026-10-01T00:00:00.000Z',
}

describe('create', () => {
  const body = {
    owner: RESOURCE.owner as { type: 'project'; id: never },
    url: RESOURCE.url,
    name: null,
  }

  it('says a 201 is one made now', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(RESOURCE, 201)))
    const made = await create(api.resources.create, { body })
    expect(made.existing).toBe(false)
    expect(made.data.name).toBe('Repository')
  })

  it('says a 200 is the one already there', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(RESOURCE, 200)))
    expect((await create(api.resources.create, { body })).existing).toBe(true)
  })
})

describe('callForFile', () => {
  const ask = (signal = new AbortController().signal) =>
    callForFile(api.outside.picture, { query: { url: 'https://example.com/a b.png' } }, signal)

  it('sends the header no <img> can, and gives the bytes as they came', async () => {
    const bytes = new Uint8Array([0xff, 0x00, 0xfe])
    const fetchMock = vi.fn().mockResolvedValue(new Response(bytes))
    vi.stubGlobal('fetch', fetchMock)
    const { signal } = new AbortController()
    const file = await ask(signal)
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/outside-picture?url=https%3A%2F%2Fexample.com%2Fa%20b.png')
    expect(new Headers(init.headers).get('x-ctws-client')).toBe('web')
    expect(init.signal).toBe(signal)
  })

  it('throws a refusal, and takes none for a file', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ title: 'Picture not found' }, 404)))
    await expect(ask()).rejects.toMatchObject({ status: 404, message: 'Picture not found' })
  })
})

describe('call', () => {
  it('calls the API on its own origin, at the path the table gives', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(ME))
    vi.stubGlobal('fetch', fetchMock)

    await call(api.auth.me)

    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/auth/me')
    expect((fetchMock.mock.calls[0]![1] as RequestInit).method).toBe('GET')
  })

  it('fills path params and leaves undefined query values out', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ undo: null }))
    vi.stubGlobal('fetch', fetchMock)

    await call(api.projects.remove, { params: { id: ME.workspaceId as never } })

    expect(fetchMock.mock.calls[0]![0]).toBe(`/api/v1/projects/${ME.workspaceId}`)
    expect((fetchMock.mock.calls[0]![1] as RequestInit).method).toBe('DELETE')
  })

  it('sends the CSRF header on every request', async () => {
    // A fresh Response per call: a body can only be read once.
    const fetchMock = vi.fn().mockImplementation(async () => json(ME))
    vi.stubGlobal('fetch', fetchMock)

    await call(api.auth.login, { body: { email: 'p@example.com', password: 'x' } })
    await call(api.auth.me)

    for (const c of fetchMock.mock.calls) {
      const init = c[1] as RequestInit
      expect(new Headers(init.headers).get('x-ctws-client')).toBe('web')
    }
  })

  it('parses the answer with the endpoint schema, refusing one that does not match', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ ...ME, role: 'owner' })))
    await expect(call(api.auth.me)).rejects.toThrow()
  })

  it('reads an answer that has gained fields, as a page left open meets a newer server', async () => {
    const project = {
      id: ME.workspaceId,
      workspaceId: ME.workspaceId,
      name: 'P',
      color: 'amber',
      initials: 'P',
      isInbox: false,
      rank: 'a0',
      archivedAt: null,
      createdAt: '2026-10-01T00:00:00.000Z',
      columns: {},
      stages: [],
      latestLine: null,
      purpose: null,
      endDate: null,
    }
    const page = { limit: 200, nextCursor: null }
    const newer = { projects: [{ ...project, pinned: true }], page: { ...page, total: 1 }, more: 1 }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(newer)))
    expect(await call(api.projects.list)).toEqual({ projects: [project], page })
  })

  it('says the page is out of date, not that the request failed, when a success no longer fits', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ ...ME, role: 'owner' }, 201)))
    const failure = await call(api.auth.me).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(OutdatedPageError)
    expect((failure as Error).message).toMatch(/reload/i)
  })

  it('keeps the status when an error body is not JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>Bad Gateway</html>', { status: 502 })),
    )
    const failure = await call(api.auth.me).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(ApiError)
    expect(failure).toMatchObject({ status: 502, message: UNREACHABLE })
  })

  it('says in words that the server cannot be reached, not the browser’s “Failed to fetch”', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const failure = await call(api.auth.me).catch((e: unknown) => e)
    expect(problemText(failure)).toBe(UNREACHABLE)
    vi.stubGlobal('navigator', { onLine: false })
    expect(problemText(failure)).toBe(OFFLINE_WHY)
  })

  it('says so for an answer cut off as it is read, and of no other fault', async () => {
    const cut = { status: 200, text: () => Promise.reject(new TypeError('network error')) }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(cut))
    expect(problemText(await call(api.auth.me).catch((e: unknown) => e))).toBe(UNREACHABLE)
    expect(problemText(new TypeError('x is undefined'))).toBe('x is undefined')
    const stopped = new DOMException('Stopped', 'AbortError')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(stopped))
    await expect(call(api.auth.me)).rejects.toBe(stopped)
  })

  it('says whose every write is, once the page shows an account', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => json(ME))
    vi.stubGlobal('fetch', fetchMock)
    const said = async (send: () => Promise<unknown>) => {
      await send().catch(() => {})
      const init = fetchMock.mock.lastCall![1] as RequestInit
      return new Headers(init.headers).get('x-ctws-account')
    }
    const save = () => call(api.auth.updateMe, { body: { vimKeys: true } })
    const body = { email: 'p@example.com', password: 'x' }
    expect(await said(save)).toBeNull()
    accountIsShown('a')
    expect(await said(save)).toBe('a')
    expect(await said(() => call(api.auth.updateMe, { body: {} }, { account: 'b' }))).toBe('b')
    expect(await said(() => call(api.auth.me))).toBeNull()
    // A read that nobody asked for is for this account alone.
    const signal = forThisAccount(new AbortController().signal)
    expect(await said(() => call(api.noteFolders.list, {}, { signal }))).toBe('a')
    expect(await said(() => call(api.auth.login, { body }))).toBeNull()
    expect(
      await said(() => call(api.auth.register, { body: { ...body, timezone: 'UTC' } })),
    ).toBeNull()
    expect(await said(() => call(api.auth.logout))).toBeNull()
    const link = { token: 'x' }
    expect(await said(() => call(api.auth.resetLook, { body: link }))).toBeNull()
    expect(await said(() => call(api.auth.reset, { body: { ...link, password: 'x' } }))).toBeNull()
    expect(await said(() => call(api.invitations.look, { body: link }))).toBeNull()
    accountIsShown(null)
    expect(await said(save)).toBeNull()
  })

  it('says the server’s own words for a 503 it answers itself', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ title: 'Unavailable', detail: 'No storage.' }, 503)),
    )
    expect(problemText(await call(api.auth.me).catch((e: unknown) => e))).toBe('No storage.')
  })

  it('throws with the problem title when the response is a problem document', async () => {
    const body = { type: 'about:blank', title: 'Registration is closed', status: 403 }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(body, 403)))

    await expect(
      call(api.auth.register, {
        body: { email: 'p@example.com', password: 'correct horse battery', timezone: 'UTC' },
      }),
    ).rejects.toThrow('Registration is closed')
  })

  it('aborts the request when its signal does', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) =>
            init.signal!.addEventListener('abort', () => reject(init.signal!.reason)),
          ),
      ),
    )
    const abort = new AbortController()
    const pending = call(api.auth.me, {}, { signal: abort.signal })
    abort.abort()
    await expect(pending).rejects.toBe(abort.signal.reason)
  })

  it('returns undefined for a 204 instead of failing to parse JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    await expect(call(api.auth.logout)).resolves.toBeUndefined()
  })
})

describe('a request that outlives its page', () => {
  /** `kib` of body, the wrapping apart; two bytes a letter, as the wire counts them. */
  const text = (kib: number) => ({ body: 'é'.repeat(kib * 512) })
  const params = { id: ME.workspaceId as never }

  it('is asked for only while all of them fit what a browser allows', async () => {
    const answers: ((res: Response) => void)[] = []
    const fetchMock = vi.fn(
      (_url: string, _init: RequestInit) => new Promise<Response>((r) => answers.push(r)),
    )
    vi.stubGlobal('fetch', fetchMock)
    const send = (kib: number) =>
      call(api.notes.update, { params, body: text(kib) }, { keepalive: true }).catch(() => {})

    expect([outlives([text(59)]), outlives([text(60)])]).toEqual([true, false])
    const first = send(40)
    expect([outlives([text(19)]), outlives([text(20)])]).toEqual([true, false])
    const second = send(40)
    expect(fetchMock.mock.calls.map(([, init]) => init.keepalive)).toEqual([true, undefined])

    for (const answer of answers) answer(json({ title: 'Down' }, 503))
    await Promise.all([first, second])
    expect(outlives([text(59)])).toBe(true)
  })
})

describe('everyPage', () => {
  it('reads from the first page until one says there is no next', async () => {
    const page = (nextCursor: string | null) => ({ page: { limit: 2, nextCursor } })
    const read = vi
      .fn<(cursor: string | undefined) => Promise<ReturnType<typeof page> & { rows: number[] }>>()
      .mockResolvedValueOnce({ ...page('2'), rows: [1, 2] })
      .mockResolvedValueOnce({ ...page('4'), rows: [3, 4] })
      .mockResolvedValueOnce({ ...page(null), rows: [5] })
    const pages = await everyPage(read)
    expect(pages.flatMap((p) => p.rows)).toEqual([1, 2, 3, 4, 5])
    expect(read.mock.calls).toEqual([[undefined], ['2'], ['4']])
  })

  it('asks for no further page once its signal aborts', async () => {
    const abort = new AbortController()
    const read = vi.fn(async (cursor: string | undefined) => {
      abort.abort()
      return { page: { limit: 1, nextCursor: cursor ? null : '2' } }
    })
    await expect(everyPage(read, abort.signal)).rejects.toBe(abort.signal.reason)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('asks once when the first page is the whole list', async () => {
    const read = vi.fn().mockResolvedValue({ page: { limit: 200, nextCursor: null }, rows: [] })
    expect(await everyPage(read)).toHaveLength(1)
    expect(read).toHaveBeenCalledTimes(1)
  })
})
