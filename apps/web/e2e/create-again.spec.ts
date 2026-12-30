import { expect, test, type Page, type Route } from '@playwright/test'
import { apiPost, makeProject, registerFreshUser, serverTasks, WEB } from './helpers'

/**
 * A form that writes in more than one request, sent again after a later one failed: what the first
 * request made is finished, and nothing is made twice.
 */
const box = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true })
const names = async (page: Page, what: 'people' | 'organisations') => {
  const res = await page.request.get(`/api/v1/${what}`, { headers: WEB })
  return ((await res.json()) as Record<string, { name: string }[]>)[what]!.map((x) => x.name).sort()
}
/** The first write of `method` to `url` fails; the rest go through. */
async function failOnce(page: Page, url: RegExp, method: string) {
  let failed = false
  await page.route(url, (route: Route) => {
    if (failed || route.request().method() !== method) return route.continue()
    failed = true
    return route.fulfill({ status: 500, body: '' })
  })
}

test('a person whose roles were not saved is not made again, nor is their organisation', async ({
  page,
}) => {
  await registerFreshUser(page)
  await failOnce(page, /\/people\/[^/]+\/roles$/, 'PUT')
  await page.goto('/people/new')
  await box(page, 'Given name').fill('Mira')
  await page.getByRole('button', { name: 'Another role' }).click()
  await page.getByRole('combobox', { name: 'Organisation of role 1' }).fill('Harbour Ltd')
  await page.getByRole('button', { name: 'Create person' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await box(page, 'Family name').fill('Holt')
  await page.getByRole('button', { name: 'Create person' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Mira Holt' })).toBeVisible()
  expect(await names(page, 'people')).toEqual(['Mira Holt'])
  expect(await names(page, 'organisations')).toEqual(['Harbour Ltd'])
})

test('two roles at one new organisation make it once', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/people/new')
  await box(page, 'Given name').fill('Mira')
  for (const n of [1, 2]) {
    await page.getByRole('button', { name: 'Another role' }).click()
    await page.getByRole('combobox', { name: `Organisation of role ${n}` }).fill('Harbour Ltd')
  }
  await page.getByRole('button', { name: 'Create person' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Mira' })).toBeVisible()
  expect(await names(page, 'organisations')).toEqual(['Harbour Ltd'])
})

test('an organisation that was not linked to its project is not made again', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  await failOnce(page, /\/relations$/, 'POST')
  await page.goto(`/organisations/new?project=${pid}`)
  await box(page, 'Name').fill('Harbour Ltd')
  const create = page.getByRole('button', { name: /^Create organisation/ })
  await create.click()
  await expect(page.getByRole('alert')).toBeVisible()
  await create.click()
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}$`))
  await expect(page.getByRole('main')).toContainText('Harbour Ltd')
  expect(await names(page, 'organisations')).toEqual(['Harbour Ltd'])
})

test('a task that was not connected to its person is not made again', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const person = await apiPost(page, '/people', { givenName: 'Ann' })
  await failOnce(page, /\/connections$/, 'POST')
  await page.goto(`/people/${person.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Ann' })).toBeVisible()
  await page.locator('body').press('l')
  const window = page.getByRole('dialog', { name: 'Connect to Ann' })
  await window.getByRole('searchbox').fill('Call Ann')
  await window.getByRole('button', { name: 'New task “Call Ann”' }).click()
  const dialog = page.getByRole('dialog', { name: 'New task' })
  await dialog.getByRole('button', { name: /^Project/ }).click()
  await page.getByRole('menuitemradio', { name: 'Atlas' }).click()
  await dialog.getByLabel('Title').press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('The task is made. Couldn’t connect it to Ann')).toBeVisible()
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('region', { name: 'Connections' })).toContainText('Call Ann')
  expect((await serverTasks(page, pid)).map((t) => t.title)).toEqual(['Call Ann'])
})
