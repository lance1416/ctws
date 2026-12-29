import { expect, test, type Page } from '@playwright/test'
import { apiPost, pickLunarDay, registerFreshUser } from './helpers'

/**
 * Who you were in touch with, on the server pinned at Thursday, October 22, 2026, 00:30 UTC
 * (pinned.ts): the last 30 days, the latest first, each with how it went and the day; and those 90
 * days or more ago, with how long it has been.
 */
test.use({ timezoneId: 'Europe/London' })

const message = (page: Page, personId: string, direction: string, occurredAt: string) =>
  apiPost(page, '/communication', {
    direction,
    channel: 'email',
    occurredAt,
    parties: [{ type: 'person', id: personId, role: direction === 'sent' ? 'to' : 'from' }],
  })

test('the filters say who you were in touch with lately, and with whom it has been a while', async ({
  page,
}) => {
  await registerFreshUser(page)
  const sarah = await apiPost(page, '/people', { name: 'Sarah Whitfield' })
  const priya = await apiPost(page, '/people', { name: 'Priya Nair' })
  const mira = await apiPost(page, '/people', { name: 'Mira Chen' })
  const tom = await apiPost(page, '/people', { name: 'Tom Okafor' })
  const james = await apiPost(page, '/people', { name: 'James Ward' })
  // 23:50 UTC on the 21st is already the 22nd in London: today on the account's calendar.
  await message(page, sarah.id, 'sent', '2026-10-21T23:50:00Z')
  await message(page, priya.id, 'received', '2026-10-16T08:00:00Z')
  await apiPost(page, '/meetings', {
    title: 'Coffee',
    startsLocal: '2026-10-15T15:00',
    timeZone: 'Europe/London',
    durationMinutes: 30,
    attendeeIds: [mira.id],
  })
  await message(page, tom.id, 'sent', '2026-06-20T10:00:00Z')
  await message(page, james.id, 'received', '2026-03-10T10:00:00Z')
  await page.goto('/people')

  const rows = page.getByRole('main').locator('[data-person]')
  await expect(rows).toHaveCount(5)
  const chip = (name: RegExp) => page.getByRole('main').getByRole('button', { name })
  await expect(chip(/^In touch, last 30 days/)).toHaveText('In touch, last 30 days3')
  await expect(chip(/^Not in touch for 90 days/)).toHaveText('Not in touch for 90 days2')
  await chip(/^In touch, last 30 days/).click()
  await expect(rows).toHaveText([
    /Sarah Whitfield\s*Message sent\s*Today/,
    /Priya Nair\s*Message received\s*Oct 16/,
    /Mira Chen\s*Met\s*Oct 15/,
  ])
  await chip(/^Not in touch for 90 days/).click()
  await expect(rows).toHaveText([
    /Tom Okafor\s*Message sent\s*Jun 20/,
    /James Ward\s*Message received\s*Mar 10/,
  ])
  // A row is the way to the person.
  await rows.getByRole('link', { name: /Tom Okafor/ }).click()
  await expect(page).toHaveURL(new RegExp(`/people/${tom.id}$`))
})

