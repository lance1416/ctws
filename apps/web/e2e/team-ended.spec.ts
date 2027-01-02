import { randomUUID } from 'node:crypto'
import { WORKSPACE_HEADER } from '@ctws/contracts'
import {
  type APIRequestContext,
  type BrowserContextOptions,
  expect,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test'
import {
  asksBeforeGoing,
  comeBack,
  freshEmail,
  gate,
  headMore,
  makeTeam,
  navLink,
  openNewTask,
  openRow,
  PASSWORD,
  pressSignOut,
  registerFreshUser,
  sidewaysScroll,
  test,
  WEB,
} from './helpers'
import { PHONE } from './targets'

const NAME = 'Marsh Lane'
const OUT = `You are not in ${NAME} any more.`
const NEVER = 'You are not in this team.'

const foot = (page: Page) => page.locator('[data-toast]')
const line = (page: Page) => page.locator('[data-out-of-team]')
const UNSAVED = `You are not in ${NAME} any more. This text is not saved.`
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

// Out of the team while a person writes.

const NOON = new Date('2027-01-12T12:00:00Z')
const note = (page: Page) => page.getByRole('textbox', { name: 'Note', exact: true })

/** A note of the team, made by the member and open in their editor. */
async function openNote(member: Page, team: string) {
  const res = await member.request.post('/api/v1/notes', {
    headers: { ...WEB, [WORKSPACE_HEADER]: team },
    data: { title: 'The keeper', body: 'The sea took the city.' },
  })
  expect(res.status(), await res.text()).toBe(201)
  await member.goto(`/t/${team}/notes/${((await res.json()) as { id: string }).id}`)
  await expect(note(member)).toContainText('The sea took the city.')
  await member.waitForLoadState('networkidle')
}

/** What the page asks its team for from now on, by method and address. */
function asked(page: Page, team: string): string[] {
  const all: string[] = []
  page.on('request', (r) => {
    if (r.headers()[WORKSPACE_HEADER] === team) all.push(`${r.method()} ${r.url()}`)
  })
  return all
}

/** `where` the button is, when what covers the page has it once more. */
async function copied(page: Page, where: Page | Locator = page): Promise<string> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await where.getByRole('button', { name: 'Copy the text' }).click()
  await expect(foot(page)).toHaveText('Text copied')
  return page.evaluate(() => navigator.clipboard.readText())
}

for (const how of ['removed', 'deleted'] as const)
  test(`a note that is being written stays on the page (${how})`, async ({
    page,
    newContext,
    baseURL,
  }) => {
    const member = await secondPage(newContext, baseURL)
    const { team, remove, deleteTeam } = await teamOfTwo(page, member)
    await member.clock.install({ time: NOON })
    await openNote(member, team)
    await (how === 'removed' ? remove() : deleteTeam())
    await note(member).click()
    await member.keyboard.press('ControlOrMeta+End')
    await member.keyboard.type(' Nobody heard the bell.')
    await member.clock.runFor(1000)
    await expect(line(member)).toContainText(UNSAVED)
    await expect(member.getByText('Not saved', { exact: true })).toBeVisible()

    const all = asked(member, team)
    await member.keyboard.type(' It rang all night.')
    await member.clock.runFor(60_000)
    await comeBack(member)
    await member.evaluate(() => {
      window.dispatchEvent(new Event('offline'))
      window.dispatchEvent(new Event('online'))
    })
    await member.clock.runFor(20_000)
    const whole = 'The sea took the city. Nobody heard the bell. It rang all night.'
    await expect(note(member)).toContainText(whole)
    expect(all).toEqual([])
    expect(await copied(member)).toBe(`The keeper\n\n${whole}`)
    await expect(line(member)).toBeVisible()
    await expect(member.getByRole('button', { name: `Workspace: ${NAME}` })).toBeVisible()

    // Nothing in the app takes the text away, and the browser asks.
    await navLink(member, 'Tasks').click()
    await expect(member.getByRole('button', { name: 'Go to your private workspace' })).toBeFocused()
    await expect(note(member)).toContainText(whole)
    await asksBeforeGoing(member)
    await expect(note(member)).toContainText(whole)

    member.on('dialog', () => expect(false, 'the browser asked').toBe(true))
    await member.getByRole('button', { name: 'Go to your private workspace' }).click()
    await expect(foot(member)).toHaveText(OUT)
    expect(pathOf(member)).toBe('/')
  })

