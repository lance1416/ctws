import { expect } from '@playwright/test'
import {
  apiPost,
  makeProject,
  makeTask,
  openDetail,
  openTree,
  registerFreshUser,
  sidewaysScroll,
  WEB,
  test,
} from './helpers'

test('the app shell routes between today, projects and a project', async ({ page }) => {
  await registerFreshUser(page)
  await expect(page.locator('#today-heading')).toBeVisible()

  // The id the API assigned to the inbox: the URL must carry exactly this, not merely
  // something shaped like a UUID.
  const res = await page.request.get('/api/v1/projects')
  const { projects } = (await res.json()) as { projects: { id: string; name: string }[] }
  const inbox = projects.find((p) => p.name === 'Inbox')!

  await page
    .getByRole('navigation', { name: 'Modules' })
    .getByRole('link', { name: 'Projects' })
    .click()
  await expect(page).toHaveURL(/\/projects$/)
  await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible()
  // Registration creates the inbox, so the project list is never empty. Scoped to <main>: the
  // sidebar lists the same projects.
  await page.getByRole('main').getByRole('link', { name: 'Inbox' }).click()

  await expect(page).toHaveURL(`/projects/${inbox.id}`)
  await expect(page.getByRole('main').getByText('Inbox', { exact: true }).first()).toBeVisible()
})

test('an unauthenticated visit to a page lands on login', async ({ page }) => {
  await page.goto('/today')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByLabel('Email')).toBeVisible()
})

// Tailwind 4 hoists an @theme nested in @media out of the query, so a build can end up with only
// the dark token values (light mode rendered dark). The two schemes must resolve differently.
test('light and dark colour schemes produce different page backgrounds', async ({ page }) => {
  await page.goto('/login')
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)

  await page.emulateMedia({ colorScheme: 'light' })
  const light = await background()
  await page.emulateMedia({ colorScheme: 'dark' })
  const dark = await background()

  expect(light).not.toBe(dark)
})

// A failed fetch must say so rather than render an empty list that reads as "no projects".
// Assert the exact text: a garbled string would still satisfy a bare "an alert exists".
test('a failed project list shows an error, not an empty list', async ({ page }) => {
  await registerFreshUser(page)
  await page.route('**/api/v1/projects', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"title":"boom"}' }),
  )
  await page.goto('/projects')

  const alert = page.getByRole('main').getByRole('alert')
  await expect(alert).toBeVisible()
  await expect(alert).toContainText('Couldn’t load projects')
})

/**
 * A server that is down is not a signed-out visitor. Only a 401 answers "nobody is signed in".
 * Swallowing every failure into that sends the reader
 * to a login page that cannot reach the server either, which reads as a password that stopped
 * working; everything that is not a 401 is the shell's to say.
 */
test('a server that cannot be reached says so instead of showing the login page', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"title":"boom"}' }),
  )
  await page.goto('/today')

  await expect(page.getByRole('alert')).toContainText('Can’t reach the server.')
  await expect(page.getByRole('alert')).toContainText(
    'This page opens by itself when the server answers.',
  )
  // Not the login page: the session is still good, and saying otherwise is the defect.
  expect(new URL(page.url()).pathname).not.toBe('/login')
  await expect(page.getByRole('link', { name: 'Create an account' })).toHaveCount(0)

  // It answers again: the page asked for opens, with nothing pressed.
  await page.unroute('**/api/v1/auth/me')
  await expect(page.getByRole('main')).toBeVisible()
  await expect(page).toHaveURL(/\/today$/)
  await expect(page.getByText('Can’t reach the server')).toHaveCount(0)
})

// An account from before themes were kept takes the one the browser shows: one write, then none.
test('an account with no theme takes the browser’s once, in one write', async ({ page }) => {
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.url().endsWith('/api/v1/auth/me')) writes.push(r.postData() ?? '')
  })
  await registerFreshUser(page)
  const theme = async () =>
    (
      (await (await page.request.get('/api/v1/auth/me', { headers: WEB })).json()) as {
        theme: string | null
      }
    ).theme
  await expect.poll(theme).toBe('system')
  await page.waitForLoadState('networkidle')
  expect(writes).toEqual(['{"theme":"system"}'])
  // Kept, it is not written again.
  await page.goto('/people')
  await page.waitForLoadState('networkidle')
  expect(writes).toHaveLength(1)
})

