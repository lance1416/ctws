import { expect, test, type Page } from '@playwright/test'
import { dayOffset, shortDay } from './days'
import {
  apiPost,
  makeProject,
  makeReading,
  makeTask,
  openTaskPane,
  registerFreshUser,
  WEB,
} from './helpers'
import { cell, turnTo } from './month'

/**
 * Remind me: a thing brought back to Today on a day of its own, its own state untouched. Set from
 * the dialog or the server, shown in Today's Reminders, its head and the calendar; Later moves it,
 * Dismiss takes it away and Undo puts it back. What is kept is read back from the server.
 */

type Kept = { onDay: string; why: string | null } | null
const kept = async (page: Page, type: string, id: string): Promise<Kept> => {
  const res = await page.request.get(`/api/v1/reminders/${type}/${id}`, { headers: WEB })
  const { reminder } = (await res.json()) as { reminder: Kept }
  return reminder && { onDay: reminder.onDay, why: reminder.why }
}
const remindOn = async (page: Page, type: string, id: string, onDay: string, why?: string) => {
  const res = await page.request.put(`/api/v1/reminders/${type}/${id}`, {
    headers: WEB,
    data: { onDay, why: why ?? null },
  })
  expect(res.ok(), `remindOn: ${res.status()}`).toBe(true)
}

const reminders = (page: Page) => page.getByRole('region', { name: 'Reminders', exact: true })
const row = (page: Page, title: string) =>
  reminders(page).locator('[data-reminder]').filter({ hasText: title })
const foot = (page: Page) => page.locator('[data-toast]')
/** "Nov 9", as the app prints a day of this year. */

