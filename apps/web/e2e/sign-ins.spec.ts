import { TZDate } from '@date-fns/tz'
import { type Browser, expect, type Page } from '@playwright/test'
import { format } from 'date-fns'
import {
  freshEmail,
  makeAdmin,
  makeTeam,
  nameAccount,
  PASSWORD,
  registerFreshUser,
  serverSaysNow,
  sidewaysScroll,
  signInLines,
  test,
  WEB,
} from './helpers'
import { PHONE, undersized } from './targets'

// The list is of the whole server, which other specs sign in to meanwhile: each test looks for an
// account of its own, and takes no number of the whole.
const ZONE = 'Europe/London'
/** Taken once: the lines are put by it, and the page has its noon for the present. */
const TODAY = format(new TZDate(new Date(), ZONE), 'yyyy-MM-dd')
test.use({ timezoneId: ZONE, viewport: { width: 1440, height: 900 } })

const LINES = [
  {
    what: 'signed_in',
    days: 0,
    time: '14:02',
    address: '198.51.100.201',
    browser: 'Firefox on Windows',
  },
  {
    what: 'password_reset',
    days: 0,
    time: '14:01',
    address: '198.51.100.201',
    browser: 'Firefox on Windows',
  },
  {
    what: 'sign_in_refused',
    days: 1,
    time: '11:52',
    address: '2001:db8:4f1a:22:9c0e:5d11:7ab3:61f4',
    browser: 'Safari on iPhone',
  },
]

/** Another account, who did `lines` and nothing else. */
async function somebody(browser: Browser, lines = LINES) {
  const context = await browser.newContext({ timezoneId: ZONE })
  const page = await context.newPage()
  const email = await registerFreshUser(page, '/')
  const name = `Owen ${email.split('-').at(-1)!.split('@')[0]}`
  await nameAccount(page, name)
  await context.close()
  signInLines(email, { zone: ZONE, today: TODAY }, lines)
  return { email, name }
}

async function asAdmin(page: Page) {
  await serverSaysNow(page, `${TODAY}T12:00:00Z`)
  const email = await registerFreshUser(page, '/')
  makeAdmin(email)
  await nameAccount(page, 'Robin Hale')
  return email
}

const rows = (page: Page) => page.locator('[data-sign-in]')
const cells = (page: Page, at: number) => rows(page).nth(at).getByRole('cell')
const find = (page: Page) => page.getByRole('searchbox', { name: 'Find an account or an address' })
const filters = (page: Page) => page.getByRole('group', { name: 'Filters' })
const main = (page: Page) => page.getByRole('main')
const title = (page: Page) => page.getByRole('heading', { level: 1 })

test('the admin sees who did what, when and from where', async ({ page, browser }) => {
  const { email, name } = await somebody(browser)
  await asAdmin(page)
  await page.goto('/settings')
  const sections = page.getByRole('navigation', { name: 'Settings sections' })
  await sections.getByRole('link', { name: 'Sign-ins' }).click()
  await expect(page).toHaveURL(/\/settings\/sign-ins$/)
  await expect(title(page)).toHaveText('Sign-ins')
  await expect(page.locator('[data-total]:visible')).toHaveText(/^[\d,]+$/)
  await expect(main(page)).toContainText(
    'Sign-ins, passwords, invitations and teams of the last 90 days. Only the admin sees this page.',
  )
  await expect(page.getByRole('columnheader')).toHaveText([
    'Time',
    'What',
    'Account',
    'About',
    'Address',
    'Browser',
  ])

  await find(page).fill(email)
  await expect(rows(page)).toHaveCount(3)
  const reset = rows(page).filter({ hasText: 'Set a new password with a link' })
  await expect(reset.getByRole('cell')).toHaveText([
    '14:01',
    'Set a new password with a link',
    new RegExp(`${name}$`),
    '',
    '198.51.100.201',
    'Firefox on Windows',
  ])
  await expect(page.getByRole('rowgroup', { name: 'Yesterday' })).toContainText('Sign-in refused')
  await expect(page.locator('[data-count]')).toHaveText(['2', '1'])
  await expect(main(page)).toContainText(/3 of [\d,]+/)

  // Cut where it does not fit, and whole with the focus.
  const long = page.getByText('2001:db8:4f1a:22:9c0e:5d11:7ab3:61f4')
  const isCut = () => long.evaluate((el) => el.scrollWidth > el.clientWidth)
  expect(await isCut()).toBe(true)
  await long.focus()
  expect(await isCut()).toBe(false)
})

test('a filter, and the way back to all', async ({ page, browser }) => {
  const { name } = await somebody(browser)
  await asAdmin(page)
  await page.goto('/settings/sign-ins')
  await find(page).fill(name)
  await expect(rows(page)).toHaveCount(3)
  const refused = filters(page).getByRole('button', { name: 'Refused' })
  await refused.click()
  await expect(refused).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(page)).toHaveCount(1)
  await expect(cells(page, 0).nth(1)).toHaveText('Sign-in refused')
  await expect(page).toHaveURL(/what=sign_in_refused/)

  await filters(page).getByRole('button', { name: 'What', exact: true }).click()
  await page.getByRole('option', { name: /^Set a new password with a link/ }).click()
  await expect(refused).toHaveAttribute('aria-pressed', 'false')
  await expect(cells(page, 0).nth(1)).toHaveText('Set a new password with a link')

  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page).toHaveURL(/\/settings\/sign-ins$/)
  await expect(find(page)).toHaveValue('')

  await filters(page).getByRole('button', { name: 'Account', exact: true }).click()
  await page.getByRole('option', { name }).click()
  await expect(rows(page)).toHaveCount(3)
  await find(page).fill('no such account')
  await expect(main(page)).toContainText('No sign-in matches “no such account” with these filters.')
})

