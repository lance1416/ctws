import { expect, type Locator, test, type Page } from '@playwright/test'
import {
  apiPost,
  makeProject,
  makeTask,
  registerFreshUser,
  openTaskPane,
  serverTask,
  serverTasks,
  editorText,
  cutLine,
  LEAVINGS,
  WEB,
  openRow,
  taskNotes,
  taskPatched,
  writeTaskNotes,
  renameTask,
  setDetailStatus,
  openDay,
  setDay,
  pickDay,
  clearDay,
  taskMore,
} from './helpers'
import { dayOffset, nextMondayYmd, ymd } from './days'

/**
 * A task in its pane: every field changed where it is read, saved at once, with the way back at the
 * foot of the window.
 *
 * A control that looks right and writes nothing, or writes something else, passes any check on the
 * screen. So each is asserted on the request body, and then against a fresh read of the server.
 */

const paneOf = (page: Page) => page.getByRole('dialog', { name: 'Task details' })
const foot = (page: Page) => page.locator('[data-toast]')

/** Every write to a task from now on. */
function writesTo(page: Page): unknown[] {
  const sent: unknown[] = []
  page.on('request', (r) => {
    if (r.method() === 'PATCH') sent.push(r.postDataJSON())
  })
  return sent
}

// --------------------------------------------------------------------------------- the title

test('the title is written where it is: Enter saves, Esc puts it back, Undo takes it back', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover')
  await openTaskPane(page, pid, 'Pick a mover')
  const title = paneOf(page).getByRole('textbox', { name: 'Title' })
  await expect(title).toHaveValue('Pick a mover')

  expect(await renameTask(page, 'Pick two movers')).toEqual({ title: 'Pick two movers' })
  expect((await serverTask(page, pid, id)).title).toBe('Pick two movers')
  // The row says it too, without a reload.
  await expect(page.locator('[data-row-title]')).toHaveText('Pick two movers')
  await expect(foot(page)).toContainText('Renamed')
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(title).toHaveValue('Pick a mover')
  await expect.poll(async () => (await serverTask(page, pid, id)).title).toBe('Pick a mover')

  const writes = writesTo(page)
  // Esc drops what was typed and leaves the pane open; an emptied title is put back.
  await title.fill('Never mind')
  await title.press('Escape')
  await expect(title).toHaveValue('Pick a mover')
  await expect(paneOf(page)).toBeVisible()
  await title.fill('  ')
  await title.press('Enter')
  await expect(title).toHaveValue('Pick a mover')
  await expect(title).toHaveAccessibleDescription('Title is required')
  expect(writes).toEqual([])
})

test('why an emptied title stays is not said of the next task', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, 'Pick a mover')
  await makeTask(page, pid, 'Pack the books')
  await openTaskPane(page, pid, 'Pick a mover')
  const title = paneOf(page).getByRole('textbox', { name: 'Title' })
  await title.fill('')
  await title.press('Enter')
  await expect(paneOf(page).getByText('Title is required')).toBeVisible()
  await page.locator('[data-row-title]', { hasText: 'Pack the books' }).click()
  await expect(title).toHaveValue('Pack the books')
  await expect(paneOf(page).getByText('Title is required')).toHaveCount(0)
})

test('a rename that fails goes back, and Try again sends it', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover')
  await openTaskPane(page, pid, 'Pick a mover')
  let refuse = true
  await page.route(`**/api/v1/tasks/${id}`, (r) =>
    refuse && r.request().method() === 'PATCH'
      ? r.fulfill({ status: 500, body: '{}' })
      : r.fallback(),
  )
  const title = paneOf(page).getByRole('textbox', { name: 'Title' })
  await title.fill('Pick two movers')
  await title.press('Enter')
  const pane = paneOf(page)
  await expect(pane.getByRole('alert')).toHaveText('Not saved: Pick two movers')
  await expect(title).toHaveValue('Pick a mover')
  await expect(page.locator('[data-row-title]')).toHaveText('Pick a mover')
  await expect(foot(page)).toHaveCount(0)
  // Not sent again by a reload, only by hand.
  await page.reload()
  await expect(pane.getByRole('alert')).toHaveText('Not saved: Pick two movers')
  await expect(title).toHaveValue('Pick a mover')
  refuse = false
  await pane.getByRole('button', { name: 'Try again to save Title' }).click()
  await expect(pane.getByRole('alert')).toHaveCount(0)
  await expect(title).toHaveValue('Pick two movers')
  await expect.poll(async () => (await serverTask(page, pid, id)).title).toBe('Pick two movers')
})

for (const [how, leave] of Object.entries(LEAVINGS)) {
  test(`a page ${how} with a title still being typed keeps it`, async ({ page }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, 'P')
    await makeTask(page, pid, 'Pick a mover')
    await openTaskPane(page, pid, 'Pick a mover')
    await paneOf(page).getByRole('textbox', { name: 'Title' }).fill('Pick two movers')
    const { request } = page.context()
    await leave(page)
    await expect
      .poll(async () => {
        const all = (await (await request.get(`/api/v1/tasks?projectId=${pid}`)).json()) as {
          tasks: { title: string }[]
        }
        return all.tasks.map((t) => t.title)
      })
      .toEqual(['Pick two movers'])
  })
}

const lines: Awaited<ReturnType<typeof cutLine>>[] = []
test.afterEach(() => lines.splice(0).forEach((line) => line.close()))

