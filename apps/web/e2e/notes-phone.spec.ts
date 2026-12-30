import { expect, test, type Page } from '@playwright/test'
import { apiPost, editorText, registerFreshUser } from './helpers'

/**
 * Notes on a phone: its folders; a note in the one editor, 16/24 so
 * Safari does not zoom, the row over the keyboard, and the outline and the note's actions in one
 * sheet from the top bar.
 */
test.use({ viewport: { width: 393, height: 852 }, hasTouch: true })

async function serverNote(page: Page, id: string) {
  return (await (await page.request.get(`/api/v1/notes/${id}`)).json()) as {
    body: string
    folderId: string | null
    pinnedAt: string | null
  }
}

test('folders in folders on a phone: each is a choice under its own, counted whole', async ({
  page,
}) => {
  await registerFreshUser(page)
  type Kept = { id: string }
  const a = await apiPost<Kept>(page, '/notes/folders', { name: 'AAA' })
  const b = await apiPost<Kept>(page, '/notes/folders', { name: 'BBB', parentId: a.id })
  const c = await apiPost<Kept>(page, '/notes/folders', { name: 'CCC', parentId: b.id })
  for (const [title, folderId] of [
    ['In A', a.id],
    ['In B', b.id],
    ['In C', c.id],
    ['In none', null],
  ] as const)
    await apiPost(page, '/notes', { title, body: 'x', ...(folderId && { folderId }) })
  const notes = page.getByRole('main').locator('[data-note]')
  await page.goto('/notes')
  await expect(notes).toHaveCount(4)
  await page.getByRole('button', { name: 'Folder', exact: true }).click()
  await expect(page.getByRole('option')).toHaveText([/AAA\s*3/, /BBB\s*2/, /CCC\s*1/])
  await page.getByRole('option', { name: /BBB/ }).click()
  await expect(notes).toHaveText([/In C/, /In B/])
  // Its own address opens it too, and × brings back every note.
  await page.goto(`/notes?folder=${c.id}`)
  await expect(notes).toHaveText([/In C/])
  await page.getByRole('button', { name: 'Remove the Folder filter' }).click()
  await expect(notes).toHaveCount(4)
})

test('a note is the one editor at 16/24, and the row over the keyboard writes its marks', async ({
  page,
}) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: 'Plan' })
  await page.goto(`/notes/${note.id}`)
  const editor = page.getByRole('textbox', { name: 'Note' })
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  // 16 at least, or Safari zooms the page onto the field.
  expect(
    await page
      .locator('[data-markdown-editor] .cm-scroller')
      .evaluate((el) => getComputedStyle(el).fontSize),
  ).toBe('16px')

  const row = page.getByRole('toolbar', { name: 'Formatting' })
  await expect(row).toHaveCount(0)
  await page.locator('[data-markdown-editor] .cm-line').first().click()
  await expect(row).toBeVisible()
  await expect(row.getByRole('button')).toHaveText(['', '', '', '', '', 'Task', ''])
  await row.getByRole('button', { name: 'Heading' }).click()
  await expect.poll(async () => (await serverNote(page, note.id)).body).toBe('## Plan')
  await row.getByRole('button', { name: 'Check box' }).click()
  await expect.poll(async () => (await serverNote(page, note.id)).body).toBe('- [ ] Plan')
  await row.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(async () => (await serverNote(page, note.id)).body).toBe('## Plan')
  // The editor kept the focus all along: the keyboard stays up.
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()

  await apiPost(page, '/people', { name: 'Mira Chen' })
  await page.keyboard.press('End')
  await row.getByRole('button', { name: 'Mention' }).click()
  await page.keyboard.type('Mi')
  await expect(page.getByRole('listbox').getByRole('option').first()).toContainText('Mira Chen')
  await expect.poll(() => editorText(editor)).toContain('## Plan @Mi')
})

