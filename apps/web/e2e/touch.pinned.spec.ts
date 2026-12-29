import { expect, test, type Page } from '@playwright/test'
import { apiPost, editCircles, fillStart, registerFreshUser, WEB } from './helpers'

/**
 * Get in touch, on the server pinned at Thursday, October 22, 2026 (pinned.ts): how often to be in
 * touch with someone, theirs or from their circles, and Today saying who is due, since when.
 */
test.use({ timezoneId: 'Europe/London' })

const block = (page: Page) => page.getByRole('region', { name: 'Get in touch', exact: true })
const row = (page: Page, name: string) =>
  block(page).locator('[data-get-in-touch]').filter({ hasText: name })
const foot = (page: Page) => page.locator('[data-toast]')
const later = (page: Page, name: string) => page.getByRole('dialog', { name: `Later: ${name}` })

/** Someone with a rhythm of their own, last written to on `last`. */
async function someone(page: Page, name: string, touchEvery: string | null, last?: string) {
  const { id } = await apiPost(page, '/people', { name, touchEvery })
  if (last) await wrote(page, id, last)
  return id
}
const wrote = (page: Page, id: string, day: string, role = 'to') =>
  apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    occurredAt: `${day}T09:00:00Z`,
    parties: [
      { type: 'person', id, role },
      ...(role === 'to' ? [] : [{ type: 'address', address: 'desk@example.com', role: 'to' }]),
    ],
  })
const touchOf = async (page: Page, id: string) =>
  (await (await page.request.get(`/api/v1/people/${id}/touch`, { headers: WEB })).json()) as {
    every: string | null
    dueOn: string | null
  }

/** The seven people of a full block. */
async function seven(page: Page) {
  await someone(page, 'Ben Evans', '1w', '2026-10-14')
  const tom = await someone(page, 'Tom Okafor', '1m', '2026-09-03')
  await someone(page, 'Aleksandra Konstantinopoulou-Whitfield', '3m', '2026-06-28')
  await someone(page, 'Grace Wood', '2w', '2026-10-06')
  await someone(page, 'Hiro Byrne', '1w', '2026-10-15')
  await someone(page, 'Nina Roth', '1m', '2026-09-10')
  await someone(page, 'Omar Haddad', '6m', '2026-03-01')
  // Not due: the rhythm has not run out, or there is none.
  await someone(page, 'Priya Nair', '1m', '2026-10-01')
  await someone(page, 'James Ward', null, '2026-01-10')
  return { tom }
}

test('Today says who to get in touch with, the longest due first, five and then all of them', async ({
  page,
}) => {
  await registerFreshUser(page)
  await expect(block(page)).toContainText('Nobody to get in touch with today')
  await seven(page)
  await page.reload()

  await expect(block(page).locator('[data-count]')).toHaveText('7')
  await expect(block(page).getByRole('listitem')).toHaveText([
    /Omar Haddad\s*Last in touch Mar 1\s*Every 6 months\s*Due Sep 1/,
    /Aleksandra Konstantinopoulou-Whitfield\s*Last in touch Jun 28\s*Every 3 months\s*Due Sep 28/,
    /Tom Okafor\s*Last in touch Sep 3\s*Every month\s*Due Oct 3/,
    /Nina Roth\s*Last in touch Sep 10\s*Every month\s*Due Oct 10/,
    /Grace Wood\s*Last in touch Oct 6\s*Every 2 weeks\s*Due Oct 20/,
  ])
  // After Reminders in the column.
  const top = async (name: string) =>
    (await page.getByRole('region', { name, exact: true }).boundingBox())!.y
  expect(await top('Get in touch')).toBeGreaterThan(await top('Reminders'))

  await block(page).getByRole('button', { name: 'All 7' }).click()
  const all = page.getByRole('complementary').getByRole('list', { name: 'Get in touch' })
  await expect(all.getByRole('listitem')).toHaveCount(7)
  await expect(all).toContainText('Due yesterday')
  await expect(all).toContainText('Due today')
})