for (const at of ['desk', 'phone'] as const)
  test(`a new task with a title stays, the line inside it (${at})`, async ({
    page,
    newContext,
    baseURL,
  }) => {
    const member = await secondPage(newContext, baseURL)
    const { team, remove } = await teamOfTwo(page, member)
    const res = await member.request.post('/api/v1/projects', {
      headers: { ...WEB, [WORKSPACE_HEADER]: team },
      data: { name: 'The drowned city' },
    })
    expect(res.status(), await res.text()).toBe(201)
    const { id } = (await res.json()) as { id: string }
    await member.goto(`/t/${team}/projects/${id}`)
    await openNewTask(member)
    const form = member.getByRole('dialog', { name: 'New task' })
    await form.getByRole('textbox', { name: 'Title' }).fill('Record the lighthouse bell')
    if (at === 'phone') await member.setViewportSize(PHONE)
    await remove()
    if (at === 'desk') await form.getByRole('button', { name: 'Create' }).click()
    else await comeBack(member)
    await expect(form.locator('[data-out-of-team]')).toContainText(UNSAVED)
    await expect(form.locator('[data-out-of-team]')).toBeInViewport({ ratio: 1 })
    await expect(form.getByRole('button', { name: 'Create' })).toBeDisabled()

    const all = asked(member, team)
    await form.getByRole('textbox', { name: 'Title' }).press('ControlOrMeta+Enter')
    await member.keyboard.press('Escape')
    await member.mouse.click(4, 400)
    await expect(form.getByRole('textbox', { name: 'Title' })).toHaveValue(
      'Record the lighthouse bell',
    )
    expect(all).toEqual([])
    expect(await copied(member, form)).toBe('Record the lighthouse bell')
    await form.getByRole('button', { name: 'Go to your private workspace' }).click()
    await expect(foot(member)).toHaveText(OUT)
    expect(pathOf(member)).toBe('/')
  })

test('a form that nobody has written in does not keep the page', async ({
  page,
  newContext,
  baseURL,
}) => {
  const member = await secondPage(newContext, baseURL)
  const { team, remove } = await teamOfTwo(page, member)
  await openNote(member, team)
  await remove()
  await comeBack(member)
  await expect(foot(member)).toHaveText(OUT)
  expect(pathOf(member)).toBe('/')
})

test('words typed to find something do not keep the page', async ({
  page,
  newContext,
  baseURL,
}) => {
  const member = await secondPage(newContext, baseURL)
  const { team, remove } = await teamOfTwo(page, member)
  const res = await member.request.post('/api/v1/projects', {
    headers: { ...WEB, [WORKSPACE_HEADER]: team },
    data: { name: 'The drowned city' },
  })
  expect(res.status(), await res.text()).toBe(201)
  await member.goto(`/t/${team}/projects`)
  await member.getByRole('searchbox').first().fill('drowned')
  await remove()
  await comeBack(member)
  await expect(foot(member)).toHaveText(OUT)
})

test('another account that signs in elsewhere does not take the text away', async ({
  page,
  request,
  newContext,
  baseURL,
}) => {
  const member = await secondPage(newContext, baseURL)
  const { team, remove } = await teamOfTwo(page, member)
  const other = await anotherAccount(request)
  await openNote(member, team)
  await remove()
  await note(member).click()
  await member.keyboard.press('ControlOrMeta+End')
  await member.keyboard.type(' Nobody heard the bell.')
  await expect(line(member)).toContainText(UNSAVED)
  const login = await member.request.post('/api/v1/auth/login', {
    headers: WEB,
    data: { email: other, password: PASSWORD },
  })
  expect(login.ok(), await login.text()).toBe(true)
  await comeBack(member)
  await member.waitForLoadState('networkidle')
  await expect(note(member)).toContainText('The sea took the city. Nobody heard the bell.')
})

test('a line captured and not added keeps the page', async ({ page, newContext, baseURL }) => {
  const member = await secondPage(newContext, baseURL)
  const { remove } = await teamOfTwo(page, member)
  await member.keyboard.press('c')
  const box = member.getByRole('textbox', { name: 'Capture' })
  await box.fill('Ring the bell twice')
  await remove()
  await box.press('Enter')
  const capture = member.getByRole('dialog', { name: 'Capture' })
  await expect(capture).toContainText(UNSAVED)
  await expect(box).toHaveText('Ring the bell twice')
  expect(await copied(member, capture)).toBe('Ring the bell twice')
})

