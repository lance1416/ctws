import { expect, test, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  dayInZone,
  makeProject,
  makeTask,
  registerFreshUser,
  WEB,
} from './helpers'

/** What the panel at the side shows, by the name at its head. */
const panel = (page: Page, name: string) =>
  page.getByRole('complementary').getByRole('heading', { name, exact: true })

test.use({ viewport: { width: 1440, height: 900 } })

test('Today and the Workbench: the project and the parent under a task open', async ({ page }) => {
  await registerFreshUser(page, '/')
  const project = await makeProject(page, 'Move house')
  const parent = await makeTask(page, project, 'Pack')
  const today = dayInZone(await accountZone(page))
  await makeTask(page, project, 'Pack the books', {
    projectId: project,
    parentId: parent,
    scheduledOn: today,
  })
  await makeTask(page, project, 'Call the movers', { scheduledOn: today })
  await page.goto('/today')
  const main = page.getByRole('main')
  await expect(
    main.locator('[data-row-path]').getByRole('link', { name: 'Move house', exact: true }).first(),
  ).toHaveAttribute('href', `/projects/${project}`)
  await main.locator('[data-row-path]').getByRole('link', { name: 'Pack', exact: true }).click()
  await expect(
    page.getByRole('complementary').getByText('Pack', { exact: true }).first(),
  ).toBeVisible()
})

test('a person’s work opens the organisation', async ({ page }) => {
  await registerFreshUser(page, '/')
  const firm = await apiPost(page, '/organisations', { name: 'Monzo' })
  const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
  await page.request.put(`/api/v1/people/${priya.id as string}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: firm.id, title: 'Engineer' }] },
  })
  await page.goto(`/people/${priya.id as string}`)
  await page.getByRole('region', { name: 'Work' }).getByRole('link', { name: 'Monzo' }).click()
  await expect(panel(page, 'Monzo')).toBeVisible()
})

test('a task’s panel opens its project and what it waits on', async ({ page }) => {
  await registerFreshUser(page, '/')
  const project = await makeProject(page, 'Move house')
  const sign = await makeTask(page, project, 'Sign the lease')
  const pack = await makeTask(page, project, 'Pack')
  const res = await page.request.put(`/api/v1/tasks/${pack}/dependencies/${sign}`, { headers: WEB })
  expect(res.ok(), await res.text()).toBe(true)
  await page.goto(`/projects/${project}?task=${pack}`)
  await expect(
    page.locator('[data-detail-path]').getByRole('link', { name: 'Move house' }),
  ).toHaveAttribute('href', `/projects/${project}`)
  await page.locator('[data-blocked-by]').getByRole('link', { name: 'Sign the lease' }).click()
  await expect(page.getByRole('complementary').getByText('Sign the lease').first()).toBeVisible()
})
