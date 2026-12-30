import { expect, test, type Page } from '@playwright/test'
import {
  makeProject,
  makeTask,
  openTree,
  registerFreshUser,
  WEB,
  openRow,
  setDetailStatus,
  taskMore,
} from './helpers'
import { dayOffset } from './days'

// The API suite covers the edges themselves (loops refused, tenants separated, both directions
// readable); these cover what the list and the pane show of them.

const row = (page: Page, title: string) =>
  page
    .locator('li[data-depth]')
    .filter({ has: page.getByRole('button', { name: `Task: ${title}`, exact: true }) })

const pane = (page: Page) => page.getByRole('dialog', { name: 'Task details' })

const openPane = async (page: Page, title: string) => {
  // The row opens the pane; the `Task: X` button inside it is the status marker.
  await openRow(page, title)
  await expect(pane(page).locator('[data-detail-title]')).toHaveValue(title)
}

/** The pane's dependency lists, which are the only place an edge can be removed. */
const waitingFor = (page: Page) => pane(page).locator('[data-blocked-by] li')
const inTheWayOf = (page: Page) => pane(page).locator('[data-blocks] li')
/** The picker Waiting on's Add opens. */
const waitsOn = (page: Page) => page.getByRole('dialog').filter({ hasText: 'waits on' })

test('a blocked row names what is in the way, and finishing that frees it', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const ci = await makeTask(page, pid, '跑通 CI')
  const ship = await makeTask(page, pid, '发 v0.8.0', { dueAt: `${dayOffset(-3)}T12:00:00Z` })
  const dep = await page.request.put(`/api/v1/tasks/${ship}/dependencies/${ci}`, { headers: WEB })
  expect(dep.status()).toBe(204)
  await openTree(page, pid)

  // Named, not merely marked, so nobody has to click to find out.
  await expect(row(page, '发 v0.8.0').locator('[data-row-title]')).toHaveAttribute(
    'title',
    '发 v0.8.0\nBlocked by “跑通 CI”',
  )
  // Still listed, and it says what it waits on: a list that drops tasks cannot be trusted.
  await expect(row(page, '发 v0.8.0')).toBeVisible()
  await expect(row(page, '发 v0.8.0').locator('[data-row-waiting]')).toHaveText(
    'Waiting on 跑通 CI',
  )
  // Its deadline is no less close for that.
  await expect(row(page, '发 v0.8.0').locator('[data-row-due="late"]')).toBeVisible()
  await expect(row(page, '发 v0.8.0').locator('[data-waiting-badge]')).toBeVisible()

  // Finishing the blocker is the only write. Nothing touches the waiting task.
  await openPane(page, '跑通 CI')
  await setDetailStatus(page, 'Done')

  await expect(row(page, '发 v0.8.0').locator('[data-row-waiting]')).toHaveCount(0)
  // The whole title still, with nothing in the way after it.
  await expect(row(page, '发 v0.8.0').locator('[data-row-title]')).toHaveAttribute(
    'title',
    '发 v0.8.0',
  )
  await expect(row(page, '发 v0.8.0').locator('[data-waiting-badge]')).toHaveCount(0)
})

test('a row waiting on several names the first, and all of them to the keyboard', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const ship = await makeTask(page, pid, 'Ship it')
  for (const title of ['Run the checks', 'Write the notes', 'Ask Sam']) {
    const id = await makeTask(page, pid, title)
    await page.request.put(`/api/v1/tasks/${ship}/dependencies/${id}`, { headers: WEB })
  }
  await openTree(page, pid)

  const line = row(page, 'Ship it').locator('[data-row-waiting]')
  await expect(line).toContainText(/^Waiting on .+and 2 more/)
  for (const title of ['Run the checks', 'Write the notes', 'Ask Sam'])
    await expect(line).toHaveAttribute('title', new RegExp(title))
  const names = line.locator('[data-waiting-names]')
  await expect(names).toBeHidden()
  await page.getByRole('button', { name: 'Task: Run the checks' }).focus()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('button', { name: 'Task: Ship it' })).toBeFocused()
  await expect(names).toBeVisible()

  await page.getByRole('tab', { name: 'Board' }).click()
  const card = page.locator('[data-board-card]').filter({ hasText: 'Ship it' })
  await expect(card.locator('[data-row-waiting]')).toContainText(/^Waiting on .+and 2 more/)
})

