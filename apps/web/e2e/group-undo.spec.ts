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
  await pickOne(page, 'Move to…', 'To')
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
  // The rows are picked, not their words.
  expect(await page.evaluate(() => String(getSelection()))).toBe('')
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
  const overdue = page.getByRole('region', { name: 'Late', exact: true })
  await overdue.getByRole('button', { name: /^Move all to/ }).click()
  await page.getByRole('menuitem', { name: 'Tomorrow' }).click()
  await expect.poll(plans).toEqual(titles.map(() => dayOffset(1)))
  await expect(foot(page)).toContainText('7 tasks planned for tomorrow')
  // Not on a row, which would look picked: Late is gone, so the block above has it.
  await expect(page.getByRole('heading', { name: 'Planned for today' })).toBeFocused()
  await undo(page)
  await expect.poll(plans).toEqual(titles.map((_, i) => dayOffset(-1 - i)))
  await expect(overdue).toBeVisible()
})

for (const width of [1440, 390])
  test(`Move all to… in the full list leaves the focus on a block’s name, at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await registerFreshUser(page)
    const pid = await makeProject(page, 'P')
    for (let i = 0; i < 6; i++) await makeTask(page, pid, `late ${i}`, { dueAt: LATE })
    await makeTask(page, pid, 'planned', { scheduledOn: dayOffset(0) })
    await page.goto('/today')
    await page.getByRole('button', { name: /^All 6/ }).click()
    const list = page.getByRole('complementary', { name: 'Inspector' })
    await list.getByRole('button', { name: /^Move all to/ }).click()
    await page.getByRole('menuitem', { name: 'Tomorrow' }).click()
    await expect(foot(page)).toContainText('6 tasks planned for tomorrow')
    await expect(list).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /^Planned for today/ })).toBeFocused()
  })

test('Move all to… that fails part way goes on from there with Try again', async ({ page }) => {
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
  const overdue = page.getByRole('region', { name: 'Late', exact: true })
  await overdue.getByRole('button', { name: /^Move all to/ }).click()
  await page.getByRole('menuitem', { name: 'Tomorrow' }).click()
  await expect(foot(page)).toContainText('4 of 6 tasks couldn’t be saved')
  // What was saved stays, and what was not is late as before.
  await expect(overdue.locator('[data-today-row]')).toHaveCount(4)
  await expect(overdue.getByRole('heading', { name: 'Late', exact: true })).toBeFocused()
  expect((await plans()).filter((d) => d === dayOffset(1))).toHaveLength(2)
  await page.unroute('**/api/v1/tasks/*')
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await expect.poll(plans).toEqual(titles.map(() => dayOffset(1)))
  await expect(foot(page)).toContainText('6 tasks planned for tomorrow')
  await undo(page)
  await expect.poll(plans).toEqual(titles.map(() => dayOffset(-1)))
  await expect(foot(page)).toHaveCount(0)
})

test('Undo of several leaves what was changed since, and says how many', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const ids: string[] = []
  for (const t of ['a', 'b', 'c', 'gone']) ids.push(await makeTask(page, pid, t))
  const statuses = () =>
    Promise.all(['a', 'b', 'c'].map(async (t) => (await serverTask(page, pid, t)).status))
  await openTree(page, pid)
  await pick(page, 'a', 'b', 'c', 'gone')
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(foot(page)).toContainText('4 tasks done')
  await foot(page).hover()
  // On another device meanwhile; a new title is not a change of what the group gave.
  const patch = (id: string, data: object) =>
    page.request.patch(`/api/v1/tasks/${id}`, { headers: WEB, data })
  await patch(ids[0]!, { title: 'a' })
  await patch(ids[1]!, { status: 'cancelled' })
  await page.request.delete(`/api/v1/tasks/${ids[3]}`, { headers: WEB })
  await undo(page)
  await expect(foot(page)).toContainText('2 put back, 2 changed since')
  await expect(foot(page).getByRole('button', { name: /Undo|Try again/ })).toHaveCount(0)
  expect(await statuses()).toEqual(['todo', 'cancelled', 'todo'])
})

test('an Undo of several that fails part way goes on with Try again', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const titles = ['a', 'b', 'c']
  for (const t of titles) await makeTask(page, pid, t)
  const statuses = () =>
    Promise.all(titles.map(async (t) => (await serverTask(page, pid, t)).status))
  await openTree(page, pid)
  await pick(page, ...titles)
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(foot(page)).toContainText('3 tasks done')
  let sent = 0
  await page.route('**/api/v1/tasks/*', (r) =>
    r.request().method() === 'PATCH' && ++sent > 1
      ? r.fulfill({ status: 503, body: '' })
      : r.continue(),
  )
  await undo(page)
  await expect(foot(page)).toContainText('2 of 3 tasks couldn’t be saved')
  await page.unroute('**/api/v1/tasks/*')
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await expect.poll(statuses).toEqual(['todo', 'todo', 'todo'])
  await expect(foot(page)).toHaveCount(0)
})

test('what a group action said goes with the next one, and Esc clears the selection', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const big = await makeTask(page, pid, 'big')
  await makeTask(page, pid, 'part', {}, big)
  await makeTask(page, pid, 'other')
  await openTree(page, pid)
  const said = page.getByRole('alert')
  const bar = page.locator('[data-selection-bar]')
  const refused = async () => {
    await page.getByRole('button', { name: 'Mark done' }).click()
    await expect(said).toHaveText('A task with subtasks takes its status from them')
  }
  await pick(page, 'big')
  await refused()
  await bar.getByRole('button', { name: 'Clear selection' }).click()
  await expect(said).toHaveCount(0)

  await pick(page, 'big')
  await refused()
  await pick(page, 'other')
  await expect(said).toHaveCount(0)
  await refused()

  // A menu closes first, and a key typed in a field is the field's.
  await bar.getByRole('button', { name: 'Move to…' }).click()
  await page.keyboard.press('Escape')
  await expect(bar).toContainText('selected')
  await page.locator('h1').click()
  await page.keyboard.press('Escape')
  await expect(bar).toHaveCount(0)
  await expect(said).toHaveCount(0)
})

test('with a task open beside the list, the first Esc closes it, the next clears', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, 'one')
  await makeTask(page, pid, 'two')
  await openTree(page, pid)
  const bar = page.locator('[data-selection-bar]')
  await page.locator('[data-task-tree] [data-row-title]').filter({ hasText: /^one$/ }).click()
  const open = /[?&](task|inspect)=/
  await expect(page).toHaveURL(open)
  await pick(page, 'two')
  await expect(bar).toContainText('1 selected')
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(open)
  await expect(bar).toContainText('1 selected')
  await page.keyboard.press('Escape')
  await expect(bar).toHaveCount(0)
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
