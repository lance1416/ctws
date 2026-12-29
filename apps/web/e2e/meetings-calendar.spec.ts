import { expect, test, type Page } from '@playwright/test'
import { dayOffset, MONTHS } from './days'
import { registerFreshUser, apiPost, fillStart } from './helpers'

/**
 * The API suite has the recurrence and zone arithmetic. This file has what only a browser shows: a
 * series agreed in Toronto on your clock, saying so, and moving by an hour in the week one of the
 * two countries has changed its clocks and the other has not.
 */

/**
 * The account is in London. Its zone is taken from the browser when it registers; left unset, the
 * clock on screen would be the runner's machine's.
 */
test.use({ timezoneId: 'Europe/London' })

const square = (page: Page, day: string) => page.locator(`[data-day="${day}"]`)
const pane = (page: Page) => page.getByRole('dialog', { name: 'Meetings' })

const arrange = (page: Page, data: Record<string, unknown>) =>
  apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', data)

const inLondon = (page: Page) => registerFreshUser(page, '/')

/**
 * The occurrence's pane over the grid, as the address names it (the workbench's week opens it so);
 * a click on the grid opens the inspector instead.
 */
const openPane = (page: Page, m: { meetingId: string }, at: string) =>
  page.goto(`/calendar?${new URLSearchParams({ meeting: m.meetingId, at })}`)

const WEEKLY_IN_TORONTO = {
  title: '周会',
  startsLocal: '2026-10-20T09:00',
  timeZone: 'America/Toronto',
  durationMinutes: 60,
  rrule: 'FREQ=WEEKLY;BYDAY=TU',
}

test('a series agreed in Toronto shows on your clock, and says whose 09:00 it is', async ({
  page,
}) => {
  await inLondon(page)
  await arrange(page, WEEKLY_IN_TORONTO)
  await page.goto('/calendar')
  await openOctober(page)

  // Britain leaves BST on 2026-10-25 and Toronto leaves EDT on 2026-11-01, so for that one week
  // the same 09:00 in Toronto is an hour earlier here. This is the whole reason the zone belongs
  // to the meeting and not to the account.
  await expect(square(page, '2026-10-20')).toContainText('14:00')
  await expect(square(page, '2026-10-27')).toContainText('13:00')
  // And it says what was actually agreed, not only what it is here.
  await expect(square(page, '2026-10-20')).toContainText('EDT')
})

test('a square makes nothing; a meeting is made from the chosen day', async ({ page }) => {
  // The calendar owns no kind of thing, so a square only chooses its day; the chosen day offers a
  // meeting, made by the meetings module.
  await inLondon(page)
  await page.goto('/calendar')
  // The runner's day, which is the account's: the browser registers its user with its own zone. A
  // UTC day would, for the hours when the two differ, name a square that is not on the grid.
  const today = dayOffset(0)

  await expect(square(page, today)).toHaveCount(1)
  await expect(square(page, today).getByRole('button')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /New meeting/ })).toHaveCount(0)
  await square(page, today).getByRole('button').click()
  await expect(page.getByRole('button', { name: 'New meeting' })).toBeVisible()
})

test('a repeating meeting asks which occurrences a move touches', async ({ page }) => {
  await inLondon(page)
  const m = await arrange(page, WEEKLY_IN_TORONTO)
  await openPane(page, m, '2026-10-27T09:00')
  await openOctober(page)
  await expect(pane(page)).toBeVisible()

  await pane(page).getByRole('button', { name: 'Edit', exact: true }).click()
  await fillStart(pane(page), '2026-10-27', '15:00')
  await pane(page).getByRole('button', { name: 'Save' }).click()
  // The repeat question is asked once for the whole form.
  await expect(page.getByRole('alertdialog', { name: 'This meeting repeats' })).toBeVisible()
  await page.getByRole('button', { name: 'Just this one' }).click()

  // Only that week moved. 15:00 in Toronto on the 27th is 19:00 in London, already on GMT by then.
  await expect(square(page, '2026-10-27')).toContainText('19:00')
  await expect(square(page, '2026-10-27')).not.toContainText('13:00')
  await expect(square(page, '2026-10-20')).toContainText('14:00')
})

