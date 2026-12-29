import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  accountZone,
  dayInZone,
  makeProject,
  makeTask,
  registerFreshUser,
  serverTask,
} from './helpers'
import { dayOffset, nextMondayYmd } from './days'

/** A task given another day where it is listed: Ready to start, Planned for today, a late phone row. */
const block = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const count = (b: Locator) => b.locator('[data-count]').first()
const foot = (page: Page) => page.locator('[data-toast]')
const LATE = `${dayOffset(-3)}T12:00:00.000Z`

test('Ready to start has Plan beside Start on every row, also with a plan for today', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'House')
  const today = dayInZone(await accountZone(page))
  await makeTask(page, pid, 'Planned already', { scheduledOn: today })
  const long = `Ask Omar about ${'the delivery date and the parking permit '.repeat(3)}`.trim()
  for (const title of ['One', long, 'Three']) await makeTask(page, pid, title)
  await page.goto('/today')
  const ready = block(page, 'Ready to start')
  const planned = block(page, 'Planned for today')
  await expect(count(ready)).toHaveText('3')
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    await page.reload()
    await expect(count(ready)).toHaveText('3')
    const row = ready.locator('[data-ready-row]').nth(1)
    const [plan, start, title] = await Promise.all([
      row.getByRole('button', { name: /^Plan / }).boundingBox(),
      row.getByRole('button', { name: /^Start / }).boundingBox(),
      row.getByText(long).boundingBox(),
    ])
    expect(start!.x - plan!.x - plan!.width).toBeCloseTo(6, 0)
    expect(start!.y).toBeCloseTo(plan!.y, 0)
    expect(title!.width).toBeGreaterThan(150)
    expect(title!.height).toBeLessThan(26)
  }

  // From the keyboard: off this list and on the other, both counts, and on to the next row's.
  await ready.getByRole('button', { name: 'Plan “One” for today' }).focus()
  await page.keyboard.press('Enter')
  await expect(planned).toContainText('One')
  await expect(count(planned)).toHaveText('2')
  await expect(count(ready)).toHaveText('2')
  await expect(ready.getByRole('button', { name: `Plan “${long}” for today` })).toBeFocused()
  expect((await serverTask(page, pid, 'One')).scheduledOn).toBe(today)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(count(ready)).toHaveText('3')
  await expect(count(planned)).toHaveText('1')
  expect((await serverTask(page, pid, 'One')).scheduledOn).toBeNull()

  // The last one gone, the block goes too, and the line that names it has the focus.
  for (const title of ['Three', long, 'One']) {
    await ready.getByRole('button', { name: `Plan “${title}” for today` }).focus()
    await page.keyboard.press('Enter')
    await expect(planned).toContainText(title)
  }
  await expect(ready).toHaveCount(0)
  const nothing = page.locator('[data-nothing-today]')
  await expect(nothing).toContainText('Ready to start')
  await expect(nothing).toBeFocused()
})

test('Plan leaves both lists right before the save is through', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'House')
  await makeTask(page, pid, 'One')
  await makeTask(page, pid, 'Two', { scheduledOn: dayInZone(await accountZone(page)) })
  await page.goto('/today')
  let release = () => {}
  const held = new Promise<void>((r) => (release = r))
  await page.route('**/api/v1/tasks/*', async (r) => {
    if (r.request().method() === 'PATCH') await held
    await r.fallback()
  })
  const planned = block(page, 'Planned for today')
  await expect(count(planned)).toHaveText('1')
  await block(page, 'Ready to start')
    .getByRole('button', { name: /^Plan “One”/ })
    .click()
  await expect(count(planned)).toHaveText('2')
  await expect(block(page, 'Ready to start')).toHaveCount(0)
  release()
})

