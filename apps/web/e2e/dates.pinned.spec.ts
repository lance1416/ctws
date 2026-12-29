import { expect, test, type Page } from '@playwright/test'
import { makeProject, makeTask, openTree, registerFreshUser, openRow, openDay } from './helpers'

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
  // A plan has a column of its own; a dateless row says nothing: the row is still a row.
  await expect(treeRow(page, '只排期').locator('[data-row-planned-cell]')).toContainText('Tomorrow')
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

test('an overdue day opened and left stays the day it was', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const dueAt = '2026-10-17T22:59:59.999Z'
  const id = await makeTask(page, pid, 'Overdue', { dueAt, scheduledOn: '2026-10-19' })
  await page.goto(`/projects/${pid}`)
  await openRow(page, 'Overdue')
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'PATCH') writes.push(r.url())
  })
  for (const [field, says] of [
    ['Planned', 'Oct 19'],
    ['Due', 'Oct 17'],
  ] as const) {
    for (const leave of ['Enter', 'Escape', 'outside']) {
      const menu = await openDay(page, field)
      await expect(menu.getByLabel(`${field}, typed`)).toHaveValue(says)
      if (leave === 'outside') await page.locator('dl').getByText('Status', { exact: true }).click()
      else await page.keyboard.press(leave)
      await expect(menu).toHaveCount(0)
    }
  }
  expect(writes).toEqual([])
  const task = (await (await page.request.get(`/api/v1/tasks/${id}`)).json()) as {
    dueAt: string
    scheduledOn: string
  }
  expect(task).toMatchObject({ scheduledOn: '2026-10-19', dueAt })
})

test('words that are no day are said to be none by a press outside, once', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, 'Lease', { scheduledOn: '2026-10-29' })
  await page.goto(`/projects/${pid}`)
  await openRow(page, 'Lease')
  const menu = await openDay(page, 'Planned')
  await menu.getByLabel('Planned, typed').fill('someday soon')
  const outside = page.locator('dl').getByText('Status', { exact: true })
  await outside.click()
  await expect(menu.getByRole('alert')).toBeVisible()
  await expect(menu.getByLabel('Planned, typed')).toHaveValue('someday soon')
  await outside.click()
  await expect(menu).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Planned: / })).toContainText('Oct 29')
})
