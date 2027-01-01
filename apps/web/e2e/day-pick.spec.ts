import { expect, test, type Page } from '@playwright/test'
import { dayOffset, dueAgo, shortDay } from './days'
import { apiPost, makeProject, makeTask, registerFreshUser, serverTask, WEB } from './helpers'
import { cell, month, press, turnTo, whole } from './month'

/**
 * The month a button opens to pick a day: it lies over the page, whole, whatever block, list or
 * panel the button is in. Pressed where it is drawn: a locator's own click would first scroll a
 * cut-off day into sight, which a hand cannot do.
 */

const remind = async (page: Page, name: string) => {
  const { id } = await apiPost(page, '/people', { name })
  const res = await page.request.put(`/api/v1/reminders/person/${id}`, {
    headers: WEB,
    data: { onDay: dayOffset(0), why: null },
  })
  expect(res.ok()).toBe(true)
  return id
}
const remindedOn = async (page: Page, id: string) => {
  const res = await page.request.get(`/api/v1/reminders/person/${id}`, { headers: WEB })
  return ((await res.json()) as { reminder: { onDay: string } | null }).reminder?.onDay
}
const later = (page: Page, name: string) =>
  page.getByRole('main').getByRole('button', { name: `Later: another day for ${name}` })

test('a reminder’s Later shows the whole month, and the mouse picks a day in it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const lena = await remind(page, 'Lena Fischer')
  await page.goto('/today')
  await press(page, later(page, 'Lena Fischer'))
  await turnTo(page, dayOffset(6))
  await press(page, cell(page, dayOffset(6)))
  await expect(later(page, 'Lena Fischer')).toHaveCount(0)
  await expect.poll(() => remindedOn(page, lena)).toBe(dayOffset(6))
})

test('opened upwards, it stays whole as the window is made lower', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await registerFreshUser(page)
  for (const name of ['Ada', 'Ben', 'Cy', 'Dot', 'Eve']) await remind(page, name)
  await page.goto('/today')
  const last = later(page, 'Eve')
  await last.evaluate((el) => el.scrollIntoView({ block: 'end' }))
  await press(page, last)
  await whole(page)
  expect((await month(page).boundingBox())!.y).toBeLessThan((await last.boundingBox())!.y)
  await page.setViewportSize({ width: 1440, height: 500 })
  await expect
    .poll(async () => {
      const box = (await month(page).boundingBox())!
      return box.y >= 0 && box.y + box.height <= 500
    })
    .toBe(true)
})

test('closed and opened again at once, the open month keeps the focus', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  await remind(page, 'Ada')
  await page.goto('/today')
  const ada = later(page, 'Ada')
  await press(page, ada)
  await expect(month(page).locator('[data-cell]:focus')).toHaveCount(1)
  // The page is busy: what is left for a moment after comes late, once the button is pressed twice.
  await page.evaluate(() => {
    const later = window.setTimeout.bind(window)
    window.setTimeout = ((run: () => void, ms = 0, ...rest: []) =>
      later(run, ms + 500, ...rest)) as typeof window.setTimeout
  })
  await press(page, ada)
  await expect(month(page)).toHaveCount(0)
  await press(page, ada)
  await expect(month(page).locator('[data-cell]:focus')).toHaveCount(1)
  await page.evaluate(() => new Promise((r) => setTimeout(r, 200)))
  await expect(month(page).locator('[data-cell]:focus')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(month(page)).toHaveCount(0)
  await expect(ada).toBeFocused()
})

test('a late task’s other day, in Today’s block and in its whole list', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  for (let i = 1; i <= 7; i++) await makeTask(page, pid, `Late ${i}`, { dueAt: dueAgo(20 - i) })
  await page.goto('/today')
  const other = (title: string) =>
    page.getByRole('button', { name: `Plan “${title}” for another day` })
  await press(page, other('Late 1'))
  await turnTo(page, dayOffset(3))
  await press(page, cell(page, dayOffset(3)))
  await expect
    .poll(async () => (await serverTask(page, pid, 'Late 1')).scheduledOn)
    .toBe(dayOffset(3))

  await page.getByRole('button', { name: /^All 6/ }).click()
  const list = page.getByRole('complementary', { name: 'Inspector' })
  const last = list.getByRole('button', { name: 'Plan “Late 7” for another day' })
  await press(page, last)
  await turnTo(page, dayOffset(4))
  await press(page, cell(page, dayOffset(4)))
  await expect
    .poll(async () => (await serverTask(page, pid, 'Late 7')).scheduledOn)
    .toBe(dayOffset(4))
  // The list it was picked from is still open.
  await expect(list).toBeVisible()
})

test('on a phone, a late task’s other day in the whole list, over its sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  for (let i = 1; i <= 7; i++) await makeTask(page, pid, `Late ${i}`, { dueAt: dueAgo(20 - i) })
  await page.goto('/today')
  await page.getByRole('button', { name: /^All 7/ }).click()
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  const last = sheet.getByRole('button', { name: 'Plan “Late 7” for another day' })
  await last.scrollIntoViewIfNeeded()
  await press(page, last)
  await whole(page)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-cell]')).toHaveCount(0)
  await expect(last).toBeFocused()
  await press(page, last)
  await turnTo(page, dayOffset(4))
  await press(page, cell(page, dayOffset(4)))
  await expect
    .poll(async () => (await serverTask(page, pid, 'Late 7')).scheduledOn)
    .toBe(dayOffset(4))
  await expect(sheet).toBeVisible()
})