test('the outline and the note’s actions are one sheet: a heading a tap away, Pin, a folder', async ({
  page,
}) => {
  await registerFreshUser(page)
  const body = `Intro\n\n## One\n\n${'words\n\n'.repeat(20)}## Two\n\nEnd`
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body })
  await page.goto(`/notes/${note.id}`)
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  await page.getByRole('button', { name: 'Outline' }).click()
  const sheet = page.getByRole('dialog', { name: 'Outline' })
  await sheet.getByRole('button', { name: 'Two' }).click()
  await expect(sheet).toHaveCount(0)
  // The focus goes back to the button at the top, and the page does not go with it.
  await expect(page.getByRole('button', { name: 'Outline' })).toBeFocused()
  await expect(page.locator('[data-markdown-editor] .cm-line', { hasText: 'Two' })).toBeInViewport()

  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('dialog', { name: 'Outline' }).getByRole('button', { name: 'Pin' }).click()
  await expect.poll(async () => (await serverNote(page, note.id)).pinnedAt).not.toBeNull()

  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('button', { name: 'Move to…' }).click()
  const folders = page.getByRole('dialog', { name: 'Move to' })
  await folders.getByRole('button', { name: 'New folder…' }).click()
  await folders.getByRole('textbox', { name: 'New folder' }).fill('Job hunt prep')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await serverNote(page, note.id)).folderId).not.toBeNull()
  await expect(page.getByRole('main').getByRole('button', { name: 'Job hunt prep' })).toBeVisible()
})

test('a tap on the row writes and keeps the editor’s focus, the keyboard up', async ({ page }) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: 'Plan' })
  await page.goto(`/notes/${note.id}`)
  await page.locator('[data-markdown-editor] .cm-line').first().tap()
  const row = page.getByRole('toolbar', { name: 'Formatting' })
  await row.getByRole('button', { name: 'List' }).tap()
  await expect.poll(async () => (await serverNote(page, note.id)).body).toBe('- Plan')
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
  await row.getByRole('button', { name: 'Heading' }).tap()
  await expect.poll(async () => (await serverNote(page, note.id)).body).toBe('## Plan')
  await expect(row).toBeVisible()

  // On an empty line, what is typed next goes after the mark.
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await row.getByRole('button', { name: 'List' }).tap()
  await page.keyboard.type('milk')
  await expect.poll(async () => (await serverNote(page, note.id)).body).toBe('## Plan\n- milk')
})

for (const where of ['page', 'full screen'])
  test(`Task over the keyboard makes a task of the line, on the ${where}`, async ({ page }) => {
    await registerFreshUser(page)
    const at = '2026-09-11T10:30'
    const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
      title: 'Weekly sync',
      startsLocal: at,
      timeZone: 'Europe/London',
      durationMinutes: 30,
    })
    const note = await apiPost<{ id: string }>(page, '/notes', {
      title: null,
      body: '- [ ] Draft the brief\n',
      anchor: { type: 'meeting', id: meetingId, occurrenceId: at },
    })
    await page.goto(`/meetings/${meetingId}?at=${at}`)
    await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
    if (where === 'full screen')
      await page.getByRole('button', { name: 'Full screen', exact: true }).tap()
    const text = page.locator(`${where === 'full screen' ? '[data-full-screen] ' : ''}.cm-content`)
    await text.locator('.cm-line').first().tap()
    const make = page
      .getByRole('toolbar', { name: 'Formatting' })
      .getByRole('button', { name: 'Make a task' })
    await expect(make).toBeEnabled()
    // Nothing to make of an empty line, and a tap there leaves the keyboard up.
    await page.keyboard.press('ControlOrMeta+End')
    await expect(make).toBeDisabled()
    await make.tap({ force: true })
    await expect(text).toBeFocused()
    await page.keyboard.type('Book a room')
    await expect(make).toBeEnabled()
    await make.tap()
    await expect(page.getByText('Task added to Inbox')).toBeVisible()
    await expect(text).toBeFocused()
    await expect
      .poll(async () => (await serverNote(page, note.id)).body)
      .toMatch(
        /^- \[ \] Draft the brief\nBook a room \[@Book a room\]\(ctws:\/\/task\/[0-9a-f-]{36}\)$/,
      )
    // It has its task now.
    await expect(make).toBeDisabled()
  })

test('the row over the keyboard fits a phone 320 wide', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: 'Plan' })
  await page.goto(`/notes/${note.id}`)
  await page.locator('[data-markdown-editor] .cm-line').first().tap()
  const row = page.getByRole('toolbar', { name: 'Formatting' })
  const widths = await row
    .getByRole('button')
    .evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().width)))
  expect(widths.slice(0, 5)).toEqual([36, 36, 36, 36, 36])
  const undo = (await row.getByRole('button', { name: 'Undo' }).boundingBox())!
  const task = (await row.getByRole('button', { name: 'Make a task' }).boundingBox())!
  expect(undo.x + undo.width).toBeLessThanOrEqual(320)
  expect(task.x + task.width).toBeLessThanOrEqual(undo.x)
})

