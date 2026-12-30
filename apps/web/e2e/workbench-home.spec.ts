import { expect, test, type Page } from '@playwright/test'
import { apiPost, registerFreshUser } from './helpers'

/**
 * The workbench is where the app opens. What its widgets hold, and how they are arranged, is in
 * `workbench.pinned.spec.ts`: it depends on the day.
 */

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true })

test('signing in lands on the workbench, not inside a module', async ({ page }) => {
  await registerFreshUser(page, '/')
  await expect(page).toHaveURL(/\/$/)
  // The modules' widgets and the shell's own; what each holds is workbench.pinned's.
  for (const name of ['Now', 'Pinned links', 'Next meetings', 'Awaiting reply', 'Next seven days'])
    await expect(card(page, name)).toBeVisible()
})

test('each block holds whole rows, says how many there are, and gives them up with the height', async ({
  page,
}) => {
  await registerFreshUser(page)
  // Only to have meetings coming; nothing expected comes from the date.
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  for (let i = 0; i < 12; i++)
    await apiPost(page, '/meetings', {
      title: `Meeting ${i + 1}`,
      startsLocal: `${tomorrow}T${String(8 + i).padStart(2, '0')}:00`,
      timeZone: 'Europe/London',
      durationMinutes: 30,
      attendeeIds: [],
    })
  for (let i = 0; i < 9; i++)
    await apiPost(page, '/reading', { kind: 'book', title: `Book ${i + 1}` })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.getByText('Coming later')).toHaveCount(0)
  const meetings = card(page, 'Next meetings')
  const lines = meetings.getByRole('listitem')
  await expect(meetings.getByRole('link', { name: 'All 12' })).toBeVisible()
  await expect(card(page, 'Reading').getByRole('region', { name: 'To read' })).toBeVisible()
  /** No row of the block is cut by its foot. */
  const whole = () =>
    meetings.evaluate((block) => {
      const foot = block.getBoundingClientRect().bottom
      return [...block.querySelectorAll('li')].every(
        (li) => li.getBoundingClientRect().bottom <= foot,
      )
    })
  expect(await whole()).toBe(true)
  const few = await lines.count()

  await page.setViewportSize({ width: 1440, height: 1800 })
  await expect.poll(() => lines.count()).toBeGreaterThan(few)
  await expect.poll(whole).toBe(true)

  // What has grown gives its rows back: a block never holds its own height.
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(() => lines.count()).toBe(few)
  await meetings.getByRole('link', { name: 'All 12' }).click()
  await expect(page).toHaveURL(/\/meetings$/)
})

test('a meeting that repeats counts once, as on the page the count opens', async ({ page }) => {
  await registerFreshUser(page)
  // Only to have meetings coming; nothing expected comes from the date.
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  for (const [title, time, rrule] of [
    ['Standup', '09:00', 'FREQ=DAILY'],
    ['Review', '11:00', null],
    ['Interview', '14:00', null],
  ])
    await apiPost(page, '/meetings', {
      title,
      startsLocal: `${tomorrow}T${time}`,
      timeZone: 'Europe/London',
      durationMinutes: 30,
      attendeeIds: [],
      ...(rrule ? { rrule } : {}),
    })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await card(page, 'Next meetings').getByRole('link', { name: 'All 3' }).click()
  await expect(page).toHaveURL(/\/meetings$/)
  const coming = page.getByRole('main').getByRole('region', { name: 'Coming', exact: true })
  await expect(coming.locator('[data-meeting]')).toHaveCount(3)
})

test('more pinned links than there are digits are said in the head, and all open here', async ({
  page,
}) => {
  await registerFreshUser(page)
  // A project pins at most nine: two projects.
  for (const [n, name] of ['Atlas', 'Borealis'].entries()) {
    const id = (await apiPost(page, '/projects', { name })).id
    for (let rank = 1; rank <= 6; rank++) {
      const i = n * 6 + rank
      const made = await apiPost(page, '/resources', {
        owner: { type: 'project', id },
        url: `https://example.com/${i}`,
        name: `Link ${i}`,
      })
      const pinned = await page.request.patch(`/api/v1/resources/${made.id}`, {
        headers: { 'x-ctws-client': 'web' },
        data: { pinnedRank: rank },
      })
      expect(pinned.ok(), await pinned.text()).toBe(true)
    }
  }
  await page.goto('/')
  const block = card(page, 'Pinned links')
  await expect(block.getByRole('link', { name: /Link / })).toHaveCount(7)
  await expect(block.getByText('12', { exact: true })).toBeVisible()
  await block.getByRole('button', { name: 'All 12' }).click()
  await expect(block.getByRole('link', { name: /Link / })).toHaveCount(12)
  await expect(block.getByRole('heading', { name: 'Pinned links' })).toBeFocused()
  await block.getByRole('button', { name: 'Show fewer' }).click()
  await expect(block.getByRole('link', { name: /Link / })).toHaveCount(7)
})

test('a new account is shown where to start, and an empty block what to add', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/')
  const start = card(page, 'Start here')
  await expect(start.getByRole('listitem')).toHaveCount(3)
  await expect(
    card(page, 'Next meetings').getByRole('button', { name: 'New meeting' }),
  ).toBeVisible()
  await expect(card(page, 'Pinned links')).toContainText('No links pinned.')
  await start.getByRole('button', { name: /New person/ }).click()
  await expect(page.getByRole('heading', { name: 'New person', level: 1 })).toBeVisible()
  // One of each made: its row goes, and the block, once closed, stays gone.
  await apiPost(page, '/people', { givenName: 'Mira' })
  await page.goto('/')
  await expect(start.getByRole('listitem')).toHaveCount(2)
  await start.getByRole('button', { name: 'Close “Start here”' }).click()
  await page.reload()
  await expect(card(page, 'Now')).toBeVisible()
  await expect(start).toHaveCount(0)
})
