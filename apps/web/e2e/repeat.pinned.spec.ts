import { expect, test, type Page } from '@playwright/test'
import { makeProject, makeTask, openDetail, registerFreshUser, taskPatched, WEB } from './helpers'

/**
 * A repeating task, on the server pinned at Thursday, October 22, 2026 (pinned.ts): the rule is
 * chosen in the inspector, named after the task's date, worn as a mark on its row, and finishing,
 * deleting or stopping it does what the series needs. Every claim about what was kept is read
 * back from the server.
 */
test.use({ timezoneId: 'Europe/London' })

type Held = { id: string; title: string; status: string; repeat: unknown; nextId: string | null }
const held = async (page: Page, projectId: string): Promise<Held[]> => {
  const res = await page.request.get(`/api/v1/tasks?projectId=${projectId}`, { headers: WEB })
  return ((await res.json()) as { tasks: Held[] }).tasks
}
const named = async (page: Page, projectId: string, title: string) =>
  (await held(page, projectId)).filter((t) => t.title === title)

/** A project with one task, opened on its page with the task in the inspector. */
async function openOne(page: Page, title: string, fields: Record<string, unknown>) {
  await registerFreshUser(page)
  const pid = await makeProject(page, '房子')
  const id = await makeTask(page, pid, title, fields)
  await page.goto(`/projects/${pid}`)
  await openDetail(page, title)
  // A key pressed before the pane is drawn and has focus goes to the row, not to the pane.
  await expect(page.getByRole('dialog', { name: 'Task details' })).toBeFocused()
  return { pid, id }
}

/** The inspector's own "…", not the project head's. */
const taskMore = (page: Page) =>
  page.getByRole('dialog').getByRole('button', { name: 'More', exact: true })

const MONTHLY = { kind: 'rule', rule: 'FREQ=MONTHLY;BYMONTHDAY=1' }

test('a task without a date, or with subtasks, shows Repeat greyed with the reason', async ({
  page,
}) => {
  const { pid, id } = await openOne(page, '没日子', {})
  const greyed = page.getByRole('button', { name: 'Does not repeat' })
  await expect(greyed).toHaveAttribute('aria-disabled', 'true')
  await expect(greyed).toHaveAccessibleDescription(
    'Set a plan or due date first. The rule counts from it.',
  )

  await makeTask(page, pid, '子任务', {}, id)
  await page.reload()
  await openDetail(page, '没日子')
  await expect(page.getByRole('button', { name: 'Does not repeat' })).toHaveAccessibleDescription(
    'Tasks with subtasks can’t repeat. Their status comes from the subtasks.',
  )
})

test('the schedule is named after the plan date and kept with its end', async ({ page }) => {
  const { pid } = await openOne(page, '交房租', { scheduledOn: '2026-11-01' })
  await page.getByRole('button', { name: 'Repeat: Does not repeat' }).click()
  const editor = page.getByRole('dialog', { name: 'Repeat' })
  // Sunday, November 1: every name follows it.
  await expect(editor.getByRole('radiogroup', { name: 'Repeats' }).getByRole('radio')).toHaveText([
    'Does not repeat',
    'Daily',
    'Weekly on Sunday',
    'Every other Sunday',
    'Monthly on the 1st',
    'Yearly on November 1',
  ])
  await expect(editor).toContainText(
    'Counts from the plan date, Nov 1. The next one is made when you finish this one.',
  )
  await editor.getByRole('radio', { name: 'Monthly on the 1st' }).click()
  await editor.getByRole('radio', { name: 'On a date' }).click()
  const last = editor.getByRole('textbox', { name: 'Last day' })
  await last.fill('Dec 1, 2027')
  await last.press('Tab')
  const saved = taskPatched(page)
  await editor.getByRole('button', { name: 'Set' }).click()
  await saved
  await expect(editor).toHaveCount(0)

  const [task] = await named(page, pid, '交房租')
  expect(task!.repeat).toEqual({ kind: 'rule', rule: 'FREQ=MONTHLY;BYMONTHDAY=1;UNTIL=20271201' })
  await expect(
    page.getByRole('button', { name: 'Repeat: Monthly on the 1st, until Dec 1, 2027' }),
  ).toBeVisible()
  // The row wears the mark, its rule said to a reader.
  await expect(
    page.getByRole('img', { name: 'Repeats: Monthly on the 1st, until Dec 1, 2027' }),
  ).toBeVisible()
})

test('with only a due date the rule counts from that', async ({ page }) => {
  await openOne(page, '续保', { dueAt: '2026-11-03T12:00:00Z' })
  await page.getByRole('button', { name: 'Repeat: Does not repeat' }).click()
  const editor = page.getByRole('dialog', { name: 'Repeat' })
  await expect(editor).toContainText('Counts from the due date, Nov 3.')
  await expect(editor.getByRole('radio', { name: 'Weekly on Tuesday' })).toBeVisible()
})

test('after done counts from the day it is finished', async ({ page }) => {
  const { pid } = await openOne(page, '浇花', { scheduledOn: '2026-10-22' })
  await page.getByRole('button', { name: 'Repeat: Does not repeat' }).click()
  const editor = page.getByRole('dialog', { name: 'Repeat' })
  await editor.getByRole('tab', { name: 'After done' }).click()
  await editor.getByRole('spinbutton', { name: 'How many' }).fill('3')
  await expect(editor).toContainText('Finish it on Oct 22 and the next one is planned for Oct 25.')
  await editor.getByRole('radio', { name: 'weeks' }).click()
  await expect(editor).toContainText('the next one is planned for Nov 12.')
  const saved = taskPatched(page)
  await editor.getByRole('button', { name: 'Set' }).click()
  await saved
  const [task] = await named(page, pid, '浇花')
  expect(task!.repeat).toEqual({ kind: 'after', every: 3, unit: 'week' })
  await expect(page.getByRole('button', { name: 'Repeat: 3 weeks after done' })).toBeVisible()
})

