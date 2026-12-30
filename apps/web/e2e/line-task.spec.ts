import { expect, test, type Page } from '@playwright/test'
import {
  apiPost,
  makeProject,
  makeTask,
  openTaskPane,
  registerFreshUser,
  serverTasks,
  taskNotes,
  WEB,
} from './helpers'

/**
 * A line of a text becomes a task: by its key, by the grip beside it, and by search. The line
 * keeps its words and its box, and says the task after them.
 */

const editor = (page: Page) => page.getByRole('textbox', { name: 'Note' })
const BODY = ['# Plan', '', '- [ ] Draft the **brief**', '- [ ] Ask Sam', 'Plain words'].join('\n')

async function openNote(page: Page): Promise<string> {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/notes', { title: 'Prep', body: BODY })
  await page.goto(`/notes/${id}`)
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  return id
}

/** Every task there is, by name. */
async function names(page: Page): Promise<string[]> {
  const res = await page.request.get('/api/v1/projects', { headers: WEB })
  const { projects } = (await res.json()) as { projects: { id: string }[] }
  const all = await Promise.all(projects.map((p) => serverTasks(page, p.id)))
  return all
    .flat()
    .map((t) => t.title)
    .sort()
}

test('Ctrl Shift Enter makes the line a task, and the foot opens it', async ({ page }) => {
  const id = await openNote(page)
  await editor(page).getByText('Draft the').click()
  await page.keyboard.press('ControlOrMeta+Shift+Enter')
  await expect(page.getByText('Task added to Inbox')).toBeVisible()
  await expect(editor(page).locator('.cm-md-made')).toHaveCount(1)
  await expect(editor(page).locator('.cm-md-made')).toHaveCount(0)
  expect(await names(page)).toEqual(['Draft the brief'])
  await expect
    .poll(async () => {
      const res = await page.request.get(`/api/v1/notes/${id}`, { headers: WEB })
      return ((await res.json()) as { body: string }).body
    })
    .toMatch(
      /- \[ \] Draft the \*\*brief\*\* \[@Draft the brief\]\(ctws:\/\/task\/[0-9a-f-]{36}\)\n- \[ \] Ask Sam/,
    )
  // The line says its task already: asked again, it makes no second one.
  await page.keyboard.press('ControlOrMeta+Shift+Enter')
  await editor(page).getByText('Ask Sam').click()
  await page.keyboard.press('ControlOrMeta+Shift+Enter')
  await expect.poll(() => names(page)).toEqual(['Ask Sam', 'Draft the brief'])
  // The foot's Open is this one's once its line says so.
  await expect(editor(page).locator('.cm-md-made', { hasText: 'Ask Sam' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('Ask Sam')
})

test('the grip beside the line makes it a task, a heading, a list, or nothing', async ({
  page,
}) => {
  await openNote(page)
  const grip = page.getByRole('button', { name: 'This line' })
  await editor(page).getByText('Plain words').click()
  await grip.click()
  await expect(page.getByRole('menuitem')).toHaveText([
    /^Make a task/,
    /^Add a link…/,
    'Turn into heading',
    'Turn into list',
    'Delete line',
  ])
  await page.getByRole('menuitem', { name: /^Make a task/ }).click()
  await expect(page.getByText('Task added to Inbox')).toBeVisible()
  expect(await names(page)).toEqual(['Plain words'])
  await expect(editor(page)).toBeFocused()
  // It has its task now.
  await grip.click()
  await expect(page.getByRole('menuitem', { name: 'Delete line' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /^Make a task/ })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Delete line' }).click()
  await expect(editor(page)).not.toContainText('Plain words')
})

test('search makes a task of the line it was opened on', async ({ page }) => {
  await openNote(page)
  await editor(page).getByText('Ask Sam').click()
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('combobox', { name: 'Search' }).fill('>make a task')
  await page.getByRole('option', { name: /^Make a task/ }).click()
  await expect(page.getByText('Task added to Inbox')).toBeVisible()
  expect(await names(page)).toEqual(['Ask Sam'])
})

test('a line of a task’s notes goes to that task’s project', async ({ page }) => {
  await registerFreshUser(page)
  const atlas = await makeProject(page, 'Atlas')
  await makeTask(page, atlas, 'Move office', { notes: '- [ ] Find a van' })
  await openTaskPane(page, atlas, 'Move office')
  await (await taskNotes(page)).getByText('Find a van').click()
  await page.keyboard.press('ControlOrMeta+Shift+Enter')
  await expect(page.getByText('Task added to Atlas')).toBeVisible()
  expect((await serverTasks(page, atlas)).map((t) => t.title).sort()).toEqual([
    'Find a van',
    'Move office',
  ])
})

test('one that failed is tried again as the same task', async ({ page }) => {
  await openNote(page)
  // Made, but the answer is lost.
  let lost = true
  await page.route('**/api/v1/tasks', async (r) => {
    if (r.request().method() !== 'POST' || !lost) return r.continue()
    lost = false
    await r.fetch()
    await r.abort()
  })
  await editor(page).getByText('Ask Sam').click()
  await page.keyboard.press('ControlOrMeta+Shift+Enter')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(editor(page)).toContainText(/Ask Sam.*Ask Sam/)
  expect(await names(page)).toEqual(['Ask Sam'])
})
