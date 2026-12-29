import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  dayInZone,
  makeProject,
  makeReading,
  PASSWORD,
  registerFreshUser,
} from './helpers'
import { addDays } from '@ctws/core/day'

/**
 * The server cannot be reached while the browser has a connection: each form says so in words, not
 * in the browser's ("Failed to fetch") or the proxy's, keeps what was typed, and goes through when
 * pressed again.
 */
const UNREACHABLE = 'Can’t reach the server. Try again.'

type Made = { project: string; person: string; org: string; book: string; meeting: string }
type Form = {
  at: (made: Made) => string
  field: (page: Page) => Locator
  submit: (page: Page) => Promise<void>
}

const press = (name: string | RegExp) => async (page: Page) =>
  page
    .getByRole('button', { name, exact: typeof name === 'string' })
    .last()
    .click()

const FORMS: Record<string, Form> = {
  'a new project': {
    at: () => '/projects/new',
    field: (page) => page.getByRole('textbox', { name: /^Name/ }).first(),
    submit: press(/^Create/),
  },
  'a project’s edit': {
    at: (m) => `/projects/${m.project}/edit`,
    field: (page) => page.getByRole('textbox', { name: /^Name/ }).first(),
    submit: press(/^Save/),
  },
  'a new person': {
    at: () => '/people/new',
    field: (page) => page.getByRole('textbox', { name: /First name|Given name/ }).first(),
    submit: press(/^(Create|Add|Save)/),
  },
  'a person’s edit': {
    at: (m) => `/people/${m.person}/edit`,
    field: (page) => page.getByRole('textbox', { name: /First name|Given name/ }).first(),
    submit: press(/^Save/),
  },
  'a new organisation': {
    at: () => '/organisations/new',
    field: (page) => page.getByRole('textbox', { name: /^Name/ }).first(),
    submit: press(/^(Create|Add|Save)/),
  },
  'an organisation’s edit': {
    at: (m) => `/organisations/${m.org}/edit`,
    field: (page) => page.getByRole('textbox', { name: /^Name/ }).first(),
    submit: press(/^Save/),
  },
  'a reading item’s edit': {
    at: (m) => `/reading/${m.book}/edit`,
    field: (page) => page.getByRole('textbox', { name: /^Title/ }).first(),
    submit: press(/^Save/),
  },
  'a meeting’s edit': {
    at: (m) => `/meetings/${m.meeting}/edit`,
    field: (page) => page.getByRole('textbox', { name: /^(Title|Name)/ }).first(),
    submit: press(/^Save/),
  },
}

for (const why of ['nothing answers', 'only the proxy answers'] as const)
  for (const [name, form] of Object.entries(FORMS))
    test(`${name}, when ${why}`, async ({ page }) => {
      await registerFreshUser(page)
      const zone = await accountZone(page)
      const made: Made = {
        project: await makeProject(page, 'Atlas'),
        person: (await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })).id,
        org: (await apiPost(page, '/organisations', { name: 'Stripe' })).id,
        book: await makeReading(page, { kind: 'book', title: 'Dune' }),
        meeting: (
          await apiPost<{ meetingId: string }>(page, '/meetings', {
            title: 'Standup',
            startsLocal: `${addDays(dayInZone(zone), 1)}T09:30`,
            timeZone: zone,
            durationMinutes: 30,
          })
        ).meetingId,
      }
      await page.goto(form.at(made))
      let writes = 0
      await page.route('**/api/v1/**', async (r) => {
        if (r.request().method() === 'GET') return r.fallback()
        writes++
        if (why === 'nothing answers') await r.abort('connectionrefused')
        else
          await r.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad Gateway</h1>' })
      })
      const field = form.field(page)
      await field.fill('Zephyr')
      await form.submit(page)
      await expect(page.getByRole('alert').filter({ hasText: UNREACHABLE })).toBeVisible()
      await expect(field).toHaveValue('Zephyr')
      expect(writes).toBeGreaterThan(0)
      // Pressed again once it is back.
      await page.unroute('**/api/v1/**')
      await form.submit(page)
      await expect(page).not.toHaveURL(new RegExp(`${form.at(made)}$`))
      await expect(page.getByText('Zephyr').first()).toBeVisible()
    })

const noAnswer = (page: Page) =>
  page.route('**/api/v1/**', (r) =>
    r.request().method() === 'GET' ? r.fallback() : r.abort('connectionrefused'),
  )
const said = (page: Page) => page.getByRole('alert').filter({ hasText: UNREACHABLE })

test('signing in', async ({ page }) => {
  await page.goto('/login')
  await noAnswer(page)
  await page.getByLabel('Email').fill('mira@example.com')
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(said(page)).toBeVisible()
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue(PASSWORD)
})

test('a delete', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  await page.goto(`/people/${id}/edit`)
  await noAnswer(page)
  await page.getByRole('button', { name: 'Delete Mira Chen' }).click()
  const ask = page.getByRole('alertdialog')
  await ask.getByRole('button', { name: 'Delete Mira Chen' }).click()
  await expect(said(page)).toBeVisible()
  await page.unroute('**/api/v1/**')
  await page.getByRole('button', { name: 'Delete Mira Chen' }).click()
  await ask.getByRole('button', { name: 'Delete Mira Chen' }).click()
  await expect(page).toHaveURL(/\/people$/)
})

test('a folder’s name', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/notes')
  await noAnswer(page)
  await page.getByRole('button', { name: 'New folder' }).first().click()
  const name = page.getByRole('textbox', { name: 'New folder' })
  await name.fill('Moving')
  await name.press('Enter')
  await expect(page.getByText(UNREACHABLE)).toBeVisible()
  await expect(name).toHaveValue('Moving')
})
