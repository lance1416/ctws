import { expect, test, type Page } from '@playwright/test'
import { apiPost, makeProject, makeReading, makeTask, registerFreshUser, WEB } from './helpers'

/**
 * What a timeline names opens it: each entry by its title, each person, organisation, project and
 * task in its words, as the rows of the same page do.
 */

const timeline = (page: Page) => page.getByRole('region', { name: 'Timeline' })
const entry = (page: Page, kind: string) =>
  timeline(page).locator(`[data-timeline-entry="${kind}"]`)
const beside = (page: Page) => page.getByRole('complementary', { name: 'Inspector' })

/** Sarah, a partner at Harbour & Lane, with one of each kind of entry on her timeline. */
async function sarahs(page: Page) {
  await registerFreshUser(page)
  const firm = await apiPost(page, '/organisations', { name: 'Harbour & Lane LLP' })
  const sarah = await apiPost(page, '/people', { givenName: 'Sarah', familyName: 'Whitfield' })
  const james = await apiPost(page, '/people', { givenName: 'James', familyName: 'Okoro' })
  const roles = await page.request.put(`/api/v1/people/${sarah.id}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: firm.id, title: 'Partner', from: '2020-01' }] },
  })
  expect(roles.ok()).toBe(true)
  const message = await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Engagement letter',
    body: 'Signed and attached.',
    parties: [
      { type: 'person', id: sarah.id, role: 'to' },
      { type: 'person', id: james.id, role: 'cc' },
      { type: 'address', address: 'desk@harbour-lane.example', role: 'cc' },
    ],
    attachments: ['https://harbour-lane.example/letter.pdf'],
  })
  // Weekly on Fridays, twice: the timeline has both dates, and each opens its own.
  const meeting = await apiPost(page, '/meetings', {
    title: 'Contract review',
    startsLocal: '2026-09-11T10:30',
    timeZone: 'UTC',
    durationMinutes: 30,
    rrule: 'FREQ=WEEKLY;BYDAY=FR;UNTIL=20260918T103000Z',
    attendeeIds: [sarah.id, james.id],
  })
  const note = await apiPost(page, '/notes', {
    title: 'What she asked for',
    body: 'A copy of each contract.',
    anchor: { type: 'person', id: sarah.id },
  })
  const project = await makeProject(page, 'Find a lawyer')
  const task = await makeTask(page, project, 'Send the contracts', {
    notes: `Ask [@Sarah Whitfield](ctws://person/${sarah.id}) which ones.`,
  })
  return { firm, sarah, james, message, meeting, note, task, project }
}

for (const width of [1440, 1024, 390]) {
  test(`at ${width}, each entry on a person’s timeline opens what it is about`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    const s = await sarahs(page)
    const meetingId = s.meeting.meetingId as string
    const home = `/people/${s.sarah.id}`
    await page.goto(home)

    // Each is a link with an address of its own, so it opens in a tab too.
    const first = entry(page, 'meeting').last().getByRole('link', { name: 'Contract review' })
    const of = {
      message: entry(page, 'message').getByRole('link', { name: /Engagement letter/ }),
      meeting: first,
      note: entry(page, 'note').getByRole('link', { name: 'What she asked for' }),
      mention: entry(page, 'mention').getByRole('link', { name: 'Send the contracts' }),
    }
    await expect(of.message).toHaveAttribute('href', `/communication/${s.message.id}`)
    await expect(of.meeting).toHaveAttribute('href', `/meetings/${meetingId}?at=2026-09-11T10%3A30`)
    await expect(of.note).toHaveAttribute('href', `/notes/${s.note.id}`)
    await expect(of.mention).toHaveAttribute('href', new RegExp(s.task))

    // Pressed, it opens over the page, as the page's own rows do; the page stays.
    const shows = {
      message: 'Signed and attached.',
      meeting: 'Sep 11',
      note: 'A copy of each contract.',
      mention: 'Send the contracts',
    }
    for (const kind of ['message', 'meeting', 'note', 'mention'] as const) {
      await of[kind].click()
      await expect(page).toHaveURL(new RegExp(`${home}\\?inspect=`))
      await expect(beside(page)).toContainText(shows[kind])
      await page.keyboard.press('Escape')
      await expect(beside(page)).toHaveCount(0)
      await expect(of[kind]).toBeFocused()
    }

    // Who else was there opens too; whose page it is, and an address with no card, do not.
    const names = entry(page, 'message').getByRole('link')
    await expect(names).toHaveText([/Engagement letter/, 'James Okoro', 'letter.pdf'])
    await expect(entry(page, 'message')).toContainText('Cc James Okoro, desk@harbour-lane.example')
    await names.nth(1).click()
    await expect(beside(page)).toContainText('James Okoro')
    await page.keyboard.press('Escape')
    // The file goes where it always did, not to the message.
    await expect(names.nth(2)).toHaveAttribute('href', 'https://harbour-lane.example/letter.pdf')

    const role = entry(page, 'change').filter({ hasText: 'Job added: Partner at' })
    await role.getByRole('link', { name: 'Harbour & Lane LLP' }).click()
    await expect(page).toHaveURL(new RegExp(`inspect=organisation(%3A|:)${s.firm.id}`))
  })
}

