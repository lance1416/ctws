import { expect, test, type Page } from '@playwright/test'
import { apiPost, gate, makeProject, registerFreshUser, serverTasks, WEB } from './helpers'

/**
 * What the notes of a repeating meeting's earlier dates left unticked, on its next one: ticked
 * there, it is ticked in the notes it is from. On the server pinned at Thursday, October 22, 2026 (pinned.ts).
 */

test.use({ timezoneId: 'Europe/London' })

const main = (page: Page) => page.getByRole('main')
const block = (page: Page) => main(page).getByRole('region', { name: 'From earlier' })
const OPEN = '- [ ] '

const noteOn = (page: Page, id: string, day: string, body: string) =>
  apiPost(page, '/notes', {
    body,
    anchor: { type: 'meeting', id, occurrenceId: `${day}T10:30` },
  })

/** A weekly meeting with notes on its first dates, opened on October 12. */
async function weekly(page: Page, notes: Record<string, string[]>) {
  await registerFreshUser(page)
  const projectId = await makeProject(page, 'Atlas')
  const { meetingId: id } = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Atlas weekly',
    startsLocal: '2026-09-14T10:30',
    durationMinutes: 30,
    timeZone: 'Europe/London',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    projectId,
  })
  const made: Record<string, string> = {}
  for (const [day, lines] of Object.entries(notes))
    made[day] = (await noteOn(page, id, day, lines.join('\n'))).id
  await page.goto(`/meetings/${id}?at=2026-10-12T10:30`)
  return { id, projectId, notes: made }
}

test('what earlier dates left open is there, and a tick ticks it in their notes', async ({
  page,
}) => {
  const { notes } = await weekly(page, {
    '2026-09-28': [`${OPEN}Send Lena the budget`, '- [x] Done long ago'],
    '2026-10-05': [`${OPEN}Ask **Sam** about the API`, `${OPEN}Book the room`],
  })
  await expect(block(page).locator('[data-count]')).toHaveText('3')
  await expect(block(page).getByRole('heading', { level: 3 })).toHaveText(['Oct 5', 'Sep 28'])
  await expect(block(page).getByRole('checkbox')).toHaveCount(3)
  await block(page).getByRole('checkbox', { name: 'Ask Sam about the API' }).waitFor()
  await block(page).getByRole('checkbox', { name: 'Book the room' }).click()
  await expect(block(page).getByRole('checkbox', { name: 'Book the room' })).toBeChecked()
  await expect(block(page).getByRole('checkbox')).toHaveCount(2)
  const note = await page.request.get(`/api/v1/notes/${notes['2026-10-05']}`, { headers: WEB })
  expect(((await note.json()) as { body: string }).body).toBe(
    '- [ ] Ask **Sam** about the API\n- [x] Book the room',
  )
  // Its day opens those notes.
  await block(page).getByRole('link', { name: 'Oct 5' }).click()
  await expect(page).toHaveURL(/at=2026-10-05/)
})

