import { expect, type Page, test } from '@playwright/test'
import { dayOffset } from './days'
import {
  makeProject,
  makeReading,
  makeTask,
  openRow,
  registerFreshUser,
  serverTasks,
  taskMore,
  WEB,
} from './helpers'

// Taking back a delete: by Undo, by Ctrl Z, from the page of the deleted thing and from the list.
// Tasks against the server; what a page does once it is left, on prepared answers.

const PHONE = { width: 390, height: 844 }
const LIST = '/settings/deleted'
const foot = (page: Page) => page.locator('[data-toast]')
const press = (page: Page, name: string) =>
  foot(page).getByRole('button', { name, exact: true }).click()
const card = (page: Page) => page.locator('[data-deleted-notice]')
const row = (page: Page, title: string) => page.locator('[data-deletion]', { hasText: title })
const titles = async (page: Page, project: string) =>
  (await serverTasks(page, project)).map((t) => t.title).sort()

const removeTask = async (page: Page, id: string, series: 'keep' | 'stop' = 'stop') => {
  const gone = await page.request.delete(`/api/v1/tasks/${id}?series=${series}`, { headers: WEB })
  expect(gone.ok()).toBe(true)
}

async function deleteRow(page: Page, title: string, button = 'Delete') {
  await openRow(page, title)
  await taskMore(page, 'Delete…')
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('You can get it back for 30 days.')
  await ask.getByRole('button', { name: button, exact: true }).click()
  await expect(foot(page)).toContainText(`Deleted ${title}`)
}

test('Undo brings a task back with its subtasks, where it was', async ({ page }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Move to Hackney')
  const root = await makeTask(page, project, 'Sign the new lease')
  const kid = await makeTask(page, project, 'Call the bank', {}, root)
  await makeTask(page, project, 'Get a statement', {}, kid)
  await makeTask(page, project, 'Pack')
  await page.goto(`/projects/${project}`)
  await deleteRow(page, 'Sign the new lease')
  expect(await titles(page, project)).toEqual(['Pack'])
  await press(page, 'Undo')
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Sign the new lease' }).first(),
  ).toBeVisible()
  expect(await titles(page, project)).toEqual([
    'Call the bank',
    'Get a statement',
    'Pack',
    'Sign the new lease',
  ])
  // In its place, with nothing more to say.
  await expect(foot(page)).toHaveCount(0)
  await page.goto(LIST)
  await expect(page.getByText('Nothing deleted in the last 30 days.')).toBeVisible()
})

test('Ctrl Z takes a delete back once its line has gone', async ({ page }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Move to Hackney')
  await makeTask(page, project, 'Pack')
  await makeTask(page, project, 'Call the bank')
  await page.goto(`/projects/${project}`)
  await deleteRow(page, 'Pack')
  await page.mouse.move(5, 5)
  await expect(foot(page)).toHaveCount(0, { timeout: 15_000 })
  await page.keyboard.press('ControlOrMeta+z')
  await expect(foot(page)).toContainText('Taken back')
  await expect.poll(() => titles(page, project)).toEqual(['Call the bank', 'Pack'])
})

test('Undo after going elsewhere stays there and says what came back', async ({ page }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Move to Hackney')
  await makeTask(page, project, 'Pack')
  await page.goto(`/projects/${project}`)
  await deleteRow(page, 'Pack')
  await page
    .getByRole('navigation', { name: 'Modules' })
    .getByRole('link', { name: /^Notes/ })
    .click()
  await expect(page).toHaveURL(/\/notes/)
  await press(page, 'Undo')
  await expect(foot(page)).toContainText('Restored Pack in Move to Hackney')
  await expect(page).toHaveURL(/\/notes/)
  await press(page, 'Open')
  await expect(page).toHaveURL(new RegExp(`/projects/${project}`))
})

test('the list says what went with a task, and a task whose project is gone comes to Inbox', async ({
  page,
}) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Old flat')
  const task = await makeTask(page, project, 'Measure the windows')
  await makeTask(page, project, 'Find a tape', {}, task)
  await removeTask(page, task)
  const gone = await page.request.delete(`/api/v1/projects/${project}`, { headers: WEB })
  expect(gone.ok()).toBe(true)
  await page.goto(LIST)
  await expect(row(page, 'Measure the windows')).toContainText('Task in Old flat, with 1 subtask')
  await expect(row(page, 'Measure the windows')).toContainText('30 days')
  await page.getByRole('button', { name: 'Restore Measure the windows' }).click()
  await expect(foot(page)).toContainText(
    'Restored Measure the windows to Inbox. Its project is gone.',
  )
  await press(page, 'Open')
  await expect(page).toHaveURL(/\/projects\/.+task=/)
  await expect(page.getByRole('main').getByText('Measure the windows').first()).toBeVisible()
})

