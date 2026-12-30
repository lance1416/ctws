import { expect, test, type Page } from '@playwright/test'
import { dayOffset, dueAgo } from './days'
import {
  apiPost,
  captureBox,
  makeProject,
  makeTask,
  openCapture,
  registerFreshUser,
  sidewaysScroll,
  WEB,
} from './helpers'
import { PHONE, undersized } from './targets'

/** What a phone's lists say of a row, and the ways to them. */
test.use({ viewport: PHONE })

const sheet = (page: Page) => page.getByRole('complementary', { name: 'Inspector' })
const foot = (page: Page) => page.getByRole('status').filter({ hasText: /Done/ })
const LONG_NAME = 'Meeting with the solicitor about the deposit'
const LONG = 'Fix the crash when a recipe has no picture at all'

/** Drawn whole: neither cut at the side nor after its last line. */
const isWhole = (el: Element) =>
  el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1

/** In a full list: the areas a finger presses that lie over each other, or over a row's project. */
const overlaps = (page: Page) =>
  page.locator('[data-list-row]').evaluateAll((rows) => {
    const area = (el: Element) => {
      const r = el.getBoundingClientRect()
      const before = getComputedStyle(el, '::before')
      const own = before.content !== 'none' && before.position === 'absolute'
      const w = own ? Math.max(r.width, parseFloat(before.width)) : r.width
      const h = own ? Math.max(r.height, parseFloat(before.height)) : r.height
      const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
      return { l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 }
    }
    const said = (el: Element) => el.getAttribute('aria-label') ?? el.textContent ?? ''
    const pressed = rows.flatMap((r) => [...r.querySelectorAll('button')])
    const acts = pressed.filter((b) => b.hasAttribute('aria-label'))
    const pairs = [
      ...pressed.flatMap((a, i) => pressed.slice(i + 1).map((b) => [a, b] as const)),
      ...acts.flatMap((a) =>
        [...a.closest('li')!.querySelectorAll('[data-row-path]')].map((p) => [a, p] as const),
      ),
    ]
    return pairs
      .filter(([a, b]) => {
        const [p, q] = [area(a), area(b)]
        return (
          Math.min(p.r, q.r) - Math.max(p.l, q.l) > 0.5 &&
          Math.min(p.b, q.b) - Math.max(p.t, q.t) > 0.5
        )
      })
      .map(([a, b]) => `${said(a)} over ${said(b)}`)
  })

const remindOn = async (page: Page, type: string, id: string, onDay: string) => {
  const res = await page.request.put(`/api/v1/reminders/${type}/${id}`, {
    headers: WEB,
    data: { onDay, why: null },
  })
  expect(res.ok(), await res.text()).toBe(true)
}

test('the full Overdue list says how late a task is and its project, with buttons a finger finds', async ({
  page,
}) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Tax return 2025/26')
  for (let i = 0; i < 6; i++)
    await makeTask(page, project, i === 0 ? LONG : `Late ${i}`, { dueAt: dueAgo(10) })
  await page.reload()
  await expect(page.locator('[data-phone-row] [data-row-title]').first()).toHaveText(LONG)
  expect(await page.locator('[data-phone-row] [data-row-title]').first().evaluate(isWhole)).toBe(
    true,
  )

  await page.getByRole('button', { name: 'All 6' }).click()
  const rows = sheet(page).locator('[data-list-row]')
  await expect(rows).toHaveCount(6)
  const row = rows.filter({ hasText: LONG })
  await expect(row.getByText('10 days late')).toBeVisible()
  await expect(row.locator('[data-row-path] > :last-child')).toHaveText('Tax return 2025/26')
  for (const said of ['[data-row-title]', '[data-row-path] > :last-child'])
    expect(await row.locator(said).evaluate(isWhole), said).toBe(true)

  const boxes = []
  for (const day of ['today', 'tomorrow', 'next Monday']) {
    const box = await row.getByRole('button', { name: `Plan “${LONG}” for ${day}` }).boundingBox()
    expect(box!.height, day).toBe(32)
    boxes.push(box!)
  }
  const left = async (what: ReturnType<Page['locator']>) => (await what.boundingBox())!.x
  expect(boxes[0]!.x).toBeCloseTo(await left(row.locator('[data-row-title]')), 0)
  // From the name to the project it is as far under one line as under two.
  const gaps = await rows.evaluateAll((all) =>
    all.map(
      (r) =>
        r.querySelector('[data-row-path]')!.getBoundingClientRect().top -
        r.querySelector('[data-row-title]')!.getBoundingClientRect().bottom,
    ),
  )
  for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0]!, 0)
  for (const [i, box] of boxes.slice(1).entries())
    expect(box.x - (boxes[i]!.x + boxes[i]!.width)).toBeGreaterThanOrEqual(8)
  expect(await undersized(page)).toEqual([])
  expect(await overlaps(page)).toEqual([])
  expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })

  await expect(sheet(page).getByRole('button', { name: 'Close' })).toHaveCount(1)
  await sheet(page).getByRole('button', { name: 'Close' }).click()
  await expect(sheet(page)).toHaveCount(0)
})

