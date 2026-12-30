import { expect, type Page, test } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser } from './helpers'

const box = (page: Page) => page.getByRole('combobox', { name: 'Search' })
const options = (page: Page) => page.getByRole('option')
const actions = (page: Page) => page.locator('[data-search-action]')
const group = (page: Page, name: string) => page.getByRole('listbox').getByRole('group', { name })

const openSearch = async (page: Page) => {
  await page.keyboard.press('Control+k')
  await expect(box(page)).toBeFocused()
}

test('an action is found by name, does what its keys do, and is offered first after', async ({
  page,
}) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', {
    title: 'Questions',
    body: 'One **bold** word.',
  })
  await page.goto(`/notes/${note.id}`)
  const source = page.getByRole('main').getByRole('button', { name: 'Source', exact: true })
  await expect(source).toHaveAttribute('aria-pressed', 'false')

  await openSearch(page)
  await expect(actions(page)).toHaveCount(0)
  await box(page).fill('source')
  const show = group(page, 'Actions').getByRole('option')
  await expect(show).toHaveCount(1)
  await expect(show).toContainText('Show source')
  await expect(show).toContainText('This note')
  await expect(show.locator('kbd')).toHaveText(['Ctrl', 'Shift', 'V'])
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveCount(0)
  await expect(source).toHaveAttribute('aria-pressed', 'true')

  // Used lately, it is there before anything is typed, as it stands now.
  await openSearch(page)
  await expect(group(page, 'Recent actions').getByRole('option')).toContainText('Show it drawn')
  await expect(options(page).first()).toContainText('Show it drawn')

  // A person has no source.
  const person = await apiPost<{ id: string }>(page, '/people', { givenName: 'Lena' })
  await page.goto(`/people/${person.id}`)
  await expect(page.getByRole('heading', { name: 'Lena', level: 1 })).toBeVisible()
  await openSearch(page)
  await expect(actions(page)).toHaveCount(0)
  await box(page).fill('source')
  await expect(page.getByRole('dialog')).toContainText('No results match “source”.')
  await expect(actions(page)).toHaveCount(0)
})

test('> leaves the actions alone, this page’s before those that work anywhere', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  await makeTask(page, pid, 'Learn the shortcuts')
  await page.goto(`/projects/${pid}`)
  await expect(page.getByRole('heading', { name: 'Atlas', level: 1 })).toBeVisible()
  await openSearch(page)
  await page.keyboard.type('>')
  await expect(box(page)).toHaveValue('')
  await expect(page.getByRole('listbox').getByRole('group')).toHaveCount(2)
  await expect(group(page, 'On this project')).toContainText('Archive')
  await expect(group(page, 'Anywhere')).toContainText('New task')
  await expect(group(page, 'Anywhere')).toContainText('Log a message')
  await expect(group(page, 'Anywhere')).not.toContainText('New communication')
  await page.keyboard.type('board')
  await expect(options(page)).toHaveText([/^Switch to board/])
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/view=board/)

  // Backspace on the empty box takes the scope off, and everything is searched again.
  await openSearch(page)
  await page.keyboard.type('>zzz')
  await expect(page.getByRole('dialog')).toContainText('No actions match “zzz”.')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace')
  await page.keyboard.type('shortcuts')
  await expect(options(page).filter({ hasText: 'Learn the shortcuts' })).toBeVisible()
  // The actions are one more kind, with its count.
  await expect(page.getByRole('tab', { name: 'Actions, 1' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'All, 2' })).toBeVisible()
})

test('with a task’s row in focus its own actions come first, under its name', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  await makeTask(page, pid, 'Book the room')
  await makeTask(page, pid, 'Print the plan')
  await page.goto(`/projects/${pid}`)
  const row = page.getByRole('button', { name: 'Task: Book the room' })
  await row.focus()
  await openSearch(page)
  const own = group(page, 'Book the room').getByRole('option')
  await expect(own).toHaveText([
    /^Mark done/,
    /^Start/,
    /^Remind me…/,
    /^Move to…/,
    /^Add a subtask/,
    /^Add a task below/,
    /^Delete…/,
  ])
  await expect(options(page).first()).toHaveAttribute('aria-selected', 'true')
  await expect(options(page).first()).toContainText('Mark done')

  // A dialog it opens is about that task, and hands the focus back to its row.
  await own.filter({ hasText: 'Remind me…' }).click()
  await expect(page.getByRole('dialog', { name: 'Remind me about Book the room' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(row).toBeFocused()

  // The pointer still lies where “Remind me…” comes up; only one that moves chooses.
  await openSearch(page)
  await expect(own.first()).toHaveAttribute('aria-selected', 'true')
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && /\/tasks\/[^/]+$/.test(r.url()),
  )
  await page.keyboard.press('Enter')
  expect(((await (await saved).json()) as { status: string }).status).toBe('done')
})

test('what a thing’s “…” offers is found by name too, and does the same', async ({ page }) => {
  await registerFreshUser(page)
  const meeting = await apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    title: 'Weekly sync',
    startsLocal: '2030-06-03T10:00',
    timeZone: 'UTC',
    durationMinutes: 30,
    rrule: 'FREQ=WEEKLY',
  })
  await page.goto(`/meetings/${meeting.meetingId}?at=${encodeURIComponent(meeting.recurrenceId)}`)
  await expect(page.getByRole('heading', { name: 'Weekly sync', level: 1 })).toBeVisible()
  await openSearch(page)
  await page.keyboard.type('>')
  await expect(group(page, 'On this meeting')).toContainText('Copy link')
  // Said once, though two parts of the page offer it.
  await expect(options(page).filter({ hasText: 'Remind me…' })).toHaveCount(1)
  await page.keyboard.type('cancel')
  await expect(options(page)).toHaveText([/^Cancel this one…/])
  await page.keyboard.press('Enter')
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Weekly sync')
  await ask.getByRole('button', { name: 'Keep it' }).click()

  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Loose page', body: 'x' })
  await apiPost(page, '/notes/folders', { name: 'Cooking' })
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(`/notes/${note.id}`)
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Loose page')
    await openSearch(page)
    await page.keyboard.type('>move')
    await expect(options(page)).toHaveText([/^Move to…/])
    await page.keyboard.press('Enter')
    await expect(
      page.getByRole(width === 390 ? 'dialog' : 'menu').getByText('Cooking'),
    ).toBeVisible()
    await page.keyboard.press('Escape')
  }
  await openSearch(page)
  await page.keyboard.type('>delete')
  await expect(options(page)).toHaveText([/^Delete…/])
  await page.keyboard.press('Enter')
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Delete/ })
    .click()
  await expect(page).not.toHaveURL(new RegExp(note.id))
})

test('Delete… of the row in focus asks about that task', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  await makeTask(page, pid, 'Book the room')
  await page.goto(`/projects/${pid}`)
  await page.getByRole('button', { name: 'Task: Book the room' }).focus()
  await openSearch(page)
  await page.keyboard.type('>delete')
  await options(page).filter({ hasText: 'Book the room' }).or(options(page).first()).first().click()
  await expect(page.getByRole('alertdialog')).toContainText('Book the room')
})

test('the late tasks are found by “overdue” too', async ({ page }) => {
  await registerFreshUser(page)
  await openSearch(page)
  await page.keyboard.type('overdue')
  await options(page).filter({ hasText: 'Late tasks' }).click()
  await expect(page).toHaveURL(/\/tasks\?due=late$/)
})
