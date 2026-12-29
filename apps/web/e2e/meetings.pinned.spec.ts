import { expect, test, type Page } from '@playwright/test'
import { apiPost, registerFreshUser, WEB, fillStart } from './helpers'
import { PHONE } from './targets'

/**
 * Meetings on the server pinned at Thursday, October 22, 2026, 00:30 UTC (01:30 in London,
 * pinned.ts). Every day below is fixed against that instant, so the answers hold whenever the suite
 * runs.
 */
test.use({ timezoneId: 'Europe/London' })

const LONDON = 'Europe/London'
const title = (page: Page) => page.getByRole('main').getByRole('heading', { level: 1 })
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Meetings' })
const profile = (page: Page) => page.getByRole('complementary', { name: 'Profile' })

const meet = (page: Page, data: Record<string, unknown>) =>
  apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    timeZone: LONDON,
    durationMinutes: 30,
    ...data,
  })

/** Notes hung on one occurrence, as the page writes them. */
const note = (page: Page, meetingId: string, occurrenceId: string, body: string) =>
  apiPost(page, '/notes', { body, anchor: { type: 'meeting', id: meetingId, occurrenceId } })

/** One occurrence as the server holds it, or null when there is none. */
async function occurrence(page: Page, meetingId: string, at: string) {
  const res = await page.request.get(`/api/v1/meetings/${meetingId}/occurrences/${at}`, {
    headers: WEB,
  })
  return res.ok() ? ((await res.json()) as { title: string; startsLocal: string }) : null
}

/** Every occurrence on `day`, as [title, start]. */
async function heldOn(page: Page, day: string) {
  const res = await page.request.get(`/api/v1/meetings?from=${day}&to=${day}`, { headers: WEB })
  return ((await res.json()) as { meetings: { title: string; startsLocal: string }[] }).meetings
    .map((m) => [m.title, m.startsLocal])
    .sort()
}

test('a project’s meetings say a day in the week by its name, and one further off by its date', async ({
  page,
}) => {
  await registerFreshUser(page)
  const project = await apiPost(page, '/projects', { name: 'Job hunt' })
  // Saturday the 24th, this week; Friday, November 20, four weeks on.
  await meet(page, {
    title: 'Phone screen',
    startsLocal: '2026-10-24T10:00',
    projectId: project.id,
  })
  await meet(page, { title: 'Onsite', startsLocal: '2026-11-20T10:00', projectId: project.id })
  await page.goto(`/projects/${project.id}`)
  const block = page.getByRole('region', { name: 'Meetings' })
  await expect(block.locator('[data-linked]').filter({ hasText: 'Phone screen' })).toContainText(
    'Sat 10:00',
  )
  // Not "Fri 10:00", which would read as this week's Friday.
  await expect(block.locator('[data-linked]').filter({ hasText: 'Onsite' })).toContainText(
    'Nov 20 10:00',
  )
})

test('a past occurrence opens as itself, not as the next one', async ({ page }) => {
  await registerFreshUser(page)
  // Weekly on Thursdays from the 8th: the 8th and the 15th are over, today's is still to come.
  await meet(page, {
    title: 'Standing call',
    startsLocal: '2026-10-08T09:00',
    rrule: 'FREQ=WEEKLY;BYDAY=TH',
  })
  await page.goto('/meetings')
  // Its one row is at today's, and says how many were before it: they are behind that.
  await page.getByRole('main').getByRole('link', { name: '2 earlier, Standing call' }).click()
  await page
    .getByRole('navigation', { name: 'Standing call series' })
    .getByRole('link', { name: /Oct 15/ })
    .click()
  await expect(page).toHaveURL(/at=2026-10-15T09(%3A|:)00/)
  // This year's day, so said without its year.
  const head = page.getByRole('main').getByText('Thu, Oct 15', { exact: true }).first()
  await expect(head).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText('Oct 15, 2026')
})

test('a series in the sidebar is at its next occurrence, not one already over', async ({
  page,
}) => {
  await registerFreshUser(page)
  // Daily at midnight for a quarter of an hour: today's was over at 00:15, before the pinned 01:30.
  await meet(page, {
    title: 'Midnight check',
    startsLocal: '2026-10-20T00:00',
    durationMinutes: 15,
    rrule: 'FREQ=DAILY',
  })
  await page.goto('/meetings')
  const row = sidebar(page)
    .getByRole('region', { name: 'Coming' })
    .getByRole('link', { name: /Midnight check/ })
  await expect(row).toHaveCount(1)
  await expect(row).toHaveAttribute('href', /at=2026-10-23T00(%3A|:)00/)
  await expect(row).toContainText('Fri')
})

