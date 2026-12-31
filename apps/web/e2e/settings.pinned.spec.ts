import { expect, test, type Page } from '@playwright/test'
import { registerFreshUser, serverSaysNow, WEB } from './helpers'
import { PINNED_AT } from './pinned'

// The settings, on the server pinned at Thursday, October 22, 2026, 00:30 UTC, which has no file
// storage: photos are off there.
test.use({ timezoneId: 'Europe/London', viewport: { width: 1440, height: 900 } })

const PASSWORD = 'correct horse battery'

const me = async (page: Page) =>
  (await (await page.request.get('/api/v1/auth/me', { headers: WEB })).json()) as {
    timezone: string
    theme: string | null
  }

test('they are reached from the account menu and by G then comma', async ({ page }) => {
  await registerFreshUser(page, '/')
  await page.getByTestId('current-user').click()
  await page.getByRole('menuitem', { name: /^Settings/ }).click()
  await expect(page).toHaveURL(/\/settings\/profile$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Profile')

  const sections = page.getByRole('navigation', { name: 'Settings sections' })
  await expect(sections.getByRole('link')).toHaveText([
    'Profile',
    'Account',
    'Preferences',
    'Shortcuts',
    'Data',
    'Recently deleted',
  ])
  await sections.getByRole('link', { name: 'Preferences' }).click()
  await expect(page).toHaveURL(/\/settings\/preferences$/)
  await expect(sections.getByRole('link', { name: 'Preferences' })).toHaveAttribute(
    'aria-current',
    'page',
  )

  // A fresh load leaves focus where the document's keys cannot see it: come by the icon bar.
  await page
    .getByRole('navigation', { name: 'Modules' })
    .getByRole('link', { name: /^Today/ })
    .click()
  await page.keyboard.press('g')
  await page.keyboard.press(',')
  await expect(page).toHaveURL(/\/settings\/profile$/)
})

test('the old address and /settings itself open Profile', async ({ page }) => {
  await registerFreshUser(page, '/account')
  await expect(page).toHaveURL(/\/settings\/profile$/)
  await page.goto('/settings')
  await expect(page).toHaveURL(/\/settings\/profile$/)
  await page.goto('/settings/nowhere')
  await expect(page).toHaveURL(/\/settings\/profile$/)
})

test('the zone is picked from its box, saved on picking, and the clock follows', async ({
  page,
}) => {
  await serverSaysNow(page, PINNED_AT)
  await registerFreshUser(page, '/settings/preferences')
  const place = page.getByRole('region', { name: 'Time and place' })
  await expect(place).toContainText('Europe/London')
  // 00:30 UTC is 01:30 in London, 08:30 in Shanghai; the last digit is for the test's own minutes.
  await expect(place).toContainText(/01:3\d now/)

  await place.getByRole('button', { name: 'Time zone' }).click()
  await place.getByRole('combobox', { name: 'Time zone' }).press('Escape')
  await expect(place).toContainText('Europe/London')

  await place.getByRole('button', { name: 'Time zone' }).click()
  await place.getByRole('combobox', { name: 'Time zone' }).fill('shanghai')
  await place.getByRole('option', { name: 'Asia/Shanghai' }).click()
  await expect(place).toContainText('Asia/Shanghai')
  await expect(place).toContainText(/08:3\d now/)
  await expect(place.getByRole('status')).toHaveText('Saved')
  expect((await me(page)).timezone).toBe('Asia/Shanghai')
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the zone is a row that opens its box on a sheet; the hints are left off', async ({
    page,
  }) => {
    await serverSaysNow(page, PINNED_AT)
    await registerFreshUser(page, '/settings/preferences')
    const place = page.getByRole('region', { name: 'Time and place' })
    const row = place.getByRole('button', { name: /^Time zone/ })
    await expect(row).toContainText('Europe/London')
    await expect(place).toContainText(/01:3\d now\.$/)
    await expect(page.getByText('Changes here save as you make them.')).toBeHidden()
    await expect(page.getByText(/^Kept with your account/)).toBeHidden()

    await row.click()
    const sheet = page.getByRole('dialog', { name: 'Time zone' })
    await sheet.getByRole('combobox', { name: 'Time zone' }).fill('shanghai')
    await sheet.getByRole('option', { name: 'Asia/Shanghai' }).click()
    await expect(sheet).toBeHidden()
    await expect(row).toContainText('Asia/Shanghai')
    await expect(place).toContainText(/08:3\d now\.$/)
    expect((await me(page)).timezone).toBe('Asia/Shanghai')
  })
})

