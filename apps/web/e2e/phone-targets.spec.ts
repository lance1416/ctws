import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, sidewaysScroll, WEB } from './helpers'
import { covered, PHONE, undersized } from './targets'

/**
 * Every target on a phone is at least 44: the migration report, which no account the sweep makes
 * has. The pages and layers are swept in phone-targets.pinned.spec.ts.
 */
test.use({ viewport: PHONE, hasTouch: true })

// The report is made once, by the move itself, so a new account has none: this one is the report
// the pre-redesign fixture's move wrote (apps/api/tests/fixtures/pre-redesign.sql), served as is.
test('the migration report on a phone: one column of parts, each row a card, all of it 44', async ({
  page,
}) => {
  await registerFreshUser(page)
  const report = readFileSync(join(import.meta.dirname, 'migration-report.json'), 'utf8')
  await page.route('**/api/v1/migration', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ contentType: 'application/json', body: report })
      : route.continue(),
  )
  await page.goto('/migration')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your data in the new layout')
  // No sidebar and no tags: the parts one under another, each head with how many.
  await expect(page.getByRole('navigation', { name: 'Migration report' })).toBeHidden()
  const parents = page.getByRole('region', { name: 'Parents whose status changed' })
  await expect(parents).toContainText(/\d+ to look at/)
  // A row is a card: its name on a line of its own, read whole, then what it was and is.
  const row = parents.locator('[data-report-item]').first()
  const name = (await row.getByRole('link').first().boundingBox())!
  // What it was, the row's second part, under the name.
  const was = (await row.locator(':scope > *').nth(1).boundingBox())!
  expect(name.width).toBeGreaterThan(40)
  expect(was.y).toBeGreaterThanOrEqual(name.y + name.height - 1)
  expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
  // A name is a card: what it was, then its three fields one under another.
  const card = page.locator('[data-report-name]').first()
  const given = (await card.getByRole('textbox', { name: /^Given name/ }).boundingBox())!
  const family = (await card.getByRole('textbox', { name: /^Family name/ }).boundingBox())!
  expect(family.y).toBeGreaterThan(given.y + given.height)
  expect(given.width).toBeGreaterThan(PHONE.width - 100)
  expect(await undersized(page)).toEqual([])
})

test('a menu’s rows are 44 on a phone', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/people/new')
  await page.getByRole('checkbox', { name: 'Year not known' }).uncheck()
  await page.getByRole('button', { name: 'Choose a year' }).click()
  const row = page.getByRole('menuitemradio').first()
  await expect(row).toBeVisible()
  expect(await row.evaluate((el) => (el as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44)
})

test('a timeline’s rows, and the names in them, are 44 on a phone', async ({ page }) => {
  await registerFreshUser(page)
  const stripe = await apiPost(page, '/organisations', { name: 'Stripe' })
  const mira = await apiPost(page, '/people', {
    givenName: 'Mira',
    familyName: 'Chen',
  })
  const roles = await page.request.put(`/api/v1/people/${mira.id}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: stripe.id, title: 'Recruiter' }] },
  })
  expect(roles.ok(), await roles.text()).toBe(true)
  await apiPost(page, '/notes', {
    title: 'Ideas',
    body: `Ask [@Mira Chen](ctws://person/${mira.id}) first`,
  })
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Dates',
    parties: [
      { type: 'person', id: mira.id, role: 'to' },
      { type: 'organisation', id: stripe.id, role: 'cc' },
    ],
    occurredAt: '2026-10-20T09:00:00Z',
  })
  for (const to of [`/people/${mira.id}`, `/organisations/${stripe.id}`]) {
    await page.goto(to)
    const timeline = page.getByRole('region', { name: 'Timeline' })
    await expect(timeline.locator('[data-timeline-entry="message"]')).toBeVisible()
    if (to.startsWith('/people'))
      await expect(timeline.locator('[data-timeline-entry="mention"]')).toBeVisible()
    expect(await undersized(page), to).toEqual([])
    expect(await covered(page), to).toEqual([])
  }
})