test('the tick of a full In progress list stands at the end of its row, beside both lines', async ({
  page,
}) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Move to Hackney')
  await makeTask(page, project, LONG, {
    status: 'in_progress',
    dueAt: `${dayOffset(3)}T12:00:00.000Z`,
  })
  await makeTask(page, project, 'Pay the rent', { status: 'in_progress' })
  await page.goto('/today?inspect=list:today-in-progress')
  const rows = sheet(page).locator('[data-list-row]')
  await expect(rows).toHaveCount(2)
  for (const row of await rows.all()) {
    const all = (await row.boundingBox())!
    const tick = (await row.locator('[data-done-button]').boundingBox())!
    const name = (await row.locator('[data-row-title]').boundingBox())!
    expect(tick.y + tick.height / 2).toBeCloseTo(all.y + all.height / 2, 0)
    expect(tick.x).toBeGreaterThanOrEqual(name.x + name.width)
    expect(tick.x + tick.width).toBeGreaterThan(all.x + all.width - 12)
  }
  expect(await undersized(page)).toEqual([])
  expect(await overlaps(page)).toEqual([])
})

test('the buttons of a full Ready to start list have a finger’s room each', async ({ page }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Move to Hackney')
  for (const name of ['Book the dentist', 'Pay the rent']) await makeTask(page, project, name)
  await page.goto('/today?inspect=list:today-ready')
  await expect(sheet(page).locator('[data-list-row]')).toHaveCount(2)
  expect(await undersized(page)).toEqual([])
  expect(await overlaps(page)).toEqual([])
})

test('beside the page, a name in the full Overdue list has the width up to how late it is', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const project = await makeProject(page, 'Move to Hackney')
  await makeTask(page, project, LONG, { dueAt: dueAgo(10) })
  await page.goto('/today?inspect=list:today-overdue')
  const row = sheet(page).locator('[data-list-row]')
  expect(await row.locator('[data-row-title]').evaluate(isWhole)).toBe(true)
  const late = (await row.getByText('10 days late').boundingBox())!
  const picker = (await row.getByRole('button', { name: /another day/ }).boundingBox())!
  const all = (await row.boundingBox())!
  expect(late.x + late.width).toBeGreaterThan(all.x + all.width - 24)
  expect(late.y + late.height).toBeLessThan(picker.y)
})

test('a long name in Wrap up takes a second line on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await registerFreshUser(page)
  const project = await makeProject(page, 'Move to Hackney')
  await makeTask(page, project, 'Call the plumber about the kitchen', { status: 'done' })
  await page.goto('/today/wrap-up')
  const title = page.locator('[data-day-task] [data-row-title]')
  await expect(title).toHaveText('Call the plumber about the kitchen')
  expect(await title.evaluate(isWhole)).toBe(true)
  expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
})

test('More and the search lead to every reminder', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/more')
  const entry = page.getByRole('main').getByRole('link', { name: /^Reminders/ })
  await expect(entry).toHaveText('Reminders0')
  await entry.click()
  await expect(sheet(page)).toContainText('No reminders.')
  await sheet(page).getByRole('button', { name: 'Close' }).click()
  await expect(entry).toBeFocused()

  const near = await apiPost(page, '/people', { name: LONG_NAME })
  const far = await apiPost(page, '/people', { name: 'Lena Fischer' })
  await remindOn(page, 'person', near.id, dayOffset(0))
  await remindOn(page, 'person', far.id, dayOffset(60))
  await page.reload()
  await expect(entry).toHaveText('Reminders2')
  await entry.click()
  const list = sheet(page).getByRole('list', { name: 'All reminders' }).locator('[data-reminder]')
  await expect(list).toHaveCount(2)
  const named = list.first().getByTitle(LONG_NAME)
  expect(await named.evaluate(isWhole)).toBe(true)
  await expect(sheet(page).getByRole('button', { name: 'Close' })).toHaveCount(1)
  await sheet(page).getByRole('button', { name: 'Close' }).click()

  await page.getByRole('button', { name: 'Search everything' }).click()
  await page.getByRole('combobox', { name: 'Search' }).fill('reminders')
  await page.getByRole('option', { name: /^Reminders/ }).click()
  await expect(list).toHaveCount(2)
})

