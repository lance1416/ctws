import { expect, test, type Page } from '@playwright/test'
import { apiPost, logOut, makeProject, registerFreshUser, headMore } from './helpers'
import { dayOffset } from './days'

/**
 * A write the server refuses says so. The button comes back either way; without a word beside it,
 * the person cannot tell a refusal from a write that never went out.
 */

const SAID = 'The server said no to this one'

/** The next `method` to `url` is refused with a problem+json that names itself. */
async function refuse(page: Page, url: string, method: string) {
  await page.route(url, (r) =>
    r.request().method() === method
      ? r.fulfill({
          status: 409,
          contentType: 'application/problem+json',
          body: JSON.stringify({
            type: 'about:blank',
            title: 'Conflict',
            status: 409,
            detail: SAID,
          }),
        })
      : r.continue(),
  )
}

/** By a form's own line, or the one at the foot of the window. */
const said = (page: Page) =>
  page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: SAID })

test('a project delete the server refuses says so, and the page stays', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '删不掉')
  await page.goto(`/projects/${pid}`)
  await refuse(page, `**/api/v1/projects/${pid}`, 'DELETE')
  await headMore(page, /^Delete /)
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Delete/ })
    .click()
  await expect(said(page)).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}$`))
})

test('a project delete that fails on the server says what failed, and can be tried again', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving flat')
  await page.goto(`/projects/${pid}`)
  let isDown = true
  await page.route(`**/api/v1/projects/${pid}`, (r) =>
    isDown && r.request().method() === 'DELETE'
      ? r.fulfill({ status: 500, contentType: 'text/plain', body: 'no' })
      : r.continue(),
  )
  await headMore(page, /^Delete /)
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Delete/ })
    .click()
  await expect(page.getByText('Couldn’t delete Moving flat.')).toBeVisible()
  isDown = false
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page).toHaveURL(/\/projects$/)
})

test('a meeting cancel the server refuses says so, and the page stays', async ({ page }) => {
  await registerFreshUser(page)
  const m = await apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    title: 'Weekly',
    startsLocal: `${dayOffset(5)}T18:00`,
    timeZone: 'America/Toronto',
    durationMinutes: 60,
    rrule: 'FREQ=WEEKLY',
  })
  await page.goto(`/meetings/${m.meetingId}?${new URLSearchParams({ at: m.recurrenceId })}`)
  await refuse(page, `**/api/v1/meetings/${m.meetingId}/occurrences/**`, 'DELETE')
  await page.getByRole('main').getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Cancel this one…' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel this one' }).click()
  await expect(said(page)).toBeVisible()
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText('Weekly')
})

test('a meeting delete the server refuses says so, and its page stays', async ({ page }) => {
  await registerFreshUser(page)
  const m = await apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    title: 'Weekly',
    startsLocal: `${dayOffset(5)}T18:00`,
    timeZone: 'America/Toronto',
    durationMinutes: 60,
  })
  await page.goto(`/meetings/${m.meetingId}?${new URLSearchParams({ at: m.recurrenceId })}`)
  await refuse(page, `**/api/v1/meetings/${m.meetingId}?*`, 'DELETE')
  await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Delete Weekly…' }).click()
  // The question is its own small dialog.
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete Weekly' }).click()
  await expect(said(page)).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/meetings/${m.meetingId}\\?`))
})

test('a reading status change the server refuses says so', async ({ page }) => {
  await registerFreshUser(page)
  const item = await apiPost(page, '/reading', { kind: 'book', title: '设计心理学' })
  await page.goto(`/reading/${item.id}`)
  await refuse(page, `**/api/v1/reading/${item.id}`, 'PATCH')
  // The status is changed on the item's page, there and then.
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Status: / })
    .click()
  await page.getByRole('menuitemradio', { name: /^Reading/ }).click()
  await expect(said(page)).toBeVisible()
  await expect(
    page.getByRole('main').getByRole('button', { name: 'Status: To read' }),
  ).toBeVisible()
})

test('a person delete the server refuses says so, and the page stays', async ({ page }) => {
  await registerFreshUser(page, '/people')
  const person = await apiPost(page, '/people', { name: 'Ying Chen' })
  await page.goto(`/people/${person.id}/edit`)
  await refuse(page, `**/api/v1/people/${person.id}`, 'DELETE')
  await page.getByRole('button', { name: /^Delete / }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Delete/ })
    .click()
  await expect(said(page)).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/people/${person.id}/edit$`))
})

test('a reading delete the server refuses says so, and the edit page stays', async ({ page }) => {
  await registerFreshUser(page)
  const item = await apiPost(page, '/reading', { kind: 'book', title: 'The C book' })
  await page.goto(`/reading/${item.id}/edit`)
  await refuse(page, `**/api/v1/reading/${item.id}`, 'DELETE')
  await page.getByRole('button', { name: 'Delete The C book' }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Delete/ })
    .click()
  await expect(said(page)).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/reading/${item.id}/edit$`))
})

test('an unlink the server refuses says so, and the link stays', async ({ page }) => {
  await registerFreshUser(page)
  const person = await apiPost(page, '/people', { name: 'Ying Chen' })
  const book = await apiPost(page, '/reading', { kind: 'book', title: 'The C book' })
  await apiPost(page, '/relations', {
    from: { type: 'person', id: person.id },
    to: { type: 'reading', id: book.id },
    note: 'recommends',
  })
  await page.goto(`/people/${person.id}`)
  await refuse(page, '**/api/v1/connections/disconnect', 'POST')
  const list = page.getByRole('main').getByRole('region', { name: 'Connections' })
  await list.getByRole('button', { name: 'More for The C book' }).click()
  await page.getByRole('menuitem', { name: 'Disconnect' }).click()
  await expect(said(page)).toBeVisible()
  await expect(list).toContainText('The C book')
})

test('a project rename or recolour the server refuses says so', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  await page.goto(`/projects/${pid}`)
  await refuse(page, `**/api/v1/projects/${pid}`, 'PATCH')
  const name = page.getByRole('heading', { level: 1 })
  await name.getByRole('button').click()
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('改版二期')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert').filter({ hasText: 'Not saved: 改版二期' })).toBeVisible()
  await expect(name).toHaveText('改版')
  await page.getByRole('button', { name: /^Change the colour/ }).click()
  const form = page.getByRole('dialog', { name: 'Colour and initials' })
  await form.getByRole('radio', { name: 'Pink' }).check({ force: true })
  await form.getByRole('button', { name: 'Set' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Not saved: Pink' })).toBeVisible()
})

test('a sign-out the server refuses says so', async ({ page }) => {
  await registerFreshUser(page)
  await refuse(page, '**/api/v1/auth/logout', 'POST')
  await logOut(page)
  await expect(said(page)).toBeVisible()
})

test("a project the sidebar's + makes, refused, says so", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await registerFreshUser(page, '/projects')
  await refuse(page, '**/api/v1/projects', 'POST')
  const sidebar = page.getByRole('complementary', { name: 'Projects' })
  await sidebar.getByRole('link', { name: 'New project' }).click()
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Refused')
  await page.keyboard.press('Enter')
  await expect(said(page)).toBeVisible()
  // The form stays, with what was typed.
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Refused')
})