/** What is done with a title written while the one before it is on its way, before the page goes. */
const WRITTEN_ON = {
  'still being typed': async () => {},
  'waiting its turn, its pane closed': async (page: Page) => {
    await paneOf(page).getByRole('textbox', { name: 'Title' }).press('Enter')
    await paneOf(page).getByRole('button', { name: 'Close' }).click()
    await expect(paneOf(page)).toHaveCount(0)
  },
}
for (const [how, leave] of Object.entries(LEAVINGS))
  for (const [state, act] of Object.entries(WRITTEN_ON))
    test(`a page ${how} with a save on its way keeps the title ${state}`, async ({
      page,
      context,
      baseURL,
    }) => {
      await registerFreshUser(page)
      const pid = await makeProject(page, 'P')
      const id = await makeTask(page, pid, 'Pick a mover')
      const line = await cutLine(baseURL!)
      lines.push(line)
      await page.goto(`${line.url}/projects/${pid}?task=${id}`)
      const title = paneOf(page).getByRole('textbox', { name: 'Title' })
      const { landed } = line.holdWrite()
      await title.fill('Pick two movers')
      await title.press('Enter')
      await landed
      await title.fill('Pick three movers')
      await act(page)
      await leave(page)
      await expect
        .poll(async () => {
          const res = await context.request.get(`/api/v1/tasks/${id}`, { headers: WEB })
          return ((await res.json()) as { title: string }).title
        })
        .toBe('Pick three movers')
    })

test('what a name in the pane opens takes its place, with the way back; Close closes both', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const [move, van] = [await makeTask(page, pid, 'Move'), await makeTask(page, pid, 'Book a van')]
  const edge = await page.request.put(`/api/v1/tasks/${move}/dependencies/${van}`, {
    headers: WEB,
  })
  expect(edge.status()).toBe(204)
  await page.goto(`/projects/${pid}?task=${move}`)
  const beside = page.getByRole('complementary', { name: 'Inspector' })
  const isOver = (panel: Locator) =>
    panel.evaluate((el) => {
      const { x, y, width: w, height: h } = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(x + w / 2, y + h / 2))
    })
  await paneOf(page).locator('[data-blocked-by]').getByRole('link', { name: 'Book a van' }).click()
  await expect(beside.getByRole('textbox', { name: 'Title' })).toHaveValue('Book a van')
  await expect.poll(() => isOver(beside)).toBe(true)
  await expect(paneOf(page)).toHaveCount(0)
  await beside.locator('[data-panel-head]').getByRole('button', { name: 'Move' }).click()
  await expect(beside).toHaveCount(0)
  await expect(paneOf(page).getByRole('textbox', { name: 'Title' })).toHaveValue('Move')
  await expect.poll(() => isOver(paneOf(page))).toBe(true)
  await paneOf(page).locator('[data-blocked-by]').getByRole('link', { name: 'Book a van' }).click()
  await beside.getByRole('button', { name: 'Close' }).click()
  await expect(beside).toHaveCount(0)
  await expect(paneOf(page)).toHaveCount(0)
})

test('a pane opened from the page while the inspector is open takes its place', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const [move, van] = [await makeTask(page, pid, 'Move'), await makeTask(page, pid, 'Book a van')]
  await page.goto(`/projects/${pid}?inspect=task:${van}`)
  const beside = page.getByRole('complementary', { name: 'Inspector' })
  await expect(beside.getByRole('textbox', { name: 'Title' })).toHaveValue('Book a van')
  await openRow(page, 'Move')
  await expect(page).toHaveURL(new RegExp(`task=${move}`))
  await expect(beside).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(paneOf(page)).toHaveCount(0)
  await expect(beside).toHaveCount(0)
})

test('a title written offline goes back, and what was written waits for Try again', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover')
  await openTaskPane(page, pid, 'Pick a mover')
  const pane = paneOf(page)
  const title = pane.getByRole('textbox', { name: 'Title' })
  const line = pane.getByRole('alert')
  const retry = pane.getByRole('button', { name: 'Try again to save Title' })
  await page.context().setOffline(true)
  await title.fill('Pick two movers')
  await title.press('Enter')
  const why = 'Not saved, you’re offline: Pick two movers'
  await expect(line).toHaveText(why)
  await expect(title).toHaveValue('Pick a mover')
  await expect(title).toHaveAccessibleDescription(why)
  await expect(retry).toBeDisabled()
  // Written again, the last one counts.
  await title.fill('Pick three movers')
  await title.press('Enter')
  await expect(line).toHaveText('Not saved, you’re offline: Pick three movers')

  const writes = writesTo(page)
  await page.context().setOffline(false)
  await expect(line).toHaveText('Not saved: Pick three movers')
  // Any change after it: had the title been sent by itself, it would be before this.
  await setDetailStatus(page, 'In progress')
  expect(writes).toEqual([{ status: 'in_progress' }])
  await retry.click()
  await expect(title).toHaveValue('Pick three movers')
  await expect(line).toHaveCount(0)
  await expect(page.locator('[data-row-title]')).toHaveText('Pick three movers')
  expect((await serverTask(page, pid, id)).title).toBe('Pick three movers')
})