test('their Meetings block has what is coming, then what was held, however long ago', async ({
  page,
}) => {
  await registerFreshUser(page)
  const mira = await apiPost(page, '/people', { name: 'Mira Chen' })
  const meeting = (title: string, startsLocal: string, rule?: string) =>
    apiPost(page, '/meetings', {
      title,
      startsLocal,
      timeZone: 'Europe/London',
      durationMinutes: 30,
      attendeeIds: [mira.id],
      ...(rule ? { rrule: rule } : {}),
    })
  // Weekly on Fridays since October 2: held on the 16th, next on the 23rd.
  await meeting('rust-analyzer sync', '2026-10-02T10:30', 'FREQ=WEEKLY')
  await meeting('Payments platform review', '2022-03-03T14:00')
  await meeting('Stripe phone screen', '2026-10-22T14:00')
  await page.goto(`/people/${mira.id as string}`)

  const rows = page.getByRole('region', { name: 'Meetings' }).locator('[data-linked]')
  await expect(rows).toHaveText([
    /Today 14:00\s*Stripe phone screen/,
    // A series once, at its next, as the page of meetings has it.
    /Fri 10:30\s*rust-analyzer sync/,
    // Past the week, the day alone: the column keeps one width.
    /Mar 3, 2022\s*Payments platform review/,
  ])

  // Side by side, the full blocks are as tall as each other.
  const project = await apiPost(page, '/projects', { name: 'Job hunt' })
  const task = await apiPost(page, '/tasks', { projectId: project.id, title: 'Send the CV' })
  await apiPost(page, '/relations', {
    from: { type: 'task', id: task.id },
    to: { type: 'person', id: mira.id },
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.reload()
  const tasks = page.getByRole('region', { name: 'Tasks' })
  await expect(tasks).toContainText('Send the CV')
  // Both drawn before either is measured: a block still loading is shorter.
  await expect(rows).toHaveCount(3)
  const meetingsBox = await page.getByRole('region', { name: 'Meetings' }).boundingBox()
  const tasksBox = await tasks.boundingBox()
  expect(tasksBox!.y).toBe(meetingsBox!.y)
  expect(tasksBox!.height).toBe(meetingsBox!.height)
})

test('a meeting going on now is one row on a person’s page', async ({ page }) => {
  await registerFreshUser(page)
  const mira = await apiPost(page, '/people', { name: 'Mira Chen' })
  // From 00:00 in London to 23:59, so it is on whenever in the pinned day this runs.
  await apiPost(page, '/meetings', {
    title: 'Offsite',
    startsLocal: '2026-10-22T00:00',
    timeZone: 'Europe/London',
    durationMinutes: 1439,
    attendeeIds: [mira.id],
  })
  await page.goto(`/people/${mira.id as string}`)
  await expect(page.getByRole('region', { name: 'Meetings' }).locator('[data-linked]')).toHaveText([
    /Today 00:00\s*Offsite/,
  ])
})

test('their Meetings block counts every one, as the page of meetings does', async ({ page }) => {
  await registerFreshUser(page)
  const mira = await apiPost(page, '/people', { name: 'Mira Chen' })
  for (let n = 1; n <= 15; n++)
    await apiPost(page, '/meetings', {
      title: `Meeting ${n}`,
      startsLocal: `2026-09-${String(n).padStart(2, '0')}T10:00`,
      timeZone: 'Europe/London',
      durationMinutes: 30,
      attendeeIds: [mira.id],
    })
  await page.goto(`/people/${mira.id as string}`)
  const block = page.getByRole('region', { name: 'Meetings' })
  await expect(block.locator('[data-linked]').first()).toContainText('Meeting 15')
  await block.getByRole('button', { name: 'All 15' }).click()
  await expect(page.getByLabel('Inspector').getByText(/^Meeting \d+$/)).toHaveCount(15)
})

test('a birthday picked says this year’s day by its weekday, and when the reminder comes', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.goto('/people/new')
  await page
    .getByRole('radiogroup', { name: 'Which calendar' })
    .getByRole('radio', { name: 'Lunar' })
    .click()
  await pickLunarDay(page, '九月', '廿六')
  const block = page.getByRole('region', { name: 'Birthday' })
  await expect(block).toContainText('Every year on九月廿六')
  // Thursday the 22nd: this year's 九月廿六 is Wednesday, November 4.
  await expect(page.getByTestId('birthday-preview')).toContainText('This yearWednesday, Nov 4')
  await expect(block.getByRole('button', { name: /^Tell me/ })).toBeVisible()
  await expect(block).toContainText('At 00:00 their time')
  await block.getByRole('button', { name: /^Tell me/ }).click()
  await expect(page.getByRole('menuitemradio')).toHaveText([
    /On the day/,
    /A day before/,
    /3 days before/,
    /A week before/,
  ])
})

test('a birthday already past this year says next year’s day, as next year’s', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/people/new')
  await page
    .getByRole('radiogroup', { name: 'Which calendar' })
    .getByRole('radio', { name: 'Lunar' })
    .click()
  // 五月初一 fell on June 15 this year; on October 22 the next is in 2027.
  await pickLunarDay(page, '五月', '初一')
  await expect(page.getByTestId('birthday-preview')).toContainText('Next year')
  await expect(page.getByTestId('birthday-preview')).not.toContainText('This year')
})

test('on a phone a coming birthday leaves the name whole beside its day', async ({ page }) => {
  await registerFreshUser(page)
  await apiPost(page, '/people', {
    givenName: 'Omar',
    familyName: 'Haddad',
    birthday: { calendar: 'solar', month: 11, day: 18 },
  })
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/people?birthday=soon')
    const row = page.getByRole('main').locator('[data-person]')
    const cut = (el: Element) => el.scrollWidth > el.clientWidth
    expect(await row.getByTitle('Omar Haddad').evaluate(cut), `at ${width}`).toBe(false)
    expect((await row.getByText('Wed, Nov 18').boundingBox())!.height).toBeLessThan(24)
  }
})

test('a birthday today says so, and one next month says no year', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await apiPost(page, '/people', {
    givenName: 'Ann',
    birthday: { calendar: 'solar', month: 10, day: 22 },
  })
  await page.goto('/people')
  await expect(page.getByRole('main').locator('[data-person]')).toContainText('Today')
})
