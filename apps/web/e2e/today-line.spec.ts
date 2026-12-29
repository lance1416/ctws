import { expect, test } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser } from './helpers'

/** The line over Today: how much is late, and the next meeting. */
for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const)
  test(`Today says at its top what is late and what is next, at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await registerFreshUser(page)
    const project = await makeProject(page, 'Flat')
    for (const title of ['one', 'two'])
      await makeTask(page, project, title, { dueAt: '2020-01-06T10:00:00Z' })
    // Only to have a meeting coming; nothing expected comes from the date.
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
    await apiPost(page, '/meetings', {
      title: 'Call the letting agency',
      startsLocal: `${tomorrow}T12:00`,
      timeZone: 'Europe/London',
      durationMinutes: 30,
      attendeeIds: [],
    })
    await page.goto('/today')
    const line = page.locator('[data-today-line]')
    await line.getByRole('button', { name: '2 late' }).click()
    await expect(page.getByRole('heading', { name: /^Overdue/ })).toBeFocused()
    await line.locator('[data-next-meeting]').click()
    await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText(
      'Call the letting agency',
    )
  })

test('with nothing late and no meeting, the line says so', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/today')
  const line = page.locator('[data-today-line]')
  await expect(line).toContainText('No late tasks')
  await expect(line).toContainText('No meetings in the next 7 days')
})