test('a title not saved is said at the foot once its pane is closed, and Open goes back to it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover')
  await openTaskPane(page, pid, 'Pick a mover')
  const pane = paneOf(page)
  const title = pane.getByRole('textbox', { name: 'Title' })
  await page.context().setOffline(true)
  await title.fill('Pick two movers')
  await pane.getByRole('button', { name: 'Close' }).click()
  await expect(pane).toHaveCount(0)
  await expect(foot(page)).toContainText('Couldn’t save Pick a mover')
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(pane.getByRole('alert')).toHaveText('Not saved, you’re offline: Pick two movers')
  await expect(foot(page)).toHaveCount(0)
  // Let go: nothing is left of it, here or at the foot.
  await pane.getByRole('button', { name: 'Discard the change to Title' }).click()
  await expect(pane.getByRole('alert')).toHaveCount(0)
  await expect(title).toHaveValue('Pick a mover')
  await pane.getByRole('button', { name: 'Close' }).click()
  await expect(pane).toHaveCount(0)
  await expect(foot(page)).toHaveCount(0)
  await page.context().setOffline(false)
  expect((await serverTask(page, pid, id)).title).toBe('Pick a mover')
})

test('a title written twice before the first is saved ends as the last', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover')
  await openTaskPane(page, pid, 'Pick a mover')
  const title = paneOf(page).getByRole('textbox', { name: 'Title' })
  let answer = () => {}
  const held = new Promise<void>((go) => (answer = go))
  await page.route(`**/api/v1/tasks/${id}`, async (r) => {
    if (r.request().method() === 'PATCH') await held
    await r.fallback()
  })
  await title.fill('Pick two movers')
  await title.press('Enter')
  await expect(paneOf(page).getByText('Saving…')).toBeVisible()
  await title.fill('Pick three movers')
  await title.press('Enter')
  await expect(title).toHaveValue('Pick three movers')
  answer()
  await expect.poll(async () => (await serverTask(page, pid, id)).title).toBe('Pick three movers')
  await expect(title).toHaveValue('Pick three movers')
  await expect(paneOf(page).getByText('Saving…')).toHaveCount(0)
})

// -------------------------------------------------------------------------------- the status

test('the status is the same menu in the row and in the pane, and each writes at once', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Status')
  const id = await makeTask(page, pid, 'Move me')
  await page.goto(`/projects/${pid}`)
  const writes = writesTo(page)

  // In the row, without opening the task.
  await page.getByRole('button', { name: 'Status of “Move me”: To do' }).click()
  await expect(page.getByRole('menuitem')).toHaveCount(5)
  await page.getByRole('menuitem', { name: 'In progress' }).click()
  await expect.poll(async () => (await serverTask(page, pid, id)).status).toBe('in_progress')
  await expect(paneOf(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Status of “Move me”: In progress' })).toBeVisible()

  // In the pane; the row follows.
  await openRow(page, 'Move me')
  await expect(paneOf(page).getByRole('button', { name: 'Status: In progress' })).toBeVisible()
  expect(await setDetailStatus(page, 'Backlog')).toEqual({ status: 'backlog' })
  await expect(page.getByRole('button', { name: 'Status of “Move me”: Backlog' })).toBeVisible()
  expect(writes).toHaveLength(2)
})

test('finishing a task from its pane keeps focus in the pane', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Stay')
  await makeTask(page, pid, 'Finish me')
  await openTaskPane(page, pid, 'Finish me')
  await setDetailStatus(page, 'Done')
  await expect(paneOf(page).getByRole('button', { name: 'Status: Done' })).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')))
    .toBe(true)
})

test('a status change shows at once; it is undone, or retried when it fails', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Flaky')
  const id = await makeTask(page, pid, 'Will not move')
  await openTaskPane(page, pid, 'Will not move')
  const dialog = paneOf(page)

  // Landed: Undo takes it back.
  const saved = taskPatched(page)
  await dialog.getByRole('button', { name: 'Status: To do' }).click()
  await page.getByRole('menuitem', { name: 'In progress' }).click()
  await expect(dialog.getByRole('button', { name: 'Status: In progress' })).toBeVisible()
  await expect(foot(page)).toContainText('Status changed')
  await saved
  // Undone at the server too, before its saves are refused below: the page shows it first.
  const undone = taskPatched(page)
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(dialog.getByRole('button', { name: 'Status: To do' })).toBeVisible()
  await undone

  // Failed: back to what the server holds, and Try again sends it again.
  let refuse = true
  await page.route(`**/api/v1/tasks/${id}`, (r) =>
    refuse && r.request().method() === 'PATCH'
      ? r.fulfill({ status: 500, body: '{}' })
      : r.fallback(),
  )
  await dialog.getByRole('button', { name: 'Status: To do' }).click()
  await page.getByRole('menuitem', { name: 'In progress' }).click()
  await expect(foot(page)).toContainText('Couldn’t save')
  await expect(dialog.getByRole('button', { name: 'Status: To do' })).toBeVisible()
  refuse = false
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await expect(dialog.getByRole('button', { name: 'Status: In progress' })).toBeVisible()
})

test('picking the status it already has writes nothing', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Status')
  await makeTask(page, pid, '不改我的状态')
  await openTaskPane(page, pid, '不改我的状态')
  const writes = writesTo(page)
  const dialog = paneOf(page)
  await dialog.getByRole('button', { name: 'Status: To do' }).click()
  await page.getByRole('menuitem', { name: 'To do' }).click()
  await expect(dialog.getByRole('button', { name: 'Status: To do' })).toBeVisible()
  expect(writes, 'a no-op pick must not write').toEqual([])
})

// ------------------------------------------------------------------------------- the two days