test('a dependency is added by searching, and it reaches into another project', async ({
  page,
}) => {
  await registerFreshUser(page)
  const other = await makeProject(page, 'rrgen')
  await makeTask(page, other, '跑通 rrgen 的 CI')
  const mine = await makeProject(page, 'CTWS')
  await makeTask(page, mine, '发 v0.8.0')
  await openTree(page, mine)

  await openPane(page, '发 v0.8.0')
  // With none, the row is there and says how to choose one, as the other fields do.
  await expect(pane(page).getByText('Waiting on', { exact: true })).toBeVisible()
  await pane(page).getByRole('button', { name: 'Choose a task' }).click()
  // From the keyboard alone: type, and Enter takes the first.
  const search = waitsOn(page).getByRole('combobox', { name: 'Search' })
  // The answer for these words, not the likely few shown before any were typed.
  const answered = page.waitForResponse(
    (r) => r.url().includes('view=candidates') && r.url().includes('rrgen') && r.ok(),
  )
  await search.fill('rrgen')
  await answered
  await expect(waitsOn(page).getByRole('option', { name: /跑通 rrgen 的 CI/ })).toBeVisible()
  await search.press('Enter')
  await expect(waitsOn(page)).toHaveCount(0)

  // The pane says which project the other end is in: a dependency that crosses projects is the
  // usual case here, and a bare title would not say where to go looking.
  await expect(waitingFor(page)).toContainText(['跑通 rrgen 的 CI'])
  await expect(pane(page).getByText('Waiting on', { exact: true })).toBeVisible()
  await expect(waitingFor(page).first()).toContainText('rrgen')
  await expect(row(page, '发 v0.8.0').locator('[data-row-title]')).toHaveAttribute(
    'title',
    '发 v0.8.0\nBlocked by “跑通 rrgen 的 CI”',
  )
})

test('on a phone a waiting task says on what, in its project and among all tasks', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving')
  const lease = await makeTask(page, pid, 'Sign the lease')
  const van = await makeTask(page, pid, 'Book a van')
  await page.request.put(`/api/v1/tasks/${van}/dependencies/${lease}`, { headers: WEB })
  for (const at of [`/projects/${pid}`, '/tasks', '/tasks?waiting=1']) {
    await page.goto(at)
    const waiting = page
      .locator('[data-phone-tree-row]')
      .filter({ hasText: 'Waiting on Sign the lease' })
    await expect(waiting).toHaveCount(1)
    await expect(waiting).toContainText('Book a van')
  }
})

test('the search never offers the task itself', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  await makeTask(page, pid, '配色重做')
  await makeTask(page, pid, '配色重做的收尾')
  await openTree(page, pid)

  await openPane(page, '配色重做的收尾')
  await taskMore(page, 'Waiting on…')
  await waitsOn(page).getByRole('combobox', { name: 'Search' }).fill('配色重做')

  // Both titles match the query, so the count is the assertion: one candidate, the sibling.
  const candidates = waitsOn(page).getByRole('option')
  await expect(candidates).toHaveCount(1)
  await expect(candidates).toContainText('配色重做')
  await expect(candidates).not.toContainText('配色重做的收尾')
})

test('a dependency is removed from the pane, and the row stops waiting', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const ci = await makeTask(page, pid, '跑通 CI')
  const ship = await makeTask(page, pid, '发 v0.8.0')
  await page.request.put(`/api/v1/tasks/${ship}/dependencies/${ci}`, { headers: WEB })
  await openTree(page, pid)

  await openPane(page, '发 v0.8.0')
  await expect(waitingFor(page)).toHaveCount(1)
  // The project is named only when it is a different one.
  await expect(waitingFor(page).first()).not.toContainText('改版')
  await pane(page).getByRole('button', { name: 'Stop waiting on “跑通 CI”' }).click()
  await expect(waitingFor(page)).toHaveCount(0)
  await expect(row(page, '发 v0.8.0').locator('[data-row-waiting]')).toHaveCount(0)
  // The whole title still, with nothing in the way after it.
  await expect(row(page, '发 v0.8.0').locator('[data-row-title]')).toHaveAttribute(
    'title',
    '发 v0.8.0',
  )
})

