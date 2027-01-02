import { expect, test, type Page } from '@playwright/test'
import {
  accountZone,
  dayInZone,
  makeProject,
  makeTask,
  openTree,
  registerFreshUser,
  serverTask,
  taskMoved,
  taskPatched,
} from './helpers'
import { dayOffset } from './days'

/**
 * A one-click edit answers at once and the save follows: finishing a task or moving its day can
 * be taken back from the line at the foot, or with Ctrl Z; a save that fails puts the row back
 * and offers to try again.
 */

// The line at the foot; dnd-kit keeps a live region of its own beside it.
const foot = (page: Page) => page.locator('[data-toast]')

test('a task finished on Today can be undone from the line at the foot', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '撤销')
  await makeTask(page, pid, '先做完', { status: 'in_progress' })
  await page.reload()
  const saved = taskPatched(page)
  await page
    .getByRole('button', { name: 'Mark “先做完” done' })
    .and(page.locator('[data-done-button]'))
    .click()
  await saved
  await expect(foot(page)).toContainText('Done')
  expect((await serverTask(page, pid, '先做完')).status).toBe('done')

  const back = taskPatched(page)
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await back
  await expect(foot(page)).toHaveCount(0)
  // Back where it was: in progress, not merely open.
  expect((await serverTask(page, pid, '先做完')).status).toBe('in_progress')
  await expect(page.getByRole('region', { name: 'In progress', exact: true })).toContainText(
    '先做完',
  )
})

test('a task finished while its save is on the way is not offered as ready', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '在路上')
  await makeTask(page, pid, '今天的', { scheduledOn: dayInZone(await accountZone(page)) })
  await makeTask(page, pid, '别的')
  await page.reload()
  const planned = page.getByRole('region', { name: 'Planned for today' })
  const ready = page.getByRole('region', { name: 'Ready to start' })
  // Both lists read before anything is said of them.
  await expect(planned.locator('[data-today-row]')).toHaveCount(1)
  await expect(ready).toContainText('别的')
  await expect(ready).not.toContainText('今天的')
  // The save is held until the check is done.
  let release = () => {}
  const held = new Promise<void>((r) => (release = r))
  await page.route('**/api/v1/tasks/*', async (route) => {
    if (route.request().method() === 'PATCH') await held
    await route.fallback()
  })
  const row = planned.locator('[data-today-row]').filter({ hasText: '今天的' })
  await row.focus()
  await page.keyboard.press('x')
  // Gone from the plan at once: drawn in the same pass as Ready to start, which must not take it up.
  await expect(row).toHaveCount(0)
  await expect(ready).toContainText('别的')
  await expect(ready).not.toContainText('今天的')
  release()
  await expect(foot(page)).toContainText('Done')
  await expect(ready).not.toContainText('今天的')
})

test('Ctrl Z takes back a planned day, and does nothing a second time', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '挪日子')
  await makeTask(page, pid, '排到今天')
  await page.reload()
  const moved = taskPatched(page)
  const plan = page
    .getByRole('region', { name: 'Ready to start' })
    .getByRole('button', { name: 'Plan “排到今天” for today' })
  await plan.click()
  await moved
  await expect(foot(page)).toContainText('Plan changed')
  expect((await serverTask(page, pid, '排到今天')).scheduledOn).toBe(dayOffset(0))

  const back = taskPatched(page)
  await page.locator('body').press('ControlOrMeta+z')
  await back
  expect((await serverTask(page, pid, '排到今天')).scheduledOn).toBeNull()
  await expect(foot(page)).toHaveCount(0)
  // Taken once: a second Ctrl Z finds nothing to send.
  let sent = false
  page.on('request', (r) => {
    if (r.method() === 'PATCH') sent = true
  })
  await page.locator('body').press('ControlOrMeta+z')
  await expect(plan).toBeVisible()
  expect(sent).toBe(false)
})

test('a save that fails puts the row back and offers to try again, then Undo', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '失败')
  await makeTask(page, pid, '存不上', { status: 'in_progress' })
  await page.reload()
  let refuse = true
  await page.route('**/api/v1/tasks/*', (route) =>
    refuse && route.request().method() === 'PATCH'
      ? route.fulfill({ status: 503, body: '' })
      : route.fallback(),
  )
  await page
    .getByRole('button', { name: 'Mark “存不上” done' })
    .and(page.locator('[data-done-button]'))
    .click()
  await expect(foot(page)).toContainText('Couldn’t save')
  const inProgress = page.getByRole('region', { name: 'In progress', exact: true })
  await expect(inProgress).toContainText('存不上')
  expect((await serverTask(page, pid, '存不上')).status).toBe('in_progress')

  refuse = false
  const saved = taskPatched(page)
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await saved
  expect((await serverTask(page, pid, '存不上')).status).toBe('done')

  // Gone through on the second try, it can be taken back as if it had on the first.
  await expect(foot(page)).toContainText('Done')
  const undone = taskPatched(page)
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await undone
  expect((await serverTask(page, pid, '存不上')).status).toBe('in_progress')
})