test('a deadline’s named days write the day, and keep the time it had', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, '交报告')
  await openTaskPane(page, pid, '交报告')

  const body = await pickDay(page, 'Due', 'tomorrow')
  expect(Object.keys(body)).toEqual(['dueAt'])
  // A deadline is an instant; what it must get right is the local calendar day.
  expect(ymd(new Date(body.dueAt as string))).toBe(dayOffset(1))
  expect(ymd(new Date((await serverTask(page, pid, id)).dueAt!))).toBe(dayOffset(1))

  // Through today first: on a Sunday next Monday is tomorrow, and the app is right to send nothing.
  await pickDay(page, 'Due', 'today')
  const monday = await pickDay(page, 'Due', 'next Monday')
  expect(ymd(new Date(monday.dueAt as string))).toBe(nextMondayYmd())

  // A time that is not the 23:59 a deadline without one gets: with that on both sides this would
  // hold however the day was moved.
  await setDay(page, 'Due', dayOffset(3), '09:15')
  expect(new Date((await serverTask(page, pid, id)).dueAt!).getHours()).toBe(9)
  const moved = new Date((await pickDay(page, 'Due', 'today')).dueAt as string)
  expect(ymd(moved)).toBe(dayOffset(0))
  expect([moved.getHours(), moved.getMinutes()]).toEqual([9, 15])

  // Cleared, it is null, not an empty string the contract would reject; Undo brings it back.
  expect(await clearDay(page, 'Due')).toEqual({ dueAt: null })
  await expect(paneOf(page).getByRole('button', { name: /^Due:/ })).toContainText('Add a day')
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(async () => (await serverTask(page, pid, id)).dueAt).toBe(moved.toISOString())
})

test('a day typed counts when it is left; one that is no day says why; Esc drops it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, '交报告')
  await openTaskPane(page, pid, '交报告')

  let menu = await openDay(page, 'Planned')
  await page.keyboard.type('someday')
  await page.keyboard.press('Enter')
  await expect(menu.getByRole('alert')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(paneOf(page)).toBeVisible()
  expect((await serverTask(page, pid, id)).scheduledOn).toBeNull()

  menu = await openDay(page, 'Planned')
  await menu.getByLabel('Planned, typed').fill(dayOffset(2))
  const saved = taskPatched(page)
  await paneOf(page).getByRole('heading', { name: 'Notes' }).click()
  expect((await saved).request().postDataJSON()).toEqual({ scheduledOn: dayOffset(2) })
  await expect(menu).toHaveCount(0)
})

// --------------------------------------------------------------------------------- the notes

test('notes are written where they are read, and save themselves', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover', { notes: '**Sakura** is cheapest.' })
  await openTaskPane(page, pid, 'Pick a mover')
  const notes = await taskNotes(page)
  // Drawn as it reads until the cursor is on its line, in the editor a note has.
  await expect.poll(() => editorText(notes)).toBe('Sakura is cheapest.')
  expect(await writeTaskNotes(page, '## Quotes\n\nAsk about the piano.')).toMatchObject({
    notes: '## Quotes\n\nAsk about the piano.',
  })
  await expect(paneOf(page).getByText('Saved', { exact: true })).toBeVisible()
  // One sitting is one line of the timeline, however many times it saved.
  await notes.press('ControlOrMeta+End')
  await page.keyboard.type(' Twice.')
  await expect
    .poll(async () => (await serverTask(page, pid, id)).notes)
    .toBe('## Quotes\n\nAsk about the piano. Twice.')
  await expect(paneOf(page).locator('[data-timeline-entry]')).toHaveCount(2)
  // Emptied, there are none.
  await writeTaskNotes(page, '')
  expect((await serverTask(page, pid, id)).notes).toBeNull()
})

test('the last words are saved on the way out, and kept when they cannot be', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover')
  await openTaskPane(page, pid, 'Pick a mover')
  // Closed before the typing has rested.
  await (await taskNotes(page)).fill('Ask about the piano.')
  await paneOf(page).getByRole('button', { name: 'Close' }).click()
  await expect
    .poll(async () => (await serverTask(page, pid, id)).notes)
    .toBe('Ask about the piano.')

  // Refused: it says so, and the words outlive the page.
  let refuse = true
  await page.route(`**/api/v1/tasks/${id}`, (r) =>
    refuse && r.request().method() === 'PATCH'
      ? r.fulfill({ status: 500, body: '{}' })
      : r.fallback(),
  )
  await openRow(page, 'Pick a mover')
  const notes = await taskNotes(page)
  const writes = writesTo(page)
  await notes.fill('Ask about the piano, twice.')
  await expect(paneOf(page).getByRole('alert')).toBeVisible()
  // It waits a while, rather than knocking for as long as the pane is open.
  await page.waitForTimeout(2500)
  expect(writes).toHaveLength(1)
  // Closed, the foot of the window says it; opened again, the words are there.
  await paneOf(page).getByRole('button', { name: 'Close' }).click()
  await expect(foot(page).getByRole('button', { name: 'Try again' })).toBeVisible()
  await openRow(page, 'Pick a mover')
  await expect
    .poll(async () => editorText(await taskNotes(page)))
    .toBe('Ask about the piano, twice.')
  refuse = false
  await paneOf(page).getByRole('button', { name: 'Try again' }).click()
  await expect
    .poll(async () => (await serverTask(page, pid, id)).notes)
    .toBe('Ask about the piano, twice.')
  await expect(paneOf(page).getByRole('alert')).toHaveCount(0)
})

for (const [how, leave] of Object.entries(LEAVINGS)) {
  test(`a page ${how} at once keeps the last words of a task’s notes`, async ({ page }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, 'P')
    await makeTask(page, pid, 'Pick a mover')
    await openTaskPane(page, pid, 'Pick a mover')
    await (await taskNotes(page)).fill('Ask about the piano.')
    const { request } = page.context()
    await leave(page)
    await expect
      .poll(async () => {
        const all = (await (await request.get(`/api/v1/tasks?projectId=${pid}`)).json()) as {
          tasks: { notes: string | null }[]
        }
        return all.tasks.map((t) => t.notes)
      })
      .toEqual(['Ask about the piano.'])
  })
}

