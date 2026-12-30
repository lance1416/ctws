import { expect, test, type Page } from '@playwright/test'
import { makeProject, makeTask, navLink, registerFreshUser, sidewaysScroll, WEB } from './helpers'
import { PHONE, undersized } from './targets'

/** Every project's tasks on one page: whole trees, or what a search or a filter picks out of them. */
const main = (page: Page) => page.getByRole('main')
const group = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const rows = (page: Page) => main(page).locator('[data-row-title]')
const chip = (page: Page, name: RegExp) => main(page).getByRole('button', { name })
const total = (page: Page) => main(page).locator('[data-total]:visible')
// The trees' own live regions say what a drag does.
const status = (page: Page) => main(page).locator('[role=status]:not([id^=DndLive])')
const due = (day: string) => ({ dueAt: `${day}T12:00:00.000Z` })

/** On October 22nd 2026: two projects and the Inbox, with seven open tasks of which one has two. */
async function seed(page: Page) {
  await registerFreshUser(page)
  const { projects } = (await (await page.request.get('/api/v1/projects')).json()) as {
    projects: { id: string; isInbox: boolean }[]
  }
  const inbox = projects.find((p) => p.isInbox)!.id
  const flat = await makeProject(page, 'Move to Hackney')
  const jobs = await makeProject(page, 'Job hunt')
  const passport = await makeTask(page, inbox, 'Renew the passport')
  const lease = await makeTask(page, flat, 'Sign the lease', due('2026-10-20'))
  const ask = await makeTask(page, flat, 'Ask Sarah', due('2026-10-30'), lease)
  await makeTask(page, flat, 'Read it', { status: 'done' }, lease)
  await makeTask(page, flat, 'Pack the books', { status: 'in_progress' })
  const broadband = await makeTask(page, flat, 'Set up broadband')
  await makeTask(page, flat, 'Sell the sofa', { status: 'cancelled' })
  await makeTask(page, jobs, 'Send the references', due('2026-10-19'))
  const put = (path: string, data?: object) =>
    page.request.put(`/api/v1/${path}`, { headers: WEB, ...(data && { data }) })
  expect((await put(`tasks/${broadband}/dependencies/${ask}`)).ok()).toBe(true)
  expect((await put(`reminders/task/${passport}`, { onDay: '2026-11-02' })).ok()).toBe(true)
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, PHONE])
  test(`every open task is on one page, and a filter picks some out, at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await seed(page)
    await page.goto('/tasks')
    await expect(total(page)).toHaveText('5')
    await expect(rows(page)).toHaveText([
      /Renew the passport/,
      /Sign the lease/,
      /Ask Sarah/,
      /Pack the books/,
      /Set up broadband/,
      /Send the references/,
    ])
    await expect(group(page, 'Inbox').locator('h2 + [data-count]')).toHaveText('1')
    await expect(group(page, 'Move to Hackney').locator('h2 + [data-count]')).toHaveText('3')
    // What is finished is behind its number, in its own project.
    await expect(group(page, 'Move to Hackney')).toContainText('1 cancelled')
    await expect(status(page)).toBeEmpty()
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
    if (viewport === PHONE) expect(await undersized(page)).toEqual([])

    await expect(chip(page, /^Late/)).toHaveText(/2$/)
    await expect(chip(page, /^Due in 14 days/)).toHaveText(/1$/)
    await expect(chip(page, /^No date/)).toHaveText(/3$/)
    await expect(chip(page, /^Waiting/)).toHaveText(/1$/)
    await expect(chip(page, /^Reminder set/)).toHaveText(/1$/)

    // By the day they are due, each with what it is part of.
    await chip(page, /^Late/).click()
    await expect(rows(page)).toHaveText([/Send the references/, /Sign the lease/])
    await expect(main(page).locator('[data-part-of]')).toHaveText([/Job hunt/, /Move to Hackney/])
    await expect(status(page)).toContainText('2 of 5 tasks')
    await expect(chip(page, /^Sort/)).toHaveText(/Due$/)
    await expect(page).toHaveURL(/\/tasks\?due=late$/)
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
    if (viewport === PHONE) expect(await undersized(page)).toEqual([])
    await page.reload()
    await expect(rows(page)).toHaveCount(2)

    await status(page).getByRole('button', { name: 'Clear filters' }).click()
    await expect(rows(page)).toHaveCount(6)
    await chip(page, /^Reminder set/).click()
    await expect(rows(page)).toHaveText([/Renew the passport/])
    await expect(main(page).locator('[data-remind-on]').filter({ visible: true })).toHaveText(
      /Nov 2$/,
    )
    await expect(chip(page, /^Sort/)).toHaveText(/Reminder$/)
    await status(page).getByRole('button', { name: 'Clear filters' }).click()

    const box = main(page).getByRole('searchbox', { name: 'Find a task' })
    await box.fill('sarah')
    await expect(rows(page)).toHaveText([/Ask Sarah/])
    await expect(main(page).locator('[data-part-of]')).toHaveText(/Sign the lease/)
    await box.fill('zzz')
    await expect(main(page)).toContainText('No task matches “zzz”.')
    await main(page).getByRole('button', { name: 'Clear filters' }).click()
    await expect(rows(page)).toHaveCount(6)
  })

test('its place in the bar opens it; a project beside it narrows it, a head folds away', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await seed(page)
  await navLink(page, 'Tasks').click()
  await expect(page).toHaveURL(/\/tasks$/)
  const aside = page.getByRole('complementary', { name: 'Tasks' })
  await expect(aside.locator('[data-sidebar-count]')).toHaveText('5')
  await aside.getByRole('link', { name: 'Job hunt' }).click()
  // Still its tree, with the order a project's tasks have.
  await expect(rows(page)).toHaveText([/Send the references/])
  await expect(status(page)).toContainText('1 of 5 tasks')
  await expect(chip(page, /^Sort/)).toHaveText(/Project$/)
  await aside.getByRole('link', { name: 'Job hunt' }).click()
  await expect(rows(page)).toHaveCount(6)

  await main(page).getByRole('button', { name: 'Collapse Move to Hackney' }).click()
  await expect(rows(page)).toHaveCount(2)
  await page.reload()
  await expect(rows(page)).toHaveCount(2)
  await main(page).getByRole('button', { name: 'Expand Move to Hackney' }).click()
  await expect(rows(page)).toHaveCount(6)
})

test('a task opens beside the page and closes again; done in a filter it leaves, and Undo brings it back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await seed(page)
  await page.goto('/tasks')
  const pane = page.getByRole('dialog', { name: 'Task details' })
  await rows(page).filter({ hasText: 'Send the references' }).click()
  await expect(pane).toBeVisible()
  // Refreshed, it is still open: the other projects' trees do not close it.
  await page.reload()
  await expect(pane).toBeVisible()
  await expect(rows(page)).toHaveCount(6)
  await page.keyboard.press('Escape')
  await expect(pane).toHaveCount(0)

  await chip(page, /^Late/).click()
  await expect(rows(page)).toHaveCount(2)
  await main(page)
    .getByRole('button', { name: 'Mark “Send the references” done' })
    .and(page.locator('[data-status-button]'))
    .click()
  await expect(rows(page)).toHaveText([/Sign the lease/])
  await expect(total(page)).toHaveText('4')
  await page.locator('[data-toast]').getByRole('button', { name: 'Undo' }).click()
  await expect(rows(page)).toHaveCount(2)
  await expect(total(page)).toHaveText('5')

  await main(page).getByRole('button', { name: 'More for “Send the references”' }).click()
  await page.getByRole('menuitem', { name: 'Move to…' }).click()
  await page
    .getByRole('option', { name: /Move to Hackney/ })
    .first()
    .click()
  await expect(main(page).locator('[data-part-of]').first()).toHaveText(/Move to Hackney/)
})

test('on a phone it is under More, and a task opens in the sheet', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await seed(page)
  await page.goto('/more')
  await main(page)
    .getByRole('link', { name: /^Tasks/ })
    .click()
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(rows(page)).toHaveCount(6)
  await rows(page).filter({ hasText: 'Pack the books' }).click()
  await expect(
    page.getByLabel('Inspector').getByRole('heading', { name: 'Pack the books' }),
  ).toBeVisible()
  await page.goBack()
  await main(page).getByRole('link', { name: 'More', exact: true }).click()
  await expect(page).toHaveURL(/\/more$/)
})
