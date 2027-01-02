import { randomUUID } from 'node:crypto'
import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Page } from '@playwright/test'
import {
  lateLine,
  makeProject,
  makeTask,
  makeTeam,
  openRow,
  registerFreshUser,
  taskMore,
  test,
  WEB,
} from './helpers'

const OURS = 'Order the second desk'
const MINE = 'Ask for a rise'

const row = (page: Page, title: string) =>
  page.getByRole('main').locator('[data-row-title]').filter({ hasText: title })
const pathOf = (page: Page) => new URL(page.url()).pathname

/** Makes a task through the page's own New. */
async function newTask(page: Page, title: string) {
  await page.getByRole('main').getByRole('button', { name: 'New task' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New task' })
  await dialog.getByRole('textbox', { name: 'Title' }).fill(title)
  await dialog.getByRole('button', { name: /^Create/ }).click()
  await expect(dialog).toHaveCount(0)
}

test('an address says which workspace its page shows', async ({ page }) => {
  await registerFreshUser(page)
  const team = await makeTeam(page)
  await makeTask(page, await makeProject(page, 'Work'), MINE)

  await page.goto(`/t/${team}/tasks`)
  await newTask(page, OURS)
  await expect(row(page, OURS)).toBeVisible()
  await page.reload()
  await expect(row(page, OURS)).toBeVisible()
  await expect(row(page, MINE)).toHaveCount(0)

  await page.goto('/tasks')
  await expect(row(page, MINE)).toBeVisible()
  await expect(row(page, OURS)).toHaveCount(0)

  await page.goBack()
  await expect(row(page, OURS)).toBeVisible()
  expect(pathOf(page)).toBe(`/t/${team}/tasks`)
  await expect(row(page, MINE)).toHaveCount(0)
})

test('a copied link opens the thing in its team', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'the clipboard is read through Chromium’s permission')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await registerFreshUser(page)
  const team = await makeTeam(page)
  await page.goto(`/t/${team}/tasks`)
  await newTask(page, OURS)
  await openRow(page, OURS)
  await taskMore(page, 'Copy link')
  await expect(page.getByText('Link copied')).toBeVisible()
  const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()))
  expect(copied.pathname).toMatch(new RegExp(`^/t/${team}/tasks/[0-9a-f-]{36}$`))
  await page.goto(copied.href)
  await expect(page.getByText(OURS).first()).toBeVisible()
  expect(pathOf(page)).toContain(`/t/${team}/`)
})

