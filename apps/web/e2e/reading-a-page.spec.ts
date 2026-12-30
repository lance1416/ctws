import { addDays } from '@ctws/core/day'
import { expect, test, type Page } from '@playwright/test'
import { accountZone, apiPost, dayInZone, makeProject, registerFreshUser, WEB } from './helpers'

const main = (page: Page) => page.getByRole('main')
const connections = (page: Page) => main(page).getByRole('region', { name: 'Connections' })
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' })

/** Monzo, with Mira who works there, a daily meeting she goes to, and a project. */
async function monzo(page: Page) {
  await registerFreshUser(page, '/organisations')
  const { id } = await apiPost<{ id: string }>(page, '/organisations', { name: 'Monzo' })
  const mira = await apiPost<{ id: string }>(page, '/people', { givenName: 'Mira' })
  await page.request.put(`/api/v1/people/${mira.id}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: id }] },
  })
  const project = await makeProject(page, 'Job hunt')
  await apiPost(page, '/relations', {
    from: { type: 'project', id: project },
    to: { type: 'organisation', id },
  })
  const zone = await accountZone(page)
  await apiPost(page, '/meetings', {
    title: 'Standup',
    startsLocal: `${addDays(dayInZone(zone), -4)}T00:00`,
    timeZone: zone,
    durationMinutes: 1,
    rrule: 'FREQ=DAILY',
    attendeeIds: [mira.id],
  })
  return { id, project }
}

for (const width of [1440, 390])
  test(`at ${width} a series says how many came before, and leads to them`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const { id } = await monzo(page)
    await page.goto(`/organisations/${id}`)
    const meetings = connections(page).getByRole('group', { name: 'Meetings' })
    await meetings.getByRole('link', { name: /^\d earlier, Standup$/ }).click()
    await expect(page).toHaveURL(/\/meetings\/.*list=series#earlier$/)
  })

test('a project’s row says that it opens another page', async ({ page }) => {
  const { id } = await monzo(page)
  await page.goto(`/organisations/${id}`)
  const mark = connections(page).getByTitle('Opens the page of Job hunt')
  await expect(mark).toHaveCount(1)
  await mark.click()
  await expect(page).toHaveURL(/\/projects\//)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/organisations/${id}`)
  await expect(connections(page).getByRole('link', { name: 'Job hunt' })).toBeVisible()
  await expect(mark).toBeHidden()
})

test('a panel’s buttons are named under the keyboard, and "…" has the full page first', async ({
  page,
}) => {
  const { id } = await monzo(page)
  await page.goto(`/organisations?inspect=organisation:${id}`)
  const full = inspector(page).getByRole('button', { name: 'Open full page' })
  await expect(full).toBeVisible()
  const named = () => full.evaluate((el) => getComputedStyle(el, '::after').content)
  expect(await named()).toBe('none')
  await page.keyboard.press('Tab')
  await expect(full).toBeFocused()
  expect(await named()).toBe('"Open full page"')
  await inspector(page).getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.getByRole('menuitem').first()).toHaveText('Open full page')
})

test('on a phone the second thing opened has only its way back; Close is in "…"', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { id } = await monzo(page)
  await page.goto(`/organisations?inspect=organisation:${id}`)
  const sheet = inspector(page)
  const close = sheet.getByRole('button', { name: 'Close', exact: true })
  await expect(close).toBeVisible()
  await sheet
    .getByRole('region', { name: 'Connections' })
    .getByRole('button', { name: 'Mira', exact: true })
    .click()
  const back = sheet.getByRole('button', { name: 'Back to Monzo' })
  await expect(back).toHaveText('Monzo')
  await expect(close).toHaveCount(0)
  await back.click()
  await expect(close).toBeVisible()
})

test('a line with Undo stays ten seconds, and longer under the pointer', async ({ page }) => {
  const { id } = await monzo(page)
  await page.clock.install()
  await page.goto(`/organisations/${id}`)
  await connections(page).getByRole('button', { name: 'More for Job hunt' }).click()
  await page.getByRole('menuitem', { name: 'Disconnect' }).click()
  const undo = page.getByRole('button', { name: 'Undo' })
  await expect(undo).toBeVisible()
  await page.clock.runFor(9000)
  await expect(undo).toBeVisible()
  await undo.hover()
  await page.clock.runFor(15_000)
  await expect(undo).toBeVisible()
  await page.mouse.move(5, 5)
  await page.clock.runFor(10_500)
  await expect(undo).toHaveCount(0)
})

test('a tap on any part of an organisation’s card opens it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { id } = await monzo(page)
  await page.goto('/organisations')
  const card = main(page).getByRole('listitem').filter({ hasText: 'Monzo' })
  await expect(card).toContainText('1 works there')
  await expect(card.getByRole('link')).toHaveCount(1)
  // The card's one link lies over its words.
  const words = (await card.getByText('1 works there').boundingBox())!
  await page.mouse.click(words.x + words.width / 2, words.y + words.height / 2)
  await expect(page).toHaveURL(new RegExp(`/organisations/${id}`))
})