test('a dependency removal that fails says so', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Stuck')
  const ci = await makeTask(page, pid, 'Green CI')
  const ship = await makeTask(page, pid, 'Ship it')
  await page.request.put(`/api/v1/tasks/${ship}/dependencies/${ci}`, { headers: WEB })
  await openTree(page, pid)
  await openPane(page, 'Ship it')
  await page.route('**/api/v1/tasks/*/dependencies/*', (r) =>
    r.request().method() === 'DELETE' ? r.fulfill({ status: 500, body: '{}' }) : r.continue(),
  )
  await pane(page).getByRole('button', { name: 'Stop waiting on “Green CI”' }).click()
  await expect(pane(page).getByRole('alert')).toContainText('Couldn’t stop waiting on that task')
  await expect(waitingFor(page)).toHaveCount(1)
})

test('the other end shows the edge too, and offers no way to undo it from there', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const ci = await makeTask(page, pid, '跑通 CI')
  const ship = await makeTask(page, pid, '发 v0.8.0')
  await page.request.put(`/api/v1/tasks/${ship}/dependencies/${ci}`, { headers: WEB })
  await openTree(page, pid)

  await openPane(page, '跑通 CI')
  await expect(inTheWayOf(page)).toContainText(['发 v0.8.0'])
  // The edge belongs to the waiting task. Removing it from here would be editing a task that is
  // not open.
  await expect(pane(page).getByRole('button', { name: /Stop waiting on/ })).toHaveCount(0)
})

test('a loop is refused in words, not by silently doing nothing', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const a = await makeTask(page, pid, '搭脚手架')
  const b = await makeTask(page, pid, '接上后端')
  await page.request.put(`/api/v1/tasks/${b}/dependencies/${a}`, { headers: WEB })
  await openTree(page, pid)

  // A waiting for B would close the loop.
  await openPane(page, '搭脚手架')
  await taskMore(page, 'Waiting on…')
  await waitsOn(page).getByRole('combobox', { name: 'Search' }).fill('接上后端')
  await waitsOn(page)
    .getByRole('option', { name: /接上后端/ })
    .click()

  // Said where the pick was made, which stays open to pick again.
  await expect(waitsOn(page)).toContainText('That would leave the two waiting on each other')
  await expect(waitingFor(page)).toHaveCount(0)
})

test('on a phone the whole name of what a task waits on can be read', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const long =
    'Ask the agent which of the two flats the owner would let from the first of next month, and for how long'
  const ask = await makeTask(page, pid, long)
  const sign = await makeTask(page, pid, 'Sign the lease')
  await page.request.put(`/api/v1/tasks/${sign}/dependencies/${ask}`, { headers: WEB })
  await page.goto(`/projects/${pid}`)
  const waiting = page.locator('[data-row-waiting]')
  // Two lines in the list.
  const line = waiting.locator('span').first()
  await expect(line).toContainText(long)
  expect(
    await line.evaluate((el) => el.getClientRects().length && el.clientHeight),
  ).toBeGreaterThan(25)
  // All of it in the task, a tap away.
  await waiting.click()
  const name = page.locator('[data-blocked-by]').getByTitle(long)
  await expect(name).toBeVisible()
  expect(
    await name.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1,
    ),
  ).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('what a task waits on can be undone, set or taken away', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving')
  const prices = await makeTask(page, pid, 'Get three prices')
  const van = await makeTask(page, pid, 'Book the van')
  await page.goto(`/projects/${pid}?task=${van}`)
  await pane(page).getByRole('button', { name: 'Choose a task' }).click()
  await waitsOn(page).getByRole('combobox').fill('Get three')
  await waitsOn(page)
    .getByRole('option', { name: /Get three prices/ })
    .click()
  await expect(waitingFor(page)).toHaveCount(1)
  await expect(page.getByText('Waiting on “Get three prices”')).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(waitingFor(page)).toHaveCount(0)

  await page.request.put(`/api/v1/tasks/${van}/dependencies/${prices}`, { headers: WEB })
  await page.reload()
  await pane(page).getByRole('button', { name: 'Stop waiting on “Get three prices”' }).click()
  await expect(waitingFor(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(waitingFor(page)).toHaveCount(1)
})
