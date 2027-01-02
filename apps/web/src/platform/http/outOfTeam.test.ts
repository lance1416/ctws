import { api, TEAM_REFUSALS, type WorkspaceId } from '@ctws/contracts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const T = '0190a7c2-6f00-7000-8000-00000000000a' as WorkspaceId
const B = '0190a7c2-6f00-7000-8000-00000000000b' as WorkspaceId
const HOME = '0190a7c2-6f00-7000-8000-00000000000c' as WorkspaceId
const ME = { id: 'user-1', workspaceId: HOME }
const OTHER = { id: 'user-2', workspaceId: '0190a7c2-6f00-7000-8000-00000000000d' as WorkspaceId }
const TEAM = { id: T, name: '死亡无效', color: 'teal', role: 'member' } as never

/** The page is shown: for the first time, or as the browser kept it whole. */
const show = (persisted: boolean) =>
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }))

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
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), { location: { pathname, replace }, sessionStorage }),
  )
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
  page.teamPageIs({ ...ME, teams: [TEAM] })
  await Promise.allSettled(Array.from({ length: 5 }, () => page.call(api.projects.list)))
  expect(replace.mock.calls).toEqual([['/']])
  expect((await pageAt('/')).leftTeam(ME.id)).toEqual({ id: T, name: '死亡无效' })
})

it('leaves it to a listener, which is told once', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  const listener = vi.fn()
  page.onOutOfTeam(listener)
  await Promise.allSettled([page.call(api.projects.list), page.call(api.projects.list)])
  expect(listener.mock.calls).toEqual([[{ id: T, name: null }]])
  expect(replace).not.toHaveBeenCalled()
})

it('asks for nothing more once it is closed', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  page.onOutOfTeam(() => {})
  await page.call(api.projects.list).catch(() => {})
  vi.mocked(fetch).mockClear()
  const refused = { status: 403, type: TEAM_REFUSALS.notAMember }
  await expect(page.call(api.projects.list)).rejects.toMatchObject(refused)
  await expect(page.call(api.projects.create, { body: { name: 'P' } })).rejects.toMatchObject(
    refused,
  )
  // The account too: its answer would draw the page again, as it is for somebody outside the team.
  await expect(page.call(api.auth.me)).rejects.toMatchObject(refused)
  expect(fetch).not.toHaveBeenCalled()
})

it('still says whose page it is, to somebody who is not in the team any more', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  page.onOutOfTeam(() => {})
  page.teamPageIs({ ...ME, teams: [TEAM] })
  page.teamPageIs({ ...ME, teams: [] })
  expect(page.teamOfPage()).toEqual(TEAM)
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
  page.teamPageIs({ ...ME, teams: [TEAM] })
  expect(replace).not.toHaveBeenCalled()
  page.teamPageIs({ ...ME, teams: [] })
  expect(replace.mock.calls).toEqual([['/']])
  expect(page.leftTeam(ME.id)?.name).toBe('死亡无效')
})

it('has no name for a team that the person was never in', async () => {
  const page = await pageAt(`/t/${T}/settings`)
  page.teamPageIs({ ...ME, teams: [] })
  expect(replace.mock.calls).toEqual([['/']])
  expect(page.leftTeam(ME.id)).toEqual({ id: T, name: null })
})

it('does not give the name to another account that signs in under the page', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  page.teamPageIs({ ...ME, teams: [TEAM] })
  page.teamPageIs({ ...OTHER, teams: [] })
  expect(page.leftTeam(OTHER.id)?.name).toBeNull()
  expect(page.leftTeam(ME.id)).toBeNull()
})

it('has no name for who signed in just now, until their teams are read', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  page.teamPageIs({ ...ME, teams: [TEAM] })
  page.teamPageIs(OTHER)
  expect(replace).not.toHaveBeenCalled()
  await page.call(api.projects.list).catch(() => {})
  expect(page.leftTeam(OTHER.id)).toEqual({ id: T, name: null })
  expect(page.leftTeam(ME.id)).toBeNull()
})

it('is kept for its account until it is closed', async () => {
  const page = await pageAt('/settings')
  page.teamPageIs({ ...ME, teams: [TEAM] })
  page.leaveTeamPage({ id: T, name: '死亡无效' })
  const next = await pageAt('/')
  next.teamPageIs({ ...ME, teams: [] })
  expect(next.leftTeam(OTHER.id)).toBeNull()
  expect(next.leftTeam(ME.id)?.name).toBe('死亡无效')
  next.forgetLeftTeam(ME.id)
  expect(next.leftTeam(ME.id)).toBeNull()
  expect(replace).toHaveBeenCalledTimes(1)
})

it('keeps the name when an old address of the team is opened after it', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  page.teamPageIs({ ...ME, teams: [TEAM] })
  await page.call(api.projects.list).catch(() => {})
  const back = await pageAt(`/t/${T}/tasks`)
  back.teamPageIs({ ...ME, teams: [] })
  expect(back.leftTeam(ME.id)).toEqual({ id: T, name: '死亡无效' })
  const other = await pageAt(`/t/${B}/tasks`)
  other.teamPageIs({ ...ME, teams: [] })
  expect(other.leftTeam(ME.id)).toEqual({ id: B, name: null })
})

it.each([
  ['the private settings', '/settings/teams'],
  ['the settings of another team', `/t/${T}/settings/teams`],
])('is about the team that was left, from %s', async (_, pathname) => {
  const page = await pageAt(pathname)
  page.teamPageIs({ ...ME, teams: [TEAM] })
  page.leaveTeamPage({ id: B, name: 'Marsh Lane' })
  expect(page.leftTeam(ME.id)).toEqual({ id: B, name: 'Marsh Lane' })
})

it('still loads the private workspace where the browser keeps nothing', async () => {
  const page = await pageAt(`/t/${T}/tasks`)
  Object.defineProperty(window, 'sessionStorage', {
    get() {
      throw new Error('refused')
    },
  })
  page.teamPageIs({ ...ME, teams: [] })
  expect(replace.mock.calls).toEqual([['/']])
  expect(page.leftTeam(ME.id)).toBeNull()
})

it.each([
  ['', async (page: Awaited<ReturnType<typeof pageAt>>) => page.outOfTeam()],
  [' by "Leave"', async (page: Awaited<ReturnType<typeof pageAt>>) => page.leaveTeamPage(null)],
])('leaves again when the browser kept the closed page whole%s', async (_, close) => {
  const page = await pageAt(`/t/${T}/tasks`)
  page.teamPageIs({ ...ME, teams: [TEAM] })
  show(true)
  expect(replace).not.toHaveBeenCalled()
  await close(page)
  show(false)
  expect(replace).toHaveBeenCalledTimes(1)
  show(true)
  expect(replace.mock.calls).toEqual([['/'], ['/']])
})

it('loads the private workspace without a line, from its address as that of a team', async () => {
  const page = await pageAt(`/t/${HOME}/tasks`)
  page.teamPageIs({ ...ME, teams: [TEAM] })
  expect(replace.mock.calls).toEqual([['/']])
  expect(page.leftTeam(ME.id)).toBeNull()
  // To another account it is a team like any other that they are not in.
  const other = await pageAt(`/t/${HOME}/tasks`)
  other.teamPageIs({ ...OTHER, teams: [] })
  expect(other.leftTeam(OTHER.id)).toEqual({ id: HOME, name: null })
})
