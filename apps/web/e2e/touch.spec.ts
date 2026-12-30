import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, editCircles, gate, registerFreshUser, WEB } from './helpers'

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

test('a Later that cannot be saved brings the row back, with Try again', async ({ page }) => {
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
  await expect(foot(page)).toContainText('Couldn’t save')
  await page.unroute(LATER)
  await foot(page).getByRole('button', { name: 'Try again' }).click()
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

test('of two quick choices the last is kept, for a person and for a circle', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/people', { name: 'Tom Okafor' })
  await page.request.put('/api/v1/people/circles', {
    headers: WEB,
    data: { circles: [{ name: 'Family' }] },
  })
  // The first save of each reaches the server only once the second choice is made.
  const chosen = { person: gate(), circle: gate() }
  const sent = { person: 0, circle: 0 }
  await page.route(/\/api\/v1\/people\/(circles\/)?[0-9a-f-]+$/, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    const of = route.request().url().includes('/circles/') ? 'circle' : 'person'
    if (++sent[of] === 1) await chosen[of].wait
    await route.continue()
  })
  const twice = async (box: Locator, of: 'person' | 'circle') => {
    for (const every of ['Every 3 months', 'Every year']) {
      await box.click()
      await page.getByRole('menuitemradio', { name: every }).click()
      await expect(box).toContainText(every)
    }
    // A save that does not wait for the first is with the server by now.
    await page.evaluate(() => fetch('/api/v1/people'))
    chosen[of].open()
    await expect.poll(() => sent[of]).toBe(2)
    await expect(box).toContainText('Every year')
    await page.waitForLoadState('networkidle')
    await page.reload()
  }
  await page.goto(`/people/${id}`)
  const own = page.getByRole('group', { name: 'Keep in touch' }).getByRole('button')
  await twice(own, 'person')
  await expect(own).toContainText('Every year')

  await page.goto('/people')
  await editCircles(page)
  const family = page.getByRole('button', { name: /^Keep in touch with Family/ })
  await twice(family, 'circle')
  await editCircles(page)
  await expect(family).toHaveText('Every year')
})

test('a rhythm that cannot be saved goes back, with Try again; offline it is kept to send again', async ({
  page,
  context,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/people', { name: 'Tom Okafor' })
  await page.goto(`/people/${id}`)
  const keep = page.getByRole('group', { name: 'Keep in touch' })
  const PERSON = new RegExp(`/people/${id}$`)
  await page.route(PERSON, (r) =>
    r.request().method() === 'PATCH' ? r.fulfill({ status: 500, json: {} }) : r.fallback(),
  )
  await keep.getByRole('button', { name: 'Keep in touch: Off' }).click()
  await page.getByRole('menuitemradio', { name: 'Every month' }).click()
  await expect(keep).toContainText('Not saved: Every month')
  await expect(keep.getByRole('button', { name: 'Keep in touch: Off' })).toBeVisible()
  await page.unroute(PERSON)
  await keep.getByRole('button', { name: /^Try again/ }).click()
  await expect(keep.getByRole('button', { name: /^Keep in touch: Every month/ })).toBeVisible()
  await expect(keep).toContainText('Next')

  await context.setOffline(true)
  await keep.getByRole('button', { name: /^Keep in touch/ }).click()
  await page.getByRole('menuitemradio', { name: 'Every year' }).click()
  await expect(keep).toContainText('Not saved, you’re offline: Every year')
  await context.setOffline(false)
})

test('a long name is one line, whole in its title; on its own page it is whole', async ({
  page,
}) => {
  const LONG = 'Professor Aleksandra Konstantinopoulou-Whitfield de Vasconcelos e Albuquerque'
  const CLUB = 'Climbing and bouldering on Thursdays with everyone'
  await registerFreshUser(page)
  await page.request.put('/api/v1/people/circles', {
    headers: WEB,
    data: { circles: [{ name: CLUB }] },
  })
  const { id } = await apiPost(page, '/people', { name: LONG, touchEvery: '1w' })
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    occurredAt: '2025-01-10T09:00:00Z',
    parties: [{ type: 'person', id, role: 'to' }],
  })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/people')
    await page.getByRole('main').getByRole('button', { name: 'Circle', exact: true }).click()
    const choices = page.getByRole('listbox', { name: 'Choices' })
    const club = choices.getByTitle(CLUB)
    await expect(club).toBeVisible()
    const [list, at] = [(await choices.boundingBox())!, (await club.boundingBox())!]
    expect(at.x + at.width).toBeLessThanOrEqual(list.x + list.width - 12)
    expect(at.height).toBeLessThan(24)
    await page.goto(`/people/${id}`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(LONG)
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/people')
  for (const place of [
    page.getByRole('navigation', { name: 'People' }),
    page.getByRole('main').getByRole('region', { name: 'People' }),
  ])
    await expect(place.getByTitle(LONG)).toBeVisible()
  await page.goto('/today')
  await expect(row(page).getByTitle(LONG)).toBeVisible()
})

for (const width of [1440, 390])
  test(`one person in To takes no second line, ${width} wide`, async ({ page }) => {
    await registerFreshUser(page)
    await apiPost(page, '/people', { name: 'Tom Okafor' })
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/communication')
    await page
      .getByRole('main')
      .getByRole('button', { name: /^Log a message/ })
      .first()
      .click()
    const to = page.getByRole('combobox', { name: 'To' })
    const empty = (await to.locator('..').boundingBox())!.height
    await to.pressSequentially('Tom')
    await page.getByRole('option', { name: /Tom Okafor/ }).click()
    await expect(page.getByRole('button', { name: 'Remove Tom Okafor' })).toBeVisible()
    expect((await to.locator('..').boundingBox())!.height).toBe(empty)
    // Room to type a second one in.
    await to.pressSequentially('someone@example.com')
    expect((await to.boundingBox())!.width).toBeGreaterThanOrEqual(96)
  })
