import { expect, test, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, sidewaysScroll, WEB } from './helpers'

/** A task's panel lists what it is connected to as every page does. */
const panel = (page: Page) =>
  page
    .getByRole('dialog', { name: 'Task details' })
    .or(page.getByRole('complementary', { name: 'Inspector' }))
const connections = (page: Page) => panel(page).getByRole('region', { name: 'Connections' })
const count = (page: Page) => connections(page).locator('[data-count]')

for (const width of [1440, 1100, 390])
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 844 } })
    const item = (page: Page, name: string | RegExp) =>
      width === 390
        ? page.getByRole('dialog').getByRole('button', { name })
        : page.getByRole('menuitem', { name })

    test('two tasks connected say why on both, and what is taken off can come back', async ({
      page,
    }) => {
      await registerFreshUser(page)
      const project = await makeProject(page, 'Job hunt')
      const one = await makeTask(page, project, 'Prepare the interview')
      const two = await makeTask(page, project, 'Ask Priya for a referral')
      await page.goto(`/projects/${project}?task=${one}`)
      await expect(connections(page)).toContainText('Nothing yet')

      await connections(page)
        .getByRole('button', { name: /^Connect/ })
        .click()
      const window = page.getByRole('dialog', { name: 'Connect to Prepare the interview' })
      await window.getByRole('searchbox').fill('Ask Priya')
      await window.getByRole('button', { name: /Ask Priya for a referral/ }).click()
      await window.getByRole('textbox', { name: /^Reason/ }).fill('She knows the panel')
      await page.keyboard.press('Enter')
      await expect(window).toHaveCount(0)
      const toast = page.locator('[data-toast]')
      await expect(toast).toContainText('Connected to “Ask Priya for a referral”')
      const row = connections(page).getByRole('listitem')
      await expect(row).toContainText('She knows the panel')
      expect((await sidewaysScroll(page)).doc).toBeLessThanOrEqual(0)

      await toast.getByRole('button', { name: 'Undo' }).click()
      await expect(row).toHaveCount(0)

      await apiPost(page, '/relations', {
        from: { type: 'task', id: one },
        to: { type: 'task', id: two },
        note: 'She knows the panel',
      })
      // The other end says it too.
      await page.goto(`/projects/${project}?task=${two}`)
      await expect(row).toContainText('Prepare the interview')
      await expect(row).toContainText('She knows the panel')

      await connections(page)
        .getByRole('button', { name: 'More for Prepare the interview' })
        .click()
      await item(page, 'Disconnect').click()
      await expect(count(page)).toHaveText('0')
      await expect(toast).toContainText('Disconnected from “Prepare the interview”')
      expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
      await toast.getByRole('button', { name: 'Undo' }).click()
      await expect(row).toContainText('She knows the panel')
    })

    test('all of a kind are shown in the panel, and the page keeps its address', async ({
      page,
    }) => {
      await registerFreshUser(page)
      const project = await makeProject(page, 'Job hunt')
      const task = await makeTask(page, project, 'Prepare the interview')
      for (let i = 0; i < 9; i++) {
        const book = await apiPost(page, '/reading', { kind: 'book', title: `Book ${i}` })
        await apiPost(page, '/relations', {
          from: { type: 'reading', id: book.id },
          to: { type: 'task', id: task },
        })
      }
      await page.goto(`/projects/${project}?task=${task}`)
      await expect(count(page)).toHaveText('9')
      const before = page.url()
      await connections(page)
        .getByRole('button', { name: /^All 9/ })
        .click()
      await expect(connections(page).getByRole('listitem')).toHaveCount(9)
      expect(page.url()).toBe(before)
    })
  })

test('what the panel has a line for is not listed again', async ({ page }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Job hunt')
  const one = await makeTask(page, project, 'Prepare the interview')
  const two = await makeTask(page, project, 'Book the train')
  const waits = await page.request.put(`/api/v1/tasks/${two}/dependencies/${one}`, { headers: WEB })
  expect(waits.ok(), await waits.text()).toBe(true)
  await page.goto(`/projects/${project}?task=${one}`)
  await expect(panel(page).locator('[data-blocks]')).toContainText('Book the train')
  await expect(count(page)).toHaveText('0')
})