test('notes changed elsewhere show here, unless new ones are being written', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover', { notes: 'One' })
  await openTaskPane(page, pid, 'Pick a mover')
  const notes = await taskNotes(page)
  await page.request.patch(`/api/v1/tasks/${id}`, { headers: WEB, data: { notes: 'Two' } })
  // Any change here reads the task again.
  await setDetailStatus(page, 'In progress')
  await expect.poll(() => editorText(notes)).toBe('Two')
})

/** The notes changed in another tab, and this one come back to: its project's tasks are read again. */
const changedElsewhere = async (page: Page, id: string, notes: string) => {
  await page.request.patch(`/api/v1/tasks/${id}`, { headers: WEB, data: { notes } })
  const read = page.waitForResponse((r) => r.url().includes('/api/v1/tasks?projectId='))
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true })),
  )
  await read
}

test('notes changed elsewhere while a save is on its way show once it lands', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover', { notes: 'One' })
  await openTaskPane(page, pid, 'Pick a mover')
  const notes = await taskNotes(page)
  // Saved at the server, the answer held back.
  let landed = () => {}
  const isLanded = new Promise<void>((r) => (landed = r))
  let release = () => {}
  const isReleased = new Promise<void>((r) => (release = r))
  await page.route(`**/api/v1/tasks/${id}`, async (r) => {
    if (r.request().method() !== 'PATCH') return r.fallback()
    const answer = await r.fetch()
    landed()
    await isReleased
    await r.fulfill({ response: answer })
  })
  await notes.fill('Mine')
  await isLanded
  await changedElsewhere(page, id, 'Theirs')
  await expect.poll(() => editorText(notes)).toBe('Mine')
  release()
  await expect.poll(() => editorText(notes)).toBe('Theirs')
  await notes.press('ControlOrMeta+End')
  await page.keyboard.type('!')
  await expect.poll(async () => (await serverTask(page, pid, id)).notes).toBe('Theirs!')
})

test('notes put back elsewhere to what they once were here show so', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover')
  await openTaskPane(page, pid, 'Pick a mover')
  const notes = await taskNotes(page)
  await writeTaskNotes(page, 'one')
  await writeTaskNotes(page, 'one two')
  await expect(paneOf(page).getByText('Saved', { exact: true })).toBeVisible()
  await changedElsewhere(page, id, 'one')
  await expect.poll(() => editorText(notes)).toBe('one')
  await notes.press('ControlOrMeta+End')
  await page.keyboard.type('!')
  await expect.poll(async () => (await serverTask(page, pid, id)).notes).toBe('one!')
})

test('the cursor stays in its word when the notes change elsewhere', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover', { notes: 'Ask Sakura\nPack the piano' })
  await openTaskPane(page, pid, 'Pick a mover')
  const notes = await taskNotes(page)
  await notes.click()
  await page.keyboard.press('ControlOrMeta+Home')
  for (let i = 0; i < 'Ask'.length; i++) await page.keyboard.press('ArrowRight')
  await changedElsewhere(page, id, 'Call the office\nAsk Sakura\nPack the piano, twice')
  await expect.poll(() => editorText(notes)).toContain('Call the office')
  await page.keyboard.type('ed')
  await expect
    .poll(async () => (await serverTask(page, pid, id)).notes)
    .toBe('Call the office\nAsked Sakura\nPack the piano, twice')
  // At the end too: a line put under it is not the one being written.
  await page.keyboard.press('ControlOrMeta+End')
  await changedElsewhere(
    page,
    id,
    'Call the office\nAsked Sakura\nPack the piano, twice\nPay the deposit',
  )
  await expect.poll(() => editorText(notes)).toContain('Pay the deposit')
  await page.keyboard.type('.')
  await expect
    .poll(async () => (await serverTask(page, pid, id)).notes)
    .toBe('Call the office\nAsked Sakura\nPack the piano, twice.\nPay the deposit')
})

test('Ctrl Z takes back what was written here, never what was changed elsewhere', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover', { notes: 'Ask Sakura' })
  await openTaskPane(page, pid, 'Pick a mover')
  const notes = await taskNotes(page)
  await notes.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('!')
  await expect.poll(async () => (await serverTask(page, pid, id)).notes).toBe('Ask Sakura!')
  await expect(paneOf(page).getByText('Saved', { exact: true })).toBeVisible()
  await changedElsewhere(page, id, 'Call the office\nAsk Sakura!')
  await expect.poll(() => editorText(notes)).toContain('Call the office')
  await notes.press('ControlOrMeta+z')
  await expect
    .poll(async () => (await serverTask(page, pid, id)).notes)
    .toBe('Call the office\nAsk Sakura')
  // Nothing of this one's own is left to take back.
  await notes.press('ControlOrMeta+z')
  await expect.poll(() => editorText(notes)).toBe('Call the office\nAsk Sakura')
})

test('the notes have a find bar and a full screen, as a note does', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover', { notes: 'The piano.\n\nA piano.' })
  await openTaskPane(page, pid, 'Pick a mover')
  await (await taskNotes(page)).click()
  await page.keyboard.press('ControlOrMeta+f')
  await page.keyboard.type('piano')
  await expect(paneOf(page).getByRole('search')).toContainText('of 2')
  await page.keyboard.press('Escape')
  await expect(paneOf(page).getByRole('search')).toHaveCount(0)

  await paneOf(page).getByRole('button', { name: 'Full screen' }).click()
  const writing = page.getByRole('textbox', { name: 'Writing' })
  await writing.fill('Written large.')
  // Saved from in here too.
  await expect.poll(async () => (await serverTask(page, pid, id)).notes).toBe('Written large.')
  await page.keyboard.press('Escape')
  await expect(writing).toHaveCount(0)
  await expect.poll(async () => editorText(await taskNotes(page))).toBe('Written large.')
})