test('only the box ticks, and Undo opens it again; the words open those notes at their line', async ({
  page,
}) => {
  const filler = Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`)
  const { notes } = await weekly(page, {
    '2026-10-05': [...filler, `${OPEN}Book the room`, ...filler],
  })
  const body = async () => {
    const res = await page.request.get(`/api/v1/notes/${notes['2026-10-05']}`, { headers: WEB })
    return ((await res.json()) as { body: string }).body
  }
  const box = block(page).getByRole('checkbox', { name: 'Book the room' })
  await box.click()
  const foot = page.locator('[data-toast]')
  await expect(foot).toContainText('Marked “Book the room” done')
  await expect(block(page)).toHaveCount(0)
  expect(await body()).toContain('- [x] Book the room')
  await foot.getByRole('button', { name: 'Undo' }).click()
  await expect(box).not.toBeChecked()
  expect(await body()).toContain('- [ ] Book the room')

  await block(page).getByRole('link', { name: 'Book the room' }).click()
  await expect(page).toHaveURL(/at=2026-10-05/)
  expect(await body()).toContain('- [ ] Book the room')
  await expect(main(page).locator('.cm-line', { hasText: 'Book the room' })).toBeInViewport()
  await expect(main(page).locator('.cm-content')).toBeFocused()
})

test('an item becomes a task from its “…”, and is said to be one in its notes', async ({
  page,
}) => {
  const { projectId, notes } = await weekly(page, { '2026-10-05': [`${OPEN}Book the room`] })
  const more = block(page).getByRole('button', { name: 'More for Book the room' })
  await more.click()
  await expect(page.getByRole('menuitem')).toHaveText(['Make a task', 'Open the notes of Oct 5'])
  await page.getByRole('menuitem', { name: 'Make a task' }).click()
  await expect(page.locator('[data-toast]')).toContainText('Task added to Atlas')
  const tasks = await serverTasks(page, projectId)
  expect(tasks.map((t) => t.title)).toEqual(['Book the room'])
  await expect
    .poll(async () => {
      const res = await page.request.get(`/api/v1/notes/${notes['2026-10-05']}`, { headers: WEB })
      return ((await res.json()) as { body: string }).body
    })
    .toBe(`- [ ] Book the room [@Book the room](ctws://task/${tasks[0]!.id})`)
  // Still open there, tagged with its task, and no second one is made of it.
  await expect(block(page).getByRole('button', { name: 'Task: Book the room' })).toBeVisible()
  await expect(block(page).getByRole('link', { name: 'Book the room' })).toHaveText('Book the room')
  await expect(block(page).getByRole('checkbox', { name: 'Book the room' })).not.toBeChecked()
  await expect(async () => {
    await more.click()
    await expect(page.getByRole('menuitem')).toHaveText(['Open the notes of Oct 5'], {
      timeout: 500,
    })
  }).toPass()
  await page.getByRole('menuitem').click()
  await expect(page).toHaveURL(/at=2026-10-05/)
})

test('one that cannot be ticked says so, and stays; with none there is no block', async ({
  page,
}) => {
  await weekly(page, { '2026-10-05': [`${OPEN}Book the room`] })
  const box = block(page).getByRole('checkbox', { name: 'Book the room' })
  await expect(box).toBeVisible()
  await page.route('**/tick', (r) => r.abort())
  await box.click()
  await expect(page.getByText(/^Couldn’t save/)).toBeVisible()
  await expect(box).not.toBeChecked()
  await page.unroute('**/tick')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(block(page)).toHaveCount(0)
})

test('a phone and the panel show three, then all of them', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { id } = await weekly(page, {
    '2026-09-28': ['One', 'Two', 'Three'].map((w) => OPEN + w),
    '2026-10-05': ['Four', 'Five'].map((w) => OPEN + w),
  })
  await expect(block(page).locator('[data-count]')).toHaveText('5')
  await expect(block(page).getByRole('checkbox')).toHaveCount(3)
  await block(page)
    .getByRole('button', { name: /^All 5/ })
    .click()
  await expect(block(page).getByRole('checkbox')).toHaveCount(5)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/calendar?inspect=meeting:${id}@2026-10-12T10:30`)
  const beside = page
    .getByRole('complementary', { name: 'Inspector' })
    .getByRole('region', { name: 'From earlier' })
  await expect(beside.getByRole('checkbox')).toHaveCount(3)
  await beside.getByRole('button', { name: /^All 5/ }).click()
  await expect(beside.getByRole('checkbox')).toHaveCount(5)
})

test('a line of a meeting’s notes becomes a task of its project, connected to it', async ({
  page,
}) => {
  const { projectId } = await weekly(page, { '2026-10-12': [`${OPEN}Draft the brief`] })
  const notes = main(page).getByRole('textbox', { name: 'Notes', exact: true })
  await expect(main(page).locator('.cm-content')).toBeVisible()
  await notes.getByText('Draft the brief').click()
  await page.keyboard.press('ControlOrMeta+Shift+Enter')
  await expect(page.getByText('Task added to Atlas')).toBeVisible()
  expect((await serverTasks(page, projectId)).map((t) => t.title)).toEqual(['Draft the brief'])
  await expect(
    main(page).getByRole('region', { name: 'Connections' }).getByText('Draft the brief'),
  ).toBeVisible()
})

test('its notes wait for what earlier dates left, and do not move', async ({ page }) => {
  const { id } = await weekly(page, { '2026-10-05': [`${OPEN}Book the room`] })
  const earlier = gate()
  await page.route(/view=earlier/, async (r) => {
    await earlier.wait
    await r.continue()
  })
  await page.goto(`/meetings/${id}?at=2026-10-12T10:30`)
  const notes = main(page).getByRole('region', { name: 'Notes', exact: true })
  await expect(main(page).getByRole('heading', { name: 'Atlas weekly' })).toBeVisible()
  // What is under them waits too.
  await expect(main(page).getByText('Earlier in this series')).toBeHidden()
  const places = await notes.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().y))
  earlier.open()
  await expect(block(page)).toBeVisible()
  const stays = await notes.evaluate((el) => el.getBoundingClientRect().y)
  expect(places.filter((y) => y !== stays)).toEqual([])
})