test('Later puts it off to a day after today, this once', async ({ page }) => {
  await registerFreshUser(page)
  const { tom } = await seven(page)
  await page.reload()

  await row(page, 'Tom Okafor')
    .getByRole('button', { name: /^Later/ })
    .click()
  await expect(later(page, 'Tom Okafor')).toBeVisible()
  // Escape closes it and nothing is moved; the focus is back on Later.
  await page.keyboard.press('Escape')
  await expect(later(page, 'Tom Okafor')).toHaveCount(0)
  await expect(row(page, 'Tom Okafor').getByRole('button', { name: /^Later/ })).toBeFocused()

  await page.keyboard.press('Enter')
  const days = later(page, 'Tom Okafor')
  // All of it is on the screen, not cut off by the block.
  for (const day of ['2026-09-28', '2026-11-01'])
    await expect(days.locator(`[data-cell="${day}"]`)).toBeInViewport({ ratio: 1 })
  await expect(days.locator('[data-cell="2026-10-22"]')).toBeDisabled()
  await expect(days.locator('[data-cell="2026-10-23"]')).toBeEnabled()
  await days.getByRole('button', { name: 'In 2 weeks' }).click()

  await expect(row(page, 'Tom Okafor')).toHaveCount(0)
  await expect(block(page).locator('[data-count]')).toHaveText('6')
  await expect(foot(page)).toContainText('Moved to Nov 5')
  await expect.poll(async () => (await touchOf(page, tom)).dueOn).toBe('2026-11-05')
  expect((await touchOf(page, tom)).every).toBe('1m')

  // Undo: due again since the day he was, in his place.
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(row(page, 'Tom Okafor')).toContainText('Due Oct 3')
  await expect(block(page).getByRole('listitem').nth(2)).toContainText('Tom Okafor')
  await expect.poll(async () => (await touchOf(page, tom)).dueOn).toBe('2026-10-03')
})

test('Undo of a second Later brings back the day of the first', async ({ page }) => {
  await registerFreshUser(page)
  const tom = await someone(page, 'Tom Okafor', '1m', '2026-09-03')
  const put = await page.request.post(`/api/v1/people/${tom}/touch-later`, {
    headers: WEB,
    data: { until: '2026-10-20' },
  })
  expect(put.ok()).toBe(true)
  await page.reload()
  await expect(row(page, 'Tom Okafor')).toContainText('Due Oct 20')
  await row(page, 'Tom Okafor')
    .getByRole('button', { name: /^Later/ })
    .click()
  await later(page, 'Tom Okafor').locator('[data-cell="2026-10-29"]').click()
  await expect(foot(page)).toContainText('Moved to Oct 29')
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(async () => (await touchOf(page, tom)).dueOn).toBe('2026-10-20')
  await expect(row(page, 'Tom Okafor')).toContainText('Due Oct 20')
})

test('the whole list has the same two: Esc closes the days alone, and a message lies over it', async ({
  page,
}) => {
  await registerFreshUser(page)
  await seven(page)
  await page.reload()
  await block(page).getByRole('button', { name: 'All 7' }).click()
  const all = page.getByLabel('Inspector').getByRole('list', { name: 'Get in touch' })
  // The last row is low on the page: its days open where all of them show.
  await all
    .getByRole('button', { name: /^Later/ })
    .last()
    .click()
  const days = page.getByRole('dialog', { name: /^Later/ })
  await expect(days.locator('[data-cell="2026-11-01"]')).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(days).toHaveCount(0)
  await expect(all.getByRole('listitem')).toHaveCount(7)

  await all
    .getByRole('button', { name: /^Log a message/ })
    .first()
    .click()
  const form = page.getByRole('dialog', { name: 'Log a message' })
  await expect(form).toContainText('Omar Haddad')
  await form.getByRole('button', { name: /^Log message/ }).click()
  await expect(form).toHaveCount(0)
  await expect(all.getByRole('listitem')).toHaveCount(6)
})