test('a link to a meeting more than a year off still opens it', async ({ page }) => {
  await registerFreshUser(page)
  // Each beyond the year either side of the 22nd that the next and the latest are looked for in.
  const ahead = await meet(page, {
    title: 'Far ahead',
    startsLocal: '2028-03-14T18:00',
    durationMinutes: 60,
  })
  const behind = await meet(page, {
    title: 'Long ago',
    startsLocal: '2024-03-14T18:00',
    durationMinutes: 60,
  })
  // A weekly series that starts that far ahead opens its first occurrence: its next.
  const series = await meet(page, {
    title: 'Starts later',
    startsLocal: '2028-03-16T09:00',
    rrule: 'FREQ=WEEKLY;BYDAY=TH',
  })

  const opens = async (id: string, name: string, day: string, time: string) => {
    await page.goto(`/meetings/${id}`)
    await expect(title(page)).toHaveText(name)
    await expect(page.getByRole('main').getByText(day, { exact: true }).first()).toBeVisible()
    await expect(profile(page).getByRole('region', { name: 'When' })).toContainText(time)
  }
  await opens(ahead.meetingId, 'Far ahead', 'Tue, Mar 14, 2028', '18:00 to 19:00')
  await opens(behind.meetingId, 'Long ago', 'Thu, Mar 14, 2024', '18:00 to 19:00')
  await opens(series.meetingId, 'Starts later', 'Thu, Mar 16, 2028', '09:00 to 09:30')
})

test('the overview says what is coming and which held have no notes, a press from each', async ({
  page,
}) => {
  await registerFreshUser(page)
  const retro = await meet(page, { title: 'Retro', startsLocal: '2026-10-20T10:00' })
  await meet(page, { title: 'Design review', startsLocal: '2026-10-23T15:00' })
  await meet(page, { title: 'Kick-off', startsLocal: '2025-09-22T10:00' })
  await page.goto('/meetings')
  const main = page.getByRole('main')
  await expect(main.getByRole('button', { name: 'New meeting' })).toBeVisible()
  const coming = main.getByRole('region', { name: 'Coming', exact: true })
  await expect(coming.locator('[data-meeting]')).toHaveText([/Fri, Oct 23.*15:00.*Design review/])

  const noNotes = main.getByRole('button', { name: /^No notes yet/ })
  await expect(noNotes).toHaveText('No notes yet2')
  await noNotes.click()
  const toWrite = main.getByRole('region', { name: 'Past', exact: true })
  // However long ago it was held.
  await expect(toWrite.locator('[data-meeting]')).toHaveText([/Oct 20.*Retro/, /2025.*Kick-off/])
  await toWrite.getByRole('link', { name: /^Write the notes for Retro/ }).click()

  // Straight into that occurrence's notes, the cursor in the box.
  await expect(page).toHaveURL(
    new RegExp(`/meetings/${retro.meetingId}\\?at=2026-10-20T10(%3A|:)00&write=1`),
  )
  const box = page.getByRole('textbox', { name: 'Notes for this meeting' })
  await expect(box).toBeFocused()
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/api\/v1\/notes$/.test(r.url()) && r.ok(),
  )
  // Saved as it is typed: no Save to press.
  await box.pressSequentially('Shipping moves to Monday.')
  const body = (await saved).request().postDataJSON() as Record<string, unknown>
  expect(body.anchor).toEqual({
    type: 'meeting',
    id: retro.meetingId,
    occurrenceId: '2026-10-20T10:00',
  })

  // Written, it is no longer one to write.
  await page.goto('/meetings?notes=none')
  await expect(toWrite.locator('[data-meeting]')).toHaveText([/Kick-off/])
})

