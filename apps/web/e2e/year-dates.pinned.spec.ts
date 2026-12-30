import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, serverSaysNow, WEB } from './helpers'

/** The page as it is the January after: every day of this October is said with its year. */
const inJanuary = (page: Page) => serverSaysNow(page, '2027-01-05T10:00:00.000Z')

/** Each day is on one line, inside `cell` where it has a column of its own. */
async function onOneLine(day: Locator, cell?: Locator) {
  await expect(day).toBeVisible()
  // Its words, which may run out of a box that is no wider than its column.
  const box = await day.evaluate((el) => {
    const words = document.createRange()
    words.selectNodeContents(el)
    const { x, width, height } = words.getBoundingClientRect()
    return { x, width, height }
  })
  expect(box.height, 'one line').toBeLessThan(26)
  if (!cell) return
  const within = (await cell.boundingBox())!
  expect(box.x + box.width, 'inside its column').toBeLessThanOrEqual(within.x + within.width + 0.5)
}

test('a message’s day in another year keeps to one line, and what follows lines up', async ({
  page,
}) => {
  await registerFreshUser(page)
  await inJanuary(page)
  for (const [name, at] of [
    ['Morrow Legal', '2026-10-16T09:00:00.000Z'],
    ['Stripe', '2026-10-05T09:00:00.000Z'],
  ]) {
    const { id } = await apiPost(page, '/organisations', { name })
    await apiPost(page, '/communication', {
      direction: 'received',
      channel: 'email',
      parties: [{ type: 'organisation', id, role: 'from' }],
      subject: `From ${name!}`,
      occurredAt: at,
    })
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/organisations')
    const rows = page.getByRole('main').locator('[data-organisation]')
    await onOneLine(rows.getByText('Oct 16, 2026'))
    await onOneLine(rows.getByText('Oct 5, 2026'))
    const [one, other] = await Promise.all(
      ['Oct 16, 2026', 'Oct 5, 2026'].map((s) => rows.getByText(s).boundingBox()),
    )
    expect(one!.x).toBeCloseTo(other!.x, 0)
  }
})

test('the people overview’s days in another year keep to one line', async ({ page }) => {
  await registerFreshUser(page)
  await inJanuary(page)
  const { id } = await apiPost(page, '/people', {
    givenName: 'Priya',
    familyName: 'Nair',
    birthday: { calendar: 'solar', month: 11, day: 18 },
  })
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    parties: [{ type: 'person', id, role: 'to' }],
    subject: 'Hello',
    occurredAt: '2026-10-16T09:00:00.000Z',
  })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/people')
    await onOneLine(page.getByRole('main').getByText('Oct 16, 2026'))
    // A birthday in the next 30 days says its weekday, and no year.
    await page.goto('/people?birthday=soon')
    await onOneLine(page.getByRole('main').getByText('Wed, Nov 18', { exact: true }))
  }
})

test('a task’s days in another year stay inside their columns', async ({ page }) => {
  await registerFreshUser(page)
  await inJanuary(page)
  const pid = await makeProject(page, 'Find a lawyer')
  await makeTask(page, pid, 'Sign the agreement', {
    dueAt: '2026-10-28T12:00:00Z',
    scheduledOn: '2026-10-28',
  })
  // Every width the tree changes its columns at.
  for (const width of [1700, 1440, 1280, 1160, 1060]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`/projects/${pid}`)
    const row = page.locator('[data-task-tree] li')
    await onOneLine(row.locator('[data-row-due]'), row.locator('[data-row-due-cell]'))
    const planned = row.locator('[data-row-planned-cell]')
    if (await planned.isVisible()) await onOneLine(planned.locator('[data-row-planned]'), planned)
  }
})

