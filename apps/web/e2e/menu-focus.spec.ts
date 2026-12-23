import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser } from './helpers'

/** The page is busy: what is left for a moment after comes late. */
const busy = (page: Page) =>
  page.evaluate(() => {
    const later = window.setTimeout.bind(window)
    window.setTimeout = ((run: () => void, ms = 0, ...rest: []) =>
      later(run, ms + 500, ...rest)) as typeof window.setTimeout
  })

/** Closed and opened again at once, `button`'s menu keeps the focus; closed for good, it gives it back. */
async function keeps(page: Page, button: Locator) {
  const inMenu = page.locator('[role="menu"] :focus')
  await button.press('Enter')
  await expect(inMenu).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await button.press('Enter')
  await expect(inMenu).toHaveCount(1)
  // Past the first closing's moment: this one is set after it.
  await page.evaluate(() => new Promise((r) => setTimeout(r, 200)))
  await expect(inMenu).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(button).toBeFocused()
}

test('a menu closed and opened again at once keeps the focus', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/people', { name: 'Lena Fischer', city: 'London' })
  await page.goto(`/people/${id}`)
  const more = page.getByRole('main').getByRole('button', { name: 'More', exact: true })
  await expect(more).toBeVisible()
  await busy(page)
  await keeps(page, more)
  await keeps(page, page.getByRole('button', { name: /^How often/ }))
})

test('closed by a press in a field, a menu leaves the focus there, and gives it back the next time', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const project = await makeProject(page, 'Atlas')
  await makeTask(page, project, 'Write the report')
  await page.goto(`/projects/${project}`)
  const status = page.getByRole('button', { name: /^Status of “Write the report”/ })
  await status.click()
  await expect(page.getByRole('menu')).toBeVisible()
  await page.getByRole('button', { name: 'Search' }).first().focus()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Search' }).first()).toBeFocused()
  await status.press('Enter')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(status).toBeFocused()
})

test('on a phone, a sheet that closes gives the focus back to the button that opened it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/people', { name: 'Lena Fischer', city: 'London' })
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    occurredAt: '2025-01-10T09:00:00Z',
    parties: [{ type: 'person', id, role: 'to' }],
  })
  const sheet = page.locator('[data-bottom-sheet]')
  for (const [at, name] of [
    [`/people/${id}`, /How often|Keep in touch/],
    ['/today', /^Capture/],
    ['/communication', /^Filter/],
  ] as const) {
    await page.goto(at)
    const button = page.getByRole('button', { name }).first()
    await button.press('Enter')
    await expect(sheet).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await expect(button).toBeFocused()
  }
})
