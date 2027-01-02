import { WORKSPACE_HEADER } from '@ctws/contracts'
import { type APIRequestContext, expect, type Page } from '@playwright/test'
import {
  freshEmail,
  gate,
  makeTeam,
  PASSWORD,
  registerFreshUser,
  sidewaysScroll,
  signInElsewhere,
  test,
  WEB,
} from './helpers'

const TEAM = 'Marsh Lane'
const INVITES = `Robin Hale invites you to ${TEAM}`
const OVER = 'This invitation does not work any more'

const pathOf = (page: Page) => new URL(page.url()).pathname
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
/** What is kept of each sign-in, said before there is one. */
const KEPT =
  'Who runs this server sees when you sign in, from which network address and with which browser, for 90 days.'
const box = (page: Page, name: string) => page.getByLabel(name, { exact: true })
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

async function named(page: Page, givenName: string, familyName: string) {
  const res = await page.request.patch('/api/v1/auth/me', {
    headers: WEB,
    data: { givenName, familyName },
  })
  expect(res.ok(), await res.text()).toBe(true)
}

/** A team with its owner, in a browser of their own; what they see and do there. */
async function teamOf(owner: APIRequestContext) {
  const registered = await owner.post('/api/v1/auth/register', {
    headers: WEB,
    data: { email: freshEmail(), password: PASSWORD, timezone: 'UTC' },
  })
  expect(registered.status()).toBe(201)
  const page = { request: owner } as Page
  await named(page, 'Robin', 'Hale')
  const id = await makeTeam(page, TEAM)
  const headers = { ...WEB, [WORKSPACE_HEADER]: id }
  return {
    id,
    invite: async () => {
      const res = await owner.post('/api/v1/teams/this/invitations', { headers })
      expect(res.status()).toBe(201)
      return (await res.json()) as { id: string; token: string }
    },
    withdraw: async (link: { id: string }) => {
      const res = await owner.delete(`/api/v1/teams/this/invitations/${link.id}`, { headers })
      expect(res.ok(), await res.text()).toBe(true)
    },
    members: async () => {
      const res = await owner.get('/api/v1/teams/this/members', { headers })
      return ((await res.json()) as { name: string }[]).map((m) => m.name)
    },
  }
}

/** An account that is signed in nowhere. */
async function account(request: APIRequestContext): Promise<string> {
  const email = freshEmail()
  const data = { email, password: PASSWORD, timezone: 'UTC' }
  const made = await request.post('/api/v1/auth/register', { headers: WEB, data })
  expect(made.status()).toBe(201)
  await request.post('/api/v1/auth/logout', { headers: WEB })
  return email
}

/**
 * The server does what it is asked, and its answer never arrives; once. With `status`, that is what
 * comes in its place: from a proxy that waited too long, or from a server that failed after it.
 */
async function loseAnswer(
  page: Page,
  path: string,
  { then, status }: { then?: () => Promise<void>; status?: number | undefined } = {},
) {
  await page.route(
    `**/api/v1${path}`,
    async (route) => {
      expect((await route.fetch()).ok()).toBe(true)
      await then?.()
      await (status ? route.fulfill({ status, body: '<html></html>' }) : route.abort())
    },
    { times: 1 },
  )
}

async function fillNew(page: Page, email: string) {
  await box(page, 'Name').fill('Owen Park')
  await box(page, 'Email').fill(email)
  await box(page, 'Password').fill(PASSWORD)
}

/** The team's own Workbench, and nothing of the invitation left to go back to. */
async function inTeam(page: Page, id: string) {
  await expect(page).toHaveURL((url) => url.pathname === `/t/${id}/`)
  await expect(page.getByRole('navigation', { name: 'Modules' })).toBeVisible()
}