test('a title written in place stays, with its words', async ({ page, newContext, baseURL }) => {
  const member = await secondPage(newContext, baseURL)
  const { team, remove } = await teamOfTwo(page, member)
  const headers = { ...WEB, [WORKSPACE_HEADER]: team }
  const post = async (path: string, data: object) => {
    const res = await member.request.post(`/api/v1/${path}`, { headers, data })
    expect(res.status(), await res.text()).toBe(201)
    return ((await res.json()) as { id: string }).id
  }
  const projectId = await post('projects', { name: 'The drowned city' })
  await post('tasks', { title: 'Find the lamp', projectId })
  await member.goto(`/t/${team}/projects/${projectId}`)
  await openRow(member, 'Find the lamp')
  const pane = member.getByRole('dialog', { name: 'Task details' })
  await pane.getByRole('textbox', { name: 'Title' }).fill('Find the lamp room')
  await remove()
  await comeBack(member)
  await expect(line(member)).toContainText(UNSAVED)
  await pane.getByRole('textbox', { name: 'Title' }).press('Enter')
  await expect(line(member)).toContainText(UNSAVED)
  await expect(pane).toContainText('Not saved: Find the lamp room')
  // Esc would close the panel, and the words with it.
  await pane.press('Escape')
  await expect(pane).toContainText('Not saved: Find the lamp room')
  expect(await copied(member)).toBe('Find the lamp room')

  // Signing out asks about the words, and the next person has a page that is not closed.
  await pressSignOut(member)
  await member.getByRole('button', { name: 'Sign out anyway' }).click()
  await expect(member).toHaveURL(/\/login$/)
  await expect(member.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('a colour that was refused is no text, and does not keep the page', async ({
  page,
  newContext,
  baseURL,
}) => {
  const member = await secondPage(newContext, baseURL)
  const { team, remove } = await teamOfTwo(page, member)
  const res = await member.request.post('/api/v1/projects', {
    headers: { ...WEB, [WORKSPACE_HEADER]: team },
    data: { name: 'The drowned city' },
  })
  const { id } = (await res.json()) as { id: string }
  await member.goto(`/t/${team}/projects/${id}`)
  member.on('dialog', () => expect(false, 'the browser asked').toBe(true))
  await member.getByRole('button', { name: /^Change the .* of The drowned city$/ }).click()
  await member.getByRole('radio', { name: 'Pink' }).check({ force: true })
  await remove()
  await member.getByRole('button', { name: 'Set', exact: true }).click()
  await expect(foot(member)).toHaveText(OUT)
})

/** A project of the team with a task in it, open. */
async function openProject(member: Page, team: string) {
  const headers = { ...WEB, [WORKSPACE_HEADER]: team }
  const post = async (path: string, data: object) => {
    const res = await member.request.post(`/api/v1/${path}`, { headers, data })
    expect(res.status(), await res.text()).toBe(201)
    return ((await res.json()) as { id: string }).id
  }
  const projectId = await post('projects', { name: 'The drowned city' })
  await post('tasks', { title: 'Find the lamp', projectId })
  await member.goto(`/t/${team}/projects/${projectId}`)
  await expect(member.getByText('Find the lamp').first()).toBeVisible()
  await member.waitForLoadState('networkidle')
}

test('a title that is refused after its panel closed keeps the page', async ({
  page,
  newContext,
  baseURL,
}) => {
  const member = await secondPage(newContext, baseURL)
  const { team, remove } = await teamOfTwo(page, member)
  await openProject(member, team)
  await openRow(member, 'Find the lamp')
  const pane = member.getByRole('dialog', { name: 'Task details' })
  const answer = gate()
  await member.route('**/api/v1/tasks/*', async (route) => {
    if (route.request().method() === 'PATCH') await answer.wait
    await route.fallback()
  })
  await pane.getByRole('textbox', { name: 'Title' }).fill('Find the lamp room')
  await pane.getByRole('textbox', { name: 'Title' }).press('Enter')
  await pane.press('Escape')
  await expect(pane).toHaveCount(0)
  await remove()
  answer.open()
  await expect(line(member)).toContainText(UNSAVED)
  expect(await copied(member)).toBe('Find the lamp room')
  await asksBeforeGoing(member)
  await expect(line(member)).toBeVisible()
})

test('a web link that is refused keeps the page', async ({ page, newContext, baseURL }) => {
  const member = await secondPage(newContext, baseURL)
  const { team, remove } = await teamOfTwo(page, member)
  await openProject(member, team)
  await member.getByRole('button', { name: 'Add a web link' }).click()
  const form = member.getByRole('form', { name: 'Add a web link' })
  await form.getByRole('textbox', { name: 'Address' }).fill('example.com/bell')
  await form.getByRole('textbox', { name: 'Name' }).fill('The bell')
  await remove()
  await form.getByRole('button', { name: 'Add' }).click()
  await expect(line(member)).toContainText(UNSAVED)
  await expect(form.getByRole('textbox', { name: 'Name' })).toHaveValue('The bell')
  expect(await copied(member)).toBe('example.com/bell\n\nThe bell')
})

test('the reason of a reminder that is refused keeps the page', async ({
  page,
  newContext,
  baseURL,
}) => {
  const member = await secondPage(newContext, baseURL)
  const { team, remove } = await teamOfTwo(page, member)
  await openProject(member, team)
  await openRow(member, 'Find the lamp')
  await expect(member.getByRole('dialog', { name: 'Task details' })).toBeVisible()
  await member.locator('body').click({ position: { x: 1, y: 1 } })
  await member.keyboard.press('r')
  const dialog = member.getByRole('dialog', { name: 'Remind me about Find the lamp' })
  await dialog.getByRole('button', { name: 'Tomorrow' }).click()
  await dialog.getByLabel('Reason (optional)').fill('Ask Lena first')
  await remove()
  await dialog.getByRole('button', { name: 'Remind me' }).click()
  await expect(line(member)).toContainText(UNSAVED)
  expect(await copied(member)).toBe('Ask Lena first')
})

test('a note’s title that is saved while the caret stays in it does not keep the page', async ({
  page,
  newContext,
  baseURL,
}) => {
  const member = await secondPage(newContext, baseURL)
  const { team, remove } = await teamOfTwo(page, member)
  await openNote(member, team)
  const saved = member.waitForResponse((r) => r.request().method() === 'PATCH')
  const title = member.getByRole('textbox', { name: 'Title' })
  await title.fill('The keeper’s log')
  expect((await saved).ok()).toBe(true)
  await member.waitForLoadState('networkidle')
  await expect(title).toBeFocused()
  await remove()
  await comeBack(member)
  await expect(foot(member)).toHaveText(OUT)
  expect(pathOf(member)).toBe('/')
})

test('a stage’s name that is refused keeps the page', async ({ page, newContext, baseURL }) => {
  const member = await secondPage(newContext, baseURL)
  const { team, remove } = await teamOfTwo(page, member)
  await openProject(member, team)
  await headMore(member, 'Edit stages')
  const sheet = member.getByRole('dialog', { name: 'Stages in The drowned city' })
  const box = sheet.getByRole('textbox', { name: 'New stage' })
  await sheet.getByRole('button', { name: 'Add a stage' }).click()
  await box.fill('Under water')
  await remove()
  await box.press('Enter')
  await expect(line(member)).toContainText(UNSAVED)
  expect(await copied(member)).toBe('Under water')
})

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true })

  test('the line stands over the team’s bar', async ({ page, newContext, baseURL }) => {
    const member = await (
      await newContext({ baseURL: baseURL!, viewport: PHONE, hasTouch: true })
    ).newPage()
    const { team, remove } = await teamOfTwo(page, member)
    await openNote(member, team)
    await remove()
    await note(member).click()
    await member.keyboard.press('ControlOrMeta+End')
    await member.keyboard.type(' Nobody heard the bell.')
    await expect(line(member)).toContainText(UNSAVED)
    const [top, bar] = [
      (await line(member).boundingBox())!,
      (await member.locator('[data-space-bar]').boundingBox())!,
    ]
    expect(top.y).toBe(0)
    expect(bar.y).toBe(top.height)
    for (const name of ['Copy the text', 'Go to your private workspace'])
      expect(
        (await member.getByRole('button', { name }).boundingBox())!.height,
      ).toBeGreaterThanOrEqual(44)
    expect(await sidewaysScroll(member)).toEqual({ doc: 0, body: 0 })
  })
})
