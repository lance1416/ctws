import { expect, test, type Locator } from '@playwright/test'
import { registerFreshUser, signUpThroughForm } from './helpers'

// A computer set to US English, whose own time box says "04:58 PM", at 16:58 in London.
test.use({ locale: 'en-US', timezoneId: 'Europe/London' })
const NOW = new Date('2026-12-29T16:58:00Z')

/** The whole time is in the box, on a 24-hour clock. */
async function reads(box: Locator, time: string) {
  await expect(box).toHaveValue(time)
  await expect(box).toHaveAttribute('type', 'text')
  expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
}

for (const width of [1440, 390]) {
  test(`a message is logged at the whole time of day, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.clock.setFixedTime(NOW)
    await registerFreshUser(page, '/communication')
    await page
      .getByRole('main')
      .getByRole('button', { name: /^Log a message/ })
      .filter({ visible: true })
      .first()
      .click()
    const time = page.getByLabel('When, time')
    await reads(time, '16:58')

    await time.fill('4:05 pm')
    await time.press('Tab')
    await reads(time, '16:05')
    await time.fill('930')
    await time.press('Tab')
    await reads(time, '09:30')
    // What is no time stays, says so, and is not sent.
    await time.fill('2570')
    await time.press('Tab')
    await expect(time).toHaveValue('2570')
    await expect(page.getByText('Use a time from 00:00 to 23:59')).toBeVisible()
    let sent = 0
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/communications')) sent += 1
    })
    await page
      .getByRole('button', { name: 'Save', exact: true })
      .filter({ visible: true })
      .last()
      .click()
    await expect(page.locator('[data-wrong-fields]')).toContainText('When time')
    expect(sent).toBe(0)
    await time.fill('1630')
    await time.press('Tab')
    await reads(time, '16:30')
    await expect(page.getByText('Use a time from 00:00 to 23:59')).toHaveCount(0)
  })

  test(`a new meeting starts at the next full hour, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.clock.setFixedTime(NOW)
    await registerFreshUser(page, '/meetings')
    await page.getByRole('main').getByRole('button', { name: 'New meeting' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'New meeting' })
    await expect(dialog.getByLabel('Date', { exact: true })).toHaveValue('Dec 29')
    const time = dialog.getByLabel('Start time')
    await reads(time, '17:00')

    await dialog.getByLabel('Title').fill('Kitchen fitter')
    // Pressed into, what is typed takes the place of the time there.
    await time.click()
    await page.keyboard.type('1830')
    const made = page.waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/meetings',
    )
    await dialog.getByRole('button', { name: 'Create' }).click()
    expect((await made).postDataJSON()).toMatchObject({
      startsLocal: '2026-12-29T18:30',
      timeZone: 'Europe/London',
    })
  })
}

test.describe('in Tokyo', () => {
  test.use({ timezoneId: 'Asia/Tokyo' })
  test('a new account has the time zone of the computer it signs up on', async ({ page }) => {
    await signUpThroughForm(page)
    const me = await (await page.request.get('/api/v1/auth/me')).json()
    expect(me.timezone).toBe('Asia/Tokyo')
  })
})
