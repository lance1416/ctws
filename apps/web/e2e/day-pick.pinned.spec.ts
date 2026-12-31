import { expect, test, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, serverTask, WEB } from './helpers'
import { month, press, whole } from './month'

/**
 * The month a button opens, where the answer turns on the month itself: how many weeks it draws,
 * and the days after today that are still in it. On the server pinned at October 22, 2026.
 */

const remind = async (page: Page, name: string) => {
  const { id } = await apiPost(page, '/people', { name })
  const res = await page.request.put(`/api/v1/reminders/person/${id}`, {
    headers: WEB,
    data: { onDay: '2026-10-22', why: null },
  })
  expect(res.ok()).toBe(true)
}
const later = (page: Page, name: string) =>
  page.getByRole('main').getByRole('button', { name: `Later: another day for ${name}` })

test('by the window’s lower edge it opens upwards; a press outside, the button and Esc close it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await registerFreshUser(page)
  for (const name of ['Ada', 'Ben', 'Cy', 'Dot', 'Eve']) await remind(page, name)
  await page.goto('/today')
  const last = later(page, 'Eve')
  await last.evaluate((el) => el.scrollIntoView({ block: 'end' }))
  await press(page, last)
  await whole(page)
  const at = (await last.boundingBox())!
  const box = (await month(page).boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(at.y)
  expect(Math.abs(box.x + box.width - at.x - at.width)).toBeLessThanOrEqual(1)

  // Its own button closes it.
  await press(page, last)
  await expect(month(page)).toHaveCount(0)
  await press(page, last)
  await expect(month(page).locator('[data-cell]:focus')).toHaveCount(1)
  // It listens for a press outside one task after it takes the focus.
  await page.evaluate(() => new Promise((r) => setTimeout(r)))
  await page.mouse.click(5, 350)
  await expect(month(page)).toHaveCount(0)

  // From the keys: it opens on a day, the arrows go along them, and Esc gives the focus back.
  await last.focus()
  await page.keyboard.press('Enter')
  await expect(month(page).locator('[data-cell]:focus')).toHaveCount(1)
  const first = await month(page).locator('[data-cell]:focus').getAttribute('data-cell')
  await page.keyboard.press('ArrowRight')
  await expect(month(page).locator('[data-cell]:focus')).not.toHaveAttribute('data-cell', first!)
  await page.keyboard.press('Escape')
  await expect(month(page)).toHaveCount(0)
  await expect(last).toBeFocused()
})

test('in a low window it opens beside its button: a double press plans nothing', async ({
  page,
}) => {
  // So low that with the row in the middle the month fits neither above it nor below.
  await page.setViewportSize({ width: 1440, height: 440 })
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  await makeTask(page, pid, 'Late 1', { dueAt: '2026-10-02T12:00:00Z' })
  // No line that offers the wrap-up, which in the evening is over the rows: lower down there is
  // room for the month above the button.
  await page.request.patch('/api/v1/auth/me', { headers: WEB, data: { wrapUpAt: null } })
  await page.goto('/today')
  const other = page.getByRole('button', { name: 'Plan “Late 1” for another day' })
  await other.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const at = (await other.boundingBox())!
  await press(page, other)
  await whole(page)
  const box = (await month(page).boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(at.x)
  await page.keyboard.press('Escape')
  await page.mouse.dblclick(at.x + at.width / 2, at.y + at.height / 2)
  await expect(page.locator('[data-toast]')).toHaveCount(0)
  expect((await serverTask(page, pid, 'Late 1')).scheduledOn).toBeNull()
})
