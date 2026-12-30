import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, registerFreshUser, WEB } from './helpers'

/**
 * Folders and pins. Where a note is kept is read on the server, not only on screen.
 */

const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Notes' })
const section = (page: Page, name: string) => sidebar(page).getByRole('region', { name })

async function serverNote(page: Page, id: string) {
  const res = await page.request.get(`/api/v1/notes/${id}`)
  return (await res.json()) as { folderId: string | null; pinnedAt: string | null }
}

async function newFolder(page: Page, name: string) {
  await section(page, 'Folders').getByRole('button', { name: 'New folder' }).click()
  await page.getByRole('textbox', { name: 'New folder' }).fill(name)
  await page.keyboard.press('Enter')
  await expect(sidebar(page).getByRole('button', { name, exact: true })).toBeVisible()
}

test('the note arriving does not take the focus from a name being written', async ({ page }) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Shape Up', body: 'x' })
  // The list is slow to come, so the note is drawn after the row for a new folder is.
  await page.route(
    (url) => url.pathname === '/api/v1/notes',
    async (route) => {
      await new Promise((r) => setTimeout(r, 1000))
      await route.continue()
    },
  )
  await page.goto(`/notes/${note.id}`)
  await section(page, 'Folders').getByRole('button', { name: 'New folder' }).click()
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'New folder' })).toBeFocused()
})

test('a folder made in the sidebar takes a note by its "…", and its tag shows it there', async ({
  page,
}) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Shape Up', body: 'x' })
  await page.goto(`/notes/${note.id}`)
  await newFolder(page, 'Reading notes')
  // A name is a folder's own.
  await section(page, 'Folders').getByRole('button', { name: 'New folder' }).click()
  await page.getByRole('textbox', { name: 'New folder' }).fill('Reading notes')
  await page.keyboard.press('Enter')
  await expect(section(page, 'Folders').getByRole('alert')).toContainText('already a folder')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Move to…' }).press('ArrowRight')
  await page.getByRole('menuitemradio', { name: 'Reading notes' }).click()
  await expect.poll(async () => (await serverNote(page, note.id)).folderId).not.toBeNull()
  const folder = sidebar(page).locator('[data-folder-row]').filter({ hasText: 'Reading notes' })
  await expect(folder).toContainText('Shape Up')
  await expect(section(page, 'Not in a folder')).toHaveCount(0)

  // Closed, the head's tag opens it again to the note.
  await folder.getByRole('button', { name: 'Reading notes' }).click()
  await expect(folder.locator('[data-note-row]')).toHaveCount(0)
  await page.getByRole('main').getByRole('button', { name: 'Reading notes' }).click()
  await expect(folder.locator(`[data-note-row="${note.id}"]`)).toBeVisible()
})

test('a note’s "…" is what can be done with it, the folders behind Move to…', async ({ page }) => {
  await registerFreshUser(page)
  for (let i = 1; i <= 14; i++) await apiPost(page, '/notes/folders', { name: `Folder ${i}` })
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Tyres', body: 'x' })
  await page.goto(`/notes/${note.id}`)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  const items = page.getByRole('menuitem')
  await expect(items).toHaveText([
    /^Remind me…/,
    'Move to…',
    'Copy link',
    /^Show source/,
    'Download .md',
    'Delete Tyres…',
  ])
  await expect(items.last()).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('menuitemradio')).toHaveCount(0)
})

test('New folder… in a note’s "…" makes the folder and puts the note in it', async ({ page }) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Salary bands', body: 'x' })
  await page.goto(`/notes/${note.id}`)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Move to…' }).press('ArrowRight')
  await page.getByRole('menuitem', { name: 'New folder…' }).click()
  await page.getByRole('textbox', { name: 'New folder' }).fill('Job hunt prep')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await serverNote(page, note.id)).folderId).not.toBeNull()
  await expect(
    sidebar(page).locator('[data-folder-row]').filter({ hasText: 'Job hunt prep' }),
  ).toContainText('Salary bands')
})

