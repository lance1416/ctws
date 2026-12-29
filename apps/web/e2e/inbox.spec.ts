import { expect, test, type Page } from '@playwright/test'
import { accountZone, dayInZone, makeProject, makeTask, registerFreshUser, WEB } from './helpers'

/** The inbox: a list of tasks without a project, each decided where it stands. */

async function seed(page: Page, titles: string[]) {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Job hunt')
  const res = await page.request.get('/api/v1/projects', { headers: WEB })
  const { projects } = (await res.json()) as { projects: { id: string; isInbox: boolean }[] }
  const inbox = projects.find((p) => p.isInbox)!.id
  for (const title of titles) await makeTask(page, inbox, title)
  await page.goto(`/projects/${inbox}`)
  return { inbox, project }
}

const tasksIn = async (page: Page, projectId: string) => {
  const res = await page.request.get(`/api/v1/tasks?projectId=${projectId}`, { headers: WEB })
  return (
    (await res.json()) as {
      tasks: { title: string; status: string; dueAt: string | null; scheduledOn: string | null }[]
    }
  ).tasks
}

test('the inbox has its own columns and nothing that a project has', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await seed(page, ['Renew the passport', 'Call the dentist'])
  await expect(page.locator('[data-tree-head] > span')).toHaveText([
    'Name',
    'Project',
    'Planned',
    'Due',
    'Captured',
    '',
  ])
  const head = page.getByRole('region', { name: 'Project at a glance' })
  await expect(head).toContainText('Tasks without a project.')
  await expect(head.locator('[data-total]')).toHaveText('2')
  await expect(head.getByRole('button', { name: /^New task/ })).toBeVisible()
  await expect(page.locator('[data-pinned-resources]')).toHaveCount(0)
  // Nothing is linked to it, so no block asks for something.
  for (const kind of ['Meetings', 'People', 'Notes', 'Resources'])
    await expect(page.getByRole('main').getByRole('region', { name: kind })).toHaveCount(0)
  // When it was captured is a column's to say, once.
  await expect(page.locator('[data-row-age]')).toHaveCount(0)
})

test('a day is chosen in the row, and the row does not open', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { inbox } = await seed(page, ['Renew the passport', 'Call the dentist'])
  const today = dayInZone(await accountZone(page))
  const row = page.locator('[data-task-tree] li').filter({ hasText: 'Renew the passport' })
  for (const day of ['Planned', 'Due'] as const) {
    await row.getByRole('button', { name: `${day}, “Renew the passport”: Add a day` }).click()
    const menu = page.getByRole('dialog', { name: `${day}, “Renew the passport”` })
    await menu.getByRole('button', { name: `${day}, “Renew the passport” today` }).click()
    await expect(menu).toHaveCount(0)
    await expect(
      row.getByRole('button', { name: new RegExp(`^${day}, “Renew the passport”: .*Today`) }),
    ).toBeVisible()
  }
  await expect(page).not.toHaveURL(/task=/)
  await expect
    .poll(async () => {
      const t = (await tasksIn(page, inbox)).find((x) => x.title === 'Renew the passport')!
      return [t.scheduledOn, t.dueAt !== null]
    })
    .toEqual([today, true])
})

test('a line that moves or is deleted leaves the focus to the next one', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { inbox, project } = await seed(page, ['One', 'Two', 'Three'])
  const handle = (title: string) =>
    page.getByRole('button', { name: `Task: ${title}`, exact: true })
  await page.getByRole('button', { name: 'Move “One” to…' }).click()
  await page
    .getByRole('dialog')
    .getByRole('option', { name: /Job hunt/ })
    .click()
  await expect(page.getByRole('status').filter({ hasText: 'Moved to Job hunt' })).toBeVisible()
  await expect(handle('One')).toHaveCount(0)
  await expect(handle('Two')).toBeFocused()
  expect((await tasksIn(page, project)).map((t) => t.title)).toEqual(['One'])

  await page.getByRole('button', { name: 'Delete “Two”' }).click()
  const question = page.getByRole('alertdialog', { name: 'Confirm deleting this task' })
  await expect(question).toContainText('Delete “Two”? This cannot be undone.')
  await question.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(handle('Two')).toHaveCount(0)
  await expect(handle('Three')).toBeFocused()
  expect((await tasksIn(page, inbox)).map((t) => t.title)).toEqual(['Three'])
})

test('a right click on a line opens its menu, which sets its status', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { inbox } = await seed(page, ['Renew the passport'])
  await page.getByText('Renew the passport', { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Status' }).press('ArrowRight')
  await page.getByRole('menuitem', { name: 'In progress' }).click()
  await expect
    .poll(async () => (await tasksIn(page, inbox)).map((t) => t.status))
    .toEqual(['in_progress'])
})

test('an empty inbox says so, over New task', async ({ page }) => {
  await seed(page, [])
  await expect(page.getByText('Nothing in the Inbox.')).toBeVisible()
})

test('on a phone each line has its decisions under it, and “…” or a held finger opens the rest', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { inbox } = await seed(page, ['Renew the passport'])
  const row = page.locator('[data-phone-tree-row]')
  await expect(row.getByRole('button', { name: 'Move “Renew the passport” to…' })).toBeVisible()
  await expect(row.getByRole('button', { name: /^Due/ })).toHaveCount(0)

  const more = row.getByRole('button', { name: 'More for “Renew the passport”' })
  const size = (await more.boundingBox())!
  expect([size.width, size.height]).toEqual([44, 44])
  await more.click()
  await expect(page.getByRole('menuitem', { name: 'Status' })).toBeVisible()
  await page.keyboard.press('Escape')

  // The day it is due by comes from the same menu, held open.
  const name = row.getByRole('button', { name: 'Renew the passport', exact: true })
  await name.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true })
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await name.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true })
  await menu.getByRole('menuitem', { name: 'Due…' }).click()
  await page
    .getByRole('dialog', { name: 'Due, “Renew the passport”' })
    .getByRole('button', { name: 'Due, “Renew the passport” tomorrow' })
    .click()
  // No column says which day it is: its word does.
  await expect(row.getByRole('button', { name: /^Due Tomorrow/ })).toBeVisible()
  await expect.poll(async () => (await tasksIn(page, inbox))[0]!.dueAt).not.toBeNull()
  // A due day beside them does not push Delete off their line.
  const boxOf = async (name: RegExp) => (await row.getByRole('button', { name }).boundingBox())!
  const move = await boxOf(/^Move “/)
  const remove = await boxOf(/^Delete “/)
  expect(Math.abs(move.y + move.height / 2 - remove.y - remove.height / 2)).toBeLessThan(2)
})
