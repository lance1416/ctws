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
