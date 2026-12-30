import { expect, test, type Page } from '@playwright/test'
import { lateLine, registerFreshUser, WEB } from './helpers'

// The settings against the server with file storage, so photos are on.
test.use({ viewport: { width: 1440, height: 900 } })

/** A PNG drawn in the page: a square of two colours, so a crop of it is a picture. */
async function photoFile(page: Page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 160
    const g = canvas.getContext('2d')!
    g.fillStyle = '#4a7bd0'
    g.fillRect(0, 0, 240, 160)
    g.fillStyle = '#f2c9a0'
    g.fillRect(80, 30, 80, 100)
    return canvas.toDataURL('image/png').split(',')[1]!
  })
  return { name: 'me.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') }
}

const handle = () => `u-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`

test('the name and username save with the block, and say how they will show', async ({ page }) => {
  await registerFreshUser(page, '/settings/profile')
  const form = page.getByRole('form', { name: 'Name and username' })
  const save = form.getByRole('button', { name: 'Save' })
  await expect(save).toHaveAttribute('aria-disabled', 'true')
  await expect(form).not.toContainText('You have unsaved changes.')

  await form.getByLabel('First').fill('Mira')
  await form.getByLabel('Last').fill('Chen')
  await expect(form).toContainText('You have unsaved changes.')
  await expect(form).toContainText('Shown as Mira Chen. Your initials, MC, stand in')
  const name = handle()
  // Capitals become lowercase as they are typed.
  await form.getByLabel('Username', { exact: true }).fill(name.toUpperCase())
  await expect(form.getByLabel('Username', { exact: true })).toHaveValue(name)
  await save.click()
  await expect(save).toHaveAttribute('aria-disabled', 'true')
  await expect(form).not.toContainText('You have unsaved changes.')

  await page.getByTestId('current-user').click()
  const menu = page.getByRole('menu')
  await expect(menu).toContainText('Mira Chen')
  await expect(menu).toContainText(`@${name}`)
})