test('a meeting’s page says when on your clock and theirs, and what was said before', async ({
  page,
}) => {
  await registerFreshUser(page)
  const wen = await apiPost(page, '/people', {
    givenName: 'Wen',
    familyName: 'Li',
    timeZone: 'Asia/Shanghai',
  })
  const here = await apiPost(page, '/people', { givenName: 'Tom', timeZone: LONDON })
  // Weekly on Thursdays since the 1st; today's, the 22nd, is the one opened.
  const m = await meet(page, {
    title: 'Weekly sync',
    startsLocal: '2026-10-01T10:00',
    durationMinutes: 60,
    rrule: 'FREQ=WEEKLY;BYDAY=TH',
    attendeeIds: [wen.id, here.id],
  })
  await note(page, m.meetingId, '2026-10-08T10:00', '- [ ] Agreed the **roadmap**.')
  await page.goto(`/meetings/${m.meetingId}?at=2026-10-22T10:00`)
  await expect(title(page)).toHaveText('Weekly sync')

  // 10:00 in London is 17:00 in Shanghai on the 22nd (BST, UTC+1). Tom keeps your clock, so no line.
  const when = profile(page).getByRole('region', { name: 'When' })
  await expect(when).toContainText('10:00 to 11:00')
  await expect(when).toContainText(LONDON)
  await expect(when).toContainText('17:00 to 18:00')
  await expect(when).toContainText('Shanghai, for Wen')
  await expect(when).not.toContainText('for Tom')

  // You first, then who else is in it.
  const attending = profile(page).getByRole('region', { name: 'Attending' })
  await expect(attending.getByRole('listitem').first()).toContainText('You')
  await expect(attending).toContainText('Wen Li')

  // The latest first; the first one held, with nothing written, says so.
  const earlier = page.getByRole('region', { name: 'Earlier in this series' })
  await expect(earlier.locator('[data-earlier]')).toHaveCount(3)
  expect(
    await earlier
      .locator('[data-earlier]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-earlier'))),
  ).toEqual(['2026-10-15T10:00', '2026-10-08T10:00', '2026-10-01T10:00'])
  await expect(earlier.locator('[data-earlier]').nth(0)).toContainText('No notes')
  await expect(earlier.locator('[data-earlier]').nth(1)).toContainText('Agreed the roadmap.')
  await expect(earlier.locator('[data-earlier]').nth(2)).toContainText('First meeting, no notes')
})

test('Edit on a repeating meeting asks which; from this one on leaves the earlier ones', async ({
  page,
}) => {
  await registerFreshUser(page)
  const m = await meet(page, {
    title: 'Weekly sync',
    startsLocal: '2026-10-01T10:00',
    rrule: 'FREQ=WEEKLY;BYDAY=TH',
  })
  await page.goto(`/meetings/${m.meetingId}?at=2026-10-29T10:00`)
  await page.getByRole('main').getByRole('button', { name: 'Edit', exact: true }).click()
  const ask = page.getByRole('dialog', { name: 'This meeting repeats. Change which?' })
  // Three answers, each saying what it reaches.
  await expect(ask.getByRole('radio')).toHaveCount(3)
  await expect(ask.getByRole('radio', { name: /^Only this one/ })).toBeChecked()
  await expect(ask).toContainText('Thu, Oct 29')
  await expect(ask).toContainText('Earlier ones stay as they were')
  await expect(ask).toContainText('Since Oct 1')
  await ask.getByRole('radio', { name: /^This one and every one after/ }).check()
  await ask.getByRole('button', { name: 'Edit', exact: true }).click()

  await expect(page).toHaveURL(/\/edit\?.*scope=following/)
  await expect(title(page)).toHaveText('Edit Weekly sync')
  await expect(page.getByText('Changing: This one and every one after')).toBeVisible()
  await fillStart(page, '2026-10-29', '11:00')
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect(page).not.toHaveURL(/\/edit/)

  // That one and the ones after moved; the 22nd, before it, did not.
  expect(await heldOn(page, '2026-10-22')).toEqual([['Weekly sync', '2026-10-22T10:00']])
  expect(await heldOn(page, '2026-10-29')).toEqual([['Weekly sync', '2026-10-29T11:00']])
  expect(await heldOn(page, '2026-11-05')).toEqual([['Weekly sync', '2026-11-05T11:00']])
  // And the page is on the one moved, at its new time.
  await expect(page).toHaveURL(/at=2026-10-29T11(%3A|:)00/)
  await expect(title(page)).toHaveText('Weekly sync')
})

test('the list beside a meeting marks that one, not each at the same time', async ({ page }) => {
  await registerFreshUser(page)
  const at = { startsLocal: '2026-10-29T10:00', rrule: 'FREQ=WEEKLY;BYDAY=TH' }
  const sync = await meet(page, { ...at, title: 'Weekly sync' })
  await meet(page, { ...at, title: 'Design review' })
  const list = page.getByRole('navigation', { name: 'Meetings' })
  const marked = list.locator('[aria-current="page"]')
  // On each of its dates, not only the one the list has.
  for (const day of ['2026-10-29', '2026-11-05']) {
    await page.goto(`/meetings/${sync.meetingId}?at=${day}T10:00`)
    await expect(list.getByRole('link')).toHaveCount(2)
    await expect(marked).toHaveCount(1)
    await expect(marked).toContainText('Weekly sync')
    await expect(marked).toHaveClass(/bg-select/)
  }
})

