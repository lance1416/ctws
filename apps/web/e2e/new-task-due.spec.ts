import { expect, test } from '@playwright/test'
import { apiPost, registerFreshUser, WEB } from './helpers'

test.use({ timezoneId: 'Europe/London' })

for (const width of [1440, 390, 320])
  test(`New task takes any due day and a time, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await registerFreshUser(page, '/today')
    await page.locator('body').press('n')
    await page.keyboard.press('t')
    const dialog = page.getByRole('dialog', { name: 'New task' })
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Order the handles')
    const day = dialog.getByRole('textbox', { name: 'Due, day' })
    const time = dialog.getByLabel('Due, time')
    const create = dialog.getByRole('button', { name: 'Create' })
    await expect(time).toBeDisabled()
    // Planned, then Due, as Capture has them.
    const [planned, due] = [dialog.getByRole('textbox', { name: 'Planned' }), day]
    expect((await planned.boundingBox())!.y).toBeLessThan((await due.boundingBox())!.y)

    // A day that cannot be read sends nothing and takes the caret back.
    await day.fill('someday')
    await create.click()
    await expect(day).toHaveAttribute('aria-invalid', 'true')
    await expect(day).toBeFocused()

    await day.fill('Jan 15, 2031')
    await day.press('Enter')
    await expect(dialog.getByText('Wed, Jan 15, 2031', { exact: true })).toBeVisible()
    await expect(time).toHaveValue('')
    await time.fill('17:00')
    await expect(dialog.getByText('Wed, Jan 15, 2031 17:00')).toBeVisible()
    // Another named day keeps the time; Clear takes both.
    await dialog.getByRole('button', { name: 'Due tomorrow' }).click()
    await expect(time).toHaveValue('17:00')
    await dialog.getByRole('button', { name: 'Clear the deadline' }).click()
    await expect(day).toHaveValue('')
    await expect(time).toBeDisabled()

    await day.fill('Jan 15, 2031')
    await day.press('Enter')
    await time.fill('17:00')
    const [dayBox, timeBox] = [(await day.boundingBox())!, (await time.boundingBox())!]
    expect(Math.abs(dayBox.y - timeBox.y)).toBeLessThan(8)
    expect(timeBox.x + timeBox.width).toBeLessThanOrEqual(width)

    const written = page.waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/tasks',
    )
    await create.click()
    const { dueAt } = (await written).postDataJSON() as { dueAt: string }
    expect(new Date(dueAt).toISOString()).toBe('2031-01-15T17:00:00.000Z')
  })

for (const width of [1440, 390])
  test(`New task connects the people it is about, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await registerFreshUser(page)
    const ben = await apiPost<{ id: string }>(page, '/people', { name: 'Ben Adams' })
    await apiPost(page, '/people', { name: 'Chloe Byrne' })
    // Made from Ben's page, he is in it already.
    await page.goto(`/people/${ben.id}`)
    await page.getByRole('heading', { name: 'Ben Adams' }).first().waitFor()
    await page.locator('body').press('n')
    await page.keyboard.press('t')
    const dialog = page.getByRole('dialog', { name: 'New task' })
    const people = dialog.getByRole('group', { name: 'People' })
    await expect(people.getByRole('button', { name: 'Remove Ben Adams' })).toBeVisible()
    await people.getByRole('button', { name: 'Add a person' }).click()
    await page.getByRole('option', { name: /Chloe Byrne/ }).click()
    await expect(people).toContainText('Chloe Byrne')
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Ask about the deposit')
    const made = page.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/tasks',
    )
    await dialog.getByRole('button', { name: 'Create' }).click()
    const { id } = (await (await made).json()) as { id: string }
    await expect(dialog).toHaveCount(0)
    const connected = await page.request.get(`/api/v1/connections?type=task&id=${id}`, {
      headers: WEB,
    })
    const text = await connected.text()
    expect(text).toContain('Ben Adams')
    expect(text).toContain('Chloe Byrne')
  })
