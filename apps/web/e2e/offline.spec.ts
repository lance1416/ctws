import { expect, test } from '@playwright/test'
import { makeProject, makeTask, registerFreshUser } from './helpers'
import { dayOffset } from './days'

/** With no connection: what the page says of it, and that it goes on by itself once it is back. */

const PHONE = { width: 390, height: 844 }

for (const [where, viewport] of [
  ['a desk', { width: 1440, height: 900 }],
  ['a phone', PHONE],
] as const)
  test(`a page not opened before says it is offline, and opens once back, on ${where}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await registerFreshUser(page, '/today')
    await page.context().setOffline(true)
    await page.getByRole('link', { name: 'People', exact: true }).first().click()
    const said = page.getByRole('main').getByRole('alert')
    await expect(said).toContainText('You are offline')
    await expect(said.getByRole('button', { name: 'Reload' })).toHaveCount(0)
    await page.context().setOffline(false)
    await expect(page.getByRole('heading', { name: 'People', level: 1 })).toBeVisible()
    await expect(page).toHaveURL(/\/people$/)
    await expect(said).toHaveCount(0)
  })

test('a page left for another while offline opens as it is asked for again', async ({ page }) => {
  await registerFreshUser(page, '/today')
  const people = page.getByRole('link', { name: 'People', exact: true }).first()
  const said = page.getByRole('main').getByRole('alert')
  await page.context().setOffline(true)
  await people.click()
  await expect(said).toContainText('You are offline')
  await said.getByRole('button', { name: 'Go back' }).click()
  await expect(page).toHaveURL(/\/today$/)
  await page.context().setOffline(false)
  await people.click()
  await expect(page.getByRole('heading', { name: 'People', level: 1 })).toBeVisible()
  await expect(said).toHaveCount(0)
})

test('on a phone each page says it is offline, and a refused change says why whole', async ({
  page,
}) => {
  await page.setViewportSize(PHONE)
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Garden')
  await makeTask(page, pid, 'Water the plants', { scheduledOn: dayOffset(0) })
  await page.goto('/projects/new')
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toBeVisible()
  await page.goto('/today')
  const line = page.locator('[data-offline-line]')
  const task = page.getByRole('listitem').filter({ hasText: 'Water the plants' })
  await expect(task).toBeVisible()
  await expect(line).toHaveCount(0)
  await page.context().setOffline(true)
  await expect(line).toBeInViewport({ ratio: 1 })
  await expect(line).toContainText('Offline. Showing what was loaded at')
  await task
    .getByRole('button', { name: /^Status|done/i })
    .first()
    .click()
  const foot = page.locator('[data-toast]')
  const words = foot.getByText('Offline. Nothing can be saved until the connection is back.')
  await expect(words).toBeVisible()
  expect(
    await words.evaluate((el) => [
      el.scrollWidth <= el.clientWidth,
      el.scrollHeight <= el.clientHeight,
    ]),
  ).toEqual([true, true])
  await page.context().setOffline(false)
  await expect(line).toHaveCount(0)
})

test('on a phone a form says it is offline in its bar, which lies over the page’s line', async ({
  page,
}) => {
  await page.setViewportSize(PHONE)
  await registerFreshUser(page, '/projects/new')
  const bar = page.locator('[data-phone-form-bar]')
  await expect(bar).toBeVisible()
  await expect(bar.getByText('Offline')).toHaveCount(0)
  await page.context().setOffline(true)
  await expect(bar.getByText('Offline')).toBeInViewport({ ratio: 1 })
  await page.context().setOffline(false)
  await expect(bar.getByText('Offline')).toHaveCount(0)
})