test('a team the person is not in opens the private Workbench', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto(`/t/${randomUUID()}/tasks`)
  await expect(page).toHaveURL((url) => url.pathname === '/')
  await expect(page.getByRole('navigation', { name: 'Modules' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('nothing private is on a team’s page, nor asked for there', async ({ page }) => {
  await registerFreshUser(page)
  const team = await makeTeam(page)
  const task = await makeTask(page, await makeProject(page, 'Work'), MINE)
  const made = await page.request.post('/api/v1/people', {
    headers: WEB,
    data: { name: 'Mira Holt' },
  })
  const person = ((await made.json()) as { id: string }).id
  // Opened, so that search offers it again.
  await page.goto(`/people/${person}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Mira Holt' })).toBeVisible()
  const me = (await (await page.request.get('/api/v1/auth/me', { headers: WEB })).json()) as {
    id: string
  }
  // Gone out from, so that the Workbench asks about it.
  await page.evaluate(
    ({ key, task, title }) => {
      const from = { type: 'task', id: task, title, projectId: null }
      const away = { url: 'https://example.com', name: title, from, at: Date.now() }
      localStorage.setItem(key, JSON.stringify(away))
    },
    { key: `ctws.away.${me.id}`, task, title: MINE },
  )
  await page.goto('/')
  await expect(page.locator('[data-back-from]')).toBeVisible()
  // The private page's own last requests are not the team's.
  await page.waitForLoadState('networkidle')

  const unnamed: string[] = []
  page.on('request', (r) => {
    const { pathname } = new URL(r.url())
    if (!pathname.startsWith('/api/v1/') || r.headers()[WORKSPACE_HEADER] === team) return
    unnamed.push(pathname)
  })
  const seen = async () => {
    await expect(page.locator('body')).not.toContainText(MINE)
    await expect(page.locator('body')).not.toContainText('Mira Holt')
  }
  await page.goto(`/t/${team}`)
  await page.waitForLoadState('networkidle')
  await seen()
  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Search everything/ })
    .click()
  await expect(
    page.getByRole('dialog', { name: 'Search' }).getByRole('option').first(),
  ).toBeVisible()
  await seen()

  // What a team does not have says that it did not load, in the page's own words.
  await page.goto(`/t/${team}/people`)
  await expect(page.getByRole('main').getByText('Couldn’t load the people.')).toBeVisible()
  await expect(page.getByText('Something went wrong on this page')).toHaveCount(0)
  await seen()
  // These are about the account, or the same for everybody.
  expect(unnamed.filter((p) => !/^\/api\/v1\/(auth\/|calendar\/days|cities)/.test(p))).toEqual([])
})

test('a picture from outside shows on a team’s page when it is asked for', async ({ page }) => {
  const address = 'https://example.com/picture.png'
  const asked: string[] = []
  // As the server would answer: the test reaches no other site.
  await page.route('**/api/v1/outside-picture?*', (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('url')!)
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"/>',
    })
  })
  await registerFreshUser(page)
  const team = await makeTeam(page)
  const made = await page.request.post('/api/v1/notes', {
    headers: { ...WEB, [WORKSPACE_HEADER]: team },
    data: { title: 'Plan', body: `![A picture](${address})` },
  })
  expect(made.status(), await made.text()).toBe(201)
  const note = ((await made.json()) as { id: string }).id
  await page.goto(`/t/${team}/tasks?inspect=note:${note}`)
  await expect(page.getByRole('link', { name: 'A picture' })).toHaveAttribute('href', address)
  expect(asked).toEqual([])
  await page.getByRole('button', { name: 'Show pictures 1' }).click()
  await expect
    .poll(() =>
      page
        .getByRole('img', { name: 'A picture' })
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(600)
  expect(asked).toEqual([address])
})

test('the page’s security policy lets every place of a team work', async ({ page }) => {
  await registerFreshUser(page)
  const team = await makeTeam(page)
  const places = [
    '',
    '/today',
    '/calendar',
    '/review',
    '/projects',
    '/tasks',
    '/notes',
    '/meetings',
  ]
  for (const path of [...places, '/people', '/communication', '/reading', '/settings/profile']) {
    await page.goto(`/t/${team}${path}`)
    await expect(page.getByRole('main')).toBeVisible()
    await page.waitForLoadState('networkidle')
  }
})

test.describe('Back and Forward between two workspaces', () => {
  // Until a page has loaded, the browser may answer what it reads on the way back from its own
  // store, where the two workspaces' lists have one address.
  test('a page that is still loading shows its own workspace', async ({
    page,
    baseURL,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'the sizes that tell a stored answer are Chromium’s')
    await registerFreshUser(page)
    const team = await makeTeam(page)
    await makeTask(page, await makeProject(page, 'Work'), MINE)
    await page.goto(`/t/${team}/tasks`)
    await newTask(page, OURS)

    // A picture of the page's own, as its policy takes no other, that holds the page's load back.
    const line = await lateLine(baseURL!, (req) => req.url!.startsWith('/slow-picture'))
    try {
      await page.addInitScript(() => {
        new Image().src = `/slow-picture?${performance.timeOrigin}`
      })
      const shows = async (own: string, other: string) => {
        await expect(row(page, own)).toBeVisible()
        await page.waitForLoadState('networkidle')
        await expect(row(page, own)).toBeVisible()
        await expect(row(page, other)).toHaveCount(0)
      }
      /** The reads of a workspace that were answered without asking the server. */
      const stored = () =>
        page.evaluate(() =>
          performance
            .getEntriesByType('resource')
            .filter((e) => /\/api\/v1\/(tasks|projects)/.test(e.name))
            .filter((e) => (e as PerformanceResourceTiming).transferSize === 0)
            .map((e) => e.name),
        )
      await page.goto(`${line.url}/t/${team}/tasks`)
      await shows(OURS, MINE)
      await page.goto(`${line.url}/tasks`)
      await shows(MINE, OURS)
      for (const [go, own, other] of [
        ['goBack', OURS, MINE],
        ['goForward', MINE, OURS],
        ['goBack', OURS, MINE],
      ] as const) {
        await page[go]()
        await shows(own, other)
        expect(await stored()).toEqual([])
      }
    } finally {
      line.close()
    }
  })
})