test('R on an inspected task opens the dialog; the task is reminded of and keeps its status', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const id = await makeTask(page, pid, 'Send the contract', { status: 'in_progress' })
  await openTaskPane(page, pid, 'Send the contract')

  await page.locator('body').click({ position: { x: 1, y: 1 } })
  await page.keyboard.press('r')
  const dialog = page.getByRole('dialog', { name: 'Remind me about Send the contract' })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-opened-by]')).toContainText('Opened with R')
  await expect(dialog.getByRole('link', { name: 'Shortcut settings' })).toHaveAttribute(
    'href',
    '/settings/shortcuts',
  )
  await expect(dialog.getByRole('button', { name: 'Remind me' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Tomorrow' }).click()
  await expect(dialog.getByRole('button', { name: 'Tomorrow' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await dialog.getByLabel('Reason (optional)').fill('Ask Lena first')
  await dialog.getByRole('button', { name: 'Remind me' }).click()
  await expect(dialog).toHaveCount(0)

  await expect
    .poll(() => kept(page, 'task', id))
    .toEqual({ onDay: dayOffset(1), why: 'Ask Lena first' })
  const tasks = await page.request.get(`/api/v1/tasks/${id}`, { headers: WEB })
  expect(((await tasks.json()) as { status: string }).status).toBe('in_progress')

  // Not due yet, so on Today only behind All reminders; on its day in the calendar.
  await page.goto('/today')
  await expect(reminders(page)).toContainText('None for today')
  await expect(row(page, 'Send the contract')).toHaveCount(0)
  await page.goto(`/calendar?day=${dayOffset(1)}`)
  await expect(
    page
      .locator(`[data-day="${dayOffset(1)}"]`)
      .locator('[data-entry]')
      .filter({ hasText: 'Send the contract' }),
  ).toHaveCount(1)
})

test('a reminder come due is in Today; Later moves it, Dismiss takes it and Undo puts it back', async ({
  page,
}) => {
  await registerFreshUser(page)
  const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
  await remindOn(page, 'person', lena.id, dayOffset(0), 'Her birthday plans')
  await page.goto('/today')

  await expect(row(page, 'Lena Fischer')).toContainText('Her birthday plans')
  await expect(row(page, 'Lena Fischer')).toContainText(`Set for ${shortDay(dayOffset(0))}`)

  // Later, to a day in the grid: gone from Today, kept with its line.
  await row(page, 'Lena Fischer')
    .getByRole('button', { name: /^Later/ })
    .click()
  // It comes back on a later day than today's.
  await expect(page.locator(`[data-cell="${dayOffset(0)}"]`)).toBeDisabled()
  await turnTo(page, dayOffset(2))
  await cell(page, dayOffset(2)).click()
  await expect(row(page, 'Lena Fischer')).toHaveCount(0)
  await expect
    .poll(() => kept(page, 'person', lena.id))
    .toEqual({ onDay: dayOffset(2), why: 'Her birthday plans' })

  await remindOn(page, 'person', lena.id, dayOffset(0), 'Her birthday plans')
  await page.reload()
  await row(page, 'Lena Fischer').getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(row(page, 'Lena Fischer')).toHaveCount(0)
  await expect.poll(() => kept(page, 'person', lena.id)).toBeNull()
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(row(page, 'Lena Fischer')).toBeVisible()
  await expect
    .poll(() => kept(page, 'person', lena.id))
    .toEqual({ onDay: dayOffset(0), why: 'Her birthday plans' })
})

test('one of an earlier day, dismissed, is put back by Undo as it was', async ({ page }) => {
  await registerFreshUser(page)
  const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
  await apiPost(page, `/reminders/person/${lena.id}/restore`, {
    onDay: dayOffset(-3),
    why: 'Her birthday plans',
    createdAt: `${dayOffset(-5)}T09:00:00.000Z`,
  })
  await page.goto('/today')
  await row(page, 'Lena Fischer').getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(row(page, 'Lena Fischer')).toHaveCount(0)
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(row(page, 'Lena Fischer')).toContainText(`Set for ${shortDay(dayOffset(-3))}`)
  await expect
    .poll(() => kept(page, 'person', lena.id))
    .toEqual({ onDay: dayOffset(-3), why: 'Her birthday plans' })
})

test('a reminder that cannot be read is said so, and is not replaced by an empty one', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const id = await makeTask(page, pid, 'Send the contract')
  await remindOn(page, 'task', id, dayOffset(4), 'Ask Lena first')
  await openTaskPane(page, pid, 'Send the contract')
  const read = `**/api/v1/reminders/task/${id}`
  await page.route(read, (r) =>
    r.request().method() === 'GET' ? r.fulfill({ status: 500, body: '' }) : r.continue(),
  )
  await page.reload()
  // The key is the task's: until its row and its details are drawn, it is nobody's.
  await expect(page.getByRole('button', { name: 'Task: Send the contract' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Task details' })).toContainText(
    'Send the contract',
  )
  await page.locator('body').click({ position: { x: 1, y: 1 } })
  await page.keyboard.press('r')
  const dialog = page.getByRole('dialog', { name: 'Remind me about Send the contract' })
  await expect(dialog.getByRole('alert')).toHaveText('Couldn’t load the reminder.')
  await expect(dialog.getByRole('button', { name: 'Remind me' })).toHaveCount(0)

  await page.unroute(read)
  await dialog.getByRole('button', { name: 'Try again' }).click()
  await expect(dialog.getByLabel('Reason (optional)')).toHaveValue('Ask Lena first')
  expect(await kept(page, 'task', id)).toEqual({ onDay: dayOffset(4), why: 'Ask Lena first' })
})

test('the key is of what a task’s pane shows, and the task’s again on the way back', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const [id, lease] = [
    await makeTask(page, pid, 'Send the contract'),
    await makeTask(page, pid, 'Sign the lease'),
  ]
  const waits = await page.request.put(`/api/v1/tasks/${id}/dependencies/${lease}`, {
    headers: WEB,
  })
  expect(waits.status()).toBe(204)
  await openTaskPane(page, pid, 'Send the contract')
  const pane = page.getByRole('dialog', { name: 'Task details' })
  await pane.locator('[data-blocked-by]').getByRole('link', { name: 'Sign the lease' }).click()
  const beside = page.getByRole('complementary', { name: 'Inspector' })
  const dialog = (title: string) => page.getByRole('dialog', { name: `Remind me about ${title}` })
  const press = async () => {
    await page.locator('body').click({ position: { x: 1, y: 1 } })
    await page.keyboard.press('r')
  }
  await expect(beside.locator('[data-detail-title]')).toHaveValue('Sign the lease')
  await press()
  await expect(dialog('Sign the lease')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog('Sign the lease')).toHaveCount(0)

  await beside
    .locator('[data-panel-head]')
    .getByRole('button', { name: 'Send the contract' })
    .click()
  await expect(beside).toHaveCount(0)
  await expect(pane).toBeVisible()
  await press()
  await expect(dialog('Send the contract')).toBeVisible()
})

test('Later and Dismiss put the focus on the next row, and at the end on the line', async ({
  page,
}) => {
  await registerFreshUser(page)
  for (const name of ['Ada', 'Bo', 'Cai']) {
    const p = await apiPost(page, '/people', { name })
    await remindOn(page, 'person', p.id, dayOffset(0))
  }
  await page.goto('/today')
  const rows = reminders(page).locator('[data-reminder]')
  await expect(rows).toHaveCount(3)
  const names = await rows.locator('[title]').allTextContents()
  const open = (name: string) => row(page, name).getByRole('button', { name })

  await row(page, names[0]!).getByRole('button', { name: 'Dismiss', exact: true }).press('Enter')
  await expect(rows).toHaveCount(2)
  await expect(open(names[1]!).first()).toBeFocused()

  // The last of the list: the one before it.
  await row(page, names[2]!)
    .getByRole('button', { name: /^Later/ })
    .press('Enter')
  await turnTo(page, dayOffset(2))
  await cell(page, dayOffset(2)).press('Enter')
  await expect(rows).toHaveCount(1)
  await expect(open(names[1]!).first()).toBeFocused()

  await row(page, names[1]!).getByRole('button', { name: 'Dismiss', exact: true }).press('Enter')
  await expect(rows).toHaveCount(0)
  // The block stays, with the way to the one set for later.
  await expect(reminders(page).getByRole('heading', { name: 'Reminders' })).toBeFocused()
})

test("a person's head shows its reminder, which is changed and removed from there", async ({
  page,
}) => {
  await registerFreshUser(page)
  const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
  await page.goto(`/people/${lena.id}`)
  await expect(page.locator('[data-reminder-chip]')).toHaveCount(0)

  await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: /Remind me/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Remind me about Lena Fischer' })
  await turnTo(page, dayOffset(3))
  await cell(page, dayOffset(3)).click()
  await dialog.getByRole('textbox', { name: 'Reason (optional)' }).fill('Ask about the keys')
  await dialog.getByRole('button', { name: 'Remind me' }).click()

  const chip = page.locator('[data-reminder-chip]')
  await expect(chip).toHaveText(`Reminder on ${shortDay(dayOffset(3))}: Ask about the keys`)
  await chip.click()
  await page.getByRole('menuitem', { name: 'Remove reminder' }).click()
  await expect(chip).toHaveCount(0)
  await expect.poll(() => kept(page, 'person', lena.id)).toBeNull()

  await expect(foot(page)).toContainText('Reminder removed')
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(chip).toHaveText(`Reminder on ${shortDay(dayOffset(3))}: Ask about the keys`)
  await expect
    .poll(() => kept(page, 'person', lena.id))
    .toEqual({ onDay: dayOffset(3), why: 'Ask about the keys' })
})

test('a reminder’s tag cuts a long reason, and a press shows all of it', async ({ page }) => {
  await registerFreshUser(page)
  const why = `Ask about the application, then ${'the references and '.repeat(8)}the visa`
  const on = shortDay(dayOffset(3))
  const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
  const book = await makeReading(page, { kind: 'book', title: 'The Mythical Man-Month' })
  const pid = await makeProject(page, 'Atlas')
  const task = await makeTask(page, pid, 'Book the van')
  for (const [type, id] of [
    ['person', lena.id],
    ['reading', book],
    ['project', pid],
    ['task', task],
  ] as const) {
    const set = await page.request.put(`/api/v1/reminders/${type}/${id}`, {
      headers: WEB,
      data: { onDay: dayOffset(3), why },
    })
    expect(set.ok()).toBe(true)
  }
  const chip = page.locator('[data-reminder-chip]')
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const path of [
      `/people/${lena.id}`,
      `/reading/${book}`,
      `/projects/${pid}`,
      `/today?inspect=task:${task}`,
    ]) {
      await page.goto(path)
      await expect(chip).toHaveText(`Reminder on ${on}: ${why}`)
      const box = (await chip.boundingBox())!
      expect(box.width, path).toBeLessThanOrEqual(288)
      expect(box.height, path).toBeLessThan(30)
      expect(box.x + box.width, path).toBeLessThanOrEqual(width)
      expect(await chip.locator('span').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
        true,
      )
      await chip.click()
      await expect(page.getByRole('menu').getByText(why, { exact: true })).toBeInViewport({
        ratio: 1,
      })
    }
  }
})

test('a reading item reminded of stays in the reading list; deleting a task takes its reminder', async ({
  page,
}) => {
  await registerFreshUser(page)
  const book = await makeReading(page, { kind: 'book', title: 'The Mythical Man-Month' })
  await remindOn(page, 'reading', book, dayOffset(0))
  const pid = await makeProject(page, 'Atlas')
  const task = await makeTask(page, pid, 'Book the van')
  await remindOn(page, 'task', task, dayOffset(0))

  await page.goto('/today')
  await expect(row(page, 'The Mythical Man-Month')).toBeVisible()
  await expect(row(page, 'Book the van')).toBeVisible()
  await page.goto('/reading')
  await expect(page.getByRole('main').getByRole('rowgroup', { name: 'To read' })).toContainText(
    'The Mythical Man-Month',
  )

  const gone = await page.request.delete(`/api/v1/tasks/${task}`, { headers: WEB })
  expect(gone.ok()).toBe(true)
  await page.goto('/today')
  await expect(row(page, 'The Mythical Man-Month')).toBeVisible()
  await expect(row(page, 'Book the van')).toHaveCount(0)
})

test('R on a focused row reminds of that row, in the tree and on Today; the off switch silences it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const van = await makeTask(page, pid, 'Book the van', { scheduledOn: dayOffset(0) })
  await makeTask(page, pid, 'Pack the boxes')

  await page.goto(`/projects/${pid}`)
  await page.locator(`[data-handle-id="${van}"]`).focus()
  await page.keyboard.press('r')
  const dialog = (title: string) => page.getByRole('dialog', { name: `Remind me about ${title}` })
  await expect(dialog('Book the van')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog('Book the van')).toHaveCount(0)

  await page.goto('/today')
  const row = page.locator('[data-today-row]').filter({ hasText: 'Book the van' })
  await row.focus()
  await page.keyboard.press('r')
  await expect(dialog('Book the van')).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Shortcuts', exact: true }).click()
  await page.getByRole('switch', { name: /Single-key shortcuts/ }).uncheck()
  await page.keyboard.press('Escape')
  await row.focus()
  await page.keyboard.press('r')
  await expect(page.getByRole('dialog', { name: /^Remind me about/ })).toHaveCount(0)
})

for (const width of [1440, 390])
  test(`reminders for later days are all reached from Today and the Workbench, ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await registerFreshUser(page)
    const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
    const ada = await apiPost(page, '/people', { name: 'Ada Price' })
    await remindOn(page, 'person', lena.id, dayOffset(60), 'Her birthday plans')
    await remindOn(page, 'person', ada.id, dayOffset(3))

    await page.goto('/')
    await expect(page.locator('[data-week-entry="reminder"]')).toHaveText('Ada Price')

    await page.goto('/today')
    await expect(reminders(page)).toContainText('None for today')
    await reminders(page).getByRole('button', { name: 'All reminders 2' }).click()
    const list = page.getByRole('list', { name: 'All reminders' }).locator('[data-reminder]')
    await expect(list).toHaveCount(2)
    await expect(list.nth(0)).toContainText('Ada Price')
    await expect(list.nth(1)).toContainText('Lena Fischer')
    await expect(list.nth(1)).toContainText('Her birthday plans')
  })

test('Reminders shows five, then All reminders opens every one beside Today', async ({ page }) => {
  await registerFreshUser(page)
  for (const name of ['Ada', 'Bo', 'Cai', 'Dee', 'Eli', 'Fen']) {
    const p = await apiPost(page, '/people', { name })
    await remindOn(page, 'person', p.id, dayOffset(0))
  }
  await page.goto('/today')
  await expect(reminders(page).locator('[data-reminder]')).toHaveCount(5)
  await reminders(page).getByRole('button', { name: 'All reminders 6' }).click()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector.locator('[data-reminder]')).toHaveCount(6)

  // Dismissed from the list, it goes from both, with Undo.
  await inspector
    .locator('[data-reminder]')
    .filter({ hasText: 'Fen' })
    .getByRole('button', { name: 'Dismiss', exact: true })
    .click()
  await expect(inspector.locator('[data-reminder]')).toHaveCount(5)
  await expect(reminders(page).getByRole('button', { name: /^All / })).toHaveCount(0)
  await expect(foot(page).getByRole('button', { name: 'Undo' })).toBeVisible()

  // Set for a later day, one leaves the block and stays in the full list.
  const ada = inspector.locator('[data-reminder]').filter({ hasText: 'Ada' })
  await ada.getByRole('button', { name: /^Later/ }).click()
  await turnTo(page, dayOffset(2))
  await cell(page, dayOffset(2)).click()
  await expect(reminders(page).locator('[data-reminder]')).toHaveCount(4)
  await expect(inspector.locator('[data-reminder]')).toHaveCount(5)
  await expect(inspector.locator('[data-reminder]').last()).toContainText('Ada')
})

test('on a phone the dialog starts under its bar, the days a press away', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 })
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/organisations', { name: 'Northwind Trading' })
  await page.goto(`/organisations/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: /^Remind me/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Remind me about Northwind Trading' })
  const bar = dialog.locator('[data-phone-form-bar]')
  const under = (await bar.boundingBox())!.height
  const heading = dialog.locator('p').filter({ hasText: 'Remind me about Northwind Trading' })
  expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(under)
  const quick = dialog.getByRole('button', { name: 'Tomorrow' })
  expect((await quick.boundingBox())!.y).toBeGreaterThan(under)
  await quick.click()
  await expect(quick).toHaveAttribute('aria-pressed', 'true')
  // A low screen scrolls to its end.
  const why = dialog.getByLabel('Reason (optional)')
  await why.scrollIntoViewIfNeeded()
  await expect(why).toBeInViewport({ ratio: 1 })
  await bar.getByRole('button', { name: 'Remind me' }).click()
  await expect(dialog).toHaveCount(0)
})
