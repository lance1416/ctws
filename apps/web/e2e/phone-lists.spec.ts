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
    expect(box!.height, day).toBeGreaterThanOrEqual(44)
    expect(box!.width, day).toBeGreaterThanOrEqual(44)
    boxes.push(box!)
  }
  for (const [i, box] of boxes.slice(1).entries())
    expect(box.x - (boxes[i]!.x + boxes[i]!.width)).toBeGreaterThanOrEqual(8)
  expect(await undersized(page)).toEqual([])
  expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })

  await expect(sheet(page).getByRole('button', { name: 'Close' })).toHaveCount(1)
  await sheet(page).getByRole('button', { name: 'Close' }).click()
  await expect(sheet(page)).toHaveCount(0)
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
