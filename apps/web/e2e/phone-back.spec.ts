import { expect, test, type Page } from '@playwright/test'
import { apiPost, registerFreshUser } from './helpers'

test.use({ viewport: { width: 390, height: 844 } })

/** The way back over a thing's page, by its words. */
const back = (page: Page, name: string) =>
  page.getByRole('main').getByRole('link', { name, exact: true }).first()
const lit = (page: Page) =>
  page.getByRole('navigation', { name: 'Main navigation' }).locator('[aria-current="page"]')
const heading = (page: Page, name: string) =>
  page.getByRole('main').getByRole('heading', { level: 1, name })

/** A meeting today with Priya, opened from the calendar, then Priya's page from her sheet over it. */
async function calendarMeetingPerson(page: Page) {
  await registerFreshUser(page, '/today')
  const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  await apiPost(page, '/meetings', {
    title: 'Recruiter call',
    startsLocal: `${(me.now as string).slice(0, 10)}T23:00`,
    timeZone: 'UTC',
    durationMinutes: 30,
    attendeeIds: [priya.id],
  })
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Calendar' })
    .click()
  await page.locator('[data-day-entry="occurrence"]').click()
  await expect(heading(page, 'Recruiter call')).toBeVisible()
  await page.getByRole('main').getByRole('link', { name: 'Priya Nair' }).first().click()
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  await sheet.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Open full page' }).click()
  await expect(page).toHaveURL(/\/people\//)
  await expect(heading(page, 'Priya Nair')).toBeVisible()
}

test('Back goes to each page it came by, by name, and the tab stays', async ({ page }) => {
  await calendarMeetingPerson(page)
  await expect(lit(page)).toHaveText('Calendar')
  await back(page, 'Recruiter call').click()
  await expect(heading(page, 'Recruiter call')).toBeVisible()
  await expect(lit(page)).toHaveText('Calendar')
  await back(page, 'Calendar').click()
  await expect(page).toHaveURL(/\/calendar/)
  // Back is back, not another visit: there is a way forward again.
  await page.goForward()
  await expect(back(page, 'Calendar')).toBeVisible()
})

test('a reload keeps where a page was opened from', async ({ page }) => {
  await calendarMeetingPerson(page)
  await page.reload()
  await expect(lit(page)).toHaveText('Calendar')
  await back(page, 'Recruiter call').click()
  await expect(heading(page, 'Recruiter call')).toBeVisible()
  await back(page, 'Calendar').click()
  await expect(page).toHaveURL(/\/calendar/)
})

test('opened from outside the app, a page goes back to its area', async ({ page, context }) => {
  await registerFreshUser(page, '/today')
  const priya = await apiPost(page, '/people', { givenName: 'Priya' })
  const monzo = await apiPost(page, '/organisations', { name: 'Monzo' })
  const other = await context.newPage()
  await other.goto(`/people/${priya.id as string}`)
  await expect(lit(other)).toHaveText('People')
  await expect(back(other, 'People')).toHaveAttribute('href', '/people')
  await other.goto(`/organisations/${monzo.id as string}`)
  await expect(lit(other)).toHaveText('More')
  await back(other, 'Organisations').click()
  await expect(other).toHaveURL(/\/organisations$/)
})
