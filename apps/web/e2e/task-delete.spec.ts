import { expect, test, type Page } from '@playwright/test'
import {
  openDetail,
  makeProject,
  makeTask,
  registerFreshUser,
  serverTasks,
  WEB,
  openRow,
  taskMore,
} from './helpers'

// Deleting a task, and leaving its panel with something half typed. Every claim about
// what changed is checked against the server (a fresh GET) or a reload, so an implementation that
// only updates the screen cannot pass.

const nav = (page: Page) => page.getByRole('navigation', { name: 'Modules' })

// ------------------------------------------------------------------------------ task deletion

/** Opens a row's panel, whose "…" has Delete. */
async function openPanel(page: Page, title: string) {
  await openRow(page, title)
  await expect(page.getByRole('dialog')).toBeVisible()
}

test('deleting a parent states how many descendants go, cancel deletes nothing, confirm deletes all', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const root = await makeTask(page, pid, '大块')
  const kid1 = await makeTask(page, pid, '子一', {}, root)
  await makeTask(page, pid, '子二', {}, root)
  const grandchild = await makeTask(page, pid, '孙一', {}, kid1)
  await makeTask(page, pid, '旁观者')
  // What is on a subtask goes with it, and the question counts it.
  const saved = await page.request.post('/api/v1/resources', {
    headers: WEB,
    data: { owner: { type: 'task', id: kid1 }, url: 'https://example.com/plan' },
  })
  expect(saved.ok()).toBe(true)
  const reminded = await page.request.put(`/api/v1/reminders/task/${grandchild}`, {
    headers: WEB,
    data: { onDay: '2099-01-01' },
  })
  expect(reminded.ok()).toBe(true)
  await page.goto(`/projects/${pid}`)
  await page.getByRole('listitem').first().waitFor()

  const deletes: string[] = []
  page.on('request', (r) => r.method() === 'DELETE' && deletes.push(r.url()))

  await openPanel(page, '大块')
  await taskMore(page, 'Delete…')
  const ask = page.getByRole('alertdialog', { name: 'Confirm deleting this task' })
  // Two children and one grandchild: three, not two (direct children only) and not four.
  await expect(ask).toContainText(
    'Delete “大块” and its 3 subtasks? 1 web link and 1 reminder on it and its subtasks go too. You can get it back for 30 days.',
  )
  expect(deletes).toHaveLength(0) // the first click only asks

  // Cancel: nothing was deleted, on the server or on the screen, and the panel is still there.
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toHaveCount(0)
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(deletes).toHaveLength(0)
  expect((await serverTasks(page, pid)).map((t) => t.title).sort()).toEqual(
    ['大块', '子一', '子二', '孙一', '旁观者'].sort(),
  )

  // Escape is also "no", and it cancels the question rather than closing the panel.
  await taskMore(page, 'Delete…')
  await expect(ask).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(deletes).toHaveLength(0)
  expect(await serverTasks(page, pid)).toHaveLength(5)

  // Confirm: the whole subtree is gone on the server, the bystander is not.
  await taskMore(page, 'Delete…')
  await ask.getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(deletes).toHaveLength(1)
  expect((await serverTasks(page, pid)).map((t) => t.title)).toEqual(['旁观者'])
  await page.reload()
  await expect(page.getByRole('listitem')).toHaveCount(1)
  await expect(page.getByRole('main').getByText('旁观者')).toBeVisible()
  await expect(page.getByRole('main').getByText('大块')).toHaveCount(0)
})

test('deleting a leaf does not claim descendants, and works from the Today panel', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, '在做的', { status: 'in_progress' })
  await makeTask(page, pid, '另一个', { status: 'in_progress' })
  await page.goto('/today')
  await expect(page.locator('[data-today-row]')).toHaveCount(2)

  await page.locator('[data-today-row]').filter({ hasText: '在做的' }).click()
  await taskMore(page, 'Delete…')
  const ask = page.getByRole('alertdialog', { name: 'Confirm deleting this task' })
  await expect(ask).toContainText('Delete “在做的”? You can get it back for 30 days.')
  await expect(ask).not.toContainText('subtask')
  await ask.getByRole('button', { name: 'Delete' }).click()

  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-today-row]').filter({ hasText: '在做的' })).toHaveCount(0)
  await expect(page.getByText('另一个')).toBeVisible()
  expect((await serverTasks(page, pid)).map((t) => t.title)).toEqual(['另一个'])
  const today = (await (await page.request.get('/api/v1/tasks?view=today')).json()).tasks as {
    title: string
  }[]
  expect(today.map((t) => t.title)).toEqual(['另一个'])
})

// ------------------------------------------------------- the panel and navigation (lost edits)