test('a deadline in another year is whole in Now and on Today', async ({ page }) => {
  await registerFreshUser(page)
  await inJanuary(page)
  const pid = await makeProject(page, 'Find a lawyer')
  await makeTask(page, pid, 'Sign the agreement', {
    dueAt: '2028-12-27T12:00:00Z',
    status: 'in_progress',
  })
  await makeTask(page, pid, 'Send the form', {
    dueAt: '2028-12-27T12:00:00Z',
    scheduledOn: '2026-10-12',
  })
  for (const width of [1440, 1072, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [path, title, next] of [
      ['/', 'Sign the agreement', 'button'],
      ['/today', 'Sign the agreement', 'button'],
      ['/today', 'Send the form', '[data-date-hint="carried"]'],
    ] as const) {
      await page.goto(path)
      const row = page.getByRole('main').getByRole('listitem').filter({ hasText: title }).first()
      const mark = row.locator('[data-row-mark]')
      await onOneLine(mark.getByText('Dec 27, 2028'))
      const [a, b] = [await mark.boundingBox(), await row.locator(next).last().boundingBox()]
      expect(a!.x + a!.width, `${path} at ${width}`).toBeLessThanOrEqual(b!.x)
    }
    await onOneLine(page.getByText('Not done on Oct 12, 2026'))
  }
  // A phone's row has the deadline beside the title, and where it is carried from, without the
  // year, whole on the line under both. The project's name gives way to it.
  await page.goto('/today')
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 800 })
    for (const title of ['Sign the agreement', 'Send the form']) {
      const row = page.locator('[data-phone-row]').filter({ hasText: title })
      const box = (await row.boundingBox())!
      const name = (await row.getByText(title, { exact: true }).boundingBox())!
      const mark = (await row.locator('[data-row-mark]').boundingBox())!
      // At 320 the longer name takes its second line.
      expect(box.height, `${title} at ${width}`).toBe(name.height > 24 ? 84 : 64)
      expect(name.x + name.width).toBeLessThanOrEqual(mark.x)
      expect(Math.abs(mark.y + mark.height / 2 - (name.y + name.height / 2))).toBeLessThan(1.5)
    }
    const hint = page.locator('[data-phone-row] [data-date-hint="carried"]')
    await expect(hint).toHaveText('Not done on Oct 12')
    await onOneLine(hint, hint)
    const row = page.locator('[data-phone-row]').filter({ hasText: 'Send the form' })
    const [at, box] = [(await hint.boundingBox())!, (await row.boundingBox())!]
    expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width - 14)
    expect(at.y).toBeGreaterThanOrEqual(
      await row.locator('[data-row-mark]').evaluate((el) => el.getBoundingClientRect().bottom),
    )
  }
})

test('a timeline’s day has its year in the month over it, in a panel too', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/people', { name: 'Ying Chen' })
  await inJanuary(page)
  for (const [at, where] of [
    [`/people?inspect=person:${id as string}`, page.getByLabel('Inspector')],
    [`/people/${id as string}`, page.getByRole('main')],
  ] as const) {
    await page.goto(at)
    const month = where.getByRole('region', { name: 'October 2026' })
    await expect(month.locator('time').first()).toHaveText('Oct 22')
  }
})

test('the Meetings sidebar says the year of a day in another one', async ({ page }) => {
  await registerFreshUser(page)
  for (const [title, day] of [
    ['Planning', '2026-12-17'],
    ['Signing', '2027-01-14'],
  ])
    await apiPost(page, '/meetings', {
      title,
      startsLocal: `${day!}T10:00`,
      timeZone: 'Europe/London',
      durationMinutes: 30,
    })
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const [now, title, day] of [
    ['2027-01-05T10:00:00.000Z', 'Planning', 'Dec 17, 2026'],
    ['2026-12-28T10:00:00.000Z', 'Signing', 'Jan 14, 2027'],
  ] as const) {
    await serverSaysNow(page, now)
    await page.goto('/meetings')
    const row = page
      .getByRole('navigation', { name: 'Meetings' })
      .locator('[data-meeting-row]')
      .filter({ hasText: title })
    await onOneLine(row.getByText(day))
    const [a, b] = [
      await row.getByText(day).boundingBox(),
      await row.getByText(title).boundingBox(),
    ]
    expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y + 1)
    // The titles stay in one line down the list.
    const starts = await page
      .getByRole('navigation', { name: 'Meetings' })
      .locator('[data-meeting-row] [title]')
      .evaluateAll((all) => new Set(all.map((el) => Math.round(el.getBoundingClientRect().x))).size)
    expect(starts).toBe(1)
  }
})

test('Reading says the year a thing was added in, when it is another', async ({ page }) => {
  await registerFreshUser(page)
  await apiPost(page, '/reading', { kind: 'book', title: 'Dune' })
  await inJanuary(page)
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/reading')
    const day = page.locator('[data-reading]').getByText('Oct 22, 2026')
    await onOneLine(day, day)
  }
})

test('a follow-up on Today keeps when it was sent on one line', async ({ page }) => {
  await registerFreshUser(page)
  await inJanuary(page)
  for (const name of ['Omar Haddad', 'Bartholomew Featherstonehaugh'])
    await apiPost(page, '/communication', {
      direction: 'sent',
      channel: 'email',
      subject: name,
      occurredAt: '2025-12-20T10:00:00.000Z',
      awaitingReply: true,
      followUpOn: '2025-12-30',
      parties: [
        {
          type: 'person',
          id: (await apiPost(page, '/people', { givenName: name })).id,
          role: 'to',
        },
      ],
    })
  await page.goto('/today')
  for (const width of [1440, 1072, 1024, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 900 })
    const rows = page.locator('[data-follow-up]').filter({ visible: true })
    await expect(rows).toHaveCount(2)
    // Read together, once the columns have settled at this width.
    await expect(async () => {
      for (const row of await rows.all()) {
        const sent = row.getByText('Sent Dec 20, 2025')
        const words = await sent.evaluate((el) => {
          const all = document.createRange()
          all.selectNodeContents(el)
          const { right, height } = all.getBoundingClientRect()
          return { right, height }
        })
        expect(words.height, `at ${width}`).toBeLessThan(26)
        const due = (await row.getByText('Due Dec 30, 2025').boundingBox())!
        // On a phone the label is under the words, from their left.
        if (width < 1024) {
          const at = (await sent.boundingBox())!
          expect(due.y, `under its words at ${width}`).toBeGreaterThanOrEqual(at.y + at.height)
        } else expect(words.right, `clear of its label at ${width}`).toBeLessThanOrEqual(due.x - 4)
      }
    }).toPass({ timeout: 5_000 })
  }
})