test('a series given a new time from one date on still shows what came before it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const m = await meet(page, {
    title: 'Weekly sync',
    startsLocal: '2026-10-01T10:00',
    rrule: 'FREQ=WEEKLY;BYDAY=TH',
  })
  await note(page, m.meetingId, '2026-10-08T10:00', 'Agreed the roadmap.')
  const later = await apiPost<{ meetingId: string }>(page, `/meetings/${m.meetingId}/successors`, {
    from: '2026-10-29T10:00',
    startsLocal: '2026-10-29T11:00',
  })

  await page.goto(`/meetings/${later.meetingId}?at=2026-10-29T11:00`)
  const earlier = page.getByRole('main').getByRole('region', { name: 'Earlier in this series' })
  await expect(earlier.locator('[data-earlier]')).toHaveCount(3)
  // Three of the four shown, and the way to them all.
  await expect(earlier).toContainText('Agreed the roadmap.')
  await expect(earlier).toContainText('All 4 earlier meetings')

  // The part before goes on in the next one: the series has no end.
  await note(page, later.meetingId, '2026-11-05T11:00', 'For November.')
  await page.goto(`/meetings/${m.meetingId}?at=2026-10-22T10:00`)
  await expect(page.getByRole('main')).toContainText('Weekly on Thursday')
  await page.waitForLoadState('networkidle')
  await expect(page.getByRole('main')).not.toContainText('until')

  // Ending from a date to come leaves the meetings before it, of both parts.
  await page.goto(`/meetings/${later.meetingId}?at=2026-11-05T11:00`)
  await page.getByRole('main').getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'End the series here…' }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText(
    'End Weekly sync? Thu, Nov 5 and all later ones go. The 5 earlier ones stay, with their notes.',
  )
  await ask.getByRole('button', { name: 'End the series' }).click()
  await expect(page).toHaveURL(/at=2026-10-29T11(%3A|:)00/)
  expect(await heldOn(page, '2026-11-05')).toEqual([])
  expect(await heldOn(page, '2026-10-08')).toEqual([['Weekly sync', '2026-10-08T10:00']])
  await expect(earlier).toContainText('All 4 earlier meetings')
  // What was written for a date that went is by itself, not under the earlier ones.
  await expect(earlier.locator('[data-count]')).toHaveText('4')
  await expect(earlier).not.toContainText('For November.')
  const others = page.getByRole('main').getByRole('region', { name: 'Other notes' })
  await expect(others).toContainText('For November.')
  // Every part ends where the last one does.
  await expect(page.getByRole('main')).toContainText('until Oct 29')
  await page.goto(`/meetings/${m.meetingId}?at=2026-10-22T10:00`)
  await expect(page.getByRole('main')).toContainText('until Oct 29')

  // Deleting the whole series takes every part.
  await page.getByRole('main').getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Delete the whole series…' }).click()
  await ask.getByRole('button', { name: 'Delete the series' }).click()
  await expect(page).toHaveURL(/\/meetings$/)
  expect(await heldOn(page, '2026-10-08')).toEqual([])
  expect(await heldOn(page, '2026-10-29')).toEqual([])
})

for (const size of [{ width: 1440, height: 900 }, PHONE])
  for (const [which, day] of [
    ['a date already held', '2026-10-08'],
    ['the first date', '2026-10-01'],
  ] as const)
    test(`an old address of the Calendar, at ${size.width}: ${which} of a series takes no other with it`, async ({
      page,
    }) => {
      await page.setViewportSize(size)
      await registerFreshUser(page)
      const m = await meet(page, {
        title: 'Weekly sync',
        startsLocal: '2026-10-01T10:00',
        rrule: 'FREQ=WEEKLY;BYDAY=TH',
      })
      // As a bookmark may have it: the inspector is the one place a meeting opens over a page.
      const query = new URLSearchParams({ day, meeting: m.meetingId, at: `${day}T10:00` })
      await page.goto(`/calendar?${query}`)
      await expect(page).toHaveURL(
        (url) =>
          url.searchParams.get('inspect') === `meeting:${m.meetingId}@${day}T10:00` &&
          url.searchParams.get('month') === '2026-10' &&
          ['day', 'meeting', 'at'].every((old) => !url.searchParams.has(old)),
      )
      const pane = page.getByRole('complementary', { name: 'Inspector' })
      await pane.getByRole('button', { name: 'More' }).click()
      // Nothing here ends the series from a meeting already held.
      await expect(page.getByRole('menuitem')).toHaveText([
        /^Remind me…/,
        'Cancel this one…',
        'Delete the whole series…',
      ])
      await expect(pane.getByRole('button', { name: /^(Cancel|Delete)/ })).toHaveCount(0)

      // The whole series says how many held meetings go; kept, all are there.
      const ask = page.getByRole('alertdialog')
      await page.getByRole('menuitem', { name: 'Delete the whole series…' }).click()
      await expect(ask).toContainText('The series goes, with the 3 meetings already held.')
      await ask.getByRole('button', { name: 'Keep it' }).click()

      await pane.getByRole('button', { name: 'More' }).click()
      await page.getByRole('menuitem', { name: 'Cancel this one…' }).click()
      await ask.getByRole('button', { name: 'Cancel this one' }).click()
      await expect(pane).toHaveCount(0)
      const undo = page.getByRole('button', { name: 'Undo' })
      await expect(undo).toBeVisible()
      for (const each of ['2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22', '2026-10-29'])
        expect(await heldOn(page, each), each).toHaveLength(each === day ? 0 : 1)
      await undo.click()
      await expect.poll(() => heldOn(page, day)).toHaveLength(1)
    })