/**
 * The theme is written to `data-theme` on `<html>` by a script in `index.html` that runs before
 * React, so a reload never flashes the system theme first.
 */
test('the theme is picked in the settings and survives a reload', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await registerFreshUser(page)
  const ground = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const dark = await ground()

  await page.goto('/settings/preferences')
  const theme = page.getByRole('radiogroup', { name: 'Theme' })
  await theme.getByRole('radio', { name: 'Light' }).click()
  const light = await ground()
  expect(light).not.toBe(dark)

  // Still light after a reload, with no flash of dark: the attribute is set before the first frame.
  await page.reload()
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light')
  expect(await ground()).toBe(light)

  // Back to System: the attribute goes, and the system's dark applies again.
  await theme.getByRole('radio', { name: 'System' }).click()
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBeUndefined()
  expect(await ground()).toBe(dark)
})

/**
 * The top bar says where you are: the module, with its icon, linking to it; then the thing open in
 * it, named and not linked to itself.
 */
test('the header names where you are', async ({ page }) => {
  await registerFreshUser(page, '/people')
  const where = page.getByRole('banner').getByRole('navigation', { name: 'Location' })
  await expect(where.getByRole('link')).toHaveText(['People'])
  await expect(where.getByRole('link', { name: 'People' })).toHaveAttribute('href', '/people')

  await page.goto('/')
  await expect(where.getByRole('link')).toHaveText(['Workbench'])

  const res = await page.request.get('/api/v1/projects')
  const { projects } = (await res.json()) as { projects: { id: string; name: string }[] }
  const inbox = projects.find((p) => p.name === 'Inbox')!
  await page.goto(`/projects/${inbox.id}`)
  await expect(where.getByRole('link')).toHaveText(['Projects'])
  await expect(where.locator('[aria-current="page"]')).toHaveText('Inbox')

  // Every thing's own page the same: its kind, then its name.
  const mira = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  const stripe = await apiPost(page, '/organisations', { name: 'Stripe' })
  const book = await apiPost(page, '/reading', { kind: 'book', title: 'Dune' })
  const note = await apiPost(page, '/notes', { title: 'Questions', body: 'Ask about the team.' })
  const meeting = await apiPost(page, '/meetings', {
    title: 'First screen',
    startsLocal: '2030-01-07T14:00',
    timeZone: 'Europe/London',
    durationMinutes: 30,
  })
  const message = await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    parties: [{ type: 'person', id: mira.id, role: 'to' }],
    subject: 'Onsite dates',
  })
  for (const [kind, url, name] of [
    ['People', `/people/${mira.id as string}`, 'Mira Chen'],
    ['Organisations', `/organisations/${stripe.id as string}`, 'Stripe'],
    ['Reading', `/reading/${book.id as string}`, 'Dune'],
    ['Notes', `/notes/${note.id as string}`, 'Questions'],
    ['Meetings', `/meetings/${meeting.meetingId as string}`, 'First screen'],
    ['Communication', `/communication/${message.id as string}`, 'Onsite dates'],
  ] as const) {
    await page.goto(url)
    await expect(where.getByRole('link'), kind).toHaveText([kind])
    await expect(where.locator('[aria-current="page"]'), kind).toHaveText(name)
  }
})

test('capture is in the top bar, and C opens it from anywhere', async ({ page }) => {
  await registerFreshUser(page, '/')
  await expect(page.getByRole('banner').getByRole('button', { name: /^Capture/ })).toBeVisible()
  await page.keyboard.press('c')
  await expect(page.getByRole('textbox', { name: 'Capture' })).toBeFocused()
})

test('the header reads in order from the keyboard', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await page.getByRole('banner').getByRole('link', { name: 'Workbench' }).focus()
  const reached: string[] = []
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    reached.push(
      await page.evaluate(() => {
        const el = document.activeElement as HTMLElement
        return el.getAttribute('aria-label') ?? el.innerText.split(/\s/)[0]!
      }),
    )
  }
  expect(reached.slice(0, 5)).toEqual([
    'People',
    'Search',
    'Capture',
    'Shortcuts',
    'Switch to dark',
  ])
  expect(reached[5]).toMatch(/^Account/)
})

// -------------------------------------------------------------------------------------- phone
const PHONE = { width: 375, height: 812 }