test('a username breaking the rule, or taken, is said when left and holds Save', async ({
  page,
  browser,
}) => {
  // Someone else holds this one.
  const other = await browser.newPage()
  await registerFreshUser(other, '/')
  const taken = handle()
  const res = await other.request.patch('/api/v1/auth/me', {
    headers: WEB,
    data: { username: taken },
  })
  expect(res.status()).toBe(200)
  await other.close()

  await registerFreshUser(page, '/settings/profile')
  const form = page.getByRole('form', { name: 'Name and username' })
  const field = form.getByLabel('Username', { exact: true })
  await field.fill('-x')
  await expect(form).not.toContainText('Use 3 to 32 characters')
  await field.blur()
  await expect(form).toContainText(
    'Use 3 to 32 characters: lowercase letters, numbers and hyphens.',
  )

  await field.fill(taken)
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toContainText('That username is taken.')
  // Save holds until it is changed.
  await expect(form.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-disabled', 'true')
  await field.fill(handle())
  await expect(form).not.toContainText('That username is taken.')
  await expect(form.getByRole('button', { name: 'Save' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  )
})

test('leaving with changes unsaved asks first', async ({ page }) => {
  await registerFreshUser(page, '/settings/profile')
  await page.getByRole('form', { name: 'Name and username' }).getByLabel('First').fill('Lena')
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('link', { name: 'Account' })
    .click()
  const ask = page.getByRole('dialog', { name: 'Discard your changes?' })
  await expect(ask).toContainText('Your name has changes that aren’t saved.')
  await ask.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(/\/settings\/profile$/)
  await expect(page.getByLabel('First')).toHaveValue('Lena')

  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('link', { name: 'Account' })
    .click()
  await page
    .getByRole('dialog', { name: 'Discard your changes?' })
    .getByRole('button', { name: 'Discard changes' })
    .click()
  await expect(page).toHaveURL(/\/settings\/account$/)
})

test('a photo is cropped and set; removed, it comes back with Undo', async ({ page }) => {
  await registerFreshUser(page, '/settings/profile')
  const block = page.getByRole('region', { name: 'Photo' })
  await expect(block.getByRole('img')).toHaveCount(0)

  await page.locator('input[type=file]').setInputFiles(await photoFile(page))
  const crop = page.getByRole('dialog', { name: 'Crop your photo' })
  await expect(crop).toContainText('Drag to move. Scroll or use the slider to zoom.')
  await crop.getByRole('slider', { name: 'Zoom' }).fill('1.5')
  await crop.getByRole('button', { name: 'Set photo' }).click()
  await expect(crop).toHaveCount(0)
  // The photo, here and in the account menu.
  await expect(page.getByTestId('current-user').locator('img')).toBeVisible()
  await expect(block.locator('img')).toBeVisible()

  await block.getByRole('button', { name: 'Remove' }).click()
  const foot = page.locator('[data-toast]')
  await expect(foot).toContainText('Photo removed')
  await expect(block.locator('img')).toHaveCount(0)
  await foot.getByRole('button', { name: 'Undo' }).click()
  await expect(block.locator('img')).toBeVisible()
})

test('a photo the store cannot give shows the initials, and a new photo is tried', async ({
  page,
}) => {
  await registerFreshUser(page, '/settings/profile')
  const account = page.getByTestId('current-user')
  const plain = (await account.locator('span').first().boundingBox())!
  const initials = (await account.innerText()).trim()
  const setPhoto = async () => {
    await page.locator('input[type=file]').setInputFiles(await photoFile(page))
    await page
      .getByRole('dialog', { name: 'Crop your photo' })
      .getByRole('button', { name: 'Set photo' })
      .click()
  }
  await setPhoto()
  await expect(account.locator('img')).toBeVisible()

  // The store stops answering: every photo is the initials again, in the same circle.
  let down = true
  await page.route('**/api/v1/avatars/**', (route) =>
    down ? route.fulfill({ status: 503, body: '' }) : route.continue(),
  )
  await page.reload()
  await expect(account.locator('img')).toHaveCount(0)
  await expect(account).toHaveText(initials)
  const fallback = (await account.locator('span').first().boundingBox())!
  expect([fallback.width, fallback.height]).toEqual([plain.width, plain.height])
  await expect(page.getByRole('region', { name: 'Photo' }).locator('img')).toHaveCount(0)

  // Back again, a new photo is its own address, and it is asked for.
  down = false
  await setPhoto()
  await expect(account.locator('img')).toBeVisible()
})

test('a file that is not a picture, or too large, is refused before it is sent', async ({
  page,
}) => {
  await registerFreshUser(page, '/settings/profile')
  const input = page.locator('input[type=file]')
  await input.setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hi'),
  })
  const block = page.getByRole('region', { name: 'Photo' })
  await expect(block).toContainText('That file isn’t a JPEG, PNG, WebP or GIF image.')
  await input.setInputFiles({
    name: 'big.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
  })
  await expect(block).toContainText('Photos can be up to 10 MB.')
  await expect(page.getByRole('dialog', { name: 'Crop your photo' })).toHaveCount(0)
})

test('a photo that cannot be read is said to be, and no crop is offered', async ({ page }) => {
  await registerFreshUser(page, '/settings/profile')
  const input = page.locator('input[type=file]')
  await input.setInputFiles({
    name: 'me.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('not a picture'),
  })
  const block = page.getByRole('region', { name: 'Photo' })
  await expect(block).toContainText('That photo can’t be read. Choose another.')
  await expect(page.getByRole('dialog', { name: 'Crop your photo' })).toHaveCount(0)
  // One that can be is cropped as ever.
  await input.setInputFiles(await photoFile(page))
  await page
    .getByRole('dialog', { name: 'Crop your photo' })
    .getByRole('button', { name: 'Cancel' })
    .click()
  await expect(block).not.toContainText('can’t be read')
})

test('a person page offers Change photo on its photo', async ({ page }) => {
  await registerFreshUser(page, '/')
  const res = await page.request.post('/api/v1/people', {
    headers: WEB,
    data: { givenName: 'Lena', familyName: 'Fischer' },
  })
  expect(res.status()).toBe(201)
  const { id } = (await res.json()) as { id: string }
  await page.goto(`/people/${id}`)
  const change = page.getByRole('button', { name: 'Change photo' })
  await change.hover()
  await expect(change).toContainText('Change photo')
  await page.locator('input[type=file]').setInputFiles(await photoFile(page))
  await page
    .getByRole('dialog', { name: 'Crop your photo' })
    .getByRole('button', { name: 'Set photo' })
    .click()
  await expect(change.locator('img')).toBeVisible()
})

test('the single-key switch here is the one in the key list', async ({ page }) => {
  await registerFreshUser(page, '/settings/shortcuts')
  const keys = page.getByRole('radiogroup', { name: 'Single-key shortcuts' })
  await keys.getByRole('radio', { name: 'Off' }).click()
  await expect(
    page.getByRole('region', { name: 'Single-key shortcuts' }).getByRole('status'),
  ).toHaveText('Saved')
  const all = page.getByRole('region', { name: 'All shortcuts' })
  await all.getByLabel('Filter keys').fill('settings')
  await expect(all).toContainText('Settings')
  await expect(all).not.toContainText('Workbench')
})

test.describe('a choice made just before the page is reloaded', () => {
  let line: Awaited<ReturnType<typeof lateLine>>
  test.beforeEach(async ({ baseURL }) => {
    line = await lateLine(baseURL!)
  })
  test.afterEach(() => line.close())

  for (const [name, to, at, field, value] of [
    ['Line length', 'Readable', 'preferences', 'readableLines', true],
    ['Vim keys', 'On', 'preferences', 'vimKeys', true],
    ['Theme', 'Dark', 'preferences', 'theme', 'dark'],
    ['Single-key shortcuts', 'Off', 'shortcuts', 'singleKeyShortcuts', false],
  ] as const)
    test(`${name} is kept`, async ({ page }) => {
      await registerFreshUser(page, '/')
      await page.goto(`${line.url}/settings/${at}`)
      await page.getByRole('radiogroup', { name }).getByRole('radio', { name: to }).click()
      await page.reload()
      await expect
        .poll(async () => {
          const res = await page.request.get('/api/v1/auth/me')
          return ((await res.json()) as Record<string, unknown>)[field]
        })
        .toBe(value)
    })

  for (const [name, to, at] of [
    ['Line length', 'Readable', 'preferences'],
    ['Vim keys', 'On', 'preferences'],
    ['Theme', 'Dark', 'preferences'],
    ['Single-key shortcuts', 'Off', 'shortcuts'],
  ] as const)
    test(`${name} is shown as chosen, though the account is read before it lands`, async ({
      page,
    }) => {
      await registerFreshUser(page, '/')
      await page.goto(`${line.url}/settings/${at}`)
      const choice = page.getByRole('radiogroup', { name }).getByRole('radio', { name: to })
      await choice.click()
      await page.reload()
      await expect(choice).toBeChecked()
      if (name === 'Theme') await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      // And still once every write has landed.
      await page.waitForLoadState('networkidle')
      await expect(choice).toBeChecked()
      await page.reload()
      await expect(choice).toBeChecked()
    })

  test('the time zone is kept', async ({ page }) => {
    await registerFreshUser(page, '/')
    await page.goto(`${line.url}/settings/preferences`)
    await page.getByRole('button', { name: 'Time zone' }).click()
    await page.getByRole('combobox', { name: 'Time zone' }).fill('Tokyo')
    await page.getByRole('option', { name: /Tokyo/ }).click()
    await page.reload()
    await expect
      .poll(async () => {
        const res = await page.request.get('/api/v1/auth/me')
        return ((await res.json()) as { timezone: string }).timezone
      })
      .toBe('Asia/Tokyo')
  })
})

test('an account that began in the new layout has no report to show', async ({ page }) => {
  await registerFreshUser(page, '/settings/data')
  await expect(page.getByRole('main')).toContainText(
    'This account began in the new layout, so nothing was moved.',
  )
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('More starts with you and ends with Settings, a list of sections', async ({ page }) => {
    await registerFreshUser(page, '/more')
    const main = page.getByRole('main')
    await main.getByRole('link', { name: 'Settings', exact: true }).click()
    await expect(page).toHaveURL(/\/settings$/)
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Settings')
    await main.getByRole('link', { name: 'Preferences' }).click()
    await expect(page).toHaveURL(/\/settings\/preferences$/)
    await main.getByRole('link', { name: 'Settings', exact: true }).click()
    await expect(page).toHaveURL(/\/settings$/)
    await main.getByRole('link', { name: 'More' }).click()
    await expect(page).toHaveURL(/\/more$/)
  })
})