// ------------------------------------------------------------------------ the pane and its page

test('the page does not move when a task opens: not the list, not the board', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Still')
  await makeTask(page, pid, 'Open me')
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [view, what] of [
      ['', '[data-task-tree]'],
      ['?view=board', '[data-board-column]'],
    ] as const) {
      await page.goto(`/projects/${pid}${view}`)
      const list = page.locator(what).first()
      // Measured once its task is drawn: before that the list has no box.
      await expect(page.getByRole('main').getByText('Open me').first()).toBeVisible()
      await expect(list).toBeVisible()
      const before = await list.boundingBox()
      if (view) await page.locator('[data-board-card]').first().click()
      else await openRow(page, 'Open me')
      await expect(paneOf(page)).toHaveAttribute('data-detail-mode', 'pane')
      expect(await list.boundingBox(), `${what} at ${width}`).toEqual(before)
    }
  }
})

test('a board’s last column can be brought out from under the pane', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Wide')
  await makeTask(page, pid, 'Open me')
  await page.goto(`/projects/${pid}?view=board`)
  await page.locator('[data-board-card]').first().click()
  await expect(paneOf(page)).toBeVisible()
  await page
    .locator('#status-board, [data-board]')
    .first()
    .evaluate((el) => {
      el.scrollLeft = el.scrollWidth
    })
  const last = (await page.locator('[data-board-column]').last().boundingBox())!
  const pane = (await paneOf(page).boundingBox())!
  expect(last.x + last.width).toBeLessThanOrEqual(pane.x)
})

test('Move to… takes it to another project, with the way back', async ({ page }) => {
  await registerFreshUser(page)
  const here = await makeProject(page, 'Here')
  const there = await makeProject(page, 'There')
  const id = await makeTask(page, here, 'Wanderer')
  await openTaskPane(page, here, 'Wanderer')
  await taskMore(page, 'Move to…')
  await page
    .getByRole('dialog', { name: /^Move “Wanderer” to/ })
    .getByRole('option', { name: /There/ })
    .click()
  await expect(foot(page)).toContainText('Moved to There')
  expect((await serverTask(page, there, id)).title).toBe('Wanderer')
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('[data-row-title]')).toHaveText('Wanderer')
  expect((await serverTask(page, here, id)).title).toBe('Wanderer')
})

// --------------------------------------------------------------------------- the inspector

test('the task in the inspector: where it sits, its fields a line each, its web links', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Job hunt')
  const amazon = await makeTask(page, pid, 'Amazon')
  const sde = await makeTask(page, pid, 'SDE II', {}, amazon)
  await makeTask(page, pid, 'Prepare the system design round', {}, sde)
  await page
    .context()
    .route(/^https:\/\/docs\.google\.com\//, (r) =>
      r.fulfill({ contentType: 'text/html', body: '<title>outside</title>' }),
    )

  await openTaskPane(page, pid, 'Prepare the system design round')
  const dialog = page.getByRole('dialog', { name: 'Task details' })
  // The project's square, then the path down to it.
  await expect(dialog.locator('[data-detail-path]')).toHaveText('Job hunt / Amazon / SDE II')
  // Cut on a narrow panel, it is whole in its title.
  await expect(dialog.locator('[data-detail-path]')).toHaveAttribute(
    'title',
    'Job hunt / Amazon / SDE II',
  )
  await expect(dialog.locator('[data-detail-title]')).toHaveValue('Prepare the system design round')
  // Every field, with or without a value.
  await expect(dialog.locator('dt')).toHaveText([
    'Status',
    'Planned',
    'Due',
    'Repeat',
    'Stage',
    'Subtasks',
    'Waiting on',
  ])
  await expect(dialog.getByRole('button', { name: 'Status: To do' })).toBeVisible()

  // A web link, named, with where it points.
  await dialog.getByRole('button', { name: 'Add a web link' }).click()
  const form = page.getByRole('form', { name: 'Add a web link' })
  await form.getByLabel('Address').fill('https://docs.google.com/document/d/prep/edit')
  await form.getByLabel('Name (optional)').fill('System design prep')
  await form.getByRole('button', { name: 'Add' }).click()
  const webLink = dialog.locator('[data-web-link]')
  await expect(webLink).toHaveText('System design prepdocs.google.com/document/d/prep/edit')
  await expect(webLink).toHaveAttribute('href', 'https://docs.google.com/document/d/prep/edit')

  // Its timeline, newest first, in the module's words.
  await dialog.getByRole('button', { name: 'Status: To do' }).click()
  await page.getByRole('menuitem', { name: 'In progress' }).click()
  const timeline = dialog.getByRole('region', { name: 'Timeline' })
  await expect(timeline.locator('[data-timeline-entry]').first()).toContainText('Started')
  await expect(timeline.locator('[data-timeline-entry]').last()).toContainText('Created')

  // A parent: no plan of its own, and a status that is its children's.
  await openTaskPane(page, pid, 'SDE II')
  await expect(dialog.locator('dt')).toHaveText([
    'Status',
    'Due',
    'Repeat',
    'Stage',
    'Subtasks',
    'Waiting on',
  ])
  await expect(dialog.getByRole('button', { name: /^Status:/ })).toHaveCount(0)
  // In progress, because the task under it was started above: said, not offered to change.
  await expect(dialog.locator('dd').first()).toHaveText('In progress')
})

