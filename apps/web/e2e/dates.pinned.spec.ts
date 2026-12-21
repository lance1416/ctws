import { expect, test, type Page } from '@playwright/test'
import { makeProject, makeTask, openTree, registerFreshUser } from './helpers'

/**
 * On the server pinned at Thursday, October 22, 2026, 00:30 UTC (01:30 in London): every expected
 * word comes from that instant (pinned.ts), never from the clock the suite runs under.
 */
test.use({ timezoneId: 'Europe/London' })

const treeRow = (page: Page, title: string) =>
  page
    .locator('li[data-depth]')
    .filter({ has: page.getByRole('button', { name: `Task: ${title}`, exact: true }) })

test('the tree shows deadlines only where they mean something', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  // Five days late; due at 23:30 tonight in London (BST); planned for tomorrow; no date.
  await makeTask(page, pid, '逾期的', { dueAt: '2026-10-17T11:00:00Z' })
  await makeTask(page, pid, '今天截止', { dueAt: '2026-10-22T22:30:00Z' })
  await makeTask(page, pid, '只排期', { scheduledOn: '2026-10-23' })
  await makeTask(page, pid, '没日期')
  await openTree(page, pid)

  const due = (title: string) => treeRow(page, title).locator('[data-row-due]')
  // Missed: the day it was due, on red, flagged.
  await expect(due('逾期的')).toHaveAttribute('data-row-due', 'late')
  await expect(due('逾期的')).toContainText('Oct 17')
  // Due today at the end of the day is a day, not a minute before midnight.
  await expect(due('今天截止')).toHaveAttribute('data-row-due', 'soon')
  await expect(due('今天截止')).toContainText('Today')
  // A plan is the detail's to say, and a dateless row says nothing: the row is still a row.
  await expect(due('只排期')).toHaveCount(0)
  await expect(due('没日期')).toHaveCount(0)
})

test('an empty Today says Nothing yet, and stops saying it when something is planned', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')

  const planned = page.getByRole('region', { name: 'Planned for today' })
  await expect(planned).toContainText('Nothing yet')

  await makeTask(page, pid, '今天要做的', { scheduledOn: '2026-10-22' })
  await page.goto('/today')
  await expect(planned.getByText('今天要做的')).toBeVisible()
  await expect(planned).not.toContainText('Nothing yet')
})

test('an overdue day passed through in the edit stays the day it was', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const dueAt = '2026-10-17T22:59:59.999Z'
  const id = await makeTask(page, pid, 'Overdue', { dueAt, scheduledOn: '2026-10-19' })
  await page.goto(`/projects/${pid}`)
  await treeRow(page, 'Overdue').click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  for (const [name, says] of [
    ['Plan', 'Oct 19'],
    ['Due', 'Oct 17'],
  ] as const) {
    const field = page.getByRole('textbox', { name, exact: true })
    await field.click()
    await expect(field).toHaveValue(says)
    await field.blur()
    await expect(field).toHaveValue(says)
  }
  // Another day typed is read as before.
  const due = page.getByRole('textbox', { name: 'Due', exact: true })
  await due.fill('Oct 30')
  await due.blur()
  await due.fill('Oct 17, 2026')
  await due.blur()
  await expect(due).toHaveValue('Oct 17')
  await page.getByRole('textbox', { name: 'Title' }).fill('Overdue, renamed')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(treeRow(page, 'Overdue, renamed')).toBeVisible()
  const task = (await (await page.request.get(`/api/v1/tasks/${id}`)).json()) as {
    dueAt: string
    scheduledOn: string
  }
  expect(task.scheduledOn).toBe('2026-10-19')
  expect(task.dueAt.slice(0, 10)).toBe('2026-10-17')
})