test('a press on a chip is never taken by the chip on the line under it', async ({ page }) => {
  await registerFreshUser(page)
  const org = await apiPost(page, '/organisations', {
    name: 'Wise',
    type: 'Publishing house',
    city: 'Newcastle upon Tyne',
  })
  const set = await page.request.put(`/api/v1/reminders/organisation/${org.id}`, {
    headers: WEB,
    data: { onDay: '2030-01-10', why: null },
  })
  expect(set.ok(), await set.text()).toBe(true)
  await page.goto(`/organisations/${org.id}`)
  const reminder = page.getByRole('button', { name: /^Reminder on/ })
  await expect(reminder).toBeVisible()
  const city = (await page
    .getByRole('main')
    .locator('span:has(> [title="Newcastle upon Tyne"])')
    .boundingBox())!
  const under = (await reminder.boundingBox())!
  // The reminder is on the line under it, near enough for its area to reach it.
  expect(under.y).toBeGreaterThan(city.y + city.height)
  expect(under.y - (city.y + city.height)).toBeLessThan(11)
  await page.mouse.click(city.x + city.width / 2, city.y + city.height - 2)
  await expect(page.getByRole('menu')).toHaveCount(0)
  // Between the two it is still the reminder's: the area is there, only under what shows.
  await page.mouse.click(under.x + under.width / 2, under.y - 2)
  await expect(page.getByRole('menu')).toBeVisible()
})

test('what a task waits on, and what waits for it, are 44 to press on a phone', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Job hunt')
  const id = await makeTask(page, pid, 'Write the letter')
  const after = await makeTask(page, pid, 'Send the application')
  const before = await makeTask(page, pid, 'Read the advert')
  for (const [waits, on] of [
    [after, id],
    [id, before],
  ]) {
    const put = await page.request.put(`/api/v1/tasks/${waits}/dependencies/${on}`, {
      headers: WEB,
    })
    expect(put.ok(), await put.text()).toBe(true)
  }
  await page.goto(`/projects/${pid}?inspect=task:${id}`)
  await expect(
    page.getByRole('button', { name: 'Stop waiting on “Read the advert”' }),
  ).toBeVisible()
  expect(await undersized(page)).toEqual([])
  expect(await covered(page)).toEqual([])
})

for (const width of [390, 320])
  test(`the head of a message at ${width}: its menu, channel, time and people each have their own 44`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await registerFreshUser(page)
    const people = []
    for (const [givenName, familyName] of [
      ['Tom', 'Hale'],
      ['Aleksandra Wilhelmina', 'Featherstonehaugh-Whitfield'],
    ])
      people.push(await apiPost<{ id: string }>(page, '/people', { givenName, familyName }))
    for (const channel of ['email', 'call', 'in_person'])
      for (const direction of channel === 'in_person' ? ['sent'] : ['sent', 'received'])
        for (const { id: person } of people) {
          const role = channel !== 'email' ? null : direction === 'sent' ? 'to' : 'from'
          const { id } = await apiPost<{ id: string }>(page, '/communication', {
            direction,
            channel,
            occurredAt: '2025-10-07T10:00:00.000Z',
            parties: [{ type: 'person', id: person, role }],
            body: 'The route.',
          })
          await page.goto(`/communication/${id}`)
          const head = page.getByRole('main').getByRole('article').first()
          const time = head.getByRole('button', { name: /change the date and time$/ })
          await expect(time).toBeVisible()
          const how = `${channel}, ${direction}`
          expect(await undersized(page), how).toEqual([])
          expect(await covered(page), how).toEqual([])
          // The area of the time ends where the menu's above and the people's under it begin.
          const at = (await time.boundingBox())!
          const middle = at.y + at.height / 2
          const menu = (await head.getByRole('button', { name: /^More for/ }).boundingBox())!
          expect(middle - 22, how).toBeGreaterThanOrEqual(menu.y + menu.height - 0.5)
          const change = head.getByRole('button', { name: /^Change (To|Cc|With)$/ })
          if ((await change.count()) > 0)
            expect(middle + 22, how).toBeLessThanOrEqual(
              (await change.first().boundingBox())!.y + 0.5,
            )
        }
  })