test('a meeting that has begun does not end its series there; one to come does', async ({
  page,
}) => {
  await registerFreshUser(page)
  const m = await meet(page, {
    title: 'Night shift',
    startsLocal: '2026-10-01T01:00',
    durationMinutes: 60,
    rrule: 'FREQ=WEEKLY;BYDAY=TH',
  })
  const end = page.getByRole('menuitem', { name: 'End the series here…' })
  for (const [day, count] of [
    ['2026-10-22', 0],
    ['2026-10-29', 1],
  ] as const) {
    await page.goto(`/calendar?inspect=meeting:${m.meetingId}@${day}T01:00`)
    await page
      .getByRole('complementary', { name: 'Inspector' })
      .getByRole('button', { name: 'More' })
      .click()
    await expect(page.getByRole('menuitem', { name: 'Cancel this one…' })).toBeVisible()
    if (count === 0) await page.waitForLoadState('networkidle')
    await expect(end).toHaveCount(count)
  }
})

test('one occurrence cancelled from More can be taken back', async ({ page }) => {
  await registerFreshUser(page)
  const m = await meet(page, {
    title: 'Weekly sync',
    startsLocal: '2026-10-01T10:00',
    rrule: 'FREQ=WEEKLY;BYDAY=TH',
  })
  await page.goto(`/meetings/${m.meetingId}?at=2026-10-29T10:00`)
  await page.getByRole('main').getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Cancel this one…' }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Cancel Weekly sync on Thu, Oct 29? The others stay.')
  await ask.getByRole('button', { name: 'Cancel this one' }).click()

  await expect(page.getByRole('heading', { name: 'This one is cancelled' })).toBeVisible()
  expect(await heldOn(page, '2026-10-29')).toEqual([])
  // Only that one: the week after is still on.
  expect(await heldOn(page, '2026-11-05')).toEqual([['Weekly sync', '2026-11-05T10:00']])

  // Left and opened again by its own address, it is still cancelled, not gone.
  const own = new URL(page.url())
  own.searchParams.delete('cancelled')
  await page.goto('/meetings')
  await page.goto(own.pathname + own.search)
  await expect(page.getByRole('heading', { name: 'This one is cancelled' })).toBeVisible()
  await expect(page.getByText('This meeting was deleted')).toHaveCount(0)

  await page.getByRole('button', { name: 'Take it back' }).click()
  await expect(title(page)).toHaveText('Weekly sync')
  await expect(page).toHaveURL(/at=2026-10-29T10(%3A|:)00/)
  expect(await heldOn(page, '2026-10-29')).toEqual([['Weekly sync', '2026-10-29T10:00']])
})

test('Delete the whole series, at the edit page’s foot, says what goes and removes it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const m = await meet(page, {
    title: 'Weekly sync',
    startsLocal: '2026-10-01T10:00',
    rrule: 'FREQ=WEEKLY;BYDAY=TH',
  })
  await page.goto(`/meetings/${m.meetingId}?at=2026-10-29T10:00`)
  await page.getByRole('main').getByRole('button', { name: 'Edit', exact: true }).click()
  // Whichever reach was chosen, the foot deletes the series.
  await page
    .getByRole('dialog', { name: 'This meeting repeats. Change which?' })
    .getByRole('button', { name: 'Edit', exact: true })
    .click()
  const zone = page.locator('main [data-stop-zone]')
  await zone.getByRole('button', { name: 'Delete the whole series' }).click()
  const ask = page.getByRole('alertdialog')
  // Three Thursdays held before the pinned day, 10-22.
  await expect(ask).toContainText(
    'Delete Weekly sync? The series goes, with the 3 meetings already held. Their notes stay, as notes on their own.',
  )
  await ask.getByRole('button', { name: 'Delete the whole series' }).click()

  await expect(page).toHaveURL(/\/meetings$/)
  expect(await occurrence(page, m.meetingId, '2026-10-01T10:00')).toBeNull()
  expect(await heldOn(page, '2026-10-15')).toEqual([])
  expect(await heldOn(page, '2026-11-05')).toEqual([])
})

