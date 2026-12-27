import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser } from './helpers'

/** The page as it is the January after: every day of this October is said with its year. */
async function inJanuary(page: Page) {
  await page.route('**/api/v1/auth/me', async (route) => {
    const answer = await route.fetch()
    const now = '2027-01-05T10:00:00.000Z'
    await route.fulfill({ response: answer, json: { ...(await answer.json()), now } })
  })
}

/** Each day is on one line, inside `cell` where it has a column of its own. */
async function onOneLine(day: Locator, cell?: Locator) {
  await expect(day).toBeVisible()
  // Its words, which may run out of a box that is no wider than its column.
  const box = await day.evaluate((el) => {
    const words = document.createRange()
    words.selectNodeContents(el)
    const { x, width, height } = words.getBoundingClientRect()
    return { x, width, height }
  })
  expect(box.height, 'one line').toBeLessThan(26)
  if (!cell) return
  const within = (await cell.boundingBox())!
  expect(box.x + box.width, 'inside its column').toBeLessThanOrEqual(within.x + within.width + 0.5)
}

test('a message’s day in another year keeps to one line, and what follows lines up', async ({
  page,
}) => {
  await registerFreshUser(page)
  await inJanuary(page)
  for (const [name, at] of [
    ['Morrow Legal', '2026-10-16T09:00:00.000Z'],
    ['Stripe', '2026-10-05T09:00:00.000Z'],
  ]) {
    const { id } = await apiPost(page, '/organisations', { name })
    await apiPost(page, '/communication', {
      direction: 'received',
      channel: 'email',
      parties: [{ type: 'organisation', id, role: 'from' }],
      subject: `From ${name!}`,
      occurredAt: at,
    })
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/communication')
    const rows = page.locator('[data-in-touch]')
    await onOneLine(rows.getByText('Oct 16, 2026'))
    await onOneLine(rows.getByText('Oct 5, 2026'))
    const [one, other] = await Promise.all(
      ['From Morrow Legal', 'From Stripe'].map((s) => rows.getByText(s).boundingBox()),
    )
    expect(one!.x).toBeCloseTo(other!.x, 0)
  }
})

test('the people overview’s days in another year keep to one line', async ({ page }) => {
  await registerFreshUser(page)
  await inJanuary(page)
  const { id } = await apiPost(page, '/people', {
    givenName: 'Priya',
    familyName: 'Nair',
    birthday: { calendar: 'solar', month: 11, day: 18 },
  })
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    parties: [{ type: 'person', id, role: 'to' }],
    subject: 'Hello',
    occurredAt: '2026-10-16T09:00:00.000Z',
  })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/people')
    await onOneLine(page.getByRole('main').getByText('Oct 16, 2026'))
    await onOneLine(page.getByRole('main').getByText('Wed, Nov 18, 2026'))
  }
})

test('a task’s days in another year stay inside their columns', async ({ page }) => {
  await registerFreshUser(page)
  await inJanuary(page)
  const pid = await makeProject(page, 'Find a lawyer')
  await makeTask(page, pid, 'Sign the agreement', {
    dueAt: '2026-10-28T12:00:00Z',
    scheduledOn: '2026-10-28',
  })
  // Every width the tree changes its columns at.
  for (const width of [1700, 1440, 1280, 1160, 1060]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`/projects/${pid}`)
    const row = page.locator('[data-task-tree] li')
    await onOneLine(row.locator('[data-row-due]'), row.locator('[data-row-due-cell]'))
    const planned = row.locator('[data-row-planned-cell]')
    if (await planned.isVisible()) await onOneLine(planned.locator('[data-row-planned]'), planned)
  }
})