test('Ctrl K finds Reminders on the desk, and opens them beside the page', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const ada = await apiPost(page, '/people', { name: 'Ada Price' })
  await remindOn(page, 'person', ada.id, dayOffset(60))
  await page.goto('/notes')
  await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.getByRole('combobox', { name: 'Search' }).fill('reminders')
  await expect(page.getByRole('option', { name: /^Reminders/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/notes\?inspect=/)
  await expect(sheet(page).locator('[data-reminder]')).toHaveText([/Ada Price/])
  await expect(sheet(page).getByRole('button', { name: 'Close' })).toHaveCount(1)
})

test('names in narrow places take a second line', async ({ page }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Move to Hackney')
  const sarah = await apiPost(page, '/people', { name: 'Sarah Whitfield' })
  const made = await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Lease review for 48 Mare Street',
    projectId: project,
    parties: [{ type: 'person', id: sarah.id, role: 'to' }],
    awaitingReply: true,
    followUpOn: '2020-12-24',
  })
  expect(made.id).toBeTruthy()
  await makeTask(page, project, 'Prepare slides', { dueAt: `${dayOffset(3)}T12:00:00.000Z` })
  await page.goto(`/projects/${project}`)
  const name = page.locator('[data-connection]').getByText('Lease review for 48 Mare Street')
  await expect(name).toBeVisible()
  await expect(page.locator('[data-connection]').getByText(/^Follow up was/)).toBeVisible()
  expect(await name.evaluate(isWhole)).toBe(true)
  const row = page.locator('[data-connection]')
  const chip = await row
    .getByText(/^Follow up was/)
    .locator('..')
    .boundingBox()
  const more = await row.getByRole('button', { name: /^More for/ }).boundingBox()
  expect(chip!.x + chip!.width).toBeLessThanOrEqual(more!.x)

  await page.goto('/')
  const due = page.locator('[data-week-entry="due"]')
  await expect(due).toHaveText('Prepare slides')
  expect(await due.locator('> span').evaluate(isWhole)).toBe(true)
  const next = await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Keys and move-in date',
    projectId: project,
    parties: [{ type: 'person', id: sarah.id, role: 'to' }],
    awaitingReply: true,
    followUpOn: dayOffset(4),
  })
  expect(next.id).toBeTruthy()
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    const chip = page.locator('[data-week-entry="follow-up"]')
    await expect(chip).toHaveText('Follow up Sarah Whitfield')
    for (const said of [chip, due])
      expect(await said.locator('> span').evaluate(isWhole), `at ${width}`).toBe(true)
  }
  await page.setViewportSize(PHONE)
  expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
})

test('an archived project is not a place to put a new task', async ({ page }) => {
  await registerFreshUser(page)
  await makeProject(page, 'Recipe app')
  const old = await makeProject(page, 'Kitchen repairs')
  const res = await page.request.patch(`/api/v1/projects/${old}`, {
    headers: WEB,
    data: { archived: true },
  })
  expect(res.ok(), await res.text()).toBe(true)
  await page.goto('/today')
  await openCapture(page)
  await expect(captureBox(page)).toBeVisible()
  await page.getByRole('button', { name: /^Goes to/ }).click()
  const to = page.getByRole('dialog', { name: 'Goes to' })
  await expect(to.getByRole('option', { name: /Recipe app/ })).toBeVisible()
  await expect(to.getByRole('option', { name: /Kitchen repairs/ })).toHaveCount(0)
})

test('a repeating task wears its sign in each list, and says when it comes back', async ({
  page,
}) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Home')
  await makeTask(page, project, 'Water the plants', {
    scheduledOn: dayOffset(0),
    repeat: { kind: 'after', every: 1, unit: 'day' },
  })
  const sign = (row: ReturnType<Page['locator']>) =>
    row.getByRole('img', { name: 'Repeats: 1 day after done' })
  await page.goto('/tasks')
  await expect(sign(page.locator('[data-phone-tree-row]'))).toBeVisible()
  await page.goto(`/projects/${project}`)
  await expect(sign(page.locator('[data-phone-tree-row]'))).toBeVisible()
  await page.goto('/today')
  await expect(sign(page.locator('[data-phone-row]'))).toBeVisible()
  await page.getByRole('button', { name: 'Done “Water the plants”' }).click()
  await expect(foot(page)).toContainText('Done. It comes back tomorrow.')
  await expect(foot(page).getByRole('button', { name: 'Undo' })).toBeVisible()
})

test('how many work at an organisation reads as words', async ({ page }) => {
  await registerFreshUser(page)
  const org = await apiPost(page, '/organisations', { name: 'London Food Bank' })
  for (const [i, name] of ['Ada Price', 'Bo Lane'].entries()) {
    const p = await apiPost(page, '/people', { name })
    const put = await page.request.put(`/api/v1/people/${p.id}/roles`, {
      headers: WEB,
      data: { roles: [{ organisationId: org.id, title: 'Cook', from: null, to: null }] },
    })
    expect(put.ok(), await put.text()).toBe(true)
    await page.goto('/organisations')
    await expect(
      page.getByRole('main').getByText(i === 0 ? '1 works there' : '2 work there', { exact: true }),
    ).toBeVisible()
    // A text box of its own would lose a space it starts with.
    const words = page.getByRole('main').getByText(/^works? there$/)
    expect(await words.evaluate((el) => el.previousSibling?.textContent)).toBe(' ')
  }
})

test('the way to a new organisation from a job is read whole', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/people/new')
  await page.getByRole('button', { name: 'Add a job' }).click()
  await page
    .getByRole('combobox', { name: 'Organisation of job 1' })
    .fill('London Food Bank and Kitchen')
  const add = page.getByRole('option')
  await expect(add).toHaveText('Add “London Food Bank and Kitchen” as a new organisation')
  expect(await add.locator('> span').evaluate(isWhole)).toBe(true)
})
