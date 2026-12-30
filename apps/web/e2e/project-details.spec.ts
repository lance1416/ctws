import { expect, test, type Page } from '@playwright/test'
import { fullDay, weekdayOf } from '../src/platform/time/dates'
import { addDaysYmd } from './days'
import { accountZone, dayInZone, makeProject, registerFreshUser, WEB } from './helpers'

/** What a project is for and the day it should end by, changed where they are read. */

const saved = async (page: Page, id: string) => {
  const res = await page.request.get(`/api/v1/projects/${id}`, { headers: WEB })
  const { purpose, endDate } = (await res.json()) as {
    purpose: string | null
    endDate: string | null
  }
  return { purpose, endDate }
}

test('a purpose is added, changed and taken away under the name', async ({ page }) => {
  await registerFreshUser(page)
  const id = await makeProject(page, 'Job hunt')
  await page.goto(`/projects/${id}`)
  const box = page.getByRole('textbox', { name: 'Purpose' })
  await page.getByRole('button', { name: 'Add a purpose' }).click()
  await expect(box).toBeFocused()
  await box.fill('A job near home')
  await box.press('Enter')
  const purpose = page.getByRole('button', { name: 'Purpose: A job near home' })
  await expect(purpose).toBeFocused()
  await expect.poll(() => saved(page, id)).toMatchObject({ purpose: 'A job near home' })

  // Esc saves, as Enter and leaving the box do.
  await purpose.click()
  await box.fill('Something else')
  await box.press('Escape')
  const other = page.getByRole('button', { name: 'Purpose: Something else' })
  await expect(other).toBeFocused()
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
  await expect(purpose).toBeVisible()
  await purpose.click()
  await box.fill('')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Add a purpose' })).toBeVisible()
  await expect.poll(() => saved(page, id)).toMatchObject({ purpose: null })
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
  await expect(purpose).toBeVisible()
})

test('a long purpose is three lines, and Show all is the whole of it', async ({ page }) => {
  await registerFreshUser(page)
  const id = await makeProject(page, 'Job hunt')
  const purpose = 'A senior job at a company that is good to its people. '.repeat(9).trim()
  await page.request.patch(`/api/v1/projects/${id}`, { headers: WEB, data: { purpose } })
  await page.goto(`/projects/${id}`)
  const text = page.locator('[data-project-purpose] button').first()
  const cut = (await text.boundingBox())!.height
  await page.getByRole('button', { name: 'Show all' }).click()
  expect((await text.boundingBox())!.height).toBeGreaterThan(cut)
  await page.getByRole('button', { name: 'Show less' }).click()
  await expect(page.getByRole('button', { name: 'Show all' })).toBeVisible()
})

test('an end date says how long is left, and is late once it has gone', async ({ page }) => {
  await registerFreshUser(page)
  const id = await makeProject(page, 'Job hunt')
  await page.goto(`/projects/${id}`)
  const today = dayInZone(await accountZone(page))
  await page.getByRole('button', { name: 'End date: Add an end date' }).click()
  await page.getByRole('button', { name: 'End date tomorrow' }).click()
  const end = page.locator('[data-project-end]')
  const tomorrow = addDaysYmd(today, 1)
  await expect(end).toContainText(`Ends ${weekdayOf(tomorrow, true)}, `)
  await expect(end).toContainText('1 day left')
  await expect.poll(() => saved(page, id)).toMatchObject({ endDate: tomorrow })

  await end.getByRole('button').first().click()
  const typed = page.getByRole('textbox', { name: 'End date, typed' })
  await typed.fill(fullDay(addDaysYmd(today, -1)))
  await typed.press('Enter')
  await expect(end).toContainText('Was to end ')
  await end.getByRole('button').first().click()
  await page.getByRole('button', { name: 'Clear end date' }).click()
  await expect(page.getByRole('button', { name: 'End date: Add an end date' })).toBeVisible()
})

test('what is not saved goes back, and stays to be sent again', async ({ page }) => {
  await registerFreshUser(page)
  const id = await makeProject(page, 'Job hunt')
  await page.goto(`/projects/${id}`)
  await page.route(`**/api/v1/projects/${id}`, (r) =>
    r.request().method() === 'PATCH' ? r.abort() : r.continue(),
  )
  await page.getByRole('button', { name: 'Add a purpose' }).click()
  await page.getByRole('textbox', { name: 'Purpose' }).fill('A job near home')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert')).toContainText('Not saved: A job near home')
  await expect(page.getByRole('button', { name: 'Add a purpose' })).toBeVisible()
  await page.unroute(`**/api/v1/projects/${id}`)
  await page.getByRole('button', { name: 'Try again to save Purpose' }).click()
  await expect(page.getByRole('button', { name: 'Purpose: A job near home' })).toBeVisible()
})

test('on a phone both are added from one row; the inbox has neither', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page)
  const id = await makeProject(page, 'Job hunt')
  await page.goto(`/projects/${id}`)
  const add = page.getByRole('button', { name: /^Add a detail/ })
  await expect(add).toContainText('Purpose and End date')
  await add.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Purpose' }).click()
  await page.getByRole('textbox', { name: 'Purpose' }).fill('A job near home')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Purpose: A job near home' })).toBeVisible()
  await add.click()
  await page.getByRole('dialog').getByRole('button', { name: 'End date' }).click()
  await page.getByRole('button', { name: 'End date today', exact: true }).click()
  await expect(page.locator('[data-project-end]')).toContainText('Ends today')
  await expect(add).toHaveCount(0)

  const res = await page.request.get('/api/v1/projects', { headers: WEB })
  const { projects } = (await res.json()) as { projects: { id: string; isInbox: boolean }[] }
  await page.goto(`/projects/${projects.find((p) => p.isInbox)!.id}`)
  await expect(page.getByText('Tasks without a project.')).toBeVisible()
  await expect(add).toHaveCount(0)
})