test('a status changed while offline is not shown, tried or sent later', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '离线')
  await makeTask(page, pid, '先别存')
  await page.goto(`/projects/${pid}`)
  const row = page.getByRole('button', { name: 'Task: 先别存', exact: true })
  await row.waitFor()
  // Offline it is refused before anything is shown, so it is never even tried.
  let tried = false
  page.on('request', (r) => {
    if (r.method() === 'PATCH') tried = true
  })
  await page.context().setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await row.hover()
  await page.getByRole('button', { name: 'Start “先别存”' }).click()
  await expect(foot(page)).toContainText('Offline. Nothing can be saved')
  await expect(foot(page).getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Start “先别存”' })).toBeAttached()

  // Back online, nothing held back is sent.
  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.waitForTimeout(1000)
  expect(tried).toBe(false)
  expect((await serverTask(page, pid, '先别存')).status).toBe('todo')
})

test('Try again while offline says so and leaves the page as it is', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '断网')
  await makeTask(page, pid, '再试', { status: 'in_progress' })
  await page.reload()
  await page.route('**/api/v1/tasks/*', (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({ status: 503, body: '' })
      : route.fallback(),
  )
  await page
    .getByRole('button', { name: 'Mark “再试” done' })
    .and(page.locator('[data-done-button]'))
    .click()
  await expect(foot(page)).toContainText('Couldn’t save')

  await page.context().setOffline(true)
  let sent = false
  page.on('request', (r) => {
    if (r.method() === 'PATCH') sent = true
  })
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await expect(foot(page)).toContainText('Offline. Nothing can be saved')
  const inProgress = page.getByRole('region', { name: 'In progress', exact: true })
  await expect(inProgress).toContainText('再试')
  expect(sent).toBe(false)
  await page.context().setOffline(false)
})

test('a row moved in the tree goes back where it was with Undo', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '挪位置')
  for (const title of ['one', 'two', 'three']) await makeTask(page, pid, title)
  await page.goto(`/projects/${pid}`)
  const rows = page.locator('[data-task-tree] li[data-depth]')
  await expect(rows).toHaveText([/one/, /two/, /three/])

  const moved = taskMoved(page)
  await page.getByRole('button', { name: 'Task: three', exact: true }).focus()
  await page.keyboard.press('Alt+ArrowUp')
  await moved
  await expect(rows).toHaveText([/one/, /three/, /two/])
  await expect(foot(page)).toContainText('Moved')

  const back = taskMoved(page)
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await back
  await expect(rows).toHaveText([/one/, /two/, /three/])
  await page.reload()
  await expect(rows).toHaveText([/one/, /two/, /three/])
})

/** What the row and the foot show at one instant: the instant the foot says `said`. */
const whenFootSays = async (page: Page, title: string, said: string) => {
  const seen = await page.waitForFunction(
    ([title, said]) => {
      if (!document.querySelector('[data-toast]')?.textContent?.includes(said!)) return null
      const row = [...document.querySelectorAll('[data-today-row]')].find(
        (el) => el.querySelector('[data-row-title]')?.textContent === title,
      )
      if (!row) return 'gone'
      return row.classList.contains('line-through') ? 'finished' : 'open'
    },
    [title, said],
  )
  return seen.jsonValue()
}

for (const { how, fails, said } of [
  { how: 'the server down', fails: 503, said: 'Couldn’t save' },
  { how: 'the server refusing', fails: 409, said: 'Not now' },
  { how: 'offline', fails: null, said: 'Offline. Nothing can be saved' },
]) {
  test(`a row on Today is put back as its failure is said: ${how}`, async ({ page }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, '同时')
    await makeTask(page, pid, '第一条', { status: 'in_progress' })
    await makeTask(page, pid, '第二条', { status: 'in_progress' })
    await page.reload()
    const row = page.locator('[data-today-row]').filter({ hasText: '第二条' })
    await row.focus()
    if (fails === null) await page.context().setOffline(true)
    else
      await page.route('**/api/v1/tasks/*', (route) =>
        route.request().method() === 'PATCH'
          ? route.fulfill({
              status: fails,
              contentType: 'application/problem+json',
              body: JSON.stringify({ title: 'Failed', status: fails, detail: 'Not now' }),
            })
          : route.fallback(),
      )
    await page.keyboard.press('x')
    expect(await whenFootSays(page, '第二条', said)).toBe('open')
    // Never off the page, so the keys are still on it.
    await expect(row).toBeFocused()
  })
}

