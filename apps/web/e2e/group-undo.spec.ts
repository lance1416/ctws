import { expect, test, type Page } from '@playwright/test'
import {
  makeProject,
  makeTask,
  openTree,
  pickOne,
  registerFreshUser,
  serverTask,
  WEB,
} from './helpers'
import { dayOffset } from './days'

/** One action on several tasks is one line at the foot, with one Undo that gives all of it back. */
const LATE = `${dayOffset(-2)}T12:00:00.000Z`
const foot = (page: Page) => page.locator('[data-toast]')
const undo = (page: Page) => foot(page).getByRole('button', { name: 'Undo' }).click()

type Row = { id: string; parentId: string | null; title: string; status: string; rank: string }
type Staged = Row & { stageId: string | null; projectId: string }
/** The project as the server has it: each task under its parent, in order, with its stage. */
async function outline(page: Page, pid: string): Promise<string[]> {
  const res = await page.request.get(`/api/v1/tasks?projectId=${pid}`, { headers: WEB })
  const { tasks } = (await res.json()) as { tasks: Staged[] }
  const under = (parent: string | null, depth: number): string[] =>
    tasks
      .filter((t) => t.parentId === parent)
      .sort((a, b) => (a.rank < b.rank ? -1 : 1))
      .flatMap((t) => [
        `${'  '.repeat(depth)}${t.title}${t.stageId ? ' (staged)' : ''}`,
        ...under(t.id, depth + 1),
      ])
  return under(null, 0)
}
const pick = async (page: Page, ...titles: string[]) => {
  for (const title of titles)
    await page
      .locator('[data-task-tree] [data-row-title]')
      .filter({ hasText: new RegExp(`^${title}$`) })
      .click({ modifiers: ['Shift'] })
}
const stage = async (page: Page, pid: string) => {
  const res = await page.request.put(`/api/v1/projects/${pid}/stages`, {
    headers: WEB,
    data: { stages: [{ name: 'Applied' }] },
  })
  return ((await res.json()) as { stages: { id: string }[] }).stages[0]!.id
}

test('picked rows moved to another project go as a tree, and Undo puts all of it back', async ({
  page,
}) => {
  await registerFreshUser(page)
  const from = await makeProject(page, 'From')
  const to = await makeProject(page, 'To')
  const stageId = await stage(page, from)
  await makeTask(page, from, 'first')
  const parent = await makeTask(page, from, 'parent')
  await makeTask(page, from, 'one', { stageId }, parent)
  const two = await makeTask(page, from, 'two', {}, parent)
  await makeTask(page, from, 'deep', { stageId }, two)
  await makeTask(page, from, 'last')
  const before = await outline(page, from)
  expect(before).toEqual([
    'first',
    'parent',
    '  one (staged)',
    '  two',
    '    deep (staged)',
    'last',
  ])

  await openTree(page, from)
  // In no order, and a child with its parent.
  await pick(page, 'last', 'one', 'parent', 'two')
  await pickOne(page, 'Move to project', 'To')
  await expect.poll(() => outline(page, from)).toEqual(['first'])
  await expect
    .poll(() => outline(page, to))
    .toEqual(['parent', '  one', '  two', '    deep', 'last'])

  await expect(foot(page)).toHaveCount(1)
  await expect(foot(page)).toContainText('2 tasks moved to To')
  await undo(page)
  await expect.poll(() => outline(page, from)).toEqual(before)
  expect(await outline(page, to)).toEqual([])
})

test('Mark done on several is undone at once, each back to what it was', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, 'a', { status: 'in_progress' })
  await makeTask(page, pid, 'b')
  await makeTask(page, pid, 'c', { status: 'backlog' })
  const statuses = () =>
    Promise.all(['a', 'b', 'c'].map(async (t) => (await serverTask(page, pid, t)).status))
  await openTree(page, pid)
  await pick(page, 'a', 'b', 'c')
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect.poll(statuses).toEqual(['done', 'done', 'done'])
  await expect(foot(page)).toContainText('3 tasks done')
  await undo(page)
  await expect.poll(statuses).toEqual(['in_progress', 'todo', 'backlog'])
})

test('Move all to… on Today is undone at once', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const titles = Array.from({ length: 7 }, (_, i) => `late ${i}`)
  for (const [i, t] of titles.entries())
    await makeTask(page, pid, t, { scheduledOn: dayOffset(-1 - i), dueAt: LATE })
  const plans = () =>
    Promise.all(titles.map(async (t) => (await serverTask(page, pid, t)).scheduledOn))
  await page.reload()
  const overdue = page.getByRole('region', { name: 'Overdue', exact: true })
  await overdue.getByRole('button', { name: /^Move all to/ }).click()
  await page.getByRole('menuitem', { name: 'Tomorrow' }).click()
  await expect.poll(plans).toEqual(titles.map(() => dayOffset(1)))
  await expect(foot(page)).toContainText('7 tasks planned for tomorrow')
  await undo(page)
  await expect.poll(plans).toEqual(titles.map((_, i) => dayOffset(-1 - i)))
  await expect(overdue).toBeVisible()
})

test('Move all to… that fails part way goes on from there with Retry', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const titles = Array.from({ length: 6 }, (_, i) => `late ${i}`)
  for (const t of titles) await makeTask(page, pid, t, { scheduledOn: dayOffset(-1), dueAt: LATE })
  const plans = () =>
    Promise.all(titles.map(async (t) => (await serverTask(page, pid, t)).scheduledOn))
  await page.reload()
  let sent = 0
  await page.route('**/api/v1/tasks/*', (r) =>
    r.request().method() === 'PATCH' && ++sent > 2
      ? r.fulfill({ status: 503, body: '' })
      : r.continue(),
  )
  const overdue = page.getByRole('region', { name: 'Overdue', exact: true })
  await overdue.getByRole('button', { name: /^Move all to/ }).click()
  await page.getByRole('menuitem', { name: 'Tomorrow' }).click()
  await expect(foot(page)).toContainText('Couldn’t save')
  expect((await plans()).filter((d) => d === dayOffset(1))).toHaveLength(2)
  await page.unroute('**/api/v1/tasks/*')
  await foot(page).getByRole('button', { name: 'Retry' }).click()
  await expect.poll(plans).toEqual(titles.map(() => dayOffset(1)))
  await undo(page)
  await expect.poll(plans).toEqual(titles.map(() => dayOffset(-1)))
})

test('Move to… puts back the stages of what is under the task', async ({ page }) => {
  await registerFreshUser(page)
  const res = await page.request.get('/api/v1/projects', { headers: WEB })
  const { projects } = (await res.json()) as { projects: { id: string; isInbox: boolean }[] }
  const inbox = projects.find((p) => p.isInbox)!.id
  const to = await makeProject(page, 'To')
  const stageId = await stage(page, inbox)
  const id = await makeTask(page, inbox, 'parent')
  await makeTask(page, inbox, 'kid', { stageId }, id)
  await openTree(page, inbox)
  await page.getByRole('button', { name: 'Task: parent', exact: true }).focus()
  await page.keyboard.press('m')
  await page.getByRole('dialog').getByRole('option', { name: 'To' }).click()
  await expect.poll(() => outline(page, to)).toEqual(['parent', '  kid'])
  await undo(page)
  await expect.poll(() => outline(page, inbox)).toEqual(['parent', '  kid (staged)'])
})
