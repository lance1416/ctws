import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, registerFreshUser, sidewaysScroll, WEB } from './helpers'

const main = (page: Page) => page.getByRole('main')
const connections = (page: Page) => main(page).getByRole('region', { name: 'Connections' })
const kind = (page: Page, name: string) => connections(page).getByRole('group', { name })

/** Connect, open on `to`’s page. */
async function openConnect(page: Page, to: string) {
  await connections(page)
    .getByRole('button', { name: /^Connect/ })
    .click()
  return page.getByRole('dialog', { name: `Connect to ${to}` })
}

for (const width of [1440, 1100, 390])
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 844 } })

    test('how a person is connected is asked, never taken for granted', async ({ page }) => {
      await registerFreshUser(page)
      const { id } = await apiPost(page, '/organisations', { name: 'Monzo' })
      await apiPost(page, '/people', { givenName: 'Aisha', familyName: 'Khan' })
      await page.goto(`/organisations/${id}`)
      const window = await openConnect(page, 'Monzo')
      await window.getByRole('searchbox').fill('Aisha')
      await window.getByRole('button', { name: /Aisha Khan/ }).click()
      const works = window.getByRole('radio', { name: 'Works at Monzo' })
      const other = window.getByRole('radio', { name: 'Connected in another way' })
      await expect(works).toBeFocused()
      await expect(works).not.toBeChecked()
      await expect(other).not.toBeChecked()

      const reason = window.getByRole('textbox', { name: /^Reason/ })
      await reason.fill('Recruiter')
      await page.keyboard.press('Enter')
      await expect(window.getByRole('alert')).toHaveText('Choose how they are connected')
      await expect(works).toBeFocused()

      // What was written stays as the line becomes the role.
      await page.keyboard.press('Space')
      await expect(window.getByRole('alert')).toHaveCount(0)
      await expect(window.getByRole('textbox', { name: /^Role/ })).toHaveValue('Recruiter')
      await expect(reason).toHaveCount(0)
      await page.keyboard.press('Enter')
      await expect(window).toHaveCount(0)
      await expect(kind(page, 'People').getByRole('listitem')).toContainText('Recruiter')
      const { people } = (await (await page.request.get('/api/v1/people')).json()) as {
        people: { roles: { organisationId: string; title: string | null }[] }[]
      }
      expect(people[0]!.roles).toMatchObject([{ organisationId: id, title: 'Recruiter' }])
    })

    test('someone connected in another way has no job there', async ({ page }) => {
      await registerFreshUser(page)
      const { id } = await apiPost(page, '/organisations', { name: 'Monzo' })
      await page.goto(`/organisations/${id}`)
      const window = await openConnect(page, 'Monzo')
      await window.getByRole('searchbox').fill('Chloe Byrne')
      await window.getByRole('button', { name: 'New person “Chloe Byrne”' }).click()
      const add = window.getByRole('button', { name: /^Connect/ })
      await add.click()
      await expect(window.getByRole('alert')).toHaveText('Choose how they are connected')
      await window.getByRole('radio', { name: 'Connected in another way' }).check()
      await window.getByRole('textbox', { name: /^Reason/ }).fill('Client')
      await add.click()
      await expect(kind(page, 'People').getByRole('listitem')).toContainText('Client')
      const { people } = (await (await page.request.get('/api/v1/people')).json()) as {
        people: { roles: unknown[] }[]
      }
      expect(people).toHaveLength(1)
      expect(people[0]!.roles).toEqual([])
    })
  })

test('on a phone a connection’s name has the whole width, its day and state below', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page)
  // With details of its own, which stand beside its connections on a desk.
  const org = await apiPost(page, '/organisations', {
    name: 'Wise',
    type: 'Company',
    website: 'https://wise.com',
  })
  const tom = await apiPost(page, '/people', { givenName: 'Tom', familyName: 'Okafor' })
  await page.request.put(`/api/v1/people/${tom.id}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: org.id }] },
  })
  const long = 'Lease review for 48 Mare Street, second reading'
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: long,
    occurredAt: '2020-01-14T10:00:00.000Z',
    awaitingReply: true,
    followUpOn: '2020-01-20',
    parties: [{ type: 'person', id: tom.id, role: 'to' }],
  })
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'call',
    parties: [{ type: 'person', id: tom.id, role: null }],
  })
  const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Club run',
    startsLocal: '2026-01-05T18:30',
    timeZone: 'UTC',
    durationMinutes: 75,
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    location: 'Victoria Park, main gate',
  })
  await apiPost(page, '/relations', {
    from: { type: 'meeting', id: meetingId },
    to: { type: 'organisation', id: org.id },
  })
  const book = await apiPost(page, '/reading', { kind: 'book', title: 'Staff Engineer' })
  await apiPost(page, '/relations', {
    from: { type: 'reading', id: book.id },
    to: { type: 'organisation', id: org.id },
  })
  await page.goto(`/organisations/${org.id}`)
  const messages = kind(page, 'Messages')
  // A call has a name and a call’s icon, not “(no subject)”.
  await expect(messages.getByRole('link', { name: 'Call with Tom' })).toBeVisible()
  const row = messages.getByRole('listitem').filter({ hasText: long })
  const name = row.getByRole('link', { name: long })
  expect(await name.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
  const [at, day, state] = [
    (await name.boundingBox())!,
    (await row.getByText('Jan 14, 2020', { exact: true }).boundingBox())!,
    (await row.getByText(/Follow up was/).boundingBox())!,
  ]
  expect(at.width).toBeGreaterThan(240)
  expect(day.y).toBeGreaterThan(at.y + at.height - 1)
  expect(state.y).toBeGreaterThan(at.y + at.height - 1)

  // One with nothing to say but its name is level with its mark.
  const alone = kind(page, 'Reading').getByRole('listitem')
  const middle = async (of: Locator) => {
    const box = (await of.boundingBox())!
    return box.y + box.height / 2
  }
  expect(
    Math.abs(
      (await middle(alone.getByRole('link', { name: 'Staff Engineer' }))) - (await middle(alone)),
    ),
  ).toBeLessThanOrEqual(2)

  const run = kind(page, 'Meetings').getByRole('listitem')
  for (const said of ['every week', '1h 15m', 'Victoria Park, main gate'])
    await expect(run.getByText(said)).toBeVisible()
  // In a middling list its day and state stand at the end of the row.
  const middling = async () => {
    const { width } = (await row.boundingBox())!
    return width >= 490 && width < 610
  }
  for (const width of [1440, 1360, 1280, 1200, 1100, 1024, 900, 768, 640, 560]) {
    await page.setViewportSize({ width, height: 900 })
    // Two frames: the page has its new width.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
    if (await middling()) break
  }
  expect(await middling()).toBe(true)
  await expect
    .poll(async () => {
      const [own, when, wait, more] = await Promise.all(
        [
          name,
          row.getByText('Jan 14, 2020', { exact: true }),
          row.getByText(/Follow up was/),
          row.getByRole('button', { name: /^More for/ }),
        ].map((l) => l.boundingBox()),
      )
      const end = more!.x
      return {
        dayBesideName: when!.y < own!.y + own!.height,
        dayToEnd: end - (when!.x + when!.width) < 24,
        stateToEnd: end - (wait!.x + wait!.width) < 32,
      }
    })
    .toEqual({ dayBesideName: true, dayToEnd: true, stateToEnd: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await run.getByRole('link', { name: /\d+ earlier, Club run/ }).click()
  await expect(page).toHaveURL(new RegExp(`/meetings/${meetingId}`))
  expect((await sidewaysScroll(page)).doc).toBeLessThanOrEqual(0)
})