test.describe('an invitation', () => {
  test.use({ timezoneId: 'America/Toronto' })

  test('makes a new account, which is in the team from the start', async ({ page, request }) => {
    const team = await teamOf(request)
    const { token } = await team.invite()
    await page.goto(`/join/${token}`)
    await expect(heading(page, INVITES)).toBeVisible()
    await expect(page.getByText('Nobody sees your private workspace in CTWS.')).toBeVisible()
    await expect(
      page.getByText('The team sees your name and your time zone, Toronto.'),
    ).toBeVisible()
    await expect(page.getByText(KEPT, { exact: true })).toBeVisible()
    await expect(box(page, 'Password')).toHaveAccessibleDescription('At least 12 characters.')
    for (const [name, fills] of [
      ['Name', 'name'],
      ['Email', 'username'],
      ['Password', 'new-password'],
    ] as const)
      await expect(box(page, name)).toHaveAttribute('autocomplete', fills)

    await press(page, 'Create account and join')
    await expect(page.getByRole('alert')).toHaveText([
      'Enter your name.',
      'Enter your email.',
      'Enter your password.',
    ])
    await box(page, 'Name').fill('Owen Park')
    await box(page, 'Email').fill(freshEmail())
    await box(page, 'Password').fill(PASSWORD)
    await press(page, 'Create account and join')
    await inTeam(page, team.id)
    expect(await team.members()).toEqual(['Robin Hale', 'Owen Park'])
  })

  test('has its token in no address, title, store or request but the two it is for', async ({
    page,
    context,
    browserName,
    request,
  }) => {
    test.skip(browserName !== 'chromium', 'the history is read through Chromium')
    const team = await teamOf(request)
    const { token } = await team.invite()
    const told: string[] = []
    page.on('console', (m) => told.push(m.text()))
    page.on('request', (r) => {
      // The referrer and every address; the body of the two calls is where it belongs.
      told.push(r.url(), r.headers().referer ?? '')
    })
    await page.goto('/login')
    await page.goto(`/join/${token}`)
    await expect(heading(page, INVITES)).toBeVisible()
    await expect(page).toHaveURL((url) => url.pathname === '/join')
    expect(told.filter((t) => t.includes(token))).toEqual([
      new URL(`/join/${token}`, page.url()).href,
    ])
    const held = () =>
      page.evaluate(() =>
        JSON.stringify([document.title, { ...localStorage }, { ...sessionStorage }]),
      )
    expect(await held()).not.toContain(token)

    await page.getByRole('link', { name: 'Sign in' }).click()
    await expect(heading(page, `Sign in to join ${TEAM}`)).toBeVisible()
    expect(await held()).not.toContain(token)
    const cdp = await context.newCDPSession(page)
    const { entries } = await cdp.send('Page.getNavigationHistory')
    expect(entries.map((e) => new URL(e.url, page.url()).pathname)).toEqual([
      'blank',
      '/login',
      '/login',
    ])
    // `userTypedURL` is left out: Chromium's own note inside the entry, which holds the token anyway.
    expect(JSON.stringify(entries.map((e) => [e.url, e.title]))).not.toContain(token)
  })

  test('is back after signing in, which alone joins nobody', async ({
    page,
    request,
    newContext,
    baseURL,
  }) => {
    const email = await account(request)
    const team = await teamOf((await newContext({ baseURL: baseURL! })).request)
    const { token } = await team.invite()
    await page.goto(`/join/${token}`)
    await box(page, 'Email').fill(email)
    await page.getByRole('link', { name: 'Sign in' }).click()
    await expect(heading(page, `Sign in to join ${TEAM}`)).toBeVisible()
    // What was typed comes along, both ways, and the focus is on what is left to type.
    await expect(box(page, 'Email')).toHaveValue(email)
    await expect(box(page, 'Password')).toBeFocused()
    await page.getByRole('link', { name: 'Invitation' }).click()
    await expect(heading(page, INVITES)).toBeVisible()
    await expect(box(page, 'Name')).toBeFocused()
    await expect(box(page, 'Email')).toHaveValue(email)
    await page.getByRole('link', { name: 'Sign in' }).click()
    await page.reload()
    await box(page, 'Password').fill(PASSWORD)
    await box(page, 'Password').press('Enter')

    await expect(heading(page, INVITES)).toBeVisible()
    await expect(page.getByText('Signed in as')).toBeVisible()
    await expect(page.getByText(email)).toBeVisible()
    expect(await team.members()).toEqual(['Robin Hale'])

    // The account has no name yet: it is asked for, and there is no joining without it.
    await expect(box(page, 'Name')).toBeFocused()
    await press(page, `Join ${TEAM}`)
    await expect(page.getByRole('alert')).toHaveText('Enter your name.')
    expect(await team.members()).toEqual(['Robin Hale'])
    await box(page, 'Name').fill('Owen Park')
    await press(page, `Join ${TEAM}`)
    await inTeam(page, team.id)
    expect(await team.members()).toEqual(['Robin Hale', 'Owen Park'])
  })

  test('asks an account with a name for nothing, after a reload too', async ({ page, request }) => {
    const team = await teamOf(request)
    const { token } = await team.invite()
    const email = await registerFreshUser(page, '/')
    await named(page, 'Owen', 'Park')
    await page.goto(`/join/${token}`)
    await expect(page.getByText('Owen Park')).toBeVisible()
    await expect(page.getByText(KEPT, { exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByText(email)).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveCount(0)
    await press(page, `Join ${TEAM}`)
    await inTeam(page, team.id)
    expect(await team.members()).toEqual(['Robin Hale', 'Owen Park'])
  })

  test('can be taken up with another account', async ({ page, request }) => {
    const team = await teamOf(request)
    const { token } = await team.invite()
    await registerFreshUser(page, '/')
    await page.goto(`/join/${token}`)
    await press(page, 'Use another account')
    await expect(box(page, 'Password')).toBeVisible()
    await expect(heading(page, INVITES)).toBeVisible()
    await expect(box(page, 'Name')).toBeFocused()
    expect((await page.request.get('/api/v1/auth/me', { headers: WEB })).status()).toBe(401)
    expect(await team.members()).toEqual(['Robin Hale'])
  })

  test('joins nobody who signed in from another tab since', async ({ page, request }) => {
    const team = await teamOf(request)
    const { token } = await team.invite()
    await registerFreshUser(page, '/')
    await named(page, 'Owen', 'Park')
    await page.goto(`/join/${token}`)
    await expect(page.getByText('Owen Park')).toBeVisible()
    await signInElsewhere(page)
    await press(page, `Join ${TEAM}`)
    // The page is the other's now, who has no name.
    await expect(box(page, 'Name')).toBeVisible()
    await expect(page.getByText('Owen Park')).toHaveCount(0)
    expect(await team.members()).toEqual(['Robin Hale'])
  })

  test('that does not work says the same, whatever the reason', async ({ page, request }) => {
    const team = await teamOf(request)
    const withdrawn = await team.invite()
    await team.withdraw(withdrawn)
    const cut = (await team.invite()).token.slice(0, 20)
    for (const token of [withdrawn.token, cut, 'x'.repeat(300)]) {
      await page.goto(`/join/${token}`)
      await expect(heading(page, OVER)).toBeVisible()
      await expect(page.getByText('It was used, withdrawn, or older than 7 days.')).toBeVisible()
      expect(pathOf(page).replace(/\/$/, '')).toBe('/join')
    }
    await page.getByRole('link', { name: 'Sign in' }).click()
    await expect(page).toHaveURL(/\/login$/)
  })

  test('whose address was copied after it was opened asks for the link again', async ({
    page,
    request,
    newContext,
    baseURL,
  }) => {
    const { token } = await (await teamOf(request)).invite()
    await page.goto(`/join/${token}`)
    await expect(box(page, 'Name')).toBeVisible()
    const other = await (await newContext({ baseURL: baseURL! })).newPage()
    await other.goto(page.url())
    await expect(heading(other, 'The link is not complete')).toBeVisible()
    await expect(other.getByText('Open the link from the message again.')).toBeVisible()
    await expect(heading(other, OVER)).toHaveCount(0)
    await other.goto(`/join/${token}`)
    await expect(box(other, 'Name')).toBeVisible()
  })

  test('withdrawn while the form was filled in says so, and makes no account', async ({
    page,
    request,
  }) => {
    const team = await teamOf(request)
    const link = await team.invite()
    await page.goto(`/join/${link.token}`)
    await box(page, 'Name').fill('Owen Park')
    await box(page, 'Email').fill(freshEmail())
    await box(page, 'Password').fill(PASSWORD)
    await team.withdraw(link)
    await press(page, 'Create account and join')
    await expect(heading(page, OVER)).toBeFocused()
    expect((await page.request.get('/api/v1/auth/me', { headers: WEB })).status()).toBe(401)
  })

  test('is still good after an email that is taken, by signing in with it', async ({
    page,
    request,
    newContext,
    baseURL,
  }) => {
    const email = await account(request)
    const team = await teamOf((await newContext({ baseURL: baseURL! })).request)
    await page.goto(`/join/${(await team.invite()).token}`)
    await fillNew(page, email)
    await press(page, 'Create account and join')
    await expect(page.getByRole('alert')).toHaveText('That email is already registered')
    await page.getByRole('link', { name: 'Sign in' }).click()
    await expect(heading(page, `Sign in to join ${TEAM}`)).toBeVisible()
    await expect(box(page, 'Email')).toHaveValue(email)
    await box(page, 'Password').fill(PASSWORD)
    await press(page, 'Sign in')
    await box(page, 'Name').fill('Owen Park')
    await press(page, `Join ${TEAM}`)
    await inTeam(page, team.id)
    expect(await team.members()).toEqual(['Robin Hale', 'Owen Park'])
  })

  for (const status of [undefined, 500, 524])
    test(`opens the team when the answer to a new account was ${status ?? 'lost'}`, async ({
      page,
      request,
    }) => {
      const team = await teamOf(request)
      await page.goto(`/join/${(await team.invite()).token}`)
      await fillNew(page, freshEmail())
      await loseAnswer(page, '/auth/register', { status })
      await press(page, 'Create account and join')
      await inTeam(page, team.id)
    })

  test('sends who was not signed in by the lost answer to sign in, and on to the team', async ({
    page,
    context,
    request,
  }) => {
    const team = await teamOf(request)
    const email = freshEmail()
    await page.goto(`/join/${(await team.invite()).token}`)
    await fillNew(page, email)
    await loseAnswer(page, '/auth/register', { then: () => context.clearCookies() })
    await press(page, 'Create account and join')
    await expect(page.getByRole('alert')).toHaveText(
      'No answer from the server. Your account may be ready. Try again, or sign in.',
    )
    await press(page, 'Create account and join')
    const ready = heading(page, 'Your account may be ready')
    await expect(ready).toBeFocused()
    // A reload knows it too, as the invitation itself is over.
    await page.reload()
    await expect(ready).toBeVisible()
    await page.getByRole('link', { name: 'Sign in' }).click()
    await expect(box(page, 'Email')).toHaveValue(email)
    await box(page, 'Password').fill(PASSWORD)
    await press(page, 'Sign in')
    await inTeam(page, team.id)
  })

  test('makes the account at the second press when the first never arrived', async ({
    page,
    request,
  }) => {
    const team = await teamOf(request)
    await page.goto(`/join/${(await team.invite()).token}`)
    await fillNew(page, freshEmail())
    await page.route('**/api/v1/auth/register', (route) => route.abort(), { times: 1 })
    await press(page, 'Create account and join')
    await expect(page.getByRole('alert')).toContainText('Your account may be ready.')
    await press(page, 'Create account and join')
    await inTeam(page, team.id)
  })

  test('says so when the connection goes with the press', async ({ page, context, request }) => {
    const team = await teamOf(request)
    await page.goto(`/join/${(await team.invite()).token}`)
    await fillNew(page, freshEmail())
    await page.route(
      '**/api/v1/auth/register',
      async (route) => {
        await context.setOffline(true)
        await route.abort()
      },
      { times: 1 },
    )
    await press(page, 'Create account and join')
    await expect(page.getByRole('alert')).toContainText('Your account may be ready.')
    await context.setOffline(false)
    await press(page, 'Create account and join')
    await inTeam(page, team.id)
  })

  for (const isReadToo of [true, false])
    test(`opens the team when the answer to "Join" was lost${isReadToo ? '' : ', and the next one'}`, async ({
      page,
      request,
    }) => {
      const team = await teamOf(request)
      await registerFreshUser(page, '/')
      await named(page, 'Owen', 'Park')
      // Another team they are in already is not taken for this one.
      await makeTeam(page, TEAM)
      await page.goto(`/join/${(await team.invite()).token}`)
      await expect(page.getByText('Owen Park')).toBeVisible()
      await loseAnswer(page, '/invitations/join')
      if (!isReadToo) await page.route('**/api/v1/auth/me', (route) => route.abort(), { times: 1 })
      await press(page, `Join ${TEAM}`)
      if (!isReadToo) {
        await expect(page.getByRole('alert')).toHaveText('Can’t reach the server. Try again.')
        await press(page, `Join ${TEAM}`)
      }
      await inTeam(page, team.id)
    })

  test('does not wait for a server that answers nothing, and still opens the team later', async ({
    page,
    request,
  }) => {
    const team = await teamOf(request)
    await registerFreshUser(page, '/')
    await named(page, 'Owen', 'Park')
    await page.goto(`/join/${(await team.invite()).token}`)
    await expect(page.getByText('Owen Park')).toBeVisible()
    const answer = gate()
    await page.route('**/api/v1/auth/me', async (route) => {
      await answer.wait
      await route.continue()
    })
    await loseAnswer(page, '/invitations/join')
    await press(page, `Join ${TEAM}`)
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('button', { name: `Join ${TEAM}` })).toBeEnabled()
    // Pressed again, the invitation is used up: not called over while that answer is awaited.
    await press(page, `Join ${TEAM}`)
    await expect(page.locator('[aria-busy="true"]')).toBeVisible({ timeout: 10_000 })
    await expect(heading(page, OVER)).toHaveCount(0)
    answer.open()
    await inTeam(page, team.id)
  })

  test('that could not be read is not called over', async ({ page, request }) => {
    const team = await teamOf(request)
    const { token } = await team.invite()
    await page.route('**/api/v1/invitations/look', (route) => route.abort())
    await page.goto(`/join/${token}`)
    await expect(page.getByRole('alert')).toHaveText('Can’t reach the server. Try again.')
    await page.unroute('**/api/v1/invitations/look')
    await press(page, 'Try again')
    await expect(heading(page, INVITES)).toBeVisible()
  })

  for (const colorScheme of ['light', 'dark'] as const)
    test(`is taken up on a phone by the keyboard alone, ${colorScheme}`, async ({
      page,
      request,
    }) => {
      const team = await teamOf(request)
      const { token } = await team.invite()
      await page.setViewportSize({ width: 390, height: 844 })
      await page.emulateMedia({ colorScheme })
      await page.goto(`/join/${token}`)
      await expect(heading(page, INVITES)).toBeVisible()
      expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
      for (const [name, text] of [
        ['Name', 'Owen Park'],
        ['Email', freshEmail()],
        ['Password', PASSWORD],
      ] as const) {
        await page.keyboard.press('Tab')
        await expect(box(page, name)).toBeFocused()
        await page.keyboard.type(text)
      }
      await page.keyboard.press('Tab')
      await expect(page.getByRole('button', { name: 'Show password' })).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(page.getByRole('button', { name: 'Create account and join' })).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL((url) => url.pathname === `/t/${team.id}/`)
    })
})
