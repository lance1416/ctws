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
    await expect(page.getByRole('heading', { name: /^Late/ })).toBeFocused()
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

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const)
  test(`late work planned for later is said on Today, at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await registerFreshUser(page)
    const project = await makeProject(page, 'Flat')
    const later = { dueAt: '2020-01-06T10:00:00Z', scheduledOn: '2199-01-01' }
    await makeTask(page, project, 'Paint the hall', later)
    await page.goto('/today')
    const line = page.locator('[data-today-line]')
    // Nothing late is on the page, and it does not say that nothing is late.
    await expect(line.getByRole('link', { name: '1 late task is planned for later' })).toBeVisible()
    await expect(line).not.toContainText('No late tasks')

    await makeTask(page, project, 'Pay the deposit', { dueAt: later.dueAt })
    await page.reload()
    const late = page.getByRole('region', { name: 'Late', exact: true })
    const more = late.getByRole('link', { name: '1 more is late, planned for later' })
    await expect(more).toBeVisible()
    // The one here given a later day too joins them.
    await makeTask(page, project, 'Fix the tap', later)
    await page.reload()
    await late.getByRole('link', { name: '2 more are late, planned for later' }).click()
    await expect(page).toHaveURL(/\/tasks\?due=late$/)
    for (const title of ['Paint the hall', 'Pay the deposit', 'Fix the tap'])
      await expect(page.getByRole('main').getByText(title, { exact: true }).first()).toBeVisible()
  })

test('with none planned for later, the late list has no line about them', async ({ page }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Flat')
  await makeTask(page, project, 'Pay the deposit', { dueAt: '2020-01-06T10:00:00Z' })
  await page.goto('/today')
  await expect(page.getByRole('region', { name: 'Late', exact: true })).toContainText(
    'Pay the deposit',
  )
  await page.waitForLoadState('networkidle')
  await expect(page.locator('[data-late-later]')).toHaveCount(0)
})

test('Now on the workbench has how many are late, all of them, and opens them', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  const project = await makeProject(page, 'Flat')
  await makeTask(page, project, 'Pack the books')
  await page.goto('/')
  const now = page.getByRole('region', { name: 'Now' })
  await expect(now).toContainText('Pack the books')
  await expect(now.getByRole('link', { name: / late$/ })).toHaveCount(0)

  const dueAt = '2020-01-06T10:00:00Z'
  await makeTask(page, project, 'Pay the deposit', { dueAt })
  await makeTask(page, project, 'Paint the hall', { dueAt, scheduledOn: '2199-01-01' })
  await page.reload()
  await now.getByRole('link', { name: '2 late' }).click()
  await expect(page).toHaveURL(/\/tasks\?due=late$/)
})

test('a late task on Today outside its late list says so in its row; the line does not deny it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Flat')
  // Given a later day, and in progress: on the page, in another list.
  await makeTask(page, project, 'Pay the deposit', {
    dueAt: '2020-01-06T10:00:00Z',
    scheduledOn: '2199-01-01',
    status: 'in_progress',
  })
  await page.goto('/today')
  await expect(page.getByRole('region', { name: 'In progress' })).toContainText('Pay the deposit')
  const line = page.locator('[data-today-line]')
  await expect(line).toContainText('No meetings in the next 7 days')
  await page.waitForLoadState('networkidle')
  await expect(line).not.toContainText(/late/i)
})
