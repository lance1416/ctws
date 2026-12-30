import { expect, test, type Locator, type Page } from '@playwright/test'
import { dayOffset } from './days'
import { apiPost, makeProject, makeTask, openTaskPane, registerFreshUser, WEB } from './helpers'

/** A side panel's head, the same for each kind, and Previous and Next along the list it came from. */

const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' })
const head = (panel: Locator) => panel.locator('[data-panel-head]')
const step = (panel: Locator, name: 'Previous' | 'Next') =>
  head(panel).getByRole('button', { name, exact: true })
/** The names of the head's buttons, in order. */
const buttons = (panel: Locator) =>
  head(panel)
    .locator('button, a')
    .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))

/** A task and two meetings tomorrow. */
async function world(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const project = await makeProject(page, 'Garden')
  const task = await makeTask(page, project, 'Sow the peas', {
    dueAt: `${dayOffset(1)}T12:00:00.000Z`,
  })
  for (const [title, time] of [
    ['Planning', '10:00'],
    ['Retro', '11:00'],
  ])
    await apiPost(page, '/meetings', {
      title,
      startsLocal: `${dayOffset(1)}T${time}`,
      timeZone: 'Europe/London',
      durationMinutes: 30,
      attendeeIds: [],
    })
  return { project, task }
}

test('a task and a meeting opened from one list have the same head', async ({ page }) => {
  await world(page)
  await page.goto('/')
  const week = page.getByRole('region', { name: 'Next seven days' })
  await week.locator('[data-week-entry="occurrence"]').first().click()
  const panel = inspector(page)
  await expect(panel.getByRole('heading', { name: 'Planning' })).toBeVisible()
  await expect(head(panel)).toContainText('Meeting')
  await expect(head(panel).getByRole('button', { name: 'More', exact: true })).toBeVisible()
  const ofMeeting = (await buttons(panel)).filter((name) => name !== 'Edit')
  expect(ofMeeting).toEqual(['Previous', 'Next', 'Open full page', 'More', 'Close'])
  const at = await head(panel).getByRole('button', { name: 'Close' }).boundingBox()

  await expect(step(panel, 'Previous')).toHaveAttribute('aria-disabled', 'true')
  await step(panel, 'Next').click()
  await expect(panel.getByRole('heading', { name: 'Retro' })).toBeVisible()
  await expect(step(panel, 'Next')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue('Sow the peas')
  await expect(head(panel)).toContainText('Task')
  // It has no page of its own.
  expect(await buttons(panel)).toEqual(
    ofMeeting.map((name) => (name === 'Open full page' ? 'Show in project' : name)),
  )
  expect(await head(panel).getByRole('button', { name: 'Close' }).boundingBox()).toEqual(at)
  await expect(step(panel, 'Next')).toHaveAttribute('aria-disabled', 'true')

  await step(panel, 'Previous').click()
  await expect(panel.getByRole('heading', { name: 'Retro' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(week.locator('[data-week-entry="occurrence"]').first()).toBeFocused()
})

test('reminders on Today are gone along in their order', async ({ page }) => {
  const { task } = await world(page)
  const ada = await apiPost(page, '/people', { name: 'Ada Price' })
  for (const thing of [`person/${ada.id}`, `task/${task}`]) {
    const set = await page.request.put(`/api/v1/reminders/${thing}`, {
      headers: WEB,
      data: { onDay: dayOffset(0), why: null },
    })
    expect(set.ok()).toBe(true)
  }
  await page.goto('/today')
  const block = page.getByRole('region', { name: 'Reminders', exact: true })
  await block.getByRole('button', { name: /^Ada Price/ }).click()
  const panel = inspector(page)
  await expect(panel.getByRole('heading', { name: 'Ada Price' })).toBeVisible()
  await step(panel, 'Next').click()
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue('Sow the peas')
  await step(panel, 'Previous').click()
  await expect(panel.getByRole('heading', { name: 'Ada Price' })).toBeVisible()
})

test('a task opened from its project’s list goes to the rows around it', async ({ page }) => {
  const { project } = await world(page)
  await makeTask(page, project, 'Prune the roses')
  await openTaskPane(page, project, 'Sow the peas')
  const pane = page.getByRole('dialog', { name: 'Task details' })
  const title = pane.getByRole('textbox', { name: 'Title' })
  await expect(head(pane)).toContainText('Task')
  expect(await buttons(pane)).toEqual(['Previous', 'Next', 'More', 'Close'])
  await expect(pane.locator('[data-detail-path]')).toHaveText('Garden')

  const way = (await step(pane, 'Next').getAttribute('aria-disabled')) ? 'Previous' : 'Next'
  await step(pane, way).click()
  await expect(title).toHaveValue('Prune the roses')
  await expect(step(pane, way)).toBeFocused()
  await expect(step(pane, way)).toHaveAttribute('aria-disabled', 'true')
  // From the "…" too, which goes with the task it was of.
  await head(pane).getByRole('button', { name: 'More', exact: true }).focus()
  await page.keyboard.press(way === 'Next' ? 'ArrowUp' : 'ArrowDown')
  await expect(title).toHaveValue('Sow the peas')
  await page.keyboard.press(way === 'Next' ? 'ArrowDown' : 'ArrowUp')
  await expect(title).toHaveValue('Prune the roses')

  // Closed, the focus is on the row of the task last shown.
  await page.keyboard.press('Escape')
  await expect(pane).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Task: Prune the roses' })).toBeFocused()
})