test('a note is dragged into a folder, and out of it onto Not in a folder', async ({ page }) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Gift ideas', body: 'x' })
  await apiPost(page, '/notes', { title: 'Weekend plan', body: 'x' })
  await apiPost(page, '/notes/folders', { name: 'Ideas' })
  await page.goto('/notes')
  const row = sidebar(page).locator(`[data-note-row="${note.id}"]`)
  const folder = sidebar(page).locator('[data-folder-row]').filter({ hasText: 'Ideas' })
  await row.dragTo(folder.getByRole('button', { name: 'Ideas' }), { steps: 8 })
  await expect.poll(async () => (await serverNote(page, note.id)).folderId).not.toBeNull()
  await expect(folder.locator(`[data-note-row="${note.id}"]`)).toBeVisible()

  await row.dragTo(section(page, 'Not in a folder').getByRole('heading'), { steps: 8 })
  await expect.poll(async () => (await serverNote(page, note.id)).folderId).toBeNull()
})

test('renamed in its row; deleted, asked first, its notes left in none', async ({ page }) => {
  await registerFreshUser(page)
  const folder = await apiPost<{ id: string }>(page, '/notes/folders', { name: 'Readng' })
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Shape Up', body: 'x' })
  await page.request.patch(`/api/v1/notes/${note.id}`, {
    headers: { 'x-ctws-client': 'web' },
    data: { folderId: folder.id },
  })
  await apiPost(page, '/notes/folders', { name: 'Empty' })
  await page.goto('/notes')
  const row = (name: string) => sidebar(page).locator('[data-folder-row]').filter({ hasText: name })

  await row('Readng').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const renamed = page.getByRole('textbox', { name: 'Rename Readng' })
  await renamed.fill('')
  await page.keyboard.press('Enter')
  await expect(renamed).toBeFocused()
  await expect(renamed).toHaveAccessibleDescription('A folder needs a name.')
  await renamed.fill('Reading notes')
  await page.keyboard.press('Enter')
  await expect(row('Reading notes')).toBeVisible()

  // An empty one goes at once.
  await row('Empty').hover()
  await page.getByRole('button', { name: 'More for Empty' }).click()
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  await expect(row('Empty')).toHaveCount(0)

  await row('Reading notes').hover()
  await page.getByRole('button', { name: 'More for Reading notes' }).click()
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  const ask = page.getByRole('alertdialog', { name: 'Delete Reading notes' })
  await expect(ask).toContainText(
    'Delete Reading notes? The folder goes; its 1 note stays, one level up. This cannot be undone.',
  )
  await ask.getByRole('button', { name: 'Delete Reading notes' }).click()
  await expect(row('Reading notes')).toHaveCount(0)
  await expect(section(page, 'Not in a folder')).toContainText('Shape Up')
  expect((await serverNote(page, note.id)).folderId).toBeNull()
})

test('a pinned note is listed first, under Pinned, and a note on a thing has no pin', async ({
  page,
}) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Weekend plan', body: 'x' })
  const mira = await apiPost<{ id: string }>(page, '/people', {
    givenName: 'Mira',
    familyName: 'Chen',
  })
  const on = await apiPost<{ id: string }>(page, '/notes', {
    body: 'Likes ledgers',
    anchor: { type: 'person', id: mira.id },
  })
  await page.goto(`/notes/${note.id}`)
  const pin = page.getByRole('button', { name: 'Pin', exact: true })
  await expect(pin).toHaveAttribute('aria-pressed', 'false')
  await pin.click()
  await expect(section(page, 'Pinned')).toContainText('Weekend plan')
  await expect(pin).toHaveAttribute('aria-pressed', 'true')
  // Ink while pinned, muted while not: the two read apart.
  const colour = () => pin.evaluate((el) => getComputedStyle(el).color)
  // Off the button, whose hover is ink either way.
  await page.mouse.move(0, 0)
  const pinnedColour = await colour()
  expect((await serverNote(page, note.id)).pinnedAt).not.toBeNull()
  await pin.click()
  await expect(section(page, 'Pinned')).toHaveCount(0)
  await page.mouse.move(0, 0)
  await expect.poll(colour).not.toBe(pinnedColour)

  await page.goto(`/notes/${on.id}`)
  await expect(page.locator('[data-markdown-editor]')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pin', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Copy link' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Move to…' })).toHaveCount(0)
})