test('a button pressed while an IME composes waits for the words, then acts', async ({ page }) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
  await page.goto(`/notes/${note.id}`)
  await page.locator('[data-markdown-editor] .cm-content').tap()
  const cdp = await page.context().newCDPSession(page)
  for (const t of ['l', 'li', 'lia'])
    await cdp.send('Input.imeSetComposition', {
      text: t,
      selectionStart: t.length,
      selectionEnd: t.length,
    })
  await page
    .getByRole('toolbar', { name: 'Formatting' })
    .getByRole('button', { name: 'Link' })
    .tap()
  await cdp.send('Input.insertText', { text: '链接' })
  await page.getByRole('textbox', { name: 'Address' }).fill('https://example.com')
  await page.keyboard.press('Enter')
  await expect
    .poll(async () => (await serverNote(page, note.id)).body)
    .toBe('链接 https://example.com')
})

test('a folder goes into another, and out again, from the "…" of its list', async ({ page }) => {
  await registerFreshUser(page)
  type Kept = { id: string; parentId: string | null }
  const talks = await apiPost<Kept>(page, '/notes/folders', { name: 'Talks' })
  const work = await apiPost<Kept>(page, '/notes/folders', { name: 'Work' })
  await apiPost(page, '/notes', { title: 'Slides', body: 'x', folderId: talks.id })
  const parentOf = async () => {
    const res = await page.request.get('/api/v1/notes/folders')
    const { folders } = (await res.json()) as { folders: Kept[] }
    return folders.find((f) => f.id === talks.id)?.parentId
  }
  const moveTo = async (name: string) => {
    await page.getByRole('button', { name: 'More for Talks' }).tap()
    await page.getByRole('button', { name: 'Move to…' }).tap()
    await expect(page.getByRole('button', { name: 'Talks', exact: true })).toBeDisabled()
    await expect(page.getByRole('dialog').getByRole('listitem').first()).toContainText('No folder')
    await page.getByRole('dialog').getByRole('button', { name }).tap()
  }
  await page.goto(`/notes?folder=${talks.id}`)
  await moveTo('Work')
  await expect.poll(parentOf).toBe(work.id)
  await moveTo('No folder')
  await expect.poll(parentOf).toBeNull()
})

test('folders with no notes yet are listed, and one can be opened and moved', async ({ page }) => {
  await registerFreshUser(page)
  type Kept = { id: string; parentId: string | null }
  await page.goto('/notes')
  await expect(page.getByRole('heading', { name: 'No notes yet' })).toBeVisible()
  const talks = await apiPost<Kept>(page, '/notes/folders', { name: 'Talks' })
  const work = await apiPost<Kept>(page, '/notes/folders', { name: 'Work' })
  await apiPost(page, '/notes/folders', { name: 'Offers', parentId: work.id })
  await page.goto('/notes')
  const list = page.getByRole('main').getByRole('region', { name: 'Folders', exact: true })
  await expect(list.getByRole('link')).toHaveText(['Talks', 'Work', 'Offers'])
  await list.getByRole('link', { name: 'Talks' }).tap()
  await page.getByRole('button', { name: 'More for Talks' }).tap()
  await page.getByRole('button', { name: 'Move to…' }).tap()
  await page.getByRole('dialog').getByRole('button', { name: 'Work' }).tap()
  await expect
    .poll(async () => {
      const res = await page.request.get('/api/v1/notes/folders')
      const { folders } = (await res.json()) as { folders: Kept[] }
      return folders.find((f) => f.id === talks.id)?.parentId
    })
    .toBe(work.id)
})

test('on a line of code the row over the keyboard writes nothing', async ({ page }) => {
  await registerFreshUser(page)
  const made = await apiPost(page, '/notes', { title: 'Code', body: '```\nrun it\n```' })
  await page.goto(`/notes/${made.id}`)
  await page.locator('[data-markdown-editor] .cm-content').getByText('run it').tap()
  const row = page.getByRole('toolbar', { name: 'Formatting' })
  for (const name of ['Make a task', 'Heading', 'List', 'Check box', 'Link', 'Mention'])
    await expect(row.getByRole('button', { name, exact: true })).toBeDisabled()
})