test('on a phone, five tabs replace the rail', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await registerFreshUser(page, '/')
  // Exactly one navigation of that name is visible at any width: the rail and the bar are never
  // both in the accessibility tree.
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(nav).toHaveCount(1)
  await expect(nav.getByRole('link')).toHaveText(['Today', 'Calendar', 'People', 'More'])
  await nav.getByRole('link', { name: 'More' }).click()
  await expect(nav.getByRole('link', { name: 'More' })).toHaveAttribute('aria-current', 'page')
  await nav.getByRole('button', { name: 'Capture' }).click()
  await expect(page.getByRole('dialog', { name: 'Capture' })).toBeVisible()
  // Every way in is at least 44 across and high.
  for (const tab of await nav.locator('a, button').all()) {
    const box = (await tab.boundingBox())!
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
  }
})

test('nothing scrolls sideways on a phone, whatever the page', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await registerFreshUser(page, '/')
  const id = await makeProject(page, '一个名字很长很长的求职项目与面试准备')
  for (const path of ['/', `/projects/${id}`, '/people']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(await sidewaysScroll(page), `${path} scrolls sideways`).toEqual({ doc: 0, body: 0 })
  }
  // A phone has no top bar: the tab bar is its frame.
  await expect(page.getByRole('banner')).toBeHidden()
})

test('the tab bar never covers the end of the page', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await registerFreshUser(page, '/')
  const id = await makeProject(page, '长清单')
  for (let i = 0; i < 14; i++) await makeTask(page, id, `第 ${i + 1} 件`)
  await page.goto(`/projects/${id}`)
  await expect(page.getByText('第 14 件')).toBeVisible()
  // The main area is what scrolls, inside the frame.
  await page.getByRole('main').evaluate((el) => (el.scrollTop = el.scrollHeight))
  const bar = await page.getByRole('navigation', { name: 'Main navigation' }).boundingBox()
  // The tree's last row, where a new task is typed, is the end of the page.
  const last = await page.getByRole('main').locator('[data-task-tree] li').last().boundingBox()
  expect(last!.y + last!.height).toBeLessThanOrEqual(bar!.y)
})

/** What is under the middle of `locator`: the control itself, or something drawn over it. */
async function topmostAt(
  page: import('@playwright/test').Page,
  box: { x: number; y: number; width: number; height: number },
) {
  return page.evaluate(
    ([x, y]) => document.elementFromPoint(x!, y!)?.closest('button, a')?.textContent ?? null,
    [box.x + box.width / 2, box.y + box.height / 2],
  )
}