test('a row finished on Today stays a moment, after an earlier try failed too', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '停留')
  await makeTask(page, pid, '再来一次', { status: 'in_progress' })
  await page.reload()
  let refuse = true
  await page.route('**/api/v1/tasks/*', (route) =>
    refuse && route.request().method() === 'PATCH'
      ? route.fulfill({ status: 503, body: '' })
      : route.fallback(),
  )
  const row = page.locator('[data-today-row]').filter({ hasText: '再来一次' })
  await row.focus()
  await page.keyboard.press('x')
  expect(await whenFootSays(page, '再来一次', 'Couldn’t save')).toBe('open')

  // Again within the failed try's own moment, which must not cut this one's short.
  await page.waitForTimeout(500)
  refuse = false
  // Timed in the page, from the key to the row going; listening before the key is pressed.
  const stayed = await page.evaluateHandle(() => {
    let from = 0
    document.addEventListener('keydown', () => (from = performance.now()), {
      once: true,
      capture: true,
    })
    const ms = new Promise<number>((resolve) => {
      new MutationObserver((_, self) => {
        if (!from || document.querySelector('[data-today-row]')) return
        self.disconnect()
        resolve(performance.now() - from)
      }).observe(document.body, { childList: true, subtree: true })
    })
    // In an object: a promise handed over bare is waited for.
    return { ms }
  })
  await page.keyboard.press('x')
  await expect(foot(page)).toContainText('Done')
  // 1500 ms is how long it is kept; a timer never fires early.
  expect(await stayed.evaluate((s) => s.ms)).toBeGreaterThan(1450)
  expect((await serverTask(page, pid, '再来一次')).status).toBe('done')
})

for (const { how, undo } of [
  { how: 'Undo', undo: (page: Page) => foot(page).getByRole('button', { name: 'Undo' }).click() },
  { how: 'Ctrl Z', undo: (page: Page) => page.keyboard.press('ControlOrMeta+z') },
]) {
  test(`a row finished on Today is as it was at once with ${how}`, async ({ page }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, '马上回来')
    await makeTask(page, pid, '点错了', { status: 'in_progress' })
    await page.reload()
    const row = page.locator('[data-today-row]').filter({ hasText: '点错了' })
    await row.focus()
    const saved = taskPatched(page)
    await page.keyboard.press('x')
    await saved
    // The save that takes it back is held: the row does not wait for it.
    let release = () => {}
    const held = new Promise<void>((r) => (release = r))
    await page.route('**/api/v1/tasks/*', async (route) => {
      if (route.request().method() === 'PATCH') await held
      await route.fallback()
    })
    await expect(row).toHaveClass(/line-through/)
    await undo(page)
    await expect(row).not.toHaveClass(/line-through/)
    // Past the moment a finished row stays, it is still there, and it is when the save is through.
    await page.waitForTimeout(1600)
    await expect(row).toHaveCount(1)
    const gone = await page.evaluateHandle(() => {
      const seen = { gone: false }
      new MutationObserver(() => {
        if (!document.querySelector('[data-today-row]')) seen.gone = true
      }).observe(document.body, { childList: true, subtree: true })
      return seen
    })
    const back = taskPatched(page)
    const read = page.waitForResponse((r) => r.url().includes('view=today'))
    release()
    await back
    await read
    await expect(row).toHaveCount(1)
    await expect(row).not.toHaveClass(/line-through/)
    await page.waitForTimeout(300)
    expect(await gone.evaluate((s) => s.gone)).toBe(false)
    expect((await serverTask(page, pid, '点错了')).status).toBe('in_progress')
  })
}

test('a task a row was moved under has its own status and plan again after Undo', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Indent')
  await makeTask(page, pid, 'under way', { status: 'in_progress', scheduledOn: dayOffset(1) })
  await makeTask(page, pid, 'slipped in')
  await openTree(page, pid)
  const own = async () => {
    const { status, scheduledOn } = await serverTask(page, pid, 'under way')
    return { status, scheduledOn }
  }

  const moved = taskMoved(page)
  await page.getByRole('button', { name: 'Task: slipped in', exact: true }).focus()
  await page.keyboard.press('Alt+ArrowRight')
  await moved
  // A parent now: its subtask's status, and no plan of its own.
  expect(await own()).toEqual({ status: 'todo', scheduledOn: null })

  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(own).toEqual({ status: 'in_progress', scheduledOn: dayOffset(1) })
  await expect(
    page.locator('li[data-depth]').filter({ hasText: 'under way' }).locator('[data-row-status]'),
  ).toHaveText('In progress')
})

test('an added subtask that is gone already still gives its parent back what it took', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Move house')
  await makeTask(page, pid, 'Pack', { status: 'in_progress' })
  await openTree(page, pid)
  await page.locator('[data-row-title]', { hasText: 'Pack' }).hover()
  await page.getByRole('button', { name: 'Add a subtask to “Pack”' }).click()
  await page.keyboard.type('Buy tape')
  await page.keyboard.press('Enter')
  await expect(foot(page)).toContainText('Added. “Pack” is no longer in progress')
  // The first delete goes through, and its answer is lost.
  let deletes = 0
  await page.route('**/api/v1/tasks/*', async (r) => {
    if (r.request().method() !== 'DELETE' || deletes++ > 0) return r.fallback()
    await r.fetch()
    return r.abort()
  })
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await expect.poll(async () => (await serverTask(page, pid, 'Pack')).status).toBe('in_progress')
  expect(deletes).toBe(2)
  await expect(foot(page)).toHaveCount(0)
})