test('what is planned for a later day is not ready to start, on Today or the workbench', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'House')
  await makeTask(page, pid, 'Later', { scheduledOn: dayOffset(2) })
  await makeTask(page, pid, 'Late, for later', { scheduledOn: dayOffset(2), dueAt: LATE })
  await makeTask(page, pid, 'Only due', { dueAt: `${dayOffset(20)}T12:00:00.000Z` })
  await makeTask(page, pid, 'No day')
  await page.goto('/today')
  const ready = block(page, 'Ready to start')
  await expect(ready.locator('[data-ready-row]')).toHaveCount(2)
  await expect(count(ready)).toHaveText('2')
  await expect(ready).toContainText('Only due')
  await expect(ready).toContainText('No day')
  // What is offered to plan is the same list.
  await expect(block(page, 'Planned for today').locator('[data-plan-row]')).toHaveCount(2)
  await expect(block(page, 'Overdue')).toHaveCount(0)
  await page.goto('/')
  await expect(page.getByRole('button', { name: /^Start “/ })).toHaveCount(2)
  await expect(page.getByRole('main')).not.toContainText('Later')
})

test('a planned row has its other days under the pointer and with the keyboard', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Kitchen')
  for (const title of ['Send the tile order', 'Email the supervisor', 'Call the bank'])
    await makeTask(page, pid, title, { scheduledOn: dayOffset(-2) })
  await page.goto('/today')
  const planned = block(page, 'Planned for today')
  const row = (title: string) => planned.getByRole('listitem').filter({ hasText: title })
  const tomorrow = (title: string) =>
    planned.getByRole('button', { name: `Move “${title}” to tomorrow` })
  const seen = (l: Locator) =>
    l.evaluate((el) => {
      let shown = 1
      for (let at: Element | null = el; at; at = at.parentElement)
        shown *= Number(getComputedStyle(at).opacity)
      return shown
    })
  const height = (await row('Send the tile order').boundingBox())!.height
  await expect.poll(() => seen(tomorrow('Send the tile order'))).toBe(0)

  await row('Send the tile order').hover()
  await expect.poll(() => seen(tomorrow('Send the tile order'))).toBe(1)
  await expect.poll(() => seen(row('Send the tile order').locator('[data-date-hint]'))).toBe(0)
  await expect.poll(() => seen(tomorrow('Email the supervisor'))).toBe(0)
  await expect.poll(() => seen(row('Email the supervisor').locator('[data-date-hint]'))).toBe(1)
  expect((await row('Send the tile order').boundingBox())!.height).toBe(height)
  await expect(planned.getByRole('button', { name: /to today$/ })).toHaveCount(0)

  // With its calendar open they stay, wherever the pointer is.
  await planned.getByRole('button', { name: 'Move “Send the tile order” to another day' }).click()
  await page.mouse.move(700, 5)
  await expect.poll(() => seen(tomorrow('Send the tile order'))).toBe(1)
  await page.keyboard.press('Escape')

  // The keyboard: title, its project, Tomorrow, Mon, the calendar; then the title of the next row.
  await page.mouse.move(700, 5)
  await planned.locator('[data-today-row]').nth(0).focus()
  await page.keyboard.press('Tab')
  await expect(row('Send the tile order').getByRole('link', { name: 'Kitchen' })).toBeFocused()
  for (const name of ['tomorrow', 'next Monday', 'another day']) {
    await page.keyboard.press('Tab')
    const button = planned.getByRole('button', { name: `Move “Send the tile order” to ${name}` })
    await expect(button).toBeFocused()
    await expect.poll(() => seen(button)).toBe(1)
  }
  await tomorrow('Send the tile order').focus()
  await page.keyboard.press('Enter')
  await expect(count(planned)).toHaveText('2')
  await expect(planned.locator('[data-today-row]').nth(0)).toBeFocused()
  await expect(foot(page)).toContainText('Plan changed')
  expect((await serverTask(page, pid, 'Send the tile order')).scheduledOn).toBe(dayOffset(1))
  await page.keyboard.press('ControlOrMeta+z')
  await expect(count(planned)).toHaveText('3')

  // The last row's goes to the one before it.
  const last = await planned.locator('[data-row-title]').nth(2).innerText()
  await planned.getByRole('button', { name: `Move “${last}” to next Monday` }).focus()
  await page.keyboard.press('Enter')
  await expect(count(planned)).toHaveText('2')
  await expect(planned.locator('[data-today-row]').nth(1)).toBeFocused()
  expect((await serverTask(page, pid, last)).scheduledOn).toBe(nextMondayYmd())
})