test('on a phone, a page ends above the tab bar, so its last control can be pressed', async ({
  page,
}) => {
  await page.setViewportSize(PHONE)
  await registerFreshUser(page, '/people')
  const { id } = await apiPost(page, '/people', { name: '要删的人' })
  await page.goto(`/people/${id}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('要删的人')
  // The page's last part, drawn once all above it is read.
  const timeline = page.getByRole('main').getByRole('region', { name: 'Timeline' })
  await expect(timeline).toBeVisible()
  await expect(timeline.locator('[aria-busy="true"]')).toHaveCount(0)
  const last = page.getByRole('main').getByRole('button').last()
  // Which is last is known once every part is drawn.
  await expect(async () => {
    const words = (await last.textContent())!
    await last.scrollIntoViewIfNeeded()
    expect(await topmostAt(page, (await last.boundingBox())!)).toBe(words)
  }).toPass()
})

test('on a phone, a dialog ends above the tab bar too', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await registerFreshUser(page, '/meetings')
  await page
    .getByRole('main')
    .getByRole('button', { name: /^New meeting/ })
    .first()
    .click()
  const create = page
    .getByRole('dialog', { name: 'New meeting' })
    .getByRole('button', { name: 'Create' })
  await create.scrollIntoViewIfNeeded()
  expect(await topmostAt(page, (await create.boundingBox())!)).toContain('Create')
})

test('at 320px what capture says stays on the screen, however long the name', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await registerFreshUser(page, '/')
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Capture' })
    .click()
  const sheet = page.getByRole('dialog', { name: 'Capture' })
  await sheet.getByRole('textbox', { name: 'Capture' }).fill('一个很长很长的想法，长到一行放不下')
  await sheet.getByRole('button', { name: 'Add', exact: true }).click()
  const said = sheet.getByRole('status').filter({ hasText: 'Added to' })
  await expect(said).toBeVisible()
  const box = (await said.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(320)
})

test('an overview’s head stays on the screen, its name whole and its button on one line', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  await makeProject(page, 'P')
  // With nothing in it, an overview shows no head.
  await apiPost(page, '/people', { givenName: 'Lena' })
  await apiPost(page, '/organisations', { name: 'Harbour & Lane LLP' })
  await apiPost(page, '/reading', { kind: 'book', title: 'Dune' })
  await apiPost(page, '/meetings', {
    title: 'Planning',
    startsLocal: '2026-10-22T10:00',
    timeZone: 'Europe/London',
    durationMinutes: 60,
  })
  for (const [path, title, action] of [
    ['/projects', 'Projects', 'New project'],
    ['/people', 'People', 'New person'],
    ['/organisations', 'Organisations', 'New organisation'],
    ['/meetings', 'Meetings', 'New meeting'],
    ['/reading', 'Reading', 'New reading'],
  ] as const) {
    await page.goto(path)
    const main = page.getByRole('main')
    const head = main.getByRole('heading', { level: 1, name: title })
    const button = main
      .getByRole('button', { name: action })
      .or(main.getByRole('link', { name: action }))
    for (const width of [320, 360, 375, 390]) {
      await page.setViewportSize({ width, height: 640 })
      await expect(head, path).toBeVisible()
      const at = `${path} at ${width}`
      const box = (await button.boundingBox())!
      expect.soft(box.x + box.width, `${at}: its right edge`).toBeLessThanOrEqual(width - 16)
      const cut = await head.evaluate((el) => el.scrollWidth > el.clientWidth + 1)
      expect.soft(cut, `${at}: its name is cut`).toBe(false)
      const name = (await head.boundingBox())!
      // A + is a finger's square on the name's line. A button with words keeps them on one line,
      // and goes under the name only where it lacks the room.
      const lines = await button.evaluate((el) => {
        if (el.hasAttribute('aria-label')) return null
        const words = document.createRange()
        words.selectNodeContents(el.lastChild!)
        return words.getClientRects().length
      })
      if (lines === null) {
        expect.soft([box.width, box.height], `${at}: its +`).toEqual([44, 44])
        expect.soft(box.x, `${at}: clear of the name`).toBeGreaterThanOrEqual(name.x + name.width)
      } else expect.soft(lines, `${at}: lines of its label`).toBe(1)
      if (lines === null || width === 390)
        expect.soft(box.y, `${at}: beside`).toBeLessThan(name.y + name.height)
    }
  }
})

test('the frame stays put as a long page scrolls: only the main area moves', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'P')
  for (let i = 0; i < 30; i++) await makeTask(page, pid, `一条 ${i}`)
  await page.goto(`/projects/${pid}`)
  await expect(page.locator('[data-task-tree] li[data-depth]')).toHaveCount(30)
  const bar = page.getByRole('navigation', { name: 'Modules' })
  const before = (await bar.boundingBox())!
  const main = page.getByRole('main')
  await main.hover()
  await page.mouse.wheel(0, 900)
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(300)
  // The icon bar and the top bar do not scroll away and leave the page without its frame.
  expect(Math.round((await bar.boundingBox())!.y)).toBe(Math.round(before.y))
  expect(Math.round((await page.getByRole('banner').boundingBox())!.y)).toBe(0)
})

test('on a phone, several things in progress are rows, not a column of empty space', async ({
  page,
}) => {
  await page.setViewportSize(PHONE)
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'P')
  for (const t of ['一', '二', '三']) await makeTask(page, pid, t, { status: 'in_progress' })
  await page.goto('/today')
  const rows = page.getByRole('region', { name: 'In progress' }).getByRole('listitem')
  await expect(rows).toHaveCount(3)
  for (const h of await rows.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().height),
  ))
    expect(h).toBeLessThanOrEqual(66)
})

test('a failed background check of the session keeps the page and its unsaved edit', async ({
  page,
}) => {
  await registerFreshUser(page)
  const projectId = await makeProject(page, 'Offline')
  await makeTask(page, projectId, 'Half written')
  await openTree(page, projectId)
  await openDetail(page, 'Half written')
  const title = page.getByRole('textbox', { name: 'Title' })
  await title.fill('Half written, then more')
  await page.route('**/api/v1/auth/me', (r) => r.fulfill({ status: 503, body: '{}' }))
  // A tab coming back into view refetches the session.
  const checked = page.waitForResponse('**/api/v1/auth/me')
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await checked
  await expect(page.getByText('Can’t reach the server')).toHaveCount(0)
  await expect(title).toHaveValue('Half written, then more')
})