test('away from its project, the inspector shows a task in its project, with it open', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '外面')
  await makeTask(page, pid, '在别处打开', { status: 'in_progress' })
  await page.goto('/today')
  await page.locator('[data-today-row]').filter({ hasText: '在别处打开' }).click()
  const dialog = page.getByRole('dialog', { name: 'Task details' })
  await dialog.getByRole('link', { name: 'Show in project' }).click()
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}\?.*task=`))
  await expect(dialog.locator('[data-detail-title]')).toHaveValue('在别处打开')
  // On its own project's page it already is there: no such button there.
  await expect(dialog.getByRole('link', { name: 'Show in project' })).toHaveCount(0)
})

/**
 * A mention while the notes are edited is never shown as its address, which nobody can read and a
 * slip of the cursor breaks: a chip off the cursor's line, its words on it.
 */
test('a mention in the notes is written as its name, and saved as its link', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Job hunt')
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira Chen' })
  const link = `[@Mira Chen](ctws://person/${mira.id})`
  const id = await makeTask(page, pid, 'Prepare the round', { notes: `Ask ${link} what came up.` })
  await openTaskPane(page, pid, 'Prepare the round')
  const notes = await taskNotes(page)
  await notes.locator('.cm-line').first().click()
  await expect.poll(() => editorText(notes)).toBe('Ask @Mira Chen what came up.')
  await page.keyboard.press('End')
  await page.keyboard.press('Backspace')
  await page.keyboard.type(', and @Mira')
  await expect(page.getByRole('listbox').getByRole('option').first()).toContainText('Mira Chen')
  await page.waitForTimeout(100) // CodeMirror's interactionDelay: no Enter in the list's first 75ms
  await page.keyboard.press('Enter')
  await page.keyboard.type('again.')
  await expect
    .poll(async () => (await serverTask(page, pid, id)).notes)
    .toBe(`Ask ${link} what came up, and ${link} again.`)
})

/**
 * Typing `@` and a few letters in the notes offers search's list under the caret, by kind; the
 * person's page has the sentence until it is taken out again.
 */
test('@ in the notes offers things by kind; the one chosen is mentioned', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Job hunt')
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira Chen' })
  await apiPost(page, '/organisations', { name: 'Mirage Labs' })
  await makeTask(page, pid, 'Update the CV')
  await openTaskPane(page, pid, 'Update the CV')

  const notes = await taskNotes(page)
  await notes.click()
  await notes.pressSequentially('@Mir')
  // The editor's list: search's, by kind.
  const list = page.getByRole('listbox')
  await expect(list.getByRole('option')).toHaveText([/Mira Chen$/, /Mirage Labs$/])
  await expect(list).toContainText('People')
  await expect(list).toContainText('Organisations')
  await page.waitForTimeout(100) // CodeMirror's interactionDelay: no Enter in the list's first 75ms
  await notes.press('Enter')
  await expect(list).toHaveCount(0)
  await notes.pressSequentially('说可以帮忙看简历')
  // On its line, the words as typed; stored, the link.
  await expect.poll(() => editorText(notes)).toBe('@Mira Chen 说可以帮忙看简历')

  await expect
    .poll(async () => (await serverTask(page, pid, 'Update the CV')).notes)
    .toBe(`[@Mira Chen](ctws://person/${mira.id}) 说可以帮忙看简历`)

  await page.goto(`/people/${mira.id}`)
  const timeline = page.getByRole('region', { name: 'Timeline' })
  await expect(timeline).toContainText('Mira Chen 说可以帮忙看简历')

  // The sentence taken out, the mention goes with it.
  await openTaskPane(page, pid, 'Update the CV')
  await writeTaskNotes(page, 'Nothing yet')
  await page.goto(`/people/${mira.id}`)
  await expect(page.getByRole('region', { name: 'Timeline' })).not.toContainText('说可以帮忙看简历')
})

test('@ works in a message too; Esc puts the list away, not the form', async ({ page }) => {
  await registerFreshUser(page)
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira Chen' })
  const firm = await apiPost<{ id: string }>(page, '/organisations', { name: 'Harbour Lane' })
  await page.goto(`/organisations/${firm.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Harbour Lane' })).toBeVisible()
  await page.keyboard.press('n')
  await page.keyboard.press('x')
  const form = page.getByRole('dialog', { name: 'Log a message' })

  // The editor itself (its code arrived), not the box standing in for it while it loads.
  await expect(page.locator('[data-markdown-editor] .cm-content').first()).toBeVisible()
  const said = form.getByRole('textbox', { name: 'What was said' })
  await said.click()
  await said.pressSequentially('Ask @Mi')
  // The editor's list: search's, by kind.
  const list = page.getByRole('listbox')
  await expect(list.getByRole('option')).toHaveText([/Mira Chen$/])
  await said.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(form).toBeVisible()
  // Put away, it stays away for those words; a new `@` asks again, and a click chooses.
  await said.pressSequentially('r')
  await expect(list).toHaveCount(0)
  await said.pressSequentially(' and @Mira')
  await list.getByRole('option', { name: 'Mira Chen' }).click()
  await expect.poll(() => editorText(said)).toBe('Ask @Mir and @Mira Chen ')

  const logged = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/communication$/.test(r.url()) && r.ok(),
  )
  await said.press('ControlOrMeta+Enter')
  expect((await logged).request().postDataJSON().body).toBe(
    `Ask @Mir and [@Mira Chen](ctws://person/${mira.id})`,
  )
})

test('@Mi puts Mira, whose name starts so, before Femi, who has it inside', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Job hunt')
  for (const name of ['Femi Ford', 'Femi Gill', 'Femi Hale', 'Femi Ito', 'Mira Chen'])
    await apiPost(page, '/people', { name })
  await makeTask(page, pid, 'Update the CV')
  await openTaskPane(page, pid, 'Update the CV')
  const notes = await taskNotes(page)
  await notes.click()
  await notes.pressSequentially('@Mi')
  // The editor's list: search's, by kind.
  const list = page.getByRole('listbox')
  await expect(list.getByRole('option').first()).toHaveText(/Mira Chen$/)
})