test('on a phone the whole entry is the press, but for what else it names', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const s = await sarahs(page)
  await page.goto(`/people/${s.sarah.id}`)
  const message = entry(page, 'message')
  await message.scrollIntoViewIfNeeded()
  const said = (await message.getByText('Signed and attached.').boundingBox())!
  await page.mouse.click(said.x + said.width / 2, said.y + said.height / 2)
  await expect(page).toHaveURL(new RegExp(`inspect=communication(%3A|:)${s.message.id}`))
  await expect(beside(page)).toContainText('Signed and attached.')
  await page.keyboard.press('Escape')
  await message.getByRole('link', { name: 'James Okoro' }).click()
  await expect(page).toHaveURL(new RegExp(`inspect=person(%3A|:)${s.james.id}`))
})

test('an organisation’s timeline opens its messages and meetings; Ctrl opens a tab', async ({
  page,
  context,
}) => {
  const s = await sarahs(page)
  await page.goto(`/organisations/${s.firm.id}`)
  const letter = entry(page, 'message').getByRole('link', { name: /Engagement letter/ })
  await letter.click()
  await expect(beside(page)).toContainText('Signed and attached.')
  // In the panel, a timeline opens in the same panel, and Back returns.
  await page.keyboard.press('Escape')
  await entry(page, 'message').getByRole('link', { name: 'Sarah Whitfield' }).click()
  await beside(page)
    .getByRole('region', { name: 'Timeline' })
    .first()
    .getByText('Engagement letter')
    .click()
  await expect(page).toHaveURL(new RegExp(`inspect=communication(%3A|:)${s.message.id}`))
  await beside(page).getByTitle(/^Back/).click()
  await expect(page).toHaveURL(new RegExp(`inspect=person(%3A|:)${s.sarah.id}`))
  await page.keyboard.press('Escape')

  const [tab] = await Promise.all([
    context.waitForEvent('page'),
    letter.click({ modifiers: ['ControlOrMeta'] }),
  ])
  await expect(tab).toHaveURL(/\/communication\/threads\//)
  await tab.close()
})

test('a change opens who recommended a book, and what a task waits on', async ({ page }) => {
  await registerFreshUser(page)
  const mira = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  const book = await makeReading(
    page,
    { kind: 'book', title: 'Thinking in Systems' },
    { recommendedById: mira.id },
  )
  await page.goto(`/reading/${book}`)
  await entry(page, 'change').getByRole('link', { name: 'Mira Chen' }).click()
  await expect(page).toHaveURL(new RegExp(`inspect=person(%3A|:)${mira.id}`))

  const project = await makeProject(page, 'Job hunt')
  const cv = await makeTask(page, project, 'Update the CV')
  const apply = await makeTask(page, project, 'Apply')
  const dep = await page.request.put(`/api/v1/tasks/${apply}/dependencies/${cv}`, { headers: WEB })
  expect(dep.ok()).toBe(true)
  await page.goto(`/projects/${project}?task=${apply}`)
  const waits = entry(page, 'change').filter({ hasText: 'Waiting on' })
  await expect(waits.getByRole('link', { name: 'Update the CV' })).toHaveAttribute(
    'href',
    new RegExp(cv),
  )
})