test('a meeting late in its own zone opens from the next day here', async ({ page }) => {
  await inLondon(page)
  await arrange(page, {
    ...WEEKLY_IN_TORONTO,
    title: 'Late call',
    startsLocal: '2026-10-20T21:00',
    rrule: null,
  })
  await page.goto('/calendar')
  await openOctober(page)

  // 21:00 on the 20th in Toronto is 02:00 on the 21st in London; it opens in the inspector.
  await square(page, '2026-10-21').locator('[data-entry]').filter({ hasText: 'Late call' }).click()
  await expect(
    page
      .getByRole('complementary', { name: 'Inspector' })
      .getByRole('heading', { name: 'Late call' }),
  ).toBeVisible()
})

test('a one-off meeting moved from the calendar stays open at its new time', async ({ page }) => {
  await inLondon(page)
  const m = await arrange(page, { ...WEEKLY_IN_TORONTO, title: 'Once', rrule: null })
  await openPane(page, m, '2026-10-20T09:00')
  await openOctober(page)
  await pane(page).getByRole('button', { name: 'Edit', exact: true }).click()
  await fillStart(pane(page), '2026-10-20', '11:00')
  await pane(page).getByRole('button', { name: 'Save' }).click()
  await expect(pane(page).getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
  await expect(pane(page)).toContainText('Oct 20, 11:00')
})

test('cancelling one week leaves the series alone', async ({ page }) => {
  await inLondon(page)
  const m = await arrange(page, WEEKLY_IN_TORONTO)
  await openPane(page, m, '2026-10-27T09:00')
  await openOctober(page)
  await pane(page).getByRole('button', { name: 'Cancel meeting' }).click()
  await page.getByRole('button', { name: 'Just this one' }).click()

  await expect(square(page, '2026-10-27')).not.toContainText('周会')
  await expect(square(page, '2026-10-20')).toContainText('周会')
})

test('the people in the room come out of the people module', async ({ page }) => {
  await inLondon(page)
  await apiPost(page, '/people', { name: '陈颖' })
  const m = await arrange(page, { ...WEEKLY_IN_TORONTO, rrule: null })
  await openPane(page, m, '2026-10-20T09:00')
  await openOctober(page)
  await pane(page).getByRole('button', { name: 'Edit', exact: true }).click()
  await pane(page).getByRole('button', { name: 'Add Attendees' }).click()
  await page.getByRole('menuitem', { name: '陈颖' }).click()
  await pane(page).getByRole('button', { name: 'Save' }).click()
  await expect(pane(page).locator('[data-attendees]')).toContainText('陈颖')
})

/**
 * Steps the grid to October 2026, reading the month off the page each time.
 *
 * The direction is decided from what is shown, not from today: a fixed direction computed once
 * walks away from the target the moment the grid already starts on it.
 */
async function openOctober(page: Page) {
  const heading = page.getByRole('heading', { level: 1 })
  const want = 2026 * 12 + 9
  const monthOn = async () => {
    const shown = (await heading.textContent()) ?? ''
    const [, name, year] = /^([A-Z][a-z]+) (\d{4})$/.exec(shown) ?? []
    if (!year || !name) throw new Error(`no month on the page: ${shown}`)
    return Number(year) * 12 + MONTHS.indexOf(name.slice(0, 3) as (typeof MONTHS)[number])
  }
  // The budget is the distance, not a constant: the target month is fixed while the grid opens on
  // today. One step per month between them, plus one to read the arrival.
  const budget = Math.abs((await monthOn()) - want) + 1
  for (let i = 0; i <= budget; i++) {
    const at = await monthOn()
    if (at === want) {
      await expect(page.locator('[data-day="2026-10-20"]')).toBeVisible()
      return
    }
    await page.getByRole('button', { name: at > want ? 'Previous month' : 'Next month' }).click()
    await expect.poll(monthOn).not.toBe(at)
  }
  throw new Error('could not reach October 2026')
}

/**
 * A label read at `new Date()` would be an hour out for half of every year. Two meetings six months
 * apart in one zone that changes its clocks: whenever this runs, one of them disagrees with today,
 * so a label read at "now" cannot pass both.
 */
test('a meeting says the zone abbreviation of its own date, not of today', async ({ page }) => {
  await inLondon(page)
  const winter = await arrange(page, {
    title: '冬天那场',
    startsLocal: '2026-01-20T09:00',
    timeZone: 'America/Toronto',
    durationMinutes: 60,
  })
  const summer = await arrange(page, {
    title: '夏天那场',
    startsLocal: '2026-07-20T09:00',
    timeZone: 'America/Toronto',
    durationMinutes: 60,
  })

  const open = (m: { meetingId: string; recurrenceId: string }) =>
    page.goto(`/calendar?${new URLSearchParams({ meeting: m.meetingId, at: m.recurrenceId })}`)
  await open(winter)
  await expect(pane(page)).toContainText('Toronto (EST)')
  await expect(pane(page)).not.toContainText('EDT')

  await open(summer)
  await expect(pane(page)).toContainText('Toronto (EDT)')
  await expect(pane(page)).not.toContainText('EST')
})

test('a one-off meeting moved from the calendar keeps its pane rather than reopening it', async ({
  page,
}) => {
  await inLondon(page)
  const m = await arrange(page, { ...WEEKLY_IN_TORONTO, title: 'Once', rrule: null })
  await openPane(page, m, '2026-10-20T09:00')
  await openOctober(page)
  await pane(page).getByRole('button', { name: 'Edit', exact: true }).click()
  // A mark on the pane's own element: a pane closed and opened again is a new one, without it.
  await pane(page).evaluate((el) => el.setAttribute('data-test-mark', ''))
  await fillStart(pane(page), '2026-10-20', '11:00')
  await pane(page).getByRole('button', { name: 'Save' }).click()
  await expect(pane(page)).toContainText('Oct 20, 11:00')
  await expect(pane(page)).toHaveAttribute('data-test-mark', '')
})

test('a meeting clicked on the grid opens that occurrence in the inspector, and a reload keeps it', async ({
  page,
}) => {
  await inLondon(page)
  await arrange(page, WEEKLY_IN_TORONTO)
  await page.goto('/calendar')
  await openOctober(page)
  await square(page, '2026-10-27').locator('[data-entry]').filter({ hasText: '周会' }).click()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  // The 27th, not the series' next; the address names it.
  await expect(inspector).toContainText('Tue, Oct 27')
  await expect(page).toHaveURL(/inspect=meeting%3A[^&]+%402026-10-27T09%3A00/)
  await page.reload()
  await expect(inspector).toContainText('Tue, Oct 27')
})

test('each meeting of a series keeps its own draft', async ({ page }) => {
  await inLondon(page)
  const m = await arrange(page, { ...WEEKLY_IN_TORONTO, title: 'Sync' })
  await openPane(page, m, '2026-10-20T09:00')
  const title = pane(page).getByRole('textbox', { name: 'Title' })
  await pane(page).getByRole('button', { name: 'Edit', exact: true }).click()
  await title.fill('Sync, moved')
  await page.keyboard.press('Escape')
  await expect(pane(page)).toHaveCount(0)
  // To another of the series with the page still up, as a click on the grid goes.
  const to = async (at: string) => {
    await page.evaluate(
      (url) => {
        history.pushState({}, '', url)
        dispatchEvent(new PopStateEvent('popstate'))
      },
      `/calendar?${new URLSearchParams({ meeting: m.meetingId, at })}`,
    )
    await pane(page).getByRole('button', { name: 'Edit', exact: true }).click()
  }
  await to('2026-11-03T09:00')
  await expect(title).toHaveValue('Sync')
  await page.keyboard.press('Escape')
  await expect(pane(page)).toHaveCount(0)
  await to('2026-10-20T09:00')
  await expect(title).toHaveValue('Sync, moved')
})
