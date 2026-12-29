import { expect, test } from '@playwright/test'
import { logOut, signUpThroughForm } from './helpers'

test('register, stay signed in across a reload, then log out', async ({ page, context }) => {
  const email = await signUpThroughForm(page)

  // The workspace id is not on the page, so it is read from the API.
  await expect(page.getByTestId('current-user')).toHaveAccessibleName(`Account: ${email}`)
  const me = await page.request.get('/api/v1/auth/me')
  expect(me.ok()).toBe(true)
  expect((await me.json()).workspaceId).toBeTruthy()

  // Still signed in after a reload: the cookie carries the session.
  await page.reload()
  await expect(page.getByTestId('current-user')).toHaveAccessibleName(`Account: ${email}`)

  // The session cookie must really be in the browser jar (otherwise the next assertion
  // would pass vacuously), and the jar must mark it HttpOnly.
  const session = (await context.cookies()).find((c) => c.name === 'ctws_session')
  expect(session).toBeDefined()
  expect(session!.httpOnly).toBe(true)

  expect(await page.evaluate(() => document.cookie)).not.toContain('ctws_session')

  await logOut(page)
  await expect(page.getByLabel('Email')).toBeVisible()

  await page.reload()
  await expect(page.getByLabel('Email')).toBeVisible()
})

// A write to the account that is answered after signing out does not sign the page back in.
test('signing out stays signed out when an earlier write lands after it', async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/api/v1/auth/me', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    const answer = await route.fetch()
    await held
    await route.fulfill({ response: answer })
  })
  const theme = page.waitForRequest(
    (r) => r.method() === 'PATCH' && r.url().endsWith('/api/v1/auth/me'),
  )
  await signUpThroughForm(page)
  // A new account takes the browser's theme: that write is on its way.
  await theme
  await logOut(page)
  await expect(page.getByLabel('Email')).toBeVisible()
  release()
  await page.waitForLoadState('networkidle')
  await expect(page.getByLabel('Email')).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/login')
})

// The status check alone would pass for any 200, so the app must also have rendered.
test('a deep client-side route returns the SPA, not a 404', async ({ page }) => {
  const response = await page.goto('/some/deep/route')
  expect(response?.status()).toBe(200)
  expect(response?.headers()['content-type']).toContain('text/html')
  await expect(page.getByLabel('Email')).toBeVisible()
})

test('GET /api/v1/health returns JSON, not the SPA shell', async ({ request }) => {
  const res = await request.get('/api/v1/health')
  expect(res.status()).toBe(200)
  expect(res.headers()['content-type']).toContain('application/json')
  const body = (await res.json()) as Record<string, unknown>
  expect(Object.keys(body).sort()).toEqual(['commit', 'database', 'status', 'storage', 'version'])
  // This stack runs Garage beside the api, so photos must be reachable, not just configured.
  expect(body).toMatchObject({
    status: 'ok',
    version: expect.stringMatching(/^(v\d+\.\d+\.\d+|dev)$/),
    storage: 'ready',
  })
  expect(body.commit === null || /^[0-9a-f]{8}$/.test(String(body.commit))).toBe(true)
})
