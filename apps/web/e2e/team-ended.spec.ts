import { randomUUID } from 'node:crypto'
import { WORKSPACE_HEADER } from '@ctws/contracts'
import {
  type APIRequestContext,
  type BrowserContextOptions,
  expect,
  type Page,
  type Route,
} from '@playwright/test'
import {
  comeBack,
  freshEmail,
  gate,
  makeTeam,
  navLink,
  PASSWORD,
  pressSignOut,
  registerFreshUser,
  test,
  WEB,
} from './helpers'

const NAME = 'Marsh Lane'
const OUT = `You are not in ${NAME} any more.`
const NEVER = 'You are not in this team.'

const foot = (page: Page) => page.locator('[data-toast]')
const pathOf = (page: Page) => new URL(page.url()).pathname

async function signIn(page: Page, email: string) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

/** Made outside both pages, which stay signed in as they are. */
async function anotherAccount(request: APIRequestContext): Promise<string> {
  const email = freshEmail()
  const made = await request.post('/api/v1/auth/register', {
    headers: WEB,
    data: { email, password: PASSWORD, timezone: 'UTC' },
  })
  expect(made.status()).toBe(201)
  return email
}

async function named(page: Page, givenName: string, familyName: string): Promise<string> {
  const res = await page.request.patch('/api/v1/auth/me', {
    headers: WEB,
    data: { givenName, familyName },
  })
  expect(res.ok(), await res.text()).toBe(true)
  return ((await res.json()) as { id: string }).id
}

/** A team of `owner`'s with the account of `member` in it, which opened the team's tasks. */
async function teamOfTwo(owner: Page, member: Page) {
  await registerFreshUser(owner, '/')
  await named(owner, 'Robin', 'Hale')
  const team = await makeTeam(owner, NAME)
  const asOwner = { ...WEB, [WORKSPACE_HEADER]: team }
  const invited = await owner.request.post('/api/v1/teams/this/invitations', { headers: asOwner })
  expect(invited.status(), await invited.text()).toBe(201)
  const { token } = (await invited.json()) as { token: string }

  const email = await registerFreshUser(member, '/')
  const memberId = await named(member, 'Owen', 'Park')
  const joined = await member.request.post('/api/v1/invitations/join', {
    headers: WEB,
    data: { token },
  })
  expect(joined.ok(), await joined.text()).toBe(true)
  await member.goto(`/t/${team}/tasks`)
  await expect(member.getByRole('heading', { level: 1, name: 'Tasks' })).toBeVisible()
  await member.waitForLoadState('networkidle')
  return {
    team,
    email,
    remove: async () => {
      const res = await owner.request.delete(`/api/v1/teams/this/members/${memberId}`, {
        headers: asOwner,
      })
      expect(res.ok(), await res.text()).toBe(true)
    },
    deleteTeam: async () => {
      const res = await owner.request.post('/api/v1/teams/this/remove', {
        headers: asOwner,
        data: { name: NAME },
      })
      expect(res.ok(), await res.text()).toBe(true)
    },
  }
}

type NewContext = (options?: BrowserContextOptions) => Promise<{ newPage: () => Promise<Page> }>
const secondPage = async (newContext: NewContext, baseURL: string | undefined) =>
  (await newContext({ baseURL: baseURL! })).newPage()

/** How many documents the page loads from now on. */
function loads(page: Page): () => number {
  let count = 0
  page.on('request', (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) count++
  })
  return () => count
}

/** Answers nothing until the page has asked its team for five things, then all of them at once. */
async function fiveAtOnce(page: Page) {
  const held: Route[] = []
  await page.route('**/api/v1/**', async (route) => {
    if (held.length >= 5) return route.fallback()
    // Never answered: who is signed in would end the page as well.
    if (route.request().url().endsWith('/auth/me')) return
    if (!route.request().headers()[WORKSPACE_HEADER]) return route.fallback()
    held.push(route)
    if (held.length === 5) await Promise.all(held.map((r) => r.fallback()))
  })
}

test('a removed person gets their private workspace and one line, until they close it', async ({
  page,
  newContext,
  baseURL,
}) => {
  const member = await secondPage(newContext, baseURL)
  const { remove } = await teamOfTwo(page, member)
  await remove()
  await fiveAtOnce(member)
  const loaded = loads(member)
  await navLink(member, 'Workbench').click()
  await expect(foot(member)).toHaveText(OUT)
  expect(pathOf(member)).toBe('/')
  await member.waitForLoadState('networkidle')
  expect(loaded()).toBe(1)
  await expect(foot(member)).toHaveCount(1)

  await navLink(member, 'Tasks').click()
  await expect(member.getByRole('heading', { level: 1, name: 'Tasks' })).toBeVisible()
  await expect(foot(member)).toHaveText(OUT)
  await member.reload()
  await expect(foot(member)).toHaveText(OUT)
  await member.goBack()
  await member.goBack()
  await expect(foot(member)).toHaveText(OUT)
  expect(pathOf(member)).toBe('/')

  await foot(member).getByRole('button', { name: 'Close' }).click()
  await expect(foot(member)).toHaveCount(0)
  await member.reload()
  await member.waitForLoadState('networkidle')
  await expect(foot(member)).toHaveCount(0)
})