test('a day’s calendar shows whole, and Esc closes it alone', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, 'Dated')
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport)
    await page.goto(`/projects/${pid}`)
    await openRow(page, 'Dated')
    await openDay(page, 'Due')
    const next = page.getByRole('button', { name: 'Next month' })
    const box = (await next.boundingBox())!
    expect(box.x + box.width).toBeLessThan(viewport.width)
    // No sideways scroll to reach its last column.
    expect(
      await next.evaluate((el) => {
        for (let at = el.parentElement; at; at = at.parentElement)
          if (getComputedStyle(at).overflowX !== 'visible' && at.scrollWidth > at.clientWidth)
            return false
        return true
      }),
    ).toBe(true)
    await next.click()
    await page.keyboard.press('Escape')
    await expect(next).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Due:/ })).toBeFocused()
  }
})

test('an open task takes a subtask, from its fields and from its “…”, and Undo gives its plan back', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving')
  const van = await makeTask(page, pid, 'Book the van', { scheduledOn: '2030-06-03' })
  await page.goto(`/projects/${pid}?task=${van}`)
  const pane = page.getByRole('dialog', { name: 'Task details' })
  await expect(page.locator('[data-detail-title]')).toHaveValue('Book the van')
  await pane.getByRole('button', { name: 'Add a subtask', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'New task' })
  await form.getByRole('textbox', { name: 'Title' }).fill('Compare three prices')
  await form.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(form).toHaveCount(0)
  await expect(page.getByText('Added. “Book the van” is no longer planned')).toBeVisible()
  const child = await serverTask(page, pid, 'Compare three prices')
  expect(child.parentId).toBe(van)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect
    .poll(async () => (await serverTasks(page, pid)).map((t) => [t.title, t.scheduledOn]))
    .toEqual([['Book the van', '2030-06-03']])

  await taskMore(page, 'Add a subtask')
  await expect(form.getByRole('textbox', { name: 'Title' })).toBeFocused()
  await page.keyboard.type('Ask Ana')
  await page.keyboard.press('Control+Enter')
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await serverTasks(page, pid)).length).toBe(2)
})

test('on a phone the form for a subtask lies over the task it is for', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving')
  const van = await makeTask(page, pid, 'Book the van')
  await page.goto(`/today?inspect=task:${van}`)
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  await sheet.getByRole('button', { name: 'Add a subtask', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'New task' })
  await expect(form.getByRole('textbox', { name: 'Title' })).toBeFocused()
  // What the eye sees: an open form takes the sheet's presses away, so where one lands says nothing.
  const level = (of: Locator) =>
    of.evaluate((el) => {
      let outermost = 0
      for (let at: Element | null = el; at; at = at.parentElement) {
        const z = getComputedStyle(at).zIndex
        if (z !== 'auto') outermost = Number(z)
      }
      return outermost
    })
  expect(await level(form)).toBeGreaterThanOrEqual(await level(sheet))
  await form.getByRole('textbox', { name: 'Title' }).fill('Compare three prices')
  await form.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(form).toHaveCount(0)
  expect((await serverTask(page, pid, 'Compare three prices')).parentId).toBe(van)
})

for (const width of [1440, 390])
  test(`a task’s subtasks are listed on it, each finished and opened there, at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await registerFreshUser(page)
    const pid = await makeProject(page, 'Moving')
    const van = await makeTask(page, pid, 'Book the van')
    await makeTask(page, pid, 'Call Ben', { status: 'done' }, van)
    for (let n = 1; n <= 7; n++) await makeTask(page, pid, `Step ${n}`, {}, van)
    await page.goto(`/today?inspect=task:${van}`)
    const panel = page.getByRole('complementary', { name: 'Inspector' })
    const rows = panel.locator('[data-subtasks] > li')
    await expect(panel).toContainText('1 of 8 done')
    await expect(rows).toHaveCount(5)
    await panel.getByRole('button', { name: 'All 8', exact: true }).click()
    // The finished one is last.
    await expect(rows).toHaveCount(8)
    await expect(rows.last()).toContainText('Call Ben')

    await panel.getByRole('button', { name: 'Mark “Step 1” done' }).click()
    await expect(panel).toContainText('2 of 8 done')
    expect((await serverTask(page, pid, 'Step 1')).status).toBe('done')

    await rows.getByRole('button', { name: 'Step 2', exact: true }).click()
    await expect(page.locator('[data-detail-title]')).toHaveValue('Step 2')
    await expect(page).toHaveURL(/\/today\?inspect=/)
    // The way back, in the panel's head; under the title the parent is named too.
    await panel
      .getByRole('button', { name: /^(Back to )?Book the van/ })
      .first()
      .click()
    await expect(page.locator('[data-detail-title]')).toHaveValue('Book the van')
  })