test('more than fit on a page come with a press each', async ({ page, browser }) => {
  const line = { what: 'signed_in', address: '203.0.113.24', browser: 'Chrome on Mac' }
  const { email } = await somebody(
    browser,
    Array.from({ length: 120 }, (_, i) => ({
      ...line,
      days: 2 + Math.floor(i / 60),
      time: `10:${String(59 - (i % 60)).padStart(2, '0')}`,
    })),
  )
  await asAdmin(page)
  await page.goto(`/settings/sign-ins?q=${email}`)
  const more = main(page).getByRole('button', { name: 'Show more' })
  await expect(rows(page)).toHaveCount(50)
  await expect(main(page)).toContainText('50 of 120 shown')
  // A day says all that it has, not what is on the page.
  await expect(page.locator('[data-count]').first()).toHaveText('60')

  await page.route(
    '**/admin/trace?*cursor=*',
    (route) => route.fulfill({ status: 400, json: {} }),
    { times: 1 },
  )
  await more.press('Enter')
  const again = main(page).getByRole('button', { name: 'Try again' })
  await expect(main(page)).toContainText('Couldn’t load the rest. 50 of 120 shown')
  await again.press('Enter')
  await expect(rows(page)).toHaveCount(100)
  await more.press('Enter')
  await expect(rows(page)).toHaveCount(120)
  await expect(more).toHaveCount(0)
  await expect(page.getByText('120 of 120 shown')).toBeFocused()
})

test('a refused sign-in is there without what was typed', async ({ page, newContext }) => {
  const email = await asAdmin(page)
  const other = await (await newContext()).newPage()
  const typed = freshEmail()
  await other.goto('/login')
  for (const who of [typed, email]) {
    await other.getByLabel('Email').fill(who)
    await other.getByLabel('Password', { exact: true }).fill(`${PASSWORD} no`)
    const answer = other.waitForResponse('**/auth/login')
    await other.getByRole('button', { name: 'Sign in' }).click()
    expect((await answer).status()).toBe(401)
  }
  await page.goto(`/settings/sign-ins?what=sign_in_refused&q=${email}`)
  await expect(rows(page)).toHaveCount(1)
  await expect(cells(page, 0).nth(2)).toHaveText(/You$/)
  await expect(cells(page, 0).last()).toHaveText('Chrome on Linux')
  await page.goto('/settings/sign-ins?account=unknown')
  await expect(cells(page, 0).nth(2)).toHaveText('Unknown account')
  await expect(page.getByText(typed)).toHaveCount(0)
  await find(page).fill(typed)
  await expect(main(page)).toContainText(`No sign-in matches “${typed}”`)
})

test('a team is said by its name and its colour', async ({ page }) => {
  const email = await asAdmin(page)
  const team = await makeTeam(page, 'Marsh Lane')
  const made = await page.request.post('/api/v1/teams/this/invitations', {
    headers: { ...WEB, 'x-ctws-workspace': team },
  })
  expect(made.status(), await made.text()).toBe(201)
  await page.goto(`/settings/sign-ins?q=${email}&what=invited`)
  await expect(rows(page)).toHaveCount(1)
  await expect(cells(page, 0).nth(1)).toHaveText('Made an invitation link')
  await expect(cells(page, 0).nth(3)).toHaveText('Marsh Lane', { useInnerText: true })
})

test('a member has no such page', async ({ page }) => {
  await registerFreshUser(page, '/')
  await page.goto('/settings/sign-ins')
  await expect(page).toHaveURL(/\/settings\/profile$/)
  const sections = page.getByRole('navigation', { name: 'Settings sections' })
  await expect(sections.getByRole('link', { name: 'Sign-ins' })).toHaveCount(0)
})

test('a list that does not load says so, and loads with a press', async ({ page }) => {
  await asAdmin(page)
  await page.route('**/admin/trace*', (route) => route.fulfill({ status: 400, json: {} }))
  await page.goto('/settings/sign-ins')
  await expect(page.getByRole('alert')).toHaveText('Couldn’t load the sign-ins.')
  await expect(find(page)).toHaveCount(0)
  await expect(page.locator('[data-total]')).toHaveCount(0)
  await page.unroute('**/admin/trace*')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(rows(page).first()).toBeVisible()
  await expect(find(page)).toBeVisible()
})

test('between a phone and a wide screen all of a line is there', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  const { email } = await somebody(browser)
  await asAdmin(page)
  await page.goto(`/settings/sign-ins?q=${email}`)
  await expect(rows(page)).toHaveCount(3)
  for (const text of ['2001:db8:4f1a:22:9c0e:5d11:7ab3:61f4', 'Safari on iPhone'])
    await expect(page.getByText(text)).toBeInViewport({ ratio: 1 })
  expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
})

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true })

  test('each is a card with all that is known', async ({ page, browser }) => {
    const { email, name } = await somebody(browser)
    await asAdmin(page)
    await page.goto('/settings')
    await main(page).getByRole('link', { name: 'Sign-ins' }).click()
    await find(page).fill(email)
    await expect(rows(page)).toHaveCount(3)
    const refused = rows(page).filter({ hasText: 'Sign-in refused' })
    for (const text of ['11:52', name, '2001:db8:4f1a:22:9c0e:5d11:7ab3:61f4', 'Safari on iPhone'])
      await expect(refused).toContainText(text)
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
    expect(await undersized(page)).toEqual([])
    await main(page).getByRole('link', { name: 'Settings' }).click()
    await expect(title(page)).toHaveText('Settings')
  })
})
