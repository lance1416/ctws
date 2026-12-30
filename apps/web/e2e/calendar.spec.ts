import { expect, test, type Page } from '@playwright/test'
import { TZDate } from '@date-fns/tz'
import { dayAfter, dayOffset } from './days'
import {
  accountZone,
  apiPost,
  dayInZone,
  makeProject,
  makeTask,
  registerFreshUser,
  WEB,
} from './helpers'

// The calendar on the real clock; a fixed month is tested in `calendar.pinned.spec.ts`.

const square = (page: Page, day: string) => page.locator(`[data-day="${day}"]`)

test('a task planned and due lands twice: counted on one day, named on the other', async ({
  page,
}) => {
  // They are different facts about the same task, and a grid that showed one would silently drop
  // the other. A day's planned tasks are only counted.
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'CTWS')
  await makeTask(page, pid, '发版', {
    scheduledOn: dayOffset(1),
    dueAt: `${dayOffset(4)}T09:00:00.000Z`,
  })
  await page.goto(`/calendar?day=${dayOffset(1)}`)

  await expect(square(page, dayOffset(1))).toContainText('1 planned')
  await expect(square(page, dayOffset(1))).not.toContainText('发版')
  // The due day may be next month's, off this grid at the month's end: open its month.
  await page.goto(`/calendar?day=${dayOffset(4)}`)
  await expect(square(page, dayOffset(4))).toContainText('发版')
})

test('the months step, and Today comes back', async ({ page }) => {
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'CTWS')
  await makeTask(page, pid, '这个月的', { dueAt: `${dayOffset(1)}T09:00:00.000Z` })
  await page.goto('/calendar')
  await expect(square(page, dayOffset(1))).toContainText('这个月的')

  // Two months forward is far enough that the day cannot still be on the grid as a neighbour.
  await page.getByRole('button', { name: 'Next month' }).click()
  await page.getByRole('button', { name: 'Next month' }).click()
  await expect(square(page, dayOffset(1))).toHaveCount(0)

  await page.getByRole('button', { name: 'Today', exact: true }).click()
  await expect(square(page, dayOffset(1))).toContainText('这个月的')
})

test('a deadline met stays on its day, struck through', async ({ page }) => {
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'CTWS')
  const id = await makeTask(page, pid, '做完的', { dueAt: `${dayOffset(1)}T09:00:00.000Z` })
  await page.goto('/calendar')
  await expect(square(page, dayOffset(1))).toContainText('做完的')

  await page.request.patch(`/api/v1/tasks/${id}`, { headers: WEB, data: { status: 'done' } })
  await page.reload()
  await expect(
    square(page, dayOffset(1)).locator('[data-entry]').filter({ hasText: '做完的' }),
  ).toHaveClass(/line-through/)
})

test('a birthday sits on the day the server gives, and clicking it opens the person beside', async ({
  page,
}) => {
  await registerFreshUser(page)
  // A solar birthday today is always on this month's grid. Lunar dates are pinned by the core and
  // API tests; this checks the grid draws the day the server gives.
  const [, month, day] = dayOffset(0).split('-').map(Number) as [number, number, number]
  await apiPost(page, '/people', {
    name: '周楠',
    birthday: { calendar: 'solar', year: 1991, month, day },
  })

  await page.goto('/calendar')
  await expect(square(page, dayOffset(0))).toContainText('周楠')
  await square(page, dayOffset(0)).locator('[data-entry]').filter({ hasText: '周楠' }).click()
  // In the inspector, the calendar staying put.
  await expect(
    page.getByRole('complementary', { name: 'Inspector' }).getByRole('heading', { name: '周楠' }),
  ).toBeVisible()
  await expect(page).toHaveURL(/\/calendar\?.*inspect=person/)
})

// Every colour in a square is a whole token, never faded; an entry's accessible name carries its
// project, which the square shows only as initials.
test('the calendar grid keeps to the type scale', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const pid = await makeProject(page, '找工作')
  await makeTask(page, pid, '交材料', { dueAt: `${dayOffset(0)}T12:00:00.000Z` })
  await makeTask(page, pid, '计划的', { scheduledOn: dayOffset(0) })
  await apiPost(page, '/meetings', {
    title: 'Call Tokyo',
    startsLocal: `${dayOffset(0)}T12:00`,
    timeZone: 'Asia/Tokyo',
    durationMinutes: 30,
    projectId: pid,
  })
  await page.goto('/calendar')
  await expect(page.locator('[data-day]').getByText('交材料')).toBeVisible()

  const found = await page.locator('[data-day]').evaluateAll((squares) => {
    const sizes = new Set<string>()
    const faded: string[] = []
    for (const sq of squares)
      for (const el of sq.querySelectorAll<HTMLElement>('*')) {
        if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3)) continue
        const s = getComputedStyle(el)
        sizes.add(s.fontSize)
        // Any alpha below 1, whatever the colour space: Tailwind v4 writes `text-x/70` as a
        // color-mix that the browser reports as `oklab(... / 0.7)`, not as rgba.
        if (/\/\s*0?\.\d+\)$|rgba\(.*,\s*0?\.\d+\)$/.test(s.color)) faded.push(el.textContent ?? '')
        // Nor by the opacity of anything round it: a day of the month beside is text to read too.
        for (let n: Element | null = el; n && n !== sq.parentElement; n = n.parentElement)
          if (Number(getComputedStyle(n).opacity) < 1) faded.push(el.textContent ?? '')
      }
    return { sizes: [...sizes], faded }
  })
  expect(
    found.sizes.every((s) => ['11px', '12px', '13px', '15px'].includes(s)),
    found.sizes.join(),
  ).toBe(true)
  expect(found.faded).toEqual([])
  await expect(
    page.locator('[data-day] [data-entry]').filter({ hasText: '交材料' }),
  ).toHaveAccessibleName(/找工作/)
})

