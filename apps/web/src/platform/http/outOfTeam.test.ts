import { api, TEAM_REFUSALS, type WorkspaceId } from '@ctws/contracts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const T = '0190a7c2-6f00-7000-8000-00000000000a' as WorkspaceId
const B = '0190a7c2-6f00-7000-8000-00000000000b' as WorkspaceId
const ME = 'user-1'
const OTHER = 'user-2'
const TEAM = { id: T, name: '死亡无效', color: 'teal', role: 'member' } as never

const replace = vi.fn()
let held: Map<string, string>

/** The code of a page just loaded at `pathname`, in the same tab as those before it. */
async function pageAt(pathname: string) {
  vi.resetModules()
  const sessionStorage = {
    getItem: (k: string) => held.get(k) ?? null,
    setItem: (k: string, v: string) => void held.set(k, v),
    removeItem: (k: string) => void held.delete(k),
  }
  vi.stubGlobal('window', { location: { pathname, replace }, sessionStorage })
  return { ...(await import('./outOfTeam')), ...(await import('./api')) }
}

beforeEach(() => {
  held = new Map()
  replace.mockClear()
  const refusal = { type: TEAM_REFUSALS.notAMember, title: 'You are not in this team.' }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(refusal), { status: 403 })),
  )
})
afterEach(() => vi.unstubAllGlobals())

it('loads the private workspace once, whatever number of reads is refused', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  page.teamPageIs({ id: ME, teams: [TEAM] })
  await Promise.allSettled(Array.from({ length: 5 }, () => page.call(api.projects.list)))
  expect(replace.mock.calls).toEqual([['/']])
  expect((await pageAt('/')).leftTeam(ME)).toEqual({ id: T, name: '死亡无效' })
})

it('leaves it to a listener, which is told once', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  const listener = vi.fn()
  page.onOutOfTeam(listener)
  await Promise.allSettled([page.call(api.projects.list), page.call(api.projects.list)])
  expect(listener).toHaveBeenCalledTimes(1)
  expect(replace).not.toHaveBeenCalled()
})

it('does not tell a listener that was taken off', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  const listener = vi.fn()
  page.onOutOfTeam(listener)()
  await page.call(api.projects.list).catch(() => {})
  expect(listener).not.toHaveBeenCalled()
  expect(replace).toHaveBeenCalledTimes(1)
})

it('keeps the name that the page had, when the account is read again without the team', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  page.teamPageIs({ id: ME, teams: [TEAM] })
  expect(replace).not.toHaveBeenCalled()
  page.teamPageIs({ id: ME, teams: [] })
  expect(replace.mock.calls).toEqual([['/']])
  expect(page.leftTeam(ME)?.name).toBe('死亡无效')
})

it('has no name for a team that the person was never in', async () => {
  const page = await pageAt(`/t/${T}/settings`)
  page.teamPageIs({ id: ME, teams: [] })
  expect(replace.mock.calls).toEqual([['/']])
  expect(page.leftTeam(ME)).toEqual({ id: T, name: null })
})

it('does not give the name to another account that signs in under the page', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  page.teamPageIs({ id: ME, teams: [TEAM] })
  page.teamPageIs({ id: OTHER, teams: [] })
  expect(page.leftTeam(OTHER)?.name).toBeNull()
  expect(page.leftTeam(ME)).toBeNull()
})

it('has no name for who signed in just now, until their teams are read', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  page.teamPageIs({ id: ME, teams: [TEAM] })
  page.teamPageIs({ id: OTHER })
  expect(replace).not.toHaveBeenCalled()
  await page.call(api.projects.list).catch(() => {})
  expect(page.leftTeam(OTHER)).toEqual({ id: T, name: null })
  expect(page.leftTeam(ME)).toBeNull()
})

it('is kept for its account until it is closed', async () => {
  const page = await pageAt('/settings')
  page.teamPageIs({ id: ME, teams: [TEAM] })
  page.leaveTeamPage({ id: T, name: '死亡无效' })
  const next = await pageAt('/')
  next.teamPageIs({ id: ME, teams: [] })
  expect(next.leftTeam(OTHER)).toBeNull()
  expect(next.leftTeam(ME)?.name).toBe('死亡无效')
  next.forgetLeftTeam(ME)
  expect(next.leftTeam(ME)).toBeNull()
  expect(replace).toHaveBeenCalledTimes(1)
})

it('keeps the name when an old address of the team is opened after it', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  page.teamPageIs({ id: ME, teams: [TEAM] })
  await page.call(api.projects.list).catch(() => {})
  const back = await pageAt(`/t/${T}/tasks`)
  back.teamPageIs({ id: ME, teams: [] })
  expect(back.leftTeam(ME)).toEqual({ id: T, name: '死亡无效' })
  const other = await pageAt(`/t/${B}/tasks`)
  other.teamPageIs({ id: ME, teams: [] })
  expect(other.leftTeam(ME)).toEqual({ id: B, name: null })
})

it.each([
  ['the private settings', '/settings/teams'],
  ['the settings of another team', `/t/${T}/settings/teams`],
])('is about the team that was left, from %s', async (_, pathname) => {
  const page = await pageAt(pathname)
  page.teamPageIs({ id: ME, teams: [TEAM] })
  page.leaveTeamPage({ id: B, name: 'Marsh Lane' })
  expect(page.leftTeam(ME)).toEqual({ id: B, name: 'Marsh Lane' })
})

it('still loads the private workspace where the browser keeps nothing', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  vi.stubGlobal('window', {
    location: { replace },
    get sessionStorage() {
      throw new Error('refused')
    },
  })
  page.teamPageIs({ id: ME, teams: [] })
  expect(replace.mock.calls).toEqual([['/']])
  expect(page.leftTeam(ME)).toBeNull()
})
