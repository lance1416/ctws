import { expect, test, type Page } from '@playwright/test'
import { apiPost, registerFreshUser } from './helpers'

/** Get in touch when things go wrong: it cannot be read, a Later cannot be saved, no connection. */

const block = (page: Page) => page.getByRole('region', { name: 'Get in touch', exact: true })
const row = (page: Page) => block(page).locator('[data-get-in-touch]')
const foot = (page: Page) => page.locator('[data-toast]')
const DUE = /\/people\?view=get-in-touch/

/** Someone long due: a year and more ago, every week. */
async function tomIsDue(page: Page) {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/people', { name: 'Tom Okafor', touchEvery: '1w' })
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    occurredAt: '2025-01-10T09:00:00Z',
    parties: [{ type: 'person', id, role: 'to' }],
  })
}

test('the block that cannot be read says so and is read again', async ({ page }) => {
  await tomIsDue(page)
  await page.route(DUE, (r) => r.fulfill({ status: 500, json: {} }))
  await page.reload()
  await expect(block(page).getByRole('alert')).toHaveText(
    'Couldn’t load the people to get in touch with.',
  )
  await page.unroute(DUE)
  await block(page).getByRole('button', { name: 'Try again' }).click()
  await expect(row(page)).toContainText('Tom Okafor')
})

test('a Later that cannot be saved brings the row back, with Retry', async ({ page }) => {
  await tomIsDue(page)
  await page.reload()
  const LATER = /\/touch-later$/
  let letGo = () => {}
  const held = new Promise<void>((resolve) => (letGo = resolve))
  await page.route(LATER, async (r) => {
    await held
    await r.fulfill({ status: 500, json: {} })
  })
  await row(page)
    .getByRole('button', { name: /^Later/ })
    .click()
  await page.getByRole('dialog').getByRole('button', { name: 'Next week' }).click()
  // Off at once, before the answer.
  await expect(row(page)).toHaveCount(0)
  letGo()
  await expect(row(page)).toContainText('Tom Okafor')
  await expect(foot(page)).toContainText('Couldn’t save. Try again')
  await page.unroute(LATER)
  await foot(page).getByRole('button', { name: 'Retry' }).click()
  await expect(row(page)).toHaveCount(0)
  await expect(foot(page)).toContainText('Moved to')
})

test('offline Later is greyed and says why; the form opens, its own button greyed', async ({
  page,
  context,
}) => {
  await tomIsDue(page)
  await page.reload()
  const why = 'Offline. Nothing can be saved until the connection is back.'
  // The form's code is in before the connection goes.
  await row(page).getByRole('button', { name: 'Log a message' }).click()
  const form = page.getByRole('dialog', { name: 'Log a message' })
  await expect(form).toBeVisible()
  const logged: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/communication')) logged.push(r.url())
  })
  await context.setOffline(true)
  const log = form.getByRole('button', { name: /^Log message/ })
  await expect(log).toHaveAttribute('aria-disabled', 'true')
  await expect(log).toHaveAttribute('title', why)
  // Nor by its key: nothing waits to be sent once the connection is back.
  await form.getByLabel('Subject').press('Control+Enter')
  await form.getByRole('button', { name: 'Close' }).click()

  const later = row(page).getByRole('button', { name: /^Later/ })
  await expect(later).toHaveAttribute('title', why)
  await later.click({ force: true })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(row(page)).toContainText('Tom Okafor')
  await context.setOffline(false)
  await expect(later).not.toHaveAttribute('aria-disabled')
  // A write made after the connection is back is sent after any that waited for it.
  await later.click()
  await page.getByRole('button', { name: 'Next week' }).click()
  await expect(row(page)).toHaveCount(0)
  expect(logged).toEqual([])
})

test('a rhythm that cannot be saved goes back, with Retry; offline its list is greyed', async ({
  page,
  context,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/people', { name: 'Tom Okafor' })
  await page.goto(`/people/${id}`)
  const keep = page.getByRole('region', { name: 'Keep in touch' })
  const PERSON = new RegExp(`/people/${id}$`)
  await page.route(PERSON, (r) =>
    r.request().method() === 'PATCH' ? r.fulfill({ status: 500, json: {} }) : r.fallback(),
  )
  await keep.getByRole('button', { name: 'How often: Off' }).click()
  await page.getByRole('menuitemradio', { name: 'Every month' }).click()
  await expect(foot(page)).toContainText('Couldn’t save. Try again')
  await expect(keep.getByRole('button', { name: 'How often: Off' })).toBeVisible()
  await page.unroute(PERSON)
  await foot(page).getByRole('button', { name: 'Retry' }).click()
  const pick = keep.getByRole('button', { name: 'How often: Every month' })
  await expect(pick).toBeVisible()
  await expect(keep).toContainText('Next')

  await context.setOffline(true)
  await expect(pick).toHaveAttribute(
    'title',
    'Offline. Nothing can be saved until the connection is back.',
  )
  await pick.click({ force: true })
  await pick.press('Enter')
  await expect(page.getByRole('menu')).toHaveCount(0)
})