test('a big meeting is a row of faces counted by organisation, and All opens everyone', async ({
  page,
}) => {
  await registerFreshUser(page)
  const acme = await apiPost(page, '/organisations', { name: 'Acme' })
  const globex = await apiPost(page, '/organisations', { name: 'Globex' })
  const names = [
    '李雯',
    'Ana Silva',
    'Ben Okafor',
    'Chloe Martin',
    'Dev Patel',
    'Eva Novak',
    'Femi Ade',
    'Gil Cohen',
    'Hana Sato',
    'Ivan Petrov',
    'Jae Kim',
    'Kofi Mensah',
    'Lena Vogel',
    'Mo Farah',
  ]
  const ids: string[] = []
  for (const [i, name] of names.entries()) {
    const p = await apiPost(page, '/people', { name })
    ids.push(p.id)
    // Six at Acme, four at Globex, the rest nowhere on record.
    const org = i < 6 ? acme : i < 10 ? globex : null
    if (org) {
      const res = await page.request.put(`/api/v1/people/${p.id}/roles`, {
        headers: WEB,
        data: { roles: [{ organisationId: org.id, title: 'Engineer' }] },
      })
      expect(res.ok(), await res.text()).toBe(true)
    }
  }
  const m = await meet(page, {
    title: 'All hands',
    startsLocal: '2026-10-23T16:00',
    attendeeIds: ids,
  })
  await meet(page, { title: 'Intro', startsLocal: '2026-10-15T10:00', attendeeIds: [ids[0]!] })
  await page.goto(`/meetings/${m.meetingId}`)
  const attending = profile(page).getByRole('region', { name: 'Attending' })
  // Fourteen and you: seven faces, and the rest counted.
  await expect(attending.getByLabel('15 people')).toContainText('+7')
  const count = (org: string) => attending.getByRole('listitem').filter({ hasText: org })
  await expect(count('Acme')).toContainText('6')
  await expect(count('Globex')).toContainText('4')
  await expect(count('Others')).toContainText('4')

  await attending.getByRole('button', { name: 'All 15' }).click()
  const panel = page.getByRole('dialog', { name: 'Attending' })
  await expect(panel).toBeVisible()
  // The last meeting with someone, under their name, opens in the list's place; the list comes back.
  const met = panel.getByRole('link', { name: 'Met Oct 15' })
  await expect(met).toHaveCount(1)
  await met.click()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector).toContainText('Intro')
  await expect(panel).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(inspector).toBeHidden()
  await expect(panel).toBeVisible()
  const find = panel.getByRole('searchbox', { name: 'Find a person' })
  await find.fill('李')
  await expect(panel.getByRole('link')).toHaveCount(1)
  await expect(panel.getByRole('link')).toContainText('李雯')
  await expect(panel.getByRole('region', { name: 'Acme' })).toContainText('Engineer')
})

