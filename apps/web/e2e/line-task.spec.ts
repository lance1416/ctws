import { readFile } from 'node:fs/promises'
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
  // Its words are said once, on the cursor's line too; the task is on its tag.
  await expect(editor(page).getByRole('button', { name: 'Task: Draft the brief' })).toBeVisible()
  await expect(editor(page)).not.toContainText('@Draft')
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

for (const when of ['before the editor has arrived', 'in the editor'])
  test(`the key pressed ${when} waits for the projects to be known`, async ({ page }) => {
    await registerFreshUser(page)
    const { id } = await apiPost(page, '/notes', { title: 'Prep', body: '' })
    const hold = async (url: RegExp) => {
      let release = () => {}
      const held = new Promise<void>((r) => (release = r))
      await page.route(url, async (route) => {
        await held
        await route.continue()
      })
      return release
    }
    const arrive = await hold(/MarkdownEditor/)
    const tell = await hold(/\/api\/v1\/projects(\?|$)/)
    await page.goto(`/notes/${id}`)
    await page.locator('textarea[aria-label="Note"]').click()
    await page.keyboard.type('Buy boxes')
    const text = page.locator('.cm-content[aria-label="Note"]')
    if (when === 'in the editor') {
      arrive()
      await expect(text).toBeFocused()
    }
    await page.keyboard.press('ControlOrMeta+Shift+Enter')
    arrive()
    await expect(text).toBeFocused()
    await page.keyboard.press('Enter')
    await page.keyboard.type('Then rest')
    tell()
    await expect.poll(() => names(page)).toEqual(['Buy boxes'])
    await expect
      .poll(async () => {
        const res = await page.request.get(`/api/v1/notes/${id}`, { headers: WEB })
        return ((await res.json()) as { body: string }).body
      })
      .toMatch(/^Buy boxes \[@Buy boxes\]\(ctws:\/\/task\/[\da-f-]{36}\)\nThen rest$/)
  })

test('with the projects unread the key says so, and Try again reads them', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/notes', { title: 'Prep', body: 'Buy boxes' })
  let isDown = true
  let reads = 0
  await page.route(/\/api\/v1\/projects(\?|$)/, (route) => {
    reads += 1
    return isDown ? route.fulfill({ status: 500 }) : route.continue()
  })
  await page.goto(`/notes/${id}`)
  await page.locator('.cm-content[aria-label="Note"]').click()
  await page.keyboard.press('ControlOrMeta+Shift+Enter')
  const again = page.getByRole('button', { name: 'Try again', exact: true })
  await expect(page.getByText('Couldn’t save')).toBeVisible({ timeout: 15_000 })
  // Still unread, it says so again: each read is tried twice before it has failed.
  const before = reads
  await again.click()
  await expect.poll(() => reads, { timeout: 15_000 }).toBe(before + 2)
  await expect(page.getByText('Couldn’t save')).toBeVisible({ timeout: 15_000 })
  expect(await names(page)).toEqual([])
  isDown = false
  await again.click()
  await expect(page.getByText('Task added to Inbox')).toBeVisible()
  await expect.poll(() => names(page)).toEqual(['Buy boxes'])
  await expect(editor(page).getByRole('button', { name: 'Task: Buy boxes' })).toBeVisible()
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
  await expect(editor(page).getByRole('button', { name: 'Task: Ask Sam' })).toBeVisible()
  expect(await names(page)).toEqual(['Ask Sam'])
})

test('the tag says only Task until the task has another name, and opens it', async ({ page }) => {
  const id = await openNote(page)
  await editor(page).getByText('Ask Sam').click()
  await page.keyboard.press('ControlOrMeta+Shift+Enter')
  const tag = editor(page).locator('button[data-mention="task"]')
  await expect(tag).toHaveAccessibleName('Task: Ask Sam')
  await tag.click()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('Ask Sam')

  const body = async () => {
    const res = await page.request.get(`/api/v1/notes/${id}`, { headers: WEB })
    return ((await res.json()) as { body: string }).body
  }
  const ADDRESS = /ctws:\/\/task\/([0-9a-f-]{36})/
  await expect.poll(body).toMatch(ADDRESS)
  const renamed = await page.request.patch(`/api/v1/tasks/${ADDRESS.exec(await body())![1]!}`, {
    headers: WEB,
    data: { title: 'Email two references to Priya' },
  })
  expect(renamed.ok()).toBe(true)
  await page.goto(`/notes/${id}`)
  await expect(tag).toHaveText('Email two references to Priya')
  await expect(editor(page)).toContainText('Ask Sam')

  // The file keeps the words as they were written.
  await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
  const file = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Download .md' }).click()
  expect(await readFile(await (await file).path(), 'utf8')).toMatch(/Ask Sam .*Ask Sam/)
})

test('the words of a tag stand on the line’s, and the line is no higher for it', async ({
  page,
}) => {
  await openNote(page)
  await editor(page).getByText('Ask Sam').click()
  const line = editor(page).locator('.cm-line').filter({ hasText: 'Ask Sam' })
  const without = (await line.boundingBox())!.height
  await page.keyboard.press('ControlOrMeta+Shift+Enter')
  const tag = line.locator('button[data-mention="task"]')
  await expect(tag).toBeVisible()
  expect((await line.boundingBox())!.height).toBe(without)
  // Where a letter put next to each ends: its baseline.
  const apart = await tag.evaluate((el) => {
    const at = (beside: Element) => {
      const mark = document.createElement('span')
      mark.style.cssText = 'display:inline-block;width:1px;height:0'
      beside.append(mark)
      const { bottom } = mark.getBoundingClientRect()
      mark.remove()
      return bottom
    }
    const copy = el.closest('.cm-line')!.cloneNode(true) as HTMLElement
    el.closest('.cm-content')!.parentElement!.append(copy)
    const off = at(copy.querySelector('button [aria-hidden="true"]:not(svg)')!) - at(copy)
    copy.remove()
    return Math.abs(off)
  })
  expect(apart).toBeLessThanOrEqual(0.5)
})

const CODE = ['```sh', 'pnpm build', '```', 'After the block'].join('\n')

test('a line of code takes no task, link or mark; the line after the block does', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/notes', { title: 'Flow', body: CODE })
  await page.goto(`/notes/${id}`)
  const text = page.locator('[data-markdown-editor] .cm-content')
  // Not the text box that stands there until the editor has arrived.
  await text.getByText('pnpm build').click()
  // The line of code, then the fence that opens it and the one that closes it.
  for (const moves of [[], ['ArrowUp'], ['ArrowDown', 'ArrowDown']]) {
    for (const key of moves) await page.keyboard.press(key)
    for (const key of ['Shift+Enter', 'b', 'i', 'Shift+k'])
      await page.keyboard.press(`ControlOrMeta+${key}`)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByRole('button', { name: 'This line' }).click()
    await expect(page.getByRole('menuitem')).toHaveText([/Delete line/])
    await page.keyboard.press('Escape')
    // Before the next key, or it is the page's.
    await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
  }
  expect(await names(page)).toEqual([])
  const body = async () => {
    const res = await page.request.get(`/api/v1/notes/${id}`, { headers: WEB })
    return ((await res.json()) as { body: string }).body
  }
  expect(await body()).toBe(CODE)
  await text.getByText('After the block').click()
  await page.keyboard.press('ControlOrMeta+Shift+Enter')
  await expect(page.getByText('Task added to Inbox')).toBeVisible()
  await expect.poll(body).toMatch(/\nAfter the block \[@After the block\]\(ctws:/)
})