test('an open calendar moves today past midnight', async ({ page }) => {
  await registerFreshUser(page, '/')
  const zone = await accountZone(page)
  const today = dayInZone(zone)
  const [y, m, d] = today.split('-').map(Number) as [number, number, number]
  await page.clock.install({ time: new TZDate(y, m - 1, d, 23, 59, 58, 0, zone) })
  await page.goto('/calendar')
  const mark = (day: string) => square(page, day).locator('[aria-current="date"]')
  await expect(mark(today)).toHaveCount(1)
  await page.clock.runFor(5_000)
  await expect(mark(dayAfter(today))).toHaveCount(1)
  await expect(mark(today)).toHaveCount(0)
})

test('a reminder comes up on Today as its day begins', async ({ page }) => {
  await registerFreshUser(page, '/')
  const zone = await accountZone(page)
  const [y, m, d] = dayInZone(zone).split('-').map(Number) as [number, number, number]
  await page.clock.install({ time: new TZDate(y, m - 1, d, 23, 59, 58, 0, zone) })
  const { id } = await apiPost(page, '/people', { name: 'Lena Fischer' })
  const set = await page.request.put(`/api/v1/reminders/person/${id}`, {
    headers: WEB,
    data: { onDay: dayAfter(dayInZone(zone)), why: null },
  })
  expect(set.ok()).toBe(true)
  await page.goto('/today')
  const reminders = page.getByRole('region', { name: 'Reminders', exact: true })
  await expect(reminders.getByRole('button', { name: 'All reminders 1' })).toBeVisible()
  await expect(reminders.locator('[data-reminder]')).toHaveCount(0)
  await page.clock.runFor(5_000)
  await expect(reminders.locator('[data-reminder]')).toContainText('Lena Fischer')
})

test('clicking a deadline on the grid opens its task beside the grid', async ({ page }) => {
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'CTWS')
  const today = dayInZone(await accountZone(page))
  const task = await makeTask(page, pid, '配色重做', { dueAt: `${today}T12:00:00.000Z` })
  await page.goto('/calendar')

  await square(page, today).locator('[data-entry]').filter({ hasText: '配色重做' }).click()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('配色重做')
  await expect(page).toHaveURL(new RegExp(`/calendar\\?.*inspect=task%3A${task}`))
  void pid
})

test('the month gone to stays through a reload, on a phone too', async ({ page }) => {
  await registerFreshUser(page, '/')
  const [y, m] = dayInZone(await accountZone(page))
    .split('-')
    .map(Number) as [number, number]
  const ahead = new Date(Date.UTC(y, m - 1 + 3, 1)).toISOString().slice(0, 7)
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/calendar')
    const month = page.getByRole('heading', { level: 1 })
    const now = await month.innerText()
    const step = async (name: string) => {
      for (let i = 0; i < 3; i++) {
        const was = await month.innerText()
        await page.getByRole('button', { name }).click()
        await expect(month).not.toHaveText(was)
      }
    }
    // Each press is a month, before the one before it is waited for.
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next month' }).click()
    await expect(page).toHaveURL(new RegExp(`month=${ahead}$`))
    const then = await month.innerText()
    await page.reload()
    await expect(month).toHaveText(then)
    await step('Previous month')
    await expect(month).toHaveText(now)
    await expect(page).toHaveURL(/\/calendar$/)
  }
})

test('a click anywhere in a square opens its day, and in another one goes on to that', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page, '/calendar?month=2027-06')
  const foot = async (day: string) => {
    const box = (await square(page, day).boundingBox())!
    // By its place in the square, so that a page still settling does not move it from under.
    await square(page, day).click({ position: { x: box.width / 2, y: box.height - 12 } })
  }
  await foot('2027-06-08')
  await expect(page.getByRole('dialog', { name: /^Tuesday, June 8(, 2027)?$/ })).toBeVisible()
  await foot('2027-06-16')
  await expect(page.getByRole('dialog', { name: /^Wednesday, June 16(, 2027)?$/ })).toBeVisible()
  await expect(page).toHaveURL(/day=2027-06-16/)
  // It says so under the pointer.
  await expect(square(page, '2027-06-16')).toHaveCSS('cursor', 'pointer')
})