test('a thread’s Later, at the page’s foot', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await registerFreshUser(page)
  const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
  const sent = await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Onsite dates',
    occurredAt: dueAgo(3),
    parties: [{ type: 'person', id: lena.id, role: 'to' }],
    awaitingReply: true,
    followUpOn: dayOffset(0),
  })
  await page.goto(`/communication/threads/${sent.threadId}`)
  const open = page.getByRole('button', { name: 'Follow up later' })
  await press(page, open)
  await turnTo(page, dayOffset(5))
  await press(page, cell(page, dayOffset(5)))
  await expect
    .poll(async () => {
      const res = await page.request.get(`/api/v1/communication/${sent.id}`, { headers: WEB })
      return ((await res.json()) as { followUpOn: string }).followUpOn
    })
    .toBe(dayOffset(5))
})

for (const size of [
  { width: 1440, height: 900 },
  { width: 1100, height: 700 },
  { width: 390, height: 844 },
])
  test(`the follow-up day changes in Log a message, ${size.width} wide`, async ({ page }) => {
    await page.setViewportSize(size)
    await registerFreshUser(page)
    await page.goto('/communication')
    await page
      .getByRole('main')
      .getByRole('button', { name: /^Log a message/ })
      .first()
      .click()
    const form = page.getByRole('dialog', { name: 'Log a message' })
    await form.getByRole('textbox', { name: 'Subject' }).fill('Onsite dates')
    await form.getByRole('switch', { name: /Waiting for a reply/ }).check()
    const change = form.getByRole('button', { name: 'Follow up on', exact: true })
    await change.scrollIntoViewIfNeeded()
    await press(page, change)
    await whole(page)
    // Esc closes it alone: the form is still open, with what was typed.
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-cell]')).toHaveCount(0)
    await expect(change).toBeFocused()
    await page.keyboard.press('Enter')
    await turnTo(page, dayOffset(9))
    await press(page, cell(page, dayOffset(9)))
    await expect(page.locator('[data-cell]')).toHaveCount(0)
    await expect(form).toContainText(
      new RegExp(`Follow up on \\w{3}, ${shortDay(dayOffset(9))}(?!\\d)`),
    )
    await expect(form.getByRole('textbox', { name: 'Subject' })).toHaveValue('Onsite dates')
  })

test('Tab past the end of a task’s day menu, or back out of it, closes it, and what was typed counts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const project = await makeProject(page, 'Job hunt')
  const id = await makeTask(page, project, 'Prepare the interview', {
    scheduledOn: '2027-01-04',
    dueAt: '2027-01-05T12:00:00.000Z',
  })
  await page.goto(`/projects/${project}?task=${id}`)
  const panel = page
    .getByRole('dialog', { name: 'Task details' })
    .or(page.getByRole('complementary', { name: 'Inspector' }))
  const day = (name: string) => panel.getByRole('button', { name: new RegExp(`^${name}: `) })
  const menu = (name: string) => page.getByRole('dialog', { name, exact: true })

  // On through it: the days, the arrows and the month, to the field after it.
  await day('Planned').click()
  await expect(menu('Planned').getByRole('textbox')).toBeFocused()
  await menu('Planned').getByRole('textbox').fill('7 Jan 2027')
  for (let i = 0; i < 12 && (await menu('Planned').count()); i++) await page.keyboard.press('Tab')
  await expect(menu('Planned')).toHaveCount(0)
  await expect(day('Due')).toBeFocused()
  await expect(day('Planned')).toContainText('Jan 7')
  await expect
    .poll(async () => (await serverTask(page, project, id)).scheduledOn)
    .toBe('2027-01-07')

  // Back out: its own button first, where it stays open.
  await day('Due').click()
  await expect(menu('Due').getByLabel('Due, typed')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(day('Due')).toBeFocused()
  await expect(menu('Due')).toBeVisible()
  await page.keyboard.press('Shift+Tab')
  await expect(menu('Due')).toHaveCount(0)
  await expect(day('Planned')).toBeFocused()

  // Words that are no day, or no time, are said once and hold it for one Tab.
  await day('Due').click()
  await menu('Due').getByLabel('Due time').fill('25:99')
  await page.keyboard.press('Tab')
  await expect(menu('Due').getByRole('alert')).toHaveText('Use a time from 00:00 to 23:59')
  await expect(menu('Due').getByLabel('Due time')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(menu('Due')).toHaveCount(0)
  await day('Planned').click()
  await menu('Planned').getByRole('textbox').fill('someday soon')
  await menu('Planned').getByRole('textbox').press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(menu('Planned').getByRole('alert')).toBeVisible()
  await expect(menu('Planned').getByRole('textbox')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(menu('Planned')).toHaveCount(0)
})
