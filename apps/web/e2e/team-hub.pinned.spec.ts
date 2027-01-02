import { expect } from '@playwright/test'
import { busyTeam } from './busyTeam'
import { test } from './helpers'
import { PHONE, undersized } from './targets'
import { block } from './teamPage'

// What today is in a team, on the server pinned at Thursday, October 22, 2026 (pinned.ts).
test.use({ timezoneId: 'Europe/London', viewport: { width: 1440, height: 900 } })

const DAYS = { past: '2026-10-20', today: '2026-10-22', later: '2026-10-23' }

test('the Workbench and Today have every member’s tasks, each with whose it is', async ({
  page,
  newContext,
}) => {
  const { team } = await busyTeam(page, async () => (await newContext()).newPage(), DAYS, null)
  const main = page.getByRole('main')
  await page.goto(`/t/${team}`)
  await expect(main.locator('[data-place]')).toHaveCount(4)
  await expect(block(page, 'Now')).toContainText('1 late')
  const now = (named: string) => block(page, 'Now').getByRole('listitem').filter({ hasText: named })
  await expect(now('Loop for the harbour theme')).toContainText('Owen')
  await expect(now('Draw the boss room')).toContainText('You')
  await expect(now('Choose the font')).toContainText('苏晴')
  await expect(now('Footsteps on wet stone')).toContainText('No person')

  await page.goto(`/t/${team}/today`)
  const row = (named: string) => main.getByRole('listitem').filter({ hasText: named })
  await expect(row('Pay for the build server')).toContainText('Owen')
  await expect(row('Write the short description')).toContainText('You')
  await expect(row('Footsteps on wet stone')).toContainText('No person')
  // Whose it is stands in one column, before what is due.
  const edges = async (selector: string) =>
    new Set(
      await main
        .locator(`li:has([data-today-row]) ${selector}`)
        .evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().left))),
    )
  const people = await edges('[data-task-person]')
  const marks = await edges('[data-row-mark]')
  expect([people.size, marks.size]).toEqual([1, 1])
  expect([...people][0]!).toBeLessThan([...marks][0]!)
  // A day's end is each member's own, and so are the hours free.
  await expect(main.getByText('Wrap up the day')).toHaveCount(0)
  await expect(main.locator('[data-free]')).toHaveCount(0)
  await expect(block(page, 'Timeline of the day')).toContainText('Weekly sync')
})

test('Today of a team on a phone has what is ready to start, and the week', async ({
  page,
  newContext,
}) => {
  const { team } = await busyTeam(page, async () => (await newContext()).newPage(), DAYS, null)
  await page.setViewportSize(PHONE)
  await page.goto(`/t/${team}/today`)
  const ready = block(page, 'Ready to start')
  await expect(ready.locator('[data-row-title]')).toHaveText([
    'Choose the font',
    'Footsteps on wet stone',
  ])
  await expect(ready.getByRole('listitem').first()).toContainText('苏晴')
  await expect(block(page, 'This week').getByText('The drowned city')).toBeVisible()
  expect(await undersized(page)).toEqual([])
  await ready.getByRole('button', { name: 'Plan “Choose the font” for today' }).click()
  await expect(block(page, 'Planned for today')).toContainText('Choose the font')
  await expect(ready.locator('[data-row-title]')).toHaveText(['Footsteps on wet stone'])
  await ready.getByRole('button', { name: 'Start “Footsteps on wet stone”' }).click()
  await expect(block(page, 'In progress')).toContainText('Footsteps on wet stone')
  await expect(page.getByText('Nothing in Ready to start.')).toBeVisible()
})