test('the theme is kept with the account, and the top bar switch is the same setting', async ({
  page,
}) => {
  await registerFreshUser(page, '/settings/preferences')
  // An account that never chose one takes this browser's: here, the system's.
  await expect.poll(async () => (await me(page)).theme).toBe('system')
  const theme = page.getByRole('radiogroup', { name: 'Theme' })
  await expect(theme.getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true')

  await theme.getByRole('radio', { name: 'Dark' }).click()
  await expect(page.getByRole('region', { name: 'Appearance' }).getByRole('status')).toHaveText(
    'Saved',
  )
  expect((await me(page)).theme).toBe('dark')
  await expect(page.getByRole('button', { name: 'Switch to light' })).toBeVisible()

  await page.getByRole('button', { name: 'Switch to light' }).click()
  await expect(theme.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => (await me(page)).theme).toBe('light')

  // A browser that had another choice follows the account's once signed in.
  await page.evaluate(() => localStorage.setItem('ctws:theme', 'dark'))
  await page.reload()
  await expect(theme.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true')

  // One Tab stop; the arrows pick as they move.
  await expect(theme.getByRole('radio', { name: 'Dark' })).toHaveAttribute('tabindex', '-1')
  await theme.getByRole('radio', { name: 'Light' }).press('ArrowRight')
  await expect(theme.getByRole('radio', { name: 'Dark' })).toBeFocused()
  await expect(theme.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true')
})

test('the password changes in place, its button lit once all three are filled', async ({
  page,
}) => {
  await registerFreshUser(page, '/settings/account')
  const block = page.getByRole('region', { name: 'Password' })
  await expect(block).toContainText('Set')
  await block.getByRole('button', { name: 'Change password' }).click()
  const form = page.getByRole('form', { name: 'Change password' })
  const change = form.getByRole('button', { name: 'Change password' })
  await expect(change).toHaveAttribute('aria-disabled', 'true')

  await form.getByLabel('New password', { exact: true }).fill('short')
  await form.getByLabel('Repeat the new password').focus()
  await expect(form).toContainText('At least 12 characters.')
  await form.getByLabel('New password', { exact: true }).fill('a much longer passphrase')
  await form.getByLabel('Repeat the new password').fill('a much longer passphrasf')
  await form.getByLabel('Current password', { exact: true }).focus()
  await expect(form).toContainText('This is not the same as the new password.')
  await form.getByLabel('Repeat the new password').fill('a much longer passphrase')

  await form.getByLabel('Current password', { exact: true }).fill('not my password')
  await expect(change).toHaveAttribute('aria-disabled', 'false')
  await change.click()
  await expect(form).toContainText('That is not your current password.')

  await form.getByLabel('Current password', { exact: true }).fill(PASSWORD)
  await form.getByLabel('Current password', { exact: true }).press('Enter')
  await expect(form).toHaveCount(0)
  await expect(block).toContainText('Changed Oct 22')
})

test('the email is shown, not edited; Sign out asks nothing', async ({ page }) => {
  const email = await registerFreshUser(page, '/settings/account')
  const block = page.getByRole('region', { name: 'Email' })
  await expect(block).toContainText(email)
  await expect(block.getByRole('textbox')).toHaveCount(0)
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login/)
})

test('without file storage the upload is grey and says why', async ({ page }) => {
  await registerFreshUser(page, '/settings/profile')
  const photo = page.getByRole('region', { name: 'Photo' })
  await expect(photo.getByRole('button', { name: 'Upload a photo' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await expect(photo).toContainText(
    'Photos need file storage, which this server doesn’t have set up.',
  )
  await expect(photo.getByRole('button', { name: 'Remove' })).toHaveCount(0)
})
