import { expect, test } from '@playwright/test'
import { registerFreshUser } from './helpers'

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
    await page.screenshot({ path: `test-results/new-task-due-${width}.png` })

    const written = page.waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/tasks',
    )
    await create.click()
    const { dueAt } = (await written).postDataJSON() as { dueAt: string }
    expect(new Date(dueAt).toISOString()).toBe('2031-01-15T17:00:00.000Z')
  })
