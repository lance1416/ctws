import { expect, test } from '@playwright/test'
import {
  clearDay,
  makeProject,
  makeTask,
  openDay,
  openTaskPane,
  pickDay,
  registerFreshUser,
  serverTask,
  setDay,
} from './helpers'

/**
 * The pane's named days, on the server pinned at Thursday, October 22, 2026, 00:30 UTC (01:30 in
 * London, pinned.ts). Tomorrow is Friday the 23rd and next Monday the 26th whenever the suite runs:
 * no Sunday on which next Monday is tomorrow, no December on which tomorrow is in another year.
 */
test.use({ timezoneId: 'Europe/London' })

test('the named days, the typed day and the calendar write the same field', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, '改简历')
  await openTaskPane(page, pid, '改简历')
  const planned = page.getByRole('button', { name: /^Planned:/ })
  await expect(planned).toContainText('Set a day')

  expect(await pickDay(page, 'Planned', 'tomorrow')).toEqual({ scheduledOn: '2026-10-23' })
  expect((await serverTask(page, pid, id)).scheduledOn).toBe('2026-10-23')
  // Read back in the app's own words, and typed over from there.
  await expect(planned).toContainText('Tomorrow')
  await expect(page.locator('[data-row-planned-cell]')).toContainText('Tomorrow')
  const menu = await openDay(page, 'Planned')
  await expect(menu.getByLabel('Planned, typed')).toHaveValue('Oct 23')
  await page.keyboard.press('Escape')

  expect(await setDay(page, 'Planned', '2026-10-27')).toEqual({ scheduledOn: '2026-10-27' })
  expect(await pickDay(page, 'Planned', 'next Monday')).toEqual({ scheduledOn: '2026-10-26' })
  await expect(planned).toContainText('Oct 26')

  expect(await clearDay(page, 'Planned')).toEqual({ scheduledOn: null })
  await expect(planned).toContainText('Set a day')
  await expect(page.locator('[data-row-planned]')).toHaveCount(0)
})
