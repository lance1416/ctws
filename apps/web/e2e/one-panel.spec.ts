import { expect, test, type Page } from '@playwright/test'
import { dayOffset } from './days'
import { apiPost, makeProject, makeTask, openRow, registerFreshUser, WEB } from './helpers'

/** One panel at a time beside a page: what is opened from inside it takes its place. */

/** The panels in sight. */
const panels = (page: Page) =>
  page
    .getByRole('dialog', { name: 'Task details' })
    .or(page.getByRole('complementary', { name: 'Inspector' }))
const shows = async (page: Page, title: string) => {
  await expect(panels(page)).toHaveCount(1)
  await expect(panels(page).getByRole('textbox', { name: 'Title' })).toHaveValue(title)
}
const wayBack = (page: Page, to: string) =>
  panels(page).locator('[data-panel-head]').getByRole('button', { name: to })
const inPanel = (page: Page, name: string) =>
  panels(page)
    .getByRole('link', { name, exact: true })
    .or(panels(page).getByRole('button', { name, exact: true }))
    .first()

async function world(page: Page) {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Moving')
  const parent = await makeTask(page, project, 'Book the van', {
    dueAt: `${dayOffset(1)}T12:00:00.000Z`,
  })
  await makeTask(page, project, 'Compare prices', {}, parent)
  await makeTask(page, project, 'Pack the books')
  const boxes = await makeTask(page, project, 'Count the boxes')
  const edge = await page.request.put(`/api/v1/tasks/${parent}/dependencies/${boxes}`, {
    headers: WEB,
  })
  expect(edge.status()).toBe(204)
  const ben = await apiPost(page, '/people', { givenName: 'Ben', familyName: 'Marsh' })
  const org = await apiPost(page, '/organisations', { name: 'Van Hire' })
  for (const to of [
    { type: 'person', id: ben.id },
    { type: 'organisation', id: org.id },
  ])
    await apiPost(page, '/relations', { from: { type: 'task', id: parent }, to })
  return { project, parent, org }
}

for (const width of [1440, 1100])
  for (const where of ['project', 'Tasks'] as const)
    test(`from a task’s panel each thing opens in its place, on ${where} at ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      const { project } = await world(page)
      await page.goto(where === 'project' ? `/projects/${project}` : '/tasks')
      const row = page.getByRole('main').locator('[data-row-title]').filter({ hasText: 'Pack the' })
      await openRow(page, 'Book the van')
      await shows(page, 'Book the van')
      const still = await row.first().boundingBox()

      for (const name of ['Compare prices', 'Count the boxes']) {
        await inPanel(page, name).click()
        await shows(page, name)
        expect(await row.first().boundingBox()).toEqual(still)
        await wayBack(page, 'Book the van').click()
        await shows(page, 'Book the van')
        await expect(inPanel(page, name)).toBeFocused()
      }
      await panels(page).getByRole('link', { name: 'Ben Marsh', exact: true }).click()
      await expect(panels(page)).toHaveCount(1)
      await expect(panels(page).getByRole('heading', { name: 'Ben Marsh' })).toBeVisible()
      await page.keyboard.press('Alt+ArrowLeft')
      await shows(page, 'Book the van')

      // The browser's own Back, and the address loaded again.
      await inPanel(page, 'Compare prices').click()
      await shows(page, 'Compare prices')
      await page.goBack()
      await shows(page, 'Book the van')
      await inPanel(page, 'Compare prices').click()
      await shows(page, 'Compare prices')
      await page.reload()
      await shows(page, 'Compare prices')
      await expect(wayBack(page, 'Book the van')).toBeVisible()
      // Its parent's name leads back too, not to a second one of it.
      await panels(page)
        .locator('[data-detail-path]')
        .getByRole('button', { name: 'Book the van' })
        .click()
      await shows(page, 'Book the van')
      await expect(page).not.toHaveURL(/inspect=/)

      // Esc closes it in one press, and the row it was opened from has the focus.
      await inPanel(page, 'Compare prices').click()
      await shows(page, 'Compare prices')
      await page.keyboard.press('Escape')
      await expect(panels(page)).toHaveCount(0)
      await expect(page).not.toHaveURL(/inspect=|task=/)
      await expect(page.getByRole('button', { name: 'Task: Book the van' })).toBeFocused()

      // A row of the page takes the place of what is open, with nothing to go back to.
      await openRow(page, 'Book the van')
      await inPanel(page, 'Compare prices').click()
      await shows(page, 'Compare prices')
      await openRow(page, 'Pack the books')
      await shows(page, 'Pack the books')
      await expect(page).not.toHaveURL(/inspect=/)
    })

test('from a day’s panel over the calendar an entry opens in its place', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 })
  await world(page)
  const day = dayOffset(1)
  await page.goto(`/calendar?day=${day}`)
  const ofDay = page.locator('[data-detail-mode]')
  await expect(ofDay).toBeVisible()
  const entry = ofDay
    .getByRole('button', { name: /Book the van/ })
    .or(ofDay.getByRole('link', { name: /Book the van/ }))
  await entry.first().click()
  await shows(page, 'Book the van')
  await expect(ofDay).toBeHidden()
  await panels(page).locator('[data-panel-head]').getByTitle('Back  Alt ←').click()
  await expect(panels(page)).toHaveCount(0)
  await expect(ofDay).toBeVisible()
  await entry.first().click()
  await shows(page, 'Book the van')
  await inPanel(page, 'Compare prices').click()
  await shows(page, 'Compare prices')
  await wayBack(page, 'Book the van').click()
  await shows(page, 'Book the van')
  await page.reload()
  await shows(page, 'Book the van')
  await expect(ofDay).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(panels(page)).toHaveCount(0)
  await expect(ofDay).toHaveCount(0)
})

for (const where of ['Workbench', 'organisation'] as const)
  test(`a subtask opens in its parent’s place, on ${where}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const { org } = await world(page)
    await page.goto(where === 'Workbench' ? '/' : `/organisations/${org.id}`)
    await page
      .getByRole('main')
      .getByRole('link', { name: /Book the van/ })
      .first()
      .click()
    await shows(page, 'Book the van')
    await inPanel(page, 'Compare prices').click()
    await shows(page, 'Compare prices')
    await wayBack(page, 'Book the van').click()
    await shows(page, 'Book the van')
    await page.keyboard.press('Escape')
    await expect(panels(page)).toHaveCount(0)
  })