test('a task with subtasks has no other days on its row, nor has a finished one', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Kitchen')
  const today = dayInZone(await accountZone(page))
  const big = await makeTask(page, pid, 'Order the tiles', { dueAt: `${today}T23:59:00.000Z` })
  await makeTask(page, pid, 'Measure', {}, big)
  await makeTask(page, pid, 'Call the bank', { scheduledOn: dayOffset(-2) })
  await page.goto('/today')
  const planned = block(page, 'Planned for today')
  const row = (title: string) => planned.getByRole('listitem').filter({ hasText: title })
  await row('Order the tiles').hover()
  await expect(row('Call the bank').getByRole('button', { name: /^Move / })).toHaveCount(3)
  await expect(row('Order the tiles').getByRole('button', { name: /^Move / })).toHaveCount(0)

  // Finished, it says what it said while it stays.
  await row('Call the bank').locator('[data-today-row]').focus()
  await page.keyboard.press('x')
  await expect(row('Call the bank').getByRole('button', { name: /^Move / })).toHaveCount(0)
  await expect(row('Call the bank').locator('[data-date-hint]')).toHaveCSS('opacity', '1')
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('a late row swiped left offers Today too, each word whole', async ({ page }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, 'Thesis')
    await makeTask(page, pid, 'Measure the window', { dueAt: LATE })
    await makeTask(page, pid, 'Planned', { scheduledOn: dayOffset(0) })
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await page.goto('/today')
      const row = page.locator('[data-phone-row]').filter({ hasText: 'Measure the window' })
      const b = (await row.boundingBox())!
      const y = b.y + b.height / 2
      await page.mouse.move(b.x + b.width - 20, y)
      await page.mouse.down()
      for (let i = 1; i <= 10; i++) await page.mouse.move(b.x + b.width - 20 - i * 15, y)
      await page.mouse.up()
      const buttons = row.locator('div.absolute.right-0 button')
      await expect(buttons).toHaveText(['Today', 'Tomorrow', 'Pick a date'])
      for (const button of await buttons.all()) {
        expect((await button.boundingBox())!.width).toBeCloseTo(72, 0)
        expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      }
      // The row has slid by just their width.
      await expect
        .poll(async () => {
          const panel = (await row.locator('.touch-pan-y').boundingBox())!
          return Math.round(panel.x + panel.width - (await buttons.first().boundingBox())!.x)
        })
        .toBe(0)
    }
    const planned = page.locator('[data-phone-row]').filter({ hasText: 'Planned' })
    await expect(planned.locator('div.absolute.right-0 button')).toHaveText([
      'Tomorrow',
      'Pick a date',
    ])
    await page.getByRole('button', { name: 'Move “Measure the window” to today' }).click()
    await expect(block(page, 'Overdue')).toHaveCount(0)
    await expect(block(page, 'Planned for today')).toContainText('Measure the window')
    expect((await serverTask(page, pid, 'Measure the window')).scheduledOn).toBe(dayOffset(0))
  })
})

test('a task offered for a day with no plan opens beside the page, and Plan stays', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'House')
  await makeTask(page, pid, 'Measure the door')
  await page.reload()
  const row = block(page, 'Planned for today').locator('[data-plan-row]')
  const name = row.getByRole('link', { name: 'Measure the door' })
  await name.click()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText(
    'Measure the door',
  )
  await expect(page).toHaveURL(/\/today/)
  await page.keyboard.press('Escape')
  await expect(name).toBeFocused()
  await expect(row.getByRole('button', { name: /^Plan “Measure the door”/ })).toBeVisible()
})
