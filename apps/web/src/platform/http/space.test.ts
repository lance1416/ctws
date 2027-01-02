import {
  type api,
  type Endpoint,
  TEAM_REFUSALS,
  WORKSPACE_HEADER,
  type WorkspaceId,
} from '@ctws/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CallOptions } from './api'
import { addressIn, pathIn, spaceOf } from './space'

const T = '0190a7c2-6f00-7000-8000-00000000000a' as WorkspaceId
const OTHER = '0190a7c2-6f00-7000-8000-00000000000b' as WorkspaceId

const location = { pathname: '/', replace: vi.fn() }

/** A page just loaded at `pathname`: which workspace it shows is read once, as its code loads. */
function pageAt(pathname: string) {
  vi.resetModules()
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), { location: Object.assign(location, { pathname }) }),
  )
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the workspace an address is of', () => {
  it.each([
    ['a page', `/t/${T}/tasks`],
    ['its first page', `/t/${T}`],
    ['its first page, with a slash', `/t/${T}/`],
    ['typed in capitals', `/t/${T.toUpperCase()}/tasks`],
  ])('is the team: %s', (_, pathname) => {
    expect(spaceOf(pathname)).toEqual({ team: T, base: `/t/${T}` })
  })

  it.each([
    ['the Workbench', '/'],
    ['a list', '/tasks'],
    ['a thing', `/tasks/${T}`],
    ['no id', '/t/'],
    ['no id and no slash', '/t'],
    ['something else than an id', '/t/marsh-lane/tasks'],
    ['more than an id', `/t/${T}x/tasks`],
    ['a team further on', `/notes/t/${T}`],
  ])('is the private one: %s', (_, pathname) => {
    expect(spaceOf(pathname)).toEqual({ team: null, base: '/' })
  })

  it('is left out of the path that the router knows', () => {
    expect(pathIn(`/t/${T}/tasks`)).toBe('/tasks')
    expect(pathIn(`/t/${T.toUpperCase()}/tasks`)).toBe('/tasks')
    expect(pathIn(`/t/${T}`)).toBe('/')
    expect(pathIn('/tasks')).toBe('/tasks')
  })

  it('is put before a path, and nothing before a private one', () => {
    expect(addressIn(T, '/tasks?view=board')).toBe(`/t/${T}/tasks?view=board`)
    expect(addressIn(null, '/tasks?view=board')).toBe('/tasks?view=board')
  })
})

describe('a page', () => {
  it('keeps its own things in the browser under the name of its workspace', async () => {
    pageAt('/tasks')
    expect((await import('./space')).spaceKey('ctws:trail')).toBe('ctws:trail')
    pageAt(`/t/${T}/tasks`)
    const ofTeam = (await import('./space')).spaceKey('ctws:trail')
    pageAt(`/t/${OTHER}/tasks`)
    const ofOther = (await import('./space')).spaceKey('ctws:trail')
    expect(new Set(['ctws:trail', ofTeam, ofOther]).size).toBe(3)
  })
})

type Pick = (table: typeof api) => Endpoint
/** One that answers for a team too, one for nothing else, and one that does not. */
const OPEN: Pick = (table) => ({ ...table.projects.list, space: 'any' })
const OF_A_TEAM: Pick = (table) => table.teams.members
const CLOSED: Pick = (table) => {
  const { space: _, ...closed }: Endpoint = table.projects.list
  return closed
}
const ANSWER = { items: [], page: { nextCursor: null } }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

/** Makes one call from a page at `pathname`, and gives what was sent and how it ended. */
async function callFrom(
  pathname: string,
  pick: Pick,
  { answer = json(ANSWER), ...options }: CallOptions & { answer?: Response } = {},
) {
  pageAt(pathname)
  const fetched = vi.fn().mockResolvedValue(answer)
  vi.stubGlobal('fetch', fetched)
  const { call } = await import('./api')
  const table = (await import('@ctws/contracts')).api
  const error: unknown = await call(pick(table), {} as never, options).then(
    () => null,
    (e: unknown) => e,
  )
  const init = fetched.mock.calls[0]?.[1] as RequestInit | undefined
  const sent = init ? Object.fromEntries(new Headers(init.headers)) : null
  return { sent, cache: init?.cache, error }
}