test('a repeating task takes the next one away again, or leaves it if it was changed', async ({
  page,
}) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Home')
  await makeTask(page, project, 'Pay the rent', {
    scheduledOn: dayOffset(0),
    repeat: { kind: 'rule', rule: 'FREQ=MONTHLY' },
  })
  await page.goto(`/projects/${project}`)
  await deleteRow(page, 'Pay the rent', 'Delete this one')
  await expect.poll(async () => (await serverTasks(page, project)).length).toBe(1)
  const next = (await serverTasks(page, project))[0]!
  await press(page, 'Undo')
  await expect
    .poll(async () => (await serverTasks(page, project)).map((t) => t.id))
    .not.toContain(next.id)

  await deleteRow(page, 'Pay the rent', 'Delete this one')
  const later = (await serverTasks(page, project))[0]!
  const changed = await page.request.patch(`/api/v1/tasks/${later.id}`, {
    headers: WEB,
    data: { title: 'Pay the new rent' },
  })
  expect(changed.ok()).toBe(true)
  await press(page, 'Undo')
  await expect(foot(page)).toContainText(
    'Restored Pay the rent. It does not repeat; the next one does.',
  )
  expect(await titles(page, project)).toEqual(['Pay the new rent', 'Pay the rent'])
})

test('two windows: each says what became of it in the other', async ({ page, context }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Home')
  for (const title of ['First', 'Second', 'Third'])
    await removeTask(page, await makeTask(page, project, title))
  await page.goto(LIST)
  await expect(page.locator('[data-deletion]')).toHaveCount(3)
  const other = await context.newPage()
  await other.goto(LIST)
  await expect(other.locator('[data-deletion]')).toHaveCount(3)

  // Restored there: here it is a good restore too.
  await other.getByRole('button', { name: 'Restore First' }).click()
  await expect(foot(other)).toContainText('Restored First in Home')
  await page.getByRole('button', { name: 'Restore First' }).click()
  await expect(foot(page)).toContainText('Restored First')
  await expect(row(page, 'First')).toHaveCount(0)

  // Gone for ever there: here it says so, and the row goes.
  await other.getByRole('button', { name: 'More for Second' }).click()
  await other.getByRole('menuitem', { name: 'Delete for ever…' }).click()
  await other.getByRole('button', { name: 'Delete for ever' }).click()
  await expect(foot(other)).toContainText('Second is gone for ever.')
  await page.getByRole('button', { name: 'Restore Second' }).click()
  await expect(foot(page)).toContainText('Second is gone for ever.')
  await expect(row(page, 'Second')).toHaveCount(0)
  await expect(row(page, 'Third')).toBeVisible()
  expect(await titles(page, project)).toEqual(['First'])
})

test('the page of a deleted task brings it back', async ({ page }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Move to Hackney')
  const task = await makeTask(page, project, 'Sign the new lease')
  const kid = await makeTask(page, project, 'Call the bank', {}, task)
  await removeTask(page, task)
  // Deleted with its parent, it comes back with it.
  await page.goto(`/tasks/${kid}`)
  await expect(card(page)).toContainText(
    /It was deleted with Sign the new lease\. Restore brings back Sign the new lease and all its subtasks\. You can do this until .+\./,
  )
  await expect(card(page).getByRole('link', { name: 'Open Tasks' })).toBeVisible()
  await expect(card(page).getByRole('button')).toHaveText('Restore Sign the new lease')

  await page.goto(`/tasks/${task}`)
  await expect(card(page)).toContainText('This task was deleted on')
  await expect(card(page)).toContainText(
    /It was in .*Move to Hackney\. You can get it back until .+\./,
  )
  await expect(card(page).getByRole('link', { name: 'Open Move to Hackney' })).toBeVisible()
  await card(page).getByRole('button', { name: 'Restore' }).click()
  await expect(page).toHaveURL(new RegExp(`/projects/${project}\\?task=${task}`))
  await expect(foot(page)).toHaveText('Restored Sign the new lease in Move to Hackney')
  expect(await titles(page, project)).toEqual(['Call the bank', 'Sign the new lease'])
})