// ------------------------------------------------------------------- folders in folders

type KeptFolder = { id: string; parentId: string | null; name: string; open: boolean }

async function serverFolders(page: Page): Promise<KeptFolder[]> {
  const res = await page.request.get('/api/v1/notes/folders')
  return ((await res.json()) as { folders: KeptFolder[] }).folders
}

const folderRow = (page: Page, name: string) =>
  sidebar(page)
    .locator('[data-folder-row]')
    .filter({
      has: page.getByRole('button', { name, exact: true }),
    })

async function folderMenu(page: Page, name: string) {
  await sidebar(page).getByRole('button', { name, exact: true }).hover()
  await page.getByRole('button', { name: `More for ${name}` }).click()
}

async function newFolderIn(page: Page, parent: string, name: string) {
  await folderMenu(page, parent)
  await page.getByRole('menuitem', { name: 'New folder' }).click()
  await page.getByRole('textbox', { name: `New folder in ${parent}` }).fill(name)
  await page.keyboard.press('Enter')
  await expect(sidebar(page).getByRole('button', { name, exact: true })).toBeVisible()
}

test('folders go three deep: a note dragged into the third, no fourth to make', async ({
  page,
}) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Offer letter', body: 'x' })
  await page.goto('/notes')
  await newFolder(page, 'Job hunt prep')
  await newFolderIn(page, 'Job hunt prep', 'Offers')
  await newFolderIn(page, 'Offers', 'London')
  // The third has no New folder; the first two did.
  await folderMenu(page, 'London')
  await expect(page.getByRole('menuitem', { name: 'New note' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'New folder' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  const row = sidebar(page).locator(`[data-note-row="${note.id}"]`)
  await row.dragTo(sidebar(page).getByRole('button', { name: 'London', exact: true }), {
    steps: 8,
  })
  await expect(page.locator('[id^="DndLiveRegion"]')).toHaveText('Offer letter moved to London.')
  const london = (await serverFolders(page)).find((f) => f.name === 'London')!
  await expect
    .poll(async () => (await page.request.get(`/api/v1/notes/${note.id}`)).json())
    .toMatchObject({ folderId: london.id })
  // Every folder over it counts it.
  await expect(folderRow(page, 'Job hunt prep').locator('[data-count]').first()).toHaveText('1')
})

test('a folder dragged under itself is not taken, and says why', async ({ page }) => {
  await registerFreshUser(page)
  const a = await apiPost<KeptFolder>(page, '/notes/folders', { name: 'A' })
  const b = await apiPost<KeptFolder>(page, '/notes/folders', { name: 'B', parentId: a.id })
  await page.request.patch(`/api/v1/notes/folders/${a.id}`, { headers: WEB, data: { open: true } })
  await page.goto('/notes')
  const target = sidebar(page).getByRole('button', { name: 'B', exact: true })
  await expect(target).toBeVisible()
  const from = (await sidebar(page).getByRole('button', { name: 'A', exact: true }).boundingBox())!
  const to = (await target.boundingBox())!
  await page.mouse.move(from.x + 40, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 10 })
  await expect(page.getByRole('status').filter({ hasText: 'Folders go three deep' })).toBeVisible()
  await page.mouse.up()
  // A reader hears the same words the line says.
  await expect(page.locator('[id^="DndLiveRegion"]')).toHaveText('Folders go three deep')
  expect((await serverFolders(page)).find((f) => f.id === a.id)?.parentId).toBeNull()
  expect((await serverFolders(page)).find((f) => f.id === b.id)?.parentId).toBe(a.id)
})

test('a folder deleted leaves what it held one level up, a name taken numbered', async ({
  page,
}) => {
  await registerFreshUser(page)
  const job = await apiPost<KeptFolder>(page, '/notes/folders', { name: 'Job hunt prep' })
  const offers = await apiPost<KeptFolder>(page, '/notes/folders', {
    name: 'Offers',
    parentId: job.id,
  })
  await apiPost(page, '/notes/folders', { name: 'Talks', parentId: job.id })
  await apiPost(page, '/notes/folders', { name: 'Talks', parentId: offers.id })
  const n = await apiPost<{ id: string }>(page, '/notes', { title: 'Offer letter', body: 'x' })
  await page.request.patch(`/api/v1/notes/${n.id}`, {
    headers: WEB,
    data: { folderId: offers.id },
  })
  await page.request.patch(`/api/v1/notes/folders/${job.id}`, {
    headers: WEB,
    data: { open: true },
  })
  await page.goto('/notes')
  await folderMenu(page, 'Offers')
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  const ask = page.getByRole('alertdialog', { name: 'Delete Offers' })
  await expect(ask).toContainText(
    'Delete Offers? The folder goes; its 1 folder and 1 note stay, one level up. Talks becomes Talks 2. This cannot be undone.',
  )
  await ask.getByRole('button', { name: 'Delete Offers' }).click()
  await expect(sidebar(page).getByRole('button', { name: 'Talks 2', exact: true })).toBeVisible()
  const now = await serverFolders(page)
  expect(now.find((f) => f.name === 'Talks 2')?.parentId).toBe(job.id)
  expect(
    ((await (await page.request.get(`/api/v1/notes/${n.id}`)).json()) as { folderId: string })
      .folderId,
  ).toBe(job.id)
})

test('each folder stays open or closed as it was left, and opens over the note shown', async ({
  page,
}) => {
  await registerFreshUser(page)
  const a = await apiPost<KeptFolder>(page, '/notes/folders', { name: 'A' })
  const b = await apiPost<KeptFolder>(page, '/notes/folders', { name: 'B', parentId: a.id })
  const n = await apiPost<{ id: string }>(page, '/notes', { title: 'Deep', body: 'x' })
  await page.request.patch(`/api/v1/notes/${n.id}`, { headers: WEB, data: { folderId: b.id } })
  // Shown, the chain over it opens itself.
  await page.goto(`/notes/${n.id}`)
  await expect(sidebar(page).locator(`[data-note-row="${n.id}"]`)).toBeVisible()
  // Opened by hand, it stays open on the next visit; closed, it stays closed.
  await page.goto('/notes')
  const toggle = sidebar(page).getByRole('button', { name: 'A', exact: true })
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await expect
    .poll(async () => (await serverFolders(page)).find((f) => f.id === a.id)?.open)
    .toBe(true)
  await page.reload()
  await expect(sidebar(page).getByRole('button', { name: 'A', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await sidebar(page).getByRole('button', { name: 'A', exact: true }).click()
  await expect
    .poll(async () => (await serverFolders(page)).find((f) => f.id === a.id)?.open)
    .toBe(false)
})

test('Move to… keeps No folder and New folder… in sight, the folders between scrolling', async ({
  page,
}) => {
  await registerFreshUser(page)
  for (let i = 1; i <= 14; i++) await apiPost(page, '/notes/folders', { name: `Folder ${i}` })
  await apiPost(page, '/notes', { title: 'What I know', body: 'x' })
  await page.goto('/notes')
  await sidebar(page).getByText('What I know', { exact: true }).hover()
  await page.getByRole('button', { name: 'More for What I know' }).click()
  const move = page.getByRole('menuitem', { name: 'Move to…' })
  await move.hover()
  const none = page.getByRole('menuitemradio', { name: 'No folder' })
  const make = page.getByRole('menuitem', { name: 'New folder…' })
  await expect(none).toBeInViewport()
  await expect(make).toBeInViewport()
  await expect(
    page.getByRole('menuitemradio', { name: 'Folder 9', exact: true }),
  ).not.toBeInViewport()
  // Opened by the pointer, the row it opened from wears the hover ground, not the keys' ring.
  const outline = (el: Element) => getComputedStyle(el).outlineStyle
  expect(await move.evaluate(outline)).toBe('none')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowDown')
  const next = page.getByRole('menuitem', { name: 'Download as .md' })
  await expect(next).toBeFocused()
  await expect.poll(() => next.evaluate(outline)).toBe('solid')
})

test('a pinned note in a folder is under Pinned and first in its folder, counted there', async ({
  page,
}) => {
  await registerFreshUser(page)
  const job = await apiPost<{ id: string }>(page, '/notes/folders', { name: 'Job hunt prep' })
  await page.request.patch(`/api/v1/notes/folders/${job.id}`, {
    headers: WEB,
    data: { open: true },
  })
  const pin = await apiPost<{ id: string }>(page, '/notes', {
    title: 'Offer',
    body: 'x',
    folderId: job.id,
  })
  await apiPost(page, '/notes', { title: 'Salary bands', body: 'x', folderId: job.id })
  await page.request.patch(`/api/v1/notes/${pin.id}`, { headers: WEB, data: { pinned: true } })
  await page.goto('/notes')
  await expect(section(page, 'Pinned').locator('[data-note-row]')).toHaveText(['Offer'])
  const job_ = folderRow(page, 'Job hunt prep')
  await expect(job_.locator('[data-count]').first()).toHaveText('2')
  await expect(sidebar(page).locator(`[data-note-row="${pin.id}"]`)).toHaveCount(2)
  // Either row drags the one note.
  await apiPost(page, '/notes/folders', { name: 'Ideas' })
  await page.reload()
  const inFolder = sidebar(page).locator(`[data-note-row="${pin.id}"]`).nth(1)
  await inFolder.dragTo(sidebar(page).getByRole('button', { name: 'Ideas', exact: true }), {
    steps: 8,
  })
  await expect
    .poll(async () => (await (await page.request.get(`/api/v1/notes/${pin.id}`)).json()).folderId)
    .not.toBe(job.id)
})

// ------------------------------------------------------------------- pressed, and dragged

/** A note and a folder in none, and the folder Ideas to drop them on. */
async function looseRows(page: Page) {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Gift list', body: 'x' })
  await apiPost(page, '/notes', { title: 'Weekend plan', body: 'x' })
  const talks = await apiPost<KeptFolder>(page, '/notes/folders', { name: 'Talks' })
  const ideas = await apiPost<KeptFolder>(page, '/notes/folders', { name: 'Ideas' })
  await page.goto('/notes')
  return {
    ideas,
    rows: {
      note: page.locator(`nav [data-note-row="${note.id}"]`),
      folder: page.locator(`nav [data-folder-row="${talks.id}"]`),
      ideas: page.locator(`nav [data-folder-row="${ideas.id}"]`),
    },
    /** Where the server has it: the folder it is in. */
    keptIn: {
      note: async () => (await serverNote(page, note.id)).folderId,
      folder: async () => (await serverFolders(page)).find((f) => f.id === talks.id)!.parentId,
    },
  }
}

const NAMES = { note: 'Gift list', folder: 'Talks' }

const MENU_BY = {
  'a right press': (_: Page, row: Locator) => row.click({ button: 'right' }),
  'its “…”': async (page: Page, row: Locator, name: string) => {
    await row.hover()
    await page.getByRole('button', { name: `More for ${name}` }).click()
  },
}

const middle = async (of: Locator) => {
  const b = (await of.boundingBox())!
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}

/** Presses at a place, moves onto Ideas and lets go there; the row is never picked up. */
async function pressedOntoIdeas(
  page: Page,
  from: { x: number; y: number },
  row: Locator,
  ideas: Locator,
) {
  const to = await middle(ideas)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await expect(row).not.toHaveClass(/opacity-40/)
  await page.mouse.up()
  await expect(page.locator('[id^="DndLiveRegion"]')).toBeEmpty()
}

for (const kind of ['note', 'folder'] as const)
  for (const [by, openMenu] of Object.entries(MENU_BY))
    for (const where of ['on an item of', 'beside'] as const)
      test(`a ${kind} stays where it is as a press ${where} its menu, open by ${by}, moves`, async ({
        page,
      }) => {
        const { rows, keptIn } = await looseRows(page)
        await openMenu(page, rows[kind], NAMES[kind])
        const item = page.getByRole('menuitem', { name: 'Rename' })
        await expect(item).toBeVisible()
        await pressedOntoIdeas(
          page,
          await middle(where === 'beside' ? page.getByRole('main') : item),
          rows[kind],
          rows.ideas,
        )
        expect(await keptIn[kind]()).toBeNull()
      })

test('a note stays where it is as a press in the question before it is deleted moves', async ({
  page,
}) => {
  const { rows, keptIn } = await looseRows(page)
  await rows.note.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  const words = page.getByText('The note goes, with everything written in it.')
  await expect(words).toBeVisible()
  await pressedOntoIdeas(page, await middle(words), rows.note, rows.ideas)
  expect(await keptIn.note()).toBeNull()
})

test('a folder is dragged into another', async ({ page }) => {
  const { ideas, rows, keptIn } = await looseRows(page)
  await rows.folder
    .getByRole('button', { name: 'Talks', exact: true })
    .dragTo(sidebar(page).getByRole('button', { name: 'Ideas', exact: true }), { steps: 8 })
  await expect.poll(keptIn.folder).toBe(ideas.id)
})

test('each item of a note’s menu does what it says', async ({ page }) => {
  const { ideas, rows, keptIn } = await looseRows(page)
  const pick = async (name: string) => {
    await rows.note.first().click({ button: 'right' })
    await page.getByRole('menuitem', { name }).click()
  }
  await pick('Rename')
  await expect(rows.note.getByRole('textbox', { name: 'Rename Gift list' })).toBeFocused()
  await page.keyboard.press('Escape')
  const file = page.waitForEvent('download')
  await pick('Download as .md')
  expect((await file).suggestedFilename()).toBe('Gift list.md')
  await pick('Pin')
  await expect(section(page, 'Pinned').locator('[data-note-row]')).toHaveCount(1)
  await pick('Unpin')
  await expect(section(page, 'Pinned')).toHaveCount(0)
  await pick('Move to…')
  await page.getByRole('menuitemradio', { name: 'Ideas' }).click()
  await expect.poll(keptIn.note).toBe(ideas.id)
  await rows.ideas.getByRole('button', { name: 'Ideas', exact: true }).click()
  await pick('Delete…')
  await page.getByRole('button', { name: 'Delete Gift list' }).click()
  await expect(rows.note).toHaveCount(0)
})

test('each item of a folder’s menu does what it says', async ({ page }) => {
  const { rows } = await looseRows(page)
  const pick = async (name: string) => {
    await folderMenu(page, 'Talks')
    await page.getByRole('menuitem', { name }).click()
  }
  await pick('Rename')
  await expect(rows.folder.getByRole('textbox', { name: 'Rename Talks' })).toBeFocused()
  await page.keyboard.press('Escape')
  const files = page.waitForEvent('filechooser')
  await pick('Import .md…')
  await files
  await pick('New folder')
  await expect(page.getByRole('textbox', { name: 'New folder in Talks' })).toBeFocused()
  await page.keyboard.press('Escape')
  await pick('New note')
  await expect(page).toHaveURL(/\/notes\/new\?folder=/)
  // Once it is there it takes the focus, and a menu open by then closes.
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused()
  await pick('Delete…')
  await expect(rows.folder).toHaveCount(0)
})

test('a name not kept is sent again as it is, once what was in its way has passed', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.goto('/notes')
  const folders = '**/api/v1/notes/folders'
  await page.route(folders, (r) =>
    r.request().method() === 'POST' ? r.fulfill({ status: 500, body: '' }) : r.continue(),
  )
  await section(page, 'Folders').getByRole('button', { name: 'New folder' }).click()
  const box = page.getByRole('textbox', { name: 'New folder' })
  await box.fill('Prep')
  await box.press('Enter')
  await expect(sidebar(page).getByRole('alert')).toBeVisible()
  await page.unroute(folders)
  await box.press('Enter')
  await expect(sidebar(page).getByRole('button', { name: 'Prep', exact: true })).toBeVisible()
})

test('a folder made for a note that did not get into it is not made a second time', async ({
  page,
}) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Shape Up', body: 'x' })
  await page.goto(`/notes/${note.id}`)
  const patch = `**/api/v1/notes/${note.id}`
  await page.route(patch, (r) =>
    r.request().method() === 'PATCH' ? r.fulfill({ status: 500, body: '' }) : r.continue(),
  )
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Move to…' }).press('ArrowRight')
  await page.getByRole('menuitem', { name: 'New folder…' }).click()
  const box = page.getByRole('textbox', { name: 'New folder' })
  await box.fill('Prep')
  await box.press('Enter')
  await expect(box).toHaveAttribute('aria-invalid', 'true')
  await page.unroute(patch)
  await box.press('Enter')
  await expect.poll(async () => (await serverNote(page, note.id)).folderId).not.toBeNull()
  const { folders } = (await (await page.request.get('/api/v1/notes/folders')).json()) as {
    folders: { name: string }[]
  }
  expect(folders.map((f) => f.name)).toEqual(['Prep'])
})

test('a folder goes into another and out again by its menu, by keys alone', async ({ page }) => {
  await registerFreshUser(page)
  const a = await apiPost<KeptFolder>(page, '/notes/folders', { name: 'Talks' })
  const b = await apiPost<KeptFolder>(page, '/notes/folders', { name: 'Work' })
  const c = await apiPost<KeptFolder>(page, '/notes/folders', { name: 'Offers', parentId: a.id })
  await page.goto('/notes')
  const parentOf = async () => (await serverFolders(page)).find((f) => f.id === a.id)?.parentId
  const row = sidebar(page).getByRole('button', { name: 'Talks', exact: true })
  const openMove = async () => {
    await row.focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'More for Talks' })).toBeFocused()
    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: 'Move to…' }).press('ArrowRight')
  }
  await openMove()
  await expect(page.getByRole('menuitemradio', { name: 'No folder' })).toBeChecked()
  // Not into itself, nor into what is in it.
  for (const name of ['Talks', 'Offers'])
    await expect(page.getByRole('menuitemradio', { name })).toBeDisabled()
  await page.getByRole('menuitemradio', { name: 'Work' }).press('Enter')
  await expect.poll(parentOf).toBe(b.id)
  // It is in sight where it went, and still has the keyboard.
  await expect(folderRow(page, 'Work').locator(`[data-folder-row="${a.id}"]`)).toBeVisible()
  await expect(row).toBeFocused()

  await openMove()
  await page.getByRole('menuitemradio', { name: 'No folder' }).press('Enter')
  await expect.poll(parentOf).toBeNull()
  expect((await serverFolders(page)).find((f) => f.id === c.id)?.parentId).toBe(a.id)
})