test('logging a message from the row takes them off it; the page does not move for it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { tom } = await seven(page)
  const org = await apiPost(page, '/organisations', { name: 'Northwind' })
  await page.request.put(`/api/v1/people/${tom}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: org.id, title: 'Counsel' }] },
  })
  await page.reload()

  const before = await block(page).boundingBox()
  await row(page, 'Tom Okafor').getByRole('button', { name: 'Log a message' }).click()
  const form = page.getByRole('dialog', { name: 'Log a message' })
  await expect(form).toContainText('Tom Okafor')
  await expect(form).toContainText('Related, through Tom Okafor')
  await expect(form.getByLabel('Subject')).toBeFocused()
  expect(await block(page).boundingBox()).toEqual(before)

  await page.keyboard.type('Catching up')
  await form.getByRole('button', { name: /^Log message/ }).click()
  await expect(form).toHaveCount(0)
  // Gone with the panel, not a read later; nothing is said at the foot.
  expect(await row(page, 'Tom Okafor').count()).toBe(0)
  await expect(foot(page)).toHaveCount(0)
})

test('a person is in touch as their circles say, until they have a rhythm of their own', async ({
  page,
}) => {
  await registerFreshUser(page)
  const put = await page.request.put('/api/v1/people/circles', {
    headers: WEB,
    data: { circles: [{ name: 'Family' }, { name: 'Friends' }] },
  })
  const { circles } = (await put.json()) as { circles: { id: string; name: string }[] }
  const { id } = await apiPost(page, '/people', {
    name: 'Lena Fischer',
    city: 'London',
    circleIds: circles.map((c) => c.id),
  })
  await wrote(page, id, '2026-10-20')

  // The circles' rhythms, from their panel.
  await page.goto('/people')
  await editCircles(page)
  const panel = page.getByRole('dialog', { name: 'Circles' })
  for (const [circle, every] of [
    ['Family', 'Every week'],
    ['Friends', 'Every month'],
  ] as const) {
    const pick = panel.getByRole('button', { name: `Keep in touch with ${circle}: Off` })
    await pick.click()
    await page.getByRole('menuitemradio', { name: every }).click()
    await expect(
      panel.getByRole('button', { name: `Keep in touch with ${circle}: ${every}` }),
    ).toBeVisible()
  }

  await page.goto(`/people/${id}`)
  const keep = page.getByRole('region', { name: 'Keep in touch' })
  await expect(keep).toContainText('from Family')
  await expect(keep).toContainText('Tue, Oct 27')
  await keep.getByRole('button', { name: 'How often: Every week' }).click()
  await page.getByRole('menuitemradio', { name: 'Every 3 months' }).click()
  await expect(keep.getByRole('button', { name: 'How often: Every 3 months' })).toBeVisible()
  await expect(keep).not.toContainText('from')
  await expect(keep).toContainText('Wed, Jan 20, 2027')

  // Their own Off silences every circle: no next day.
  await keep.getByRole('button', { name: /^How often/ }).click()
  await page.getByRole('menuitemradio', { name: 'Off, even for circles' }).click()
  await expect(keep.getByRole('button', { name: 'How often: Off, even for circles' })).toBeVisible()
  await expect(keep).not.toContainText('Next')

  // Back to what the circles say.
  await keep.getByRole('button', { name: /^How often/ }).click()
  await page.getByRole('menuitemradio', { name: 'From circles: Every week' }).click()
  await expect(keep).toContainText('from Family')
})

test('someone with no rhythm has the section with Off; a Bcc is not being in touch', async ({
  page,
}) => {
  await registerFreshUser(page)
  const id = await someone(page, 'Tom Okafor', null)
  await page.goto(`/people/${id}`)
  const keep = page.getByRole('region', { name: 'Keep in touch' })
  await keep.getByRole('button', { name: 'How often: Off' }).click()
  const menu = page.getByRole('menuitemradio')
  await expect(menu).toHaveText([
    'Off',
    'Every week',
    'Every 2 weeks',
    'Every month',
    'Every 3 months',
    'Every 6 months',
    'Every year',
  ])
  await menu.filter({ hasText: 'Every month' }).click()
  // Never in touch: counted from the day it was set.
  await expect(keep).toContainText('Next Nov 22')

  await wrote(page, id, '2026-09-03')
  await wrote(page, id, '2026-10-20', 'bcc')
  await page.reload()
  await expect(page.getByText('Last in touch Sep 3')).toBeVisible()
  await expect(keep).toContainText('Due Oct 3')
})

test('a meeting held with them is being in touch, at once', async ({ page }) => {
  await registerFreshUser(page)
  const id = await someone(page, 'Tom Okafor', '1m', '2026-09-03')
  await page.goto(`/people/${id}`)
  const keep = page.getByRole('region', { name: 'Keep in touch' })
  await expect(keep).toContainText('Due Oct 3')
  await page.keyboard.press('n')
  await page.keyboard.press('m')
  const form = page.getByRole('dialog', { name: 'New meeting' })
  await form.getByLabel('Title').fill('Coffee')
  await fillStart(form, '2026-10-20', '10:00')
  await form.getByRole('button', { name: /^Create/ }).click()
  await expect(form).toHaveCount(0)
  await expect(page.getByText('Last in touch Oct 20')).toBeVisible()
  await expect(keep).toContainText('Next Nov 20')
})

test('with nothing else to say of them, one bar over the blocks, which take the whole width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const put = await page.request.put('/api/v1/people/circles', {
    headers: WEB,
    data: { circles: [{ name: 'Family' }] },
  })
  const { circles } = (await put.json()) as { circles: { id: string }[] }
  await page.request.patch(`/api/v1/people/circles/${circles[0]!.id}`, {
    headers: WEB,
    data: { touchEvery: '1w' },
  })
  const { id } = await apiPost(page, '/people', { name: 'Zoe Marsh', circleIds: [circles[0]!.id] })
  await wrote(page, id, '2026-10-20')
  await page.goto(`/people/${id}`)
  const keep = page.getByRole('region', { name: 'Keep in touch' })
  await expect(keep).toContainText('from Family')
  await expect(keep).toContainText('Next Oct 27')
  await expect(page.getByRole('complementary', { name: 'Profile' })).toHaveCount(0)
  const bar = (await keep.boundingBox())!
  const block = page.getByRole('region', { name: 'Communication', exact: true })
  const first = (await block.boundingBox())!
  expect(first.x).toBe(bar.x)
  expect(first.y).toBeGreaterThan(bar.y + bar.height)
  expect(first.width).toBe(bar.width)
  await keep.getByRole('button', { name: 'How often: Every week' }).click()
  await page.getByRole('menuitemradio', { name: 'Every 3 months' }).click()
  await expect(keep).toContainText('Next Jan 20')

  // With anything else to say of them it is a section of their profile.
  await page.request.patch(`/api/v1/people/${id}`, { headers: WEB, data: { city: 'London' } })
  await page.reload()
  const profile = page.getByRole('complementary', { name: 'Profile' })
  await expect(profile.getByRole('region', { name: 'Keep in touch' })).toBeVisible()
  await expect(keep).toHaveCount(1)
})

test('a row pressed stays where it is as the person opens beside, with how often to change there', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  await seven(page)
  const pid = (await apiPost(page, '/projects', { name: 'Atlas' })).id
  for (let i = 1; i <= 5; i++)
    await apiPost(page, '/tasks', { projectId: pid, title: `T${i}`, scheduledOn: '2026-10-22' })
  await page.reload()
  const tom = row(page, 'Tom Okafor').getByRole('link')
  const before = (await tom.boundingBox())!
  const columns = await page.locator('[data-today-columns]').getAttribute('data-today-columns')
  await tom.click()
  const beside = page.getByRole('complementary', { name: 'Inspector' })
  await expect(beside.getByText('Last in touch Sep 3')).toBeVisible()
  // The panel lies over the page: it keeps its columns, and the row has not moved.
  await expect(page.locator('[data-today-columns]')).toHaveAttribute('data-today-columns', columns!)
  await expect
    .poll(async () => Math.abs((await tom.boundingBox())!.y - before.y))
    .toBeLessThanOrEqual(1)

  const keep = beside.getByRole('region', { name: 'Keep in touch' })
  await expect(keep).toContainText('Due Oct 3')
  await keep.getByRole('button', { name: 'How often: Every month' }).click()
  await page.getByRole('menuitemradio', { name: 'Every 3 months' }).click()
  await expect(keep).toContainText('Thu, Dec 3')
  await expect(row(page, 'Tom Okafor')).toHaveCount(0)
})

test('near the end of the page too, a row pressed stays where it is, and the page ends where it did', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await registerFreshUser(page)
  await seven(page)
  const pid = (await apiPost(page, '/projects', { name: 'Atlas' })).id
  for (let i = 1; i <= 3; i++)
    await apiPost(page, '/tasks', { projectId: pid, title: `T${i}`, scheduledOn: '2026-10-22' })
  await page.reload()
  const main = page.getByRole('main')
  const length = () => main.evaluate((el) => el.scrollHeight)
  const grace = row(page, 'Grace Wood').getByRole('link')
  await expect(grace).toBeVisible()
  const alone = await length()
  await grace.scrollIntoViewIfNeeded()
  const before = (await grace.boundingBox())!
  const columns = await page.locator('[data-today-columns]').getAttribute('data-today-columns')
  await grace.click()
  const beside = page.getByRole('complementary', { name: 'Inspector' })
  await expect(beside.getByText('Last in touch Oct 6')).toBeVisible()
  await expect(page.locator('[data-today-columns]')).toHaveAttribute('data-today-columns', columns!)
  expect(await length()).toBe(alone)
  const still = () =>
    expect
      .poll(async () => Math.abs((await grace.boundingBox())!.y - before.y))
      .toBeLessThanOrEqual(1)
  await still()
  // The next press moves nothing either, and another row's page opens as still.
  await beside.getByRole('heading').first().click()
  await still()
  const nina = row(page, 'Nina Roth').getByRole('link')
  const at = (await nina.boundingBox())!
  // Her row is under the panel: it is closed first, which moves nothing either.
  await page.keyboard.press('Escape')
  await expect(beside).toHaveCount(0)
  await still()
  await nina.click()
  await expect(beside.getByText('Last in touch Sep 10')).toBeVisible()
  await expect
    .poll(async () => Math.abs((await nina.boundingBox())!.y - at.y))
    .toBeLessThanOrEqual(1)

  // Closed, the page is as long as it was; so is the next page.
  await page.keyboard.press('Escape')
  await expect(beside).toHaveCount(0)
  await expect.poll(length).toBe(alone)
  expect(await main.evaluate((el) => el.style.paddingBottom)).toBe('')
})

for (const [how, inProgress, planned, height] of [
  ['full', 4, 9, null],
  ['short', 0, 1, null],
  // As tall in two columns as in three: only its columns change, not its size.
  ['level', 4, 9, 1784],
] as const)
  test(`on a ${how} Today a row pressed stays where it is, whatever the width`, async ({
    page,
  }) => {
    test.slow()
    await registerFreshUser(page)
    await seven(page)
    const pid = (await apiPost(page, '/projects', { name: 'Atlas' })).id
    for (let i = 1; i <= inProgress + planned; i++) {
      const { id } = await apiPost(page, '/tasks', {
        projectId: pid,
        title: `T${i}`,
        scheduledOn: '2026-10-22',
      })
      if (i > inProgress) continue
      const began = await page.request.patch(`/api/v1/tasks/${id}`, {
        headers: WEB,
        data: { status: 'in_progress' },
      })
      expect(began.ok(), await began.text()).toBe(true)
    }
    const beside = page.getByRole('complementary', { name: 'Inspector' })
    const tom = row(page, 'Tom Okafor').getByRole('link')
    const top = async () => Math.round((await tom.boundingBox())!.y)
    for (const width of [1100, 1280, 1300, 1340, 1400, 1440, 1500, 1560, 1600]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/today')
      if (height)
        await page.addStyleTag({ content: `main > div { flex: none; height: ${height}px }` })
      await expect(page.getByRole('main').getByText('T1', { exact: true })).toBeVisible()
      await tom.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      const before = await top()
      await tom.click()
      await expect(beside.getByText('Last in touch Sep 3')).toBeVisible()
      // Looked at for as long as the page takes to settle, not only at the end.
      await page.waitForTimeout(600)
      expect(Math.abs((await top()) - before), `at ${width}`).toBeLessThanOrEqual(1)
    }

    // The wheel has the page at once: nothing brings the row back.
    await page.goto('/today')
    await tom.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const main = page.getByRole('main')
    const scrolled = () => main.evaluate((el) => el.scrollTop)
    await tom.click()
    await expect(beside.getByText('Last in touch Sep 3')).toBeVisible()
    await main.hover()
    const [at, was] = [await scrolled(), await top()]
    await page.mouse.wheel(0, at > 40 ? -40 : 40)
    await page.waitForTimeout(600)
    expect(Math.abs((await top()) - was)).toBe(Math.abs((await scrolled()) - at))
    if (how !== 'short') expect(await scrolled()).not.toBe(at)
  })

test('a day picked in Later puts the focus on the next row, and at the end on the head', async ({
  page,
}) => {
  await registerFreshUser(page)
  await someone(page, 'Tom Okafor', '1m', '2026-09-03')
  await someone(page, 'Grace Wood', '2w', '2026-10-06')
  await someone(page, 'Ben Evans', '1w', '2026-10-14')
  await page.reload()
  const put = async (name: string) => {
    await row(page, name)
      .getByRole('button', { name: /^Later/ })
      .press('Enter')
    await later(page, name).getByRole('button', { name: 'Next week' }).press('Enter')
    await expect(row(page, name)).toHaveCount(0)
  }
  await put('Grace Wood')
  await expect(row(page, 'Ben Evans').getByRole('link')).toBeFocused()
  // The last of the list: the one before it.
  await put('Ben Evans')
  await expect(row(page, 'Tom Okafor').getByRole('link')).toBeFocused()
  await put('Tom Okafor')
  await expect(block(page).getByRole('heading', { name: 'Get in touch' })).toBeFocused()
})

test('Later near the foot of a low window opens at the left, clear of the row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 560 })
  await registerFreshUser(page)
  await someone(page, 'Tom Okafor', '1m', '2026-09-03')
  await page.reload()
  const tom = row(page, 'Tom Okafor')
  await tom.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await tom.getByRole('button', { name: /^Later/ }).click()
  const box = (await later(page, 'Tom Okafor').boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual((await tom.boundingBox())!.x)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the section is there when someone is due; Later is a sheet, the row the way to them', async ({
    page,
  }) => {
    await registerFreshUser(page)
    await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
    await expect(block(page)).toHaveCount(0)
    const id = await someone(page, 'Tom Okafor', '1m', '2026-09-03')
    await someone(page, 'Grace Wood', '2w', '2026-10-06')
    await page.reload()

    await expect(row(page, 'Tom Okafor')).toContainText('Last in touch Sep 3')
    // The swipe's two, reached as they are and in the row's menu.
    await row(page, 'Grace Wood').getByRole('button', { name: /^More/ }).click()
    await expect(page.getByRole('menuitem')).toHaveText(['Later…', 'Log a message'])
    await page.getByRole('menuitem', { name: 'Later…' }).click()
    const sheet = later(page, 'Grace Wood')
    await expect(sheet).toHaveAttribute('data-bottom-sheet')
    // Closed with no day picked, it gives the focus back to the row's menu button.
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(row(page, 'Grace Wood').getByRole('button', { name: /^More/ })).toBeFocused()
    await row(page, 'Grace Wood').getByRole('button', { name: /^More/ }).click()
    await page.getByRole('menuitem', { name: 'Later…' }).click()
    await sheet.locator('[data-cell="2026-10-30"]').click()
    await expect(sheet).toHaveCount(0)
    await expect(row(page, 'Grace Wood')).toHaveCount(0)
    await expect(foot(page)).toContainText('Moved to Oct 30')

    await row(page, 'Tom Okafor').getByRole('link', { name: 'Tom Okafor' }).click()
    await expect(page).toHaveURL(new RegExp(`/people/${id}$`))
    const card = page.getByRole('list', { name: 'Profile' })
    await expect(card).toContainText('Last in touch Sep 3')
    await expect(card).toContainText('Due Oct 3')
    await card.getByRole('button', { name: /^Keep in touch/ }).click()
    const list = page.getByRole('dialog', { name: 'Keep in touch' })
    await list.getByRole('radio', { name: 'Every 3 months' }).click()
    await expect(list).toHaveCount(0)
    await expect(card).toContainText('Every 3 months')
    await expect(card).toContainText('Next Dec 3')
  })

  test('a swipe uncovers Log: the whole-screen form, to them; logged, they leave', async ({
    page,
  }) => {
    await registerFreshUser(page)
    await someone(page, 'Tom Okafor', '1m', '2026-09-03')
    await page.reload()
    // Held on the name, a link: the row goes with the finger, and nothing is opened.
    const at = (await row(page, 'Tom Okafor').getByText('Tom Okafor').boundingBox())!
    await page.mouse.move(at.x + 10, at.y + 5)
    await page.mouse.down()
    await page.mouse.move(at.x - 190, at.y + 5, { steps: 8 })
    await page.mouse.up()
    await expect(page).toHaveURL(/\/today$/)
    await row(page, 'Tom Okafor')
      .getByRole('button', { name: 'Log a message with Tom Okafor' })
      .click()
    const form = page.getByRole('dialog', { name: 'Log a message' })
    await expect(form).toContainText('Tom Okafor')
    await form.getByLabel('Subject').fill('Hello')
    await form.getByRole('button', { name: 'Log', exact: true }).click()
    await expect(form).toHaveCount(0)
    await expect(block(page)).toHaveCount(0)
  })

  test('the whole list is a sheet with the same two; Log closes it for the form', async ({
    page,
  }) => {
    await registerFreshUser(page)
    await seven(page)
    await page.reload()
    await block(page).getByRole('button', { name: 'All 7' }).click()
    const all = page.getByLabel('Inspector').getByRole('list', { name: 'Get in touch' })
    await all.getByRole('button', { name: 'More for Ben Evans' }).click()
    await page.getByRole('menuitem', { name: 'Later…' }).click()
    await later(page, 'Ben Evans').getByRole('button', { name: 'Next week' }).click()
    await expect(all.getByRole('listitem')).toHaveCount(6)
    await all.getByRole('button', { name: 'More for Tom Okafor' }).click()
    await page.getByRole('menuitem', { name: 'Log a message' }).click()
    const form = page.getByRole('dialog', { name: 'Log a message' })
    await form.getByLabel('Subject').fill('Hello')
    await form.getByRole('button', { name: 'Log', exact: true }).click()
    await expect(form).toHaveCount(0)
    await expect(block(page).getByRole('listitem')).toHaveCount(5)
    await expect(row(page, 'Tom Okafor')).toHaveCount(0)
  })
})