test('deleted for ever, the page keeps no name and offers no Restore', async ({ page }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Move to Hackney')
  const task = await makeTask(page, project, 'Sign the new lease')
  await removeTask(page, task)
  await page.goto(LIST)
  await page.getByRole('button', { name: 'Empty…' }).click()
  await page.getByRole('button', { name: 'Delete for ever' }).click()
  await expect(foot(page)).toHaveText('Sign the new lease is gone for ever.')
  await page.goto(`/tasks/${task}`)
  await expect(card(page)).toContainText('This task was deleted on')
  await expect(card(page)).not.toContainText('Sign the new lease')
  await expect(card(page)).not.toContainText('Move to Hackney')
  await expect(card(page).getByRole('button')).toHaveCount(0)
  await expect(card(page).getByRole('link', { name: 'Open Tasks' })).toBeVisible()
})

test('on a phone the card’s buttons take the whole width', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await registerFreshUser(page)
  const project = await makeProject(page, 'Move to Hackney')
  const task = await makeTask(page, project, 'Sign the new lease')
  await removeTask(page, task)
  await page.goto(`/tasks/${task}`)
  const inside = (await card(page).boundingBox())!.width - 42
  for (const button of [card(page).getByRole('button'), card(page).getByRole('link')]) {
    const box = (await button.boundingBox())!
    expect(Math.abs(box.width - inside)).toBeLessThanOrEqual(1)
    expect(box.height).toBeGreaterThanOrEqual(44)
  }
})

test.describe('a page left by its delete', () => {
  /** A reading item whose delete and restore are answered here; it is never really gone. */
  async function deletedItem(page: Page, back: Record<string, unknown> = {}) {
    await registerFreshUser(page)
    const id = await makeReading(page, { kind: 'book', title: 'Thinking in Systems' })
    const answers = { restore: 200 }
    await page.route(`**/api/v1/reading/${id}`, (route) =>
      route.request().method() === 'DELETE'
        ? route.fulfill({
            json: { undo: { deletionId: crypto.randomUUID(), until: '2099-01-01T00:00:00.000Z' } },
          })
        : route.fallback(),
    )
    await page.route('**/api/v1/deletions/*/restore', (route) =>
      answers.restore === 200
        ? route.fulfill({
            json: {
              type: 'reading',
              objectId: id,
              title: 'Thinking in Systems',
              in: null,
              archived: false,
              meeting: null,
              elsewhere: null,
              renamedFrom: null,
              repeatsNoMore: false,
              seriesStays: false,
              personLeft: null,
              leftElsewhere: 0,
              missingConnections: 0,
              ...back,
            },
          })
        : route.fulfill({ status: answers.restore, json: { type: 'about:blank', title: 'No' } }),
    )
    await page.goto(`/reading/${id}`)
    await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).first().click()
    await page.getByRole('menuitem', { name: /^Delete/ }).click()
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: /^Delete/ })
      .click()
    await expect(page).toHaveURL(/\/reading$/)
    await expect(foot(page)).toContainText('Deleted Thinking in Systems')
    return { id, answers }
  }
  const title = (page: Page) => page.getByRole('heading', { level: 1, name: 'Thinking in Systems' })

  test('Undo opens it again, with the focus on its title', async ({ page }) => {
    const { id } = await deletedItem(page)
    await press(page, 'Undo')
    await expect(page).toHaveURL(new RegExp(`/reading/${id}$`))
    await expect(title(page)).toBeFocused()
    await expect(foot(page)).toHaveCount(0)
  })

  test('what is not as it was is said on it', async ({ page }) => {
    const { id } = await deletedItem(page, { missingConnections: 2 })
    await press(page, 'Undo')
    await expect(page).toHaveURL(new RegExp(`/reading/${id}$`))
    await expect(foot(page)).toHaveText(
      'Restored Thinking in Systems. 2 connections are missing: the other things are deleted.',
    )
  })

  test('gone for ever, Undo says so; failed, it can be tried again', async ({ page }) => {
    const { id, answers } = await deletedItem(page)
    answers.restore = 503
    await press(page, 'Undo')
    await expect(foot(page)).toContainText('Couldn’t restore Thinking in Systems.')
    answers.restore = 404
    await press(page, 'Try again')
    await expect(foot(page)).toHaveText('That can no longer be undone.')
    await expect(page).not.toHaveURL(new RegExp(id))
  })
})