test('a long note folds to its first screen, and Read all unfolds it', async ({ page }) => {
  await registerFreshUser(page)
  const m = await meet(page, { title: 'Planning', startsLocal: '2026-10-20T10:00' })
  const paragraph =
    'We went through the launch plan line by line, agreed who owns each part, and wrote down ' +
    'what is still open so that nothing is lost between now and the next meeting.'
  await note(
    page,
    m.meetingId,
    '2026-10-20T10:00',
    ['# Decisions', ...Array.from({ length: 12 }, () => paragraph)].join('\n\n'),
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/meetings/${m.meetingId}?at=2026-10-20T10:00`)
  const notes = page.getByRole('region', { name: 'Notes', exact: true })
  const body = notes.locator('[data-note-body]')
  await expect(body).toContainText('launch plan')
  // Its headings are a little contents at the block's head; a narrower block keeps them in a
  // menu, so the head stays one line.
  await expect(notes.getByRole('button', { name: 'Decisions' })).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(notes.getByRole('button', { name: 'Decisions' })).toBeHidden()
  await notes.getByRole('button', { name: 'Go to a heading' }).click()
  await expect(page.getByRole('menuitem', { name: 'Decisions' })).toBeVisible()
  await page.keyboard.press('Escape')
  expect((await body.boundingBox())!.height).toBeLessThanOrEqual(301)
  await notes.getByRole('button', { name: 'Read all' }).click()
  await expect(notes.getByRole('button', { name: 'Fold' })).toBeVisible()
  expect((await body.boundingBox())!.height).toBeGreaterThan(301)
})

test('each heading over the notes goes to its own, whatever is written in it', async ({ page }) => {
  await registerFreshUser(page)
  const m = await meet(page, { title: 'Sync', startsLocal: '2026-10-20T10:00' })
  const heads = [
    '# Math $a_1$',
    '## Footnote[^1]',
    '## A &amp; B',
    '# ![pic](x.png) after',
    '# Twice',
    '# Twice',
  ]
  await note(
    page,
    m.meetingId,
    '2026-10-20T10:00',
    `${heads.map((h) => `${h}\n\n${'Words.\n\n'.repeat(12)}`).join('')}[^1]: Said there.`,
  )
  await page.setViewportSize({ width: 1440, height: 500 })
  await page.goto(`/meetings/${m.meetingId}?at=2026-10-20T10:00`)
  const notes = page.getByRole('region', { name: 'Notes', exact: true })
  await notes.getByRole('button', { name: 'Read all' }).click()
  const chips = ['Math a_1', 'Footnote', 'A & B', 'pic after', 'Twice', 'Twice']
  const buttons = notes.getByRole('button', { name: /^(Math|Footnote|A &|pic|Twice)/ })
  await expect(buttons).toHaveText(chips)
  for (let i = chips.length - 1; i >= 0; i--) {
    await buttons.nth(i).click()
    await expect(notes.locator('h1, h2').nth(i + 1)).toBeInViewport()
  }
})

test('a long series shows its three latest, and the rest in the sidebar by month', async ({
  page,
}) => {
  await registerFreshUser(page)
  // Thursdays from August 20: nine before the 22nd.
  const m = await meet(page, {
    title: 'Weekly sync',
    startsLocal: '2026-08-20T10:00',
    rrule: 'FREQ=WEEKLY;BYDAY=TH',
  })
  await note(page, m.meetingId, '2026-09-03T10:00', 'The budget was signed off.')
  await page.goto(`/meetings/${m.meetingId}?at=2026-10-22T10:00`)
  const earlier = page.getByRole('region', { name: 'Earlier in this series' })
  await expect(earlier.locator('[data-earlier]')).toHaveCount(3)

  // Its search looks through every note of the series, not just the three shown.
  await earlier.getByRole('searchbox', { name: 'Search these notes' }).fill('budget')
  await expect(earlier.locator('[data-earlier]')).toHaveCount(1)
  await expect(earlier.locator('[data-earlier]')).toHaveAttribute(
    'data-earlier',
    '2026-09-03T10:00',
  )
  await earlier.getByRole('searchbox', { name: 'Search these notes' }).fill('')

  await earlier.getByRole('link', { name: 'All 9 earlier meetings' }).click()
  await expect(page).toHaveURL(/list=series/)
  const series = page.getByRole('navigation', { name: 'Weekly sync series' })
  for (const month of ['August', 'September', 'October'])
    await expect(series.getByRole('region', { name: month })).toBeVisible()
  await expect(series.getByRole('region', { name: 'August' }).getByRole('link')).toHaveCount(2)
  await expect(series).toContainText('The budget was signed off.')
  await series.getByRole('link', { name: 'All meetings' }).click()
  await expect(sidebar(page).getByRole('region', { name: 'Coming' })).toBeVisible()
})

for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, PHONE])
  test(`a series is one row that says what it leaves out, at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await registerFreshUser(page)
    // Thursdays: the 1st, 8th and 15th are held, the 22nd is to come.
    const weekly = await meet(page, {
      title: 'Weekly sync',
      startsLocal: '2026-10-01T10:00',
      rrule: 'FREQ=WEEKLY;BYDAY=TH',
    })
    await meet(page, {
      title: 'Course',
      startsLocal: '2026-05-04T10:00',
      rrule: 'FREQ=DAILY;UNTIL=20260506T235959Z',
    })
    await meet(page, { title: 'Kick-off', startsLocal: '2026-04-01T10:00' })
    await note(page, weekly.meetingId, '2026-10-15T10:00', 'Agreed the budget.')
    await page.goto('/meetings')
    const main = page.getByRole('main')
    const row = (name: string) => main.locator('[data-meeting]').filter({ hasText: name })
    const every = row('Weekly sync').getByText('Every week', { exact: true })
    await expect(row('Weekly sync')).toContainText('Oct 22')
    await expect(row('Weekly sync')).toContainText('3 earlier')
    await expect(row('Course')).toContainText('2 earlier')
    await expect(row('Course')).not.toContainText('Every')
    await expect(row('Kick-off')).not.toContainText('earlier')
    // The icon says it to a screen reader; the words show where there is room.
    await expect(every.and(page.locator(':visible:not(.sr-only)'))).toHaveCount(
      viewport.width === 1024 ? 0 : 1,
    )
    // Every number counts meetings, so the filter's is never over the total.
    const filter = main.getByRole('button', { name: /^No notes yet/ })
    await expect(filter).toHaveText('No notes yet3')
    if (viewport.width === 1440)
      await expect(sidebar(page).locator('[data-meeting-row]')).toHaveCount(3)

    await filter.click()
    await expect(main.locator('[data-meeting]')).toHaveText([/Weekly/, /Course/, /Kick-off/])
    await expect(main.getByRole('status')).toContainText('3 meetings held without notes')
    // At the latest date with none, and how many there are.
    await expect(row('Weekly sync')).toContainText('Oct 8')
    await expect(row('Weekly sync')).toContainText('2 without notes')
    await expect(row('Course')).toContainText('3 without notes')
    await expect(row('Kick-off')).not.toContainText('without')
    await expect(row('Weekly sync').getByRole('link', { name: /^Write/ })).toHaveAttribute(
      'href',
      /at=2026-10-08T10%3A00&write=1$/,
    )
    await filter.click()

    if (viewport.width === 390) {
      // The card is the one way in.
      await expect(row('Weekly sync').getByRole('link')).toHaveCount(1)
      return
    }
    await row('Weekly sync').getByRole('link', { name: '3 earlier, Weekly sync' }).click()
    await expect(page).toHaveURL(/at=2026-10-22T10%3A00&list=series#earlier$/)
    if (viewport.width === 1440)
      await expect(
        page.getByRole('navigation', { name: 'Weekly sync series' }).locator('a[href*="at="]'),
      ).not.toHaveCount(0)
    else
      await expect(page.getByRole('region', { name: 'Earlier in this series' })).toBeInViewport({
        ratio: 1,
      })
  })

test('the workbench says a meeting past this week by its date, not a weekday', async ({ page }) => {
  await registerFreshUser(page, '/')
  // The pinned now is Thursday the 22nd: Saturday is this week, the Friday after is not.
  await meet(page, { title: 'Design review', startsLocal: '2026-10-23T15:00' })
  await meet(page, { title: 'Climbing', startsLocal: '2026-10-24T10:00' })
  await meet(page, { title: 'Quarterly', startsLocal: '2026-10-30T10:00' })
  await page.reload()
  // Tomorrow by name.
  await expect(page.locator('[data-next-meeting-card]')).toContainText('Tomorrow')
  const rows = page.locator('[data-next-meeting]')
  await expect(rows.filter({ hasText: 'Climbing' })).toContainText('Sat')
  await expect(rows.filter({ hasText: 'Quarterly' })).toContainText('Oct 30')
  await expect(rows.filter({ hasText: 'Quarterly' })).not.toContainText('Fri')
})

test('each who attends has the last message or meeting before it, which opens beside', async ({
  page,
}) => {
  await registerFreshUser(page)
  const person = (name: string) => apiPost(page, '/people', { name })
  const [ann, bob, cat] = [await person('Ann'), await person('Bob'), await person('Cat')]
  await meet(page, { title: 'Intro', startsLocal: '2026-10-15T10:00', attendeeIds: [bob.id] })
  await apiPost(page, '/communication', {
    direction: 'received',
    channel: 'email',
    subject: 'The offer',
    occurredAt: '2026-10-20T09:00:00Z',
    parties: [{ type: 'person', id: ann.id, role: 'from' }],
  })
  const m = await meet(page, {
    title: 'Review',
    startsLocal: '2026-10-23T10:00',
    attendeeIds: [ann.id, bob.id, cat.id],
  })
  await page.goto(`/meetings/${m.meetingId}`)
  const row = (name: string) =>
    profile(page)
      .getByRole('region', { name: 'Attending' })
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name, exact: true }) })
  await expect(row('Ann').locator('[data-last-contact]')).toHaveText('Message Oct 20Your turn')
  await expect(row('Bob').locator('[data-last-contact]')).toHaveText('Met Oct 15')
  await expect(row('Cat').locator('[data-last-contact]')).toHaveCount(0)
  await row('Ann').getByRole('link', { name: 'Message Oct 20' }).click()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('The offer')
  await expect(page).toHaveURL(new RegExp(`/meetings/${m.meetingId}`))
})