test('leaving with something half typed keeps it: the title is saved, and no question is asked', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, '写方案')
  await page.goto('/projects')
  // Scoped to <main>: the left rail lists every project by name too.
  await page.getByRole('main').getByRole('link', { name: 'P', exact: true }).click()
  await page.getByRole('listitem').first().waitFor()
  await openPanel(page, '写方案')
  await page.getByLabel('Title').fill('写方案 v2')
  await nav(page).getByRole('link', { name: 'Today' }).click()
  await expect(page).toHaveURL(/\/today$/)
  await expect.poll(async () => (await serverTasks(page, pid))[0]!.title).toBe('写方案 v2')

  // The browser's Back takes the panel off the page without leaving the box first.
  await page.goBack()
  await page.getByLabel('Title').fill('写方案 v3')
  await page.goBack()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(async () => (await serverTasks(page, pid))[0]!.title).toBe('写方案 v3')
})

test('a task deleted in the inspector takes the inspector with it', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, '写方案')
  await page.goto(`/today?inspect=task:${id}`)
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector).toContainText('写方案')
  await taskMore(page, 'Delete…')
  await page
    .getByRole('alertdialog', { name: 'Confirm deleting this task' })
    .getByRole('button', { name: 'Delete' })
    .click()
  await expect(inspector).toHaveCount(0)
  await expect(page).not.toHaveURL(/inspect=/)
  expect(await serverTasks(page, pid)).toHaveLength(0)
})

/**
 * Every read of the task or its dependencies from now on, as "status path": once Delete is
 * pressed there should be none, since what they read is gone.
 */
function readsOf(page: Page, id: string): string[] {
  const asked: string[] = []
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname
    if (path.startsWith(`/api/v1/tasks/${id}`) && r.request().method() === 'GET')
      asked.push(`${r.status()} ${path}`)
  })
  return asked
}

test('deleted from its pane, a tree’s task hands focus to the row above, asked for no more', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const first = await makeTask(page, pid, '列提纲')
  const id = await makeTask(page, pid, '写方案')
  // Waiting on the row above, so what shows it reads its dependencies too.
  await page.request.put(`/api/v1/tasks/${id}/dependencies/${first}`, { headers: WEB })
  await makeTask(page, pid, '改稿')
  await page.goto(`/projects/${pid}`)
  await openDetail(page, '写方案')
  const pane = page.getByRole('dialog', { name: 'Task details' })
  await expect(pane).toContainText('写方案')
  await taskMore(page, 'Delete…')
  const asked = readsOf(page, id)
  await page
    .getByRole('alertdialog', { name: 'Confirm deleting this task' })
    .getByRole('button', { name: 'Delete' })
    .click()
  await expect(pane).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Task: 写方案', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Task: 列提纲', exact: true })).toBeFocused()
  expect(asked).toEqual([])
})

test('deleted in the inspector beside its tree, a task hands focus to the row above', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const first = await makeTask(page, pid, '列提纲')
  const id = await makeTask(page, pid, '写方案')
  // Waiting on the row above, so what shows it reads its dependencies too.
  await page.request.put(`/api/v1/tasks/${id}/dependencies/${first}`, { headers: WEB })
  await page.goto(`/projects/${pid}?inspect=task:${id}`)
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector).toContainText('写方案')
  await taskMore(page, 'Delete…')
  const asked = readsOf(page, id)
  await page
    .getByRole('alertdialog', { name: 'Confirm deleting this task' })
    .getByRole('button', { name: 'Delete' })
    .click()
  await expect(inspector).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Task: 写方案', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Task: 列提纲', exact: true })).toBeFocused()
  expect(asked).toEqual([])
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true })

  test('deleted from its sheet, a task hands focus to the row above, asked for no more', async ({
    page,
  }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, 'P')
    const first = await makeTask(page, pid, '列提纲')
    const id = await makeTask(page, pid, '写方案')
    await page.request.put(`/api/v1/tasks/${id}/dependencies/${first}`, { headers: WEB })
    await page.goto(`/projects/${pid}`)
    await page.locator(`[data-handle-id="${id}"]`).click()
    // On a phone the inspector is a sheet over the page.
    const sheet = page.getByRole('complementary', { name: 'Inspector' })
    await expect(sheet).toBeVisible()
    await taskMore(page, 'Delete…')
    const asked = readsOf(page, id)
    await page
      .getByRole('dialog')
      .last()
      .getByRole('button', { name: 'Delete', exact: true })
      .click()
    await expect(page.locator(`[data-handle-id="${id}"]`)).toHaveCount(0)
    await expect(page.locator(`[data-handle-id="${first}"]`)).toBeFocused()
    expect(asked).toEqual([])
  })
})
