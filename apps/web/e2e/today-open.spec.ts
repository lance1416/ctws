import { expect, test } from '@playwright/test'
import { apiPost, registerFreshUser, WEB } from './helpers'

test.use({ timezoneId: 'UTC' })

test('a meeting and a deadline on Today’s time strip open', async ({ page }) => {
  await registerFreshUser(page)
  // Only to put the two on today; nothing expected comes from it.
  const day = new Date().toISOString().slice(0, 10)
  await apiPost(page, '/meetings', {
    title: 'Interview',
    startsLocal: `${day}T09:00`,
    timeZone: 'UTC',
    durationMinutes: 30,
  })
  const list = await page.request.get('/api/v1/projects', { headers: WEB })
  const { projects } = (await list.json()) as { projects: { id: string; isInbox: boolean }[] }
  await apiPost(page, '/tasks', {
    projectId: projects.find((p) => p.isInbox)!.id,
    title: 'Send the portfolio',
    scheduledOn: day,
    dueAt: `${day}T17:00:00.000Z`,
  })
  await page.goto('/today')
  const strip = page.getByRole('region', { name: 'Timeline of the day' })

  const due = strip.getByRole('link', { name: /Send the portfolio/ })
  await due.click()
  await expect(page).toHaveURL(/\?task=/)
  await expect(page.getByRole('dialog').or(page.locator('[data-task-pane]')).first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(/task=/)

  await strip.getByRole('link', { name: /Interview/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/meeting/)
})

test('a title in Ready to start opens its task; Plan keeps its own action', async ({ page }) => {
  await registerFreshUser(page)
  const project = await apiPost(page, '/projects', { name: 'Garden' })
  await apiPost(page, '/tasks', { projectId: project.id, title: 'Water the plants' })
  await page.goto('/today')
  const row = page.locator('[data-ready-row]')

  const open = page
    .getByLabel('Inspector')
    .getByRole('heading', { name: 'Water the plants', exact: true })
  await row.getByRole('link', { name: /^Water the plants/ }).focus()
  await page.keyboard.press('Enter')
  await expect(open).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(open).toHaveCount(0)
  await row.getByText('Water the plants').click()
  await expect(open).toBeVisible()
  // It is on none of the lists of the page, whose own pane would close on it once they are read.
  await page.reload()
  await expect(row).toHaveCount(1)
  await expect(open).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(open).toHaveCount(0)

  await row.getByRole('button', { name: /^Plan/ }).click()
  await expect(row).toHaveCount(0)
  await expect(page).not.toHaveURL(/inspect=/)
})
