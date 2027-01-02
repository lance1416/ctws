import { expect, type Page } from '@playwright/test'
import { makeAdmin, PASSWORD, registerFreshUser, test, WEB } from './helpers'

const NEW = 'a longer horse battery'
const OVER = 'This link does not work any more'

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
const password = (page: Page) => page.getByLabel('New password', { exact: true })
const signedIn = async (page: Page) =>
  (await page.request.get('/api/v1/auth/me', { headers: WEB })).status() === 200

/** An account signed in on `page`, and what makes a link to set a new password for it. */
async function accountOn(page: Page, admin: Page) {
  const email = await registerFreshUser(page, '/')
  const me = (await (await page.request.get('/api/v1/auth/me', { headers: WEB })).json()) as {
    id: string
  }
  makeAdmin(await registerFreshUser(admin, '/'))
  const link = async () => {
    const res = await admin.request.post(`/api/v1/admin/users/${me.id}/reset-link`, {
      headers: WEB,
    })
    expect(res.ok(), await res.text()).toBe(true)
    return ((await res.json()) as { token: string }).token
  }
  return { email, link }
}

test('a link sets a new password, and the account is signed out everywhere', async ({
  page,
  newContext,
  baseURL,
}) => {
  const elsewhere = await (await newContext({ baseURL: baseURL! })).newPage()
  const admin = await (await newContext({ baseURL: baseURL! })).newPage()
  const { email, link } = await accountOn(elsewhere, admin)
  const token = await link()
  const addresses: string[] = []
  page.on('request', (r) => addresses.push(r.url(), r.headers().referer ?? ''))
  await page.goto(`/reset/${token}`)
  await expect(heading(page, 'Set a new password')).toBeVisible()
  await expect(password(page)).toBeFocused()
  await expect(page).toHaveURL((url) => url.pathname === '/reset')
  await page.reload()
  await expect(password(page)).toHaveAttribute('autocomplete', 'new-password')
  await expect(password(page)).toHaveAccessibleDescription('At least 12 characters.')
  await expect(page.locator('body')).not.toContainText(email)

  await password(page).fill('short')
  await password(page).press('Enter')
  await expect(page.getByRole('alert')).toHaveText('Use at least 12 characters.')
  expect(await signedIn(elsewhere)).toBe(true)

  await password(page).fill(NEW)
  await password(page).press('Enter')
  const done = heading(page, 'Your new password is set')
  await expect(done).toBeFocused()
  await expect(page.locator('body')).not.toContainText(email)
  // The link has done its work: nothing of it is left, and a reload does not call it over.
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain(token)
  await page.reload()
  await expect(done).toBeVisible()
  expect(addresses.filter((a) => a.includes(token))).toHaveLength(1)
  expect(await signedIn(page)).toBe(false)
  expect(await signedIn(elsewhere)).toBe(false)

  await page.getByRole('button', { name: 'Sign in' }).click()
  const signIn = async (secret: string) => {
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(secret)
    await page.getByLabel('Password', { exact: true }).press('Enter')
  }
  await signIn(PASSWORD)
  await expect(page.getByRole('alert')).toHaveText('Invalid email or password')
  await signIn(NEW)
  await expect(page.getByTestId('current-user')).toHaveAccessibleName(`Account: ${email}`)
})

test('in a browser that is signed in, the page lets go of the account', async ({
  page,
  newContext,
  baseURL,
}) => {
  const admin = await (await newContext({ baseURL: baseURL! })).newPage()
  const { link } = await accountOn(page, admin)
  await page.goto(`/reset/${await link()}`)
  await page.evaluate(() => sessionStorage.setItem('ctws.draft.task', '"Ask for a rise"'))
  await password(page).fill(NEW)
  await page.getByRole('button', { name: 'Set password' }).click()
  await expect(heading(page, 'Your new password is set')).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('ctws.draft.task'))).toBeNull()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByLabel('Email')).toHaveValue('')
})