test('a change from one year to another breaks between its days, not inside one', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Find a lawyer')
  const task = await makeTask(page, pid, 'Sign the agreement', { dueAt: '2026-12-20T12:00:00Z' })
  await page.request.patch(`/api/v1/tasks/${task}`, {
    headers: WEB,
    data: { dueAt: '2027-01-15T12:00:00Z' },
  })
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto(`/projects/${pid}`)
  await page.getByRole('main').getByText('Sign the agreement').first().click()
  const line = page.getByText('Due Dec 20, 2026 → Jan 15, 2027')
  await expect(line).toBeVisible()
  const lines = await line.evaluate((el) => {
    const text = el.firstChild as Text
    return [/Dec 20, 2026/, /Jan 15, 2027/].map((day) => {
      // The space in a day may be one that does not break.
      const at = text.data.replaceAll('\u00a0', ' ').search(day)
      const words = document.createRange()
      words.setStart(text, at)
      words.setEnd(text, at + 12)
      return new Set([...words.getClientRects()].map((r) => Math.round(r.y))).size
    })
  })
  expect(lines).toEqual([1, 1])
})

test('the days said in a word or two have their year when it is another', async ({ page }) => {
  await registerFreshUser(page)
  await inJanuary(page)
  const pid = await makeProject(page, 'House')
  const main = page.getByRole('main')
  // A note, in the list and on its meeting.
  const { meetingId } = await apiPost(page, '/meetings', {
    title: 'Standing call',
    startsLocal: '2026-10-08T09:00',
    timeZone: 'Europe/London',
    durationMinutes: 30,
    rrule: 'FREQ=WEEKLY;BYDAY=TH',
  })
  await apiPost(page, '/notes', {
    body: 'Minutes',
    anchor: { type: 'meeting', id: meetingId!, occurrenceId: '2026-10-08T09:00' },
  })
  await page.goto('/notes')
  const note = main.locator('[data-note]')
  await expect(note).toContainText('Standing call, Oct 8, 2026')
  await onOneLine(note.locator('.font-mono'), note)
  // Earlier in a series, each on one line and every title from the same place.
  await page.goto(`/meetings/${meetingId}?at=2026-10-22T09:00`)
  await onOneLine(
    page.locator('[data-earlier] time').first(),
    page.locator('[data-earlier]').first(),
  )
  await expect(page.locator('[data-earlier] time').first()).toHaveText('Oct 15, 2026')
  // A message waiting for its answer, in a project.
  const { id: agency } = await apiPost(page, '/organisations', { name: 'Morrow' })
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    parties: [{ type: 'organisation', id: agency, role: 'to' }],
    subject: 'The boiler',
    projectId: pid,
    occurredAt: '2026-10-16T09:00:00.000Z',
    awaitingReply: true,
    followUpOn: '2026-10-20',
  })
  await page.goto(`/projects/${pid}`)
  await expect(main).toContainText('Oct 16, 2026')
  // A reminder, on the thing and in Today's block.
  const id = await makeTask(page, pid, 'Boiler')
  await page.request.put(`/api/v1/reminders/task/${id}`, {
    headers: WEB,
    data: { onDay: '2026-10-22', why: null },
  })
  await page.goto('/today')
  await expect(main).toContainText('Set for Oct 22, 2026')
  await page.goto(`/projects/${pid}?task=${id}`)
  await expect(page.locator('[data-reminder-chip]').first()).toContainText(
    'Reminder on Oct 22, 2026',
  )
  // The calendar's day.
  await page.goto('/calendar?day=2026-10-23')
  await expect(page.getByRole('heading', { name: 'Friday, October 23, 2026' })).toBeVisible()
  await page.unrouteAll({ behavior: 'wait' })
})

test('Settings say the day the password changed on the account’s clock', async ({ page }) => {
  await registerFreshUser(page)
  const res = await page.request.get('/api/v1/auth/me', { headers: WEB })
  const me = {
    ...((await res.json()) as object),
    timezone: 'Pacific/Kiritimati',
    passwordChangedAt: '2026-10-20T14:24:00.000Z',
  }
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: me }))
  await page.goto('/settings/account')
  await expect(page.getByRole('region', { name: 'Password' })).toContainText('Changed Oct 21')
})