describe('a request', () => {
  const headersOf = async (pathname: string, options?: CallOptions) =>
    (await callFrom(pathname, OPEN, options)).sent

  it('names the workspace of a team’s page, a read too, and says nothing on a private one', async () => {
    expect(await headersOf('/')).not.toHaveProperty(WORKSPACE_HEADER)
    expect(await headersOf(`/t/${T}/tasks`)).toHaveProperty(WORKSPACE_HEADER, T)
  })

  it('names another workspace when it is for a thing of that one', async () => {
    expect(await headersOf('/', { workspace: T })).toHaveProperty(WORKSPACE_HEADER, T)
    expect(await headersOf(`/t/${T}/tasks`, { workspace: OTHER })).toHaveProperty(
      WORKSPACE_HEADER,
      OTHER,
    )
  })

  it('names the team to an endpoint that is for nothing else', async () => {
    const members = (pathname: string, options?: CallOptions) =>
      callFrom(pathname, OF_A_TEAM, { answer: json([]), ...options })
    expect(await members(`/t/${T}/settings`)).toMatchObject({
      sent: { [WORKSPACE_HEADER]: T },
      error: null,
    })
    expect((await members('/', { workspace: T })).sent).toHaveProperty(WORKSPACE_HEADER, T)
  })

  it('names none to an endpoint that is for the account, or for nobody yet', async () => {
    for (const name of ['me', 'registration', 'register', 'login', 'logout'] as const) {
      const { sent } = await callFrom(`/t/${T}/tasks`, (table) => table.auth[name])
      expect(sent).not.toBeNull()
      expect(sent).not.toHaveProperty(WORKSPACE_HEADER)
    }
  })

  // Sent without a name, it would be answered from the private workspace.
  it('is not sent from a team’s page to an endpoint that answers for a private one only', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const [pathname, options] of [
      [`/t/${T}/tasks`, {}],
      ['/', { workspace: T }],
    ] as const) {
      const { sent, error } = await callFrom(pathname, CLOSED, options)
      expect(sent).toBeNull()
      expect(error).toMatchObject({ status: 403, type: TEAM_REFUSALS.privateOnly })
      // Who wrote the page is told which request it was.
      expect(logged).toHaveBeenLastCalledWith(expect.stringContaining('GET /projects'))
    }
    expect(logged).toHaveBeenCalledTimes(2)
    expect((await callFrom('/', CLOSED)).sent).not.toBeNull()
    expect(logged).toHaveBeenCalledTimes(2)
  })
})

describe('the browser’s own store of answers', () => {
  // By the address alone, one workspace's answer stands for the other's on the way back.
  it('is not used for what a workspace holds, on a private page too', async () => {
    for (const pathname of ['/', `/t/${T}/tasks`])
      for (const pick of [OPEN, OF_A_TEAM])
        expect((await callFrom(pathname, pick)).cache).toBe('no-store')
  })

  it('is used for what is the same in every workspace', async () => {
    expect((await callFrom(`/t/${T}/tasks`, (table) => table.auth.me)).cache).toBeUndefined()
  })
})

describe('the answer that the person is not in the team', () => {
  const refused = () =>
    json({ type: TEAM_REFUSALS.notAMember, title: 'You are not in this team.' }, 403)

  it('leaves the team’s page for the private Workbench', async () => {
    const { error } = await callFrom(`/t/${T}/tasks`, OPEN, { answer: refused() })
    expect(location.replace.mock.calls).toEqual([['/']])
    expect(error).toMatchObject({ status: 403 })
  })

  it('stays on the page when it was about another workspace, or it is another refusal', async () => {
    await callFrom(`/t/${T}/tasks`, OPEN, { answer: refused(), workspace: OTHER })
    await callFrom('/', OPEN, { answer: refused(), workspace: OTHER })
    await callFrom(`/t/${T}/tasks`, OPEN, { answer: json({ title: 'No.' }, 403) })
    // A private page is where it would go: it must not load itself again and again.
    await callFrom('/', OPEN, { answer: refused() })
    expect(location.replace).not.toHaveBeenCalled()
  })
})

describe('what a query of another workspace is kept under', () => {
  it('is its own on the private page, and the page’s for the page’s workspace', async () => {
    pageAt('/tasks')
    const { keyIn } = await import('./space')
    expect(keyIn(null, ['projects'])).toEqual(['projects'])
    expect(keyIn(T, ['projects'])).toEqual(['projects', 'of', T])
    expect(keyIn(OTHER, ['projects'])).not.toEqual(keyIn(T, ['projects']))
  })

  it('is the page’s on the page of that team', async () => {
    pageAt(`/t/${T}/tasks`)
    const { keyIn } = await import('./space')
    expect(keyIn(T, ['projects'])).toEqual(['projects'])
  })
})