test('finishing one makes the next under it, and Undo takes both back', async ({ page }) => {
  const { pid } = await openOne(page, '交房租', { scheduledOn: '2026-11-01', repeat: MONTHLY })
  await page.keyboard.press('Escape')
  const rows = page.getByRole('listitem').filter({ hasText: '交房租' })
  await expect(rows).toHaveCount(1)
  const saved = taskPatched(page)
  await page
    .getByRole('button', { name: 'Mark “交房租” done' })
    .and(page.locator('[data-status-button]'))
    .click()
  await saved
  // The next one appears, tinted for a moment.
  await expect(rows).toHaveCount(2)
  await expect(page.locator('[data-fresh]')).toHaveCount(1)
  await expect(page.locator('[data-fresh]')).toHaveCount(0)
  expect((await named(page, pid, '交房租')).map((t) => t.status).sort()).toEqual(['done', 'todo'])

  const back = taskPatched(page)
  await page.locator('[data-toast]').getByRole('button', { name: 'Undo' }).click()
  await back
  await expect(rows).toHaveCount(1)
  const left = await named(page, pid, '交房租')
  expect(left.map((t) => t.status)).toEqual(['todo'])
  expect(left[0]!.nextId).toBeNull()
})

test('deleting one keeps the series; Delete and stop ends it', async ({ page }) => {
  const { pid, id } = await openOne(page, '交房租', { scheduledOn: '2026-11-01', repeat: MONTHLY })
  const reminded = await page.request.put(`/api/v1/reminders/task/${id}`, {
    headers: WEB,
    data: { onDay: '2026-11-01' },
  })
  expect(reminded.ok()).toBe(true)
  const saved = await page.request.post('/api/v1/resources', {
    headers: WEB,
    data: { owner: { type: 'task', id }, url: 'https://example.com/lease' },
  })
  expect(saved.ok()).toBe(true)
  await taskMore(page).click()
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  const ask = page.getByRole('alertdialog', { name: 'Confirm deleting this task' })
  await expect(ask).toContainText(
    'Delete “交房租”? It repeats monthly on the 1st. Its 1 web link and 1 reminder go. With “Delete this one”, a copy of the web link goes to the next one. Delete this one, or stop the series too? You can get it back for 30 days.',
  )
  // Cancel first, so a held Enter backs out.
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await ask.getByRole('button', { name: 'Delete this one' }).click()
  // The next one is made as if this one were cancelled, and goes on repeating.
  await expect
    .poll(async () => (await named(page, pid, '交房租')).map((t) => t.id))
    .not.toContain(id)
  const left = await named(page, pid, '交房租')
  expect(left.map((t) => t.status)).toEqual(['todo'])
  const [next] = left
  const copied = await page.request.get(`/api/v1/resources?type=task&id=${next!.id}`, {
    headers: WEB,
  })
  expect(await copied.text()).toContain('https://example.com/lease')
  expect(next!.repeat).toEqual(MONTHLY)

  // The deleted one's inspector has closed before the next one is opened.
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await openDetail(page, '交房租')
  await taskMore(page).click()
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  await page.getByRole('button', { name: 'Delete and stop' }).click()
  await expect.poll(async () => (await named(page, pid, '交房租')).length).toBe(0)
})

test('Stop repeating leaves the task as it is, no longer repeating', async ({ page }) => {
  const { pid } = await openOne(page, '交房租', { scheduledOn: '2026-11-01', repeat: MONTHLY })
  await taskMore(page).click()
  const saved = taskPatched(page)
  await page.getByRole('menuitem', { name: 'Stop repeating' }).click()
  await saved
  await expect(page.getByRole('button', { name: 'Repeat: Does not repeat' })).toBeVisible()
  const [task] = await named(page, pid, '交房租')
  expect(task!.repeat).toBeNull()
  expect(task!.status).toBe('todo')
})

test('a repeating task takes no subtask, from the row or the keyboard', async ({ page }) => {
  await openOne(page, '交房租', { scheduledOn: '2026-11-01', repeat: MONTHLY })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Task: 交房租', exact: true })).toBeFocused()
  await expect(page.getByRole('button', { name: 'Add a subtask to “交房租”' })).toHaveCount(0)
  await page.keyboard.press('Alt+Enter')
  await expect(page.getByRole('alert')).toHaveText('A repeating task can’t hold subtasks')
})

test('a repeat cannot end before it starts', async ({ page }) => {
  await openOne(page, '交房租', { scheduledOn: '2026-11-01' })
  await page.getByRole('button', { name: /^Repeat/ }).click()
  const editor = page.getByRole('dialog', { name: 'Repeat' })
  await editor.getByRole('radio', { name: 'Weekly on Sunday' }).click()
  await editor.getByRole('radio', { name: 'On a date' }).click()
  const last = editor.getByRole('textbox', { name: 'Last day' })
  const set = editor.getByRole('button', { name: 'Set' })
  await last.fill('Oct 30')
  await last.press('Tab')
  await expect(editor.getByRole('alert')).toHaveText('It ends before it starts, on Nov 1.')
  await expect(set).toBeDisabled()
  // On the day it starts, it comes once.
  await last.fill('Nov 1')
  await last.press('Tab')
  await expect(editor.getByRole('alert')).toHaveCount(0)
  await expect(set).toBeEnabled()
})