for (const isRead of [true, false])
  test(`somebody else who is signed in keeps what is theirs until "Sign in"${isRead ? '' : ', also when that cannot be read'}`, async ({
    page,
    newContext,
    baseURL,
  }) => {
    const elsewhere = await (await newContext({ baseURL: baseURL! })).newPage()
    const admin = await (await newContext({ baseURL: baseURL! })).newPage()
    const { email, link } = await accountOn(elsewhere, admin)
    await registerFreshUser(page, '/')
    await page.goto(`/reset/${await link()}`)
    const draft = () => page.evaluate(() => sessionStorage.getItem('ctws.draft.task'))
    await page.evaluate(() => sessionStorage.setItem('ctws.draft.task', '"Ask for a rise"'))
    await password(page).fill(NEW)
    if (!isRead) await page.route('**/api/v1/auth/me', (route) => route.abort())
    await page.getByRole('button', { name: 'Set password' }).click()
    await expect(heading(page, 'Your new password is set')).toBeVisible()
    expect(await draft()).toBe('"Ask for a rise"')
    expect(await signedIn(page)).toBe(true)
    await page.unroute('**/api/v1/auth/me')

    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page).toHaveURL(/\/login$/)
    expect(await signedIn(page)).toBe(false)
    expect(await draft()).toBeNull()
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(NEW)
    await page.getByLabel('Password', { exact: true }).press('Enter')
    await expect(page.getByTestId('current-user')).toHaveAccessibleName(`Account: ${email}`)
  })

test('a password whose answer was lost is not called a link that is over', async ({
  page,
  newContext,
  baseURL,
}) => {
  const elsewhere = await (await newContext({ baseURL: baseURL! })).newPage()
  const admin = await (await newContext({ baseURL: baseURL! })).newPage()
  const { link } = await accountOn(elsewhere, admin)
  await page.goto(`/reset/${await link()}`)
  await password(page).fill(NEW)
  await page.route(
    '**/api/v1/auth/reset',
    async (route) => {
      expect((await route.fetch()).ok()).toBe(true)
      await route.abort()
    },
    { times: 1 },
  )
  await page.getByRole('button', { name: 'Set password' }).click()
  await expect(page.getByRole('alert')).toHaveText('Can’t reach the server. Try again.')
  await page.getByRole('button', { name: 'Set password' }).click()
  const maybe = heading(page, 'Your new password may be set')
  await expect(maybe).toBeFocused()
  await page.reload()
  await expect(maybe).toBeVisible()
  await expect(page.getByText('Ask for a new one.')).toHaveCount(0)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/\/login$/)
})

test('a link that does not work says the same, whatever the reason', async ({
  page,
  newContext,
  baseURL,
}) => {
  const elsewhere = await (await newContext({ baseURL: baseURL! })).newPage()
  const admin = await (await newContext({ baseURL: baseURL! })).newPage()
  const { link } = await accountOn(elsewhere, admin)
  const replaced = await link()
  const live = await link()
  for (const token of [replaced, live.slice(0, 20), 'x'.repeat(300)]) {
    await page.goto(`/reset/${token}`)
    await expect(heading(page, OVER)).toBeVisible()
    await expect(page.getByText('Ask for a new one.')).toBeVisible()
  }
  // Without the link there is nothing to say of it: it may still work.
  await page.goto(`/reset/${live}`)
  await expect(password(page)).toBeVisible()
  await elsewhere.goto(page.url())
  await expect(heading(elsewhere, 'The link is not complete')).toBeVisible()
  await expect(elsewhere.getByText('Open the link from the message again.')).toBeVisible()
  // Used elsewhere while this page was open.
  await page.goto(`/reset/${live}`)
  await password(page).fill(NEW)
  const used = await admin.request.post('/api/v1/auth/reset', {
    headers: WEB,
    data: { token: live, password: NEW },
  })
  expect(used.ok()).toBe(true)
  await page.getByRole('button', { name: 'Set password' }).click()
  await expect(heading(page, OVER)).toBeFocused()
  await page.getByRole('link', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/\/login$/)
})