test('a deleted team is told in the same words, on coming back to the tab', async ({
  page,
  newContext,
  baseURL,
}) => {
  const member = await secondPage(newContext, baseURL)
  const { team, deleteTeam } = await teamOfTwo(page, member)
  await deleteTeam()
  const loaded = loads(member)
  await comeBack(member)
  await expect(foot(member)).toHaveText(OUT)
  expect(pathOf(member)).toBe('/')
  expect(loaded()).toBe(1)

  // Its address, opened after that, is that of a team which never was.
  await foot(member).getByRole('button', { name: 'Close' }).click()
  for (const id of [team, randomUUID()]) {
    await member.goto(`/t/${id}/tasks`)
    await expect(foot(member)).toHaveText(NEVER)
    expect(pathOf(member)).toBe('/')
  }
})

test('a page that asks its team for nothing is closed too', async ({ page }) => {
  await registerFreshUser(page, '/')
  await page.goto(`/t/${randomUUID()}/settings/profile`)
  await expect(foot(page)).toHaveText(NEVER)
  expect(pathOf(page)).toBe('/')
})

test('the private workspace, opened as a team, is opened as itself and says nothing', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  const me = await page.request.get('/api/v1/auth/me', { headers: WEB })
  const { workspaceId } = (await me.json()) as { workspaceId: string }
  await page.goto(`/t/${workspaceId}/tasks`)
  await expect.poll(() => pathOf(page)).toBe('/')
  await expect(page.getByTestId('current-user')).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(foot(page)).toHaveCount(0)
})

test('the page that is being left does not say it, however long the next one takes', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  const next = gate()
  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      await next.wait
      await route.continue()
    },
  )
  // The page tells what it draws by itself: nothing can be asked of it while the next one is awaited.
  const drawn: string[] = []
  await page.exposeFunction('isDrawn', (what: string) => drawn.push(what))
  await page.addInitScript(() => {
    const tell = (window as unknown as { isDrawn: (what: string) => void }).isDrawn
    const seen = new Set<string>()
    new MutationObserver(() => {
      for (const part of ['[data-testid="current-user"]', '[data-toast]'])
        if (!seen.has(part) && document.querySelector(part)) {
          seen.add(part)
          // What belongs to the same answer is drawn by then.
          setTimeout(() => tell(`${location.pathname.slice(0, 3)} ${part}`), 100)
        }
    }).observe(document, { childList: true, subtree: true })
  })
  await page.goto(`/t/${randomUUID()}/settings/profile`, { waitUntil: 'commit' })
  await expect.poll(() => drawn).toContain('/t/ [data-testid="current-user"]')
  next.open()
  await expect(foot(page)).toHaveText(NEVER)
  expect(pathOf(page)).toBe('/')
  await expect.poll(() => drawn).toContain('/ [data-toast]')
  expect(drawn).not.toContain('/t/ [data-toast]')
})

test('another account that signs in in the same tab does not see it', async ({
  page,
  request,
  newContext,
  baseURL,
}) => {
  const member = await secondPage(newContext, baseURL)
  const { remove, email } = await teamOfTwo(page, member)
  const other = await anotherAccount(request)
  await remove()
  await navLink(member, 'Workbench').click()
  await expect(foot(member)).toHaveText(OUT)

  for (const [who, lines] of [
    [other, 0],
    [email, 1],
  ] as const) {
    await pressSignOut(member)
    await signIn(member, who)
    await expect(member.getByTestId('current-user')).toBeVisible()
    await member.waitForLoadState('networkidle')
    await expect(foot(member)).toHaveCount(lines)
  }
})

test('another account that signs in on a team’s page is not told its name', async ({
  page,
  request,
  newContext,
  baseURL,
}) => {
  const member = await secondPage(newContext, baseURL)
  await teamOfTwo(page, member)
  const other = await anotherAccount(request)
  // The session ends under the page.
  await member.context().clearCookies()
  await navLink(member, 'Projects').click()
  await signIn(member, other)
  await expect(foot(member)).toHaveText(NEVER)
  expect(pathOf(member)).toBe('/')
})
