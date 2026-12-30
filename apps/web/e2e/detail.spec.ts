import { expect, test, type Page } from '@playwright/test'
import {
  newProject,
  openProject,
  openRow,
  registerFreshUser,
  routeMoves,
  submitCreate,
  navLink,
  openDay,
  renameTask,
  setDay,
  setDetailStatus,
  taskMore,
  taskNotes,
  writeTaskNotes,
  editorText,
} from './helpers'
import { addDaysYmd, dayOffset } from './days'

/** A plan on a fixed day in a past year: said with its year whenever the suite runs. */
const PLAN = '2019-03-14'
const PLAN_SAID = 'Mar 14, 2019'
/** A deadline a few days ahead, so it does not read as overdue. */
const DUE = dayOffset(3)

const row = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title })

/** Opens a row's detail, closing the one that is open. */
async function reopen(page: Page, title: string) {
  const pane = page.getByRole('dialog')
  if ((await pane.count()) > 0) {
    await pane.getByRole('button', { name: 'Close' }).click()
    await expect(pane).toHaveCount(0)
  }
  await openRow(page, title)
  await expect(pane).toBeVisible()
}

async function seedOneTask(page: Page) {
  await navLink(page, 'Projects').click()
  await newProject(page, 'P')
  await openProject(page, 'P')
  await submitCreate(page, 'New task', '写方案')
  await reopen(page, '写方案')
}

const moving = (page: Page) => page.getByRole('dialog', { name: /^Move “/ })

/** Move to… in the open task's "…". */
async function moveTo(page: Page, project: string) {
  await taskMore(page, 'Move to…')
  await moving(page).getByRole('option', { name: project }).click()
}

test('every field persists across a reload', async ({ page }) => {
  await registerFreshUser(page)
  await seedOneTask(page)
  await writeTaskNotes(page, '先问清需求')
  await setDetailStatus(page, 'In progress')
  await setDay(page, 'Planned', PLAN)
  // Local wall-clock in, local wall-clock out: the instant round trip must not shift it.
  await setDay(page, 'Due', DUE, '14:30')
  await renameTask(page, '写方案 v2')

  await page.reload()
  await reopen(page, '写方案 v2')
  await expect.poll(async () => editorText(await taskNotes(page))).toBe('先问清需求')
  await expect(page.getByRole('button', { name: 'Status: In progress' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Planned:/ })).toContainText(PLAN_SAID)
  const due = await openDay(page, 'Due')
  await expect(due.getByLabel('Due time')).toHaveValue('14:30')
})

test('moves a task to another project', async ({ page }) => {
  await registerFreshUser(page)
  await seedOneTask(page)

  await moveTo(page, 'Inbox')

  await expect(row(page, '写方案')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await navLink(page, 'Projects').click()
  await openProject(page, 'Inbox')
  await expect(row(page, '写方案')).toBeVisible()
})

test('a refused save says why', async ({ page }) => {
  await registerFreshUser(page)
  await seedOneTask(page)
  await page.route(/\/tasks\/[^/]+$/, (r) =>
    r.request().method() === 'PATCH'
      ? r.fulfill({
          status: 400,
          contentType: 'application/problem+json',
          body: JSON.stringify({
            type: 'about:blank',
            title: 'Bad Request',
            status: 400,
            detail: 'That name is too long',
          }),
        })
      : r.continue(),
  )
  const title = page.getByRole('textbox', { name: 'Title' })
  await title.fill('写方案 v2')
  await title.press('Enter')
  // The server's sentence for the person, not its status title.
  const said = page.getByRole('dialog').getByRole('alert')
  await expect(said).toContainText('Not saved: 写方案 v2')
  await expect(said).toContainText('That name is too long')
  // The same again would be refused again.
  await expect(page.getByRole('button', { name: 'Try again to save Title' })).toHaveCount(0)
})

test('dragging a row does not open the detail', async ({ page }) => {
  await registerFreshUser(page)
  await seedOneTask(page)
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  const handle = page.getByRole('button', { name: 'Task: 写方案', exact: true })
  const box = await handle.boundingBox()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.mouse.move(box!.x + box!.width / 2 + 40, box!.y + box!.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('clicking the drag handle opens its menu, not the detail', async ({ page }) => {
  await registerFreshUser(page)
  await seedOneTask(page)
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await page.getByRole('button', { name: 'Task: 写方案', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: /^Move up/ })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitem')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Task: 写方案', exact: true })).toBeFocused()
  // Enter on the focused handle is the keyboard way in.
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
})

test.describe('due time in a non-UTC zone', () => {
  test.use({ timezoneId: 'Asia/Kolkata' })

  // The round trip alone cannot catch a symmetric bug (UTC both ways): the wire value is what
  // the API segments overdue/today on, so that is what is asserted. +05:30 has no DST and the
  // wall-clock date differs from the UTC date, so sign, minute and date-part errors all show.
  test('the due time is sent as the instant the local wall-clock time means', async ({ page }) => {
    await registerFreshUser(page)
    await seedOneTask(page)
    expect(await setDay(page, 'Due', DUE, '02:30')).toEqual({
      dueAt: `${addDaysYmd(DUE, -1)}T21:00:00.000Z`,
    })

    await page.reload()
    await reopen(page, '写方案')
    const menu = await openDay(page, 'Due')
    await expect(menu.getByLabel('Due time')).toHaveValue('02:30')
  })
})

test('opening moves focus into the panel and closing returns it to the handle', async ({
  page,
}) => {
  await registerFreshUser(page)
  await seedOneTask(page)
  await expect(page.getByRole('dialog')).toBeFocused()
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Task: 写方案', exact: true })).toBeFocused()
})

test('Escape closes the panel and returns focus to the handle', async ({ page }) => {
  await registerFreshUser(page)
  await seedOneTask(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Task: 写方案', exact: true })).toBeFocused()
})

test('a rejected move is reported and nothing changes', async ({ page }) => {
  await registerFreshUser(page)
  await seedOneTask(page)
  const url = page.url()
  const unrouteMoves = await routeMoves(page, (r) => r.fulfill({ status: 500, body: '{}' }))
  await moveTo(page, 'Inbox')
  await expect(moving(page)).toContainText('Couldn’t move it. Try again.')
  await page.keyboard.press('Escape')
  await expect(moving(page)).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Task details' })).toBeVisible()
  await expect(row(page, '写方案')).toHaveCount(1)

  // The server agrees: the task is still in P, and Inbox has nothing.
  await unrouteMoves()
  await page.goto(url)
  await expect(row(page, '写方案')).toHaveCount(1)
  await navLink(page, 'Projects').click()
  await openProject(page, 'Inbox')
  await expect(row(page, '写方案')).toHaveCount(0)
})

// A task that leaves the list while its panel is open unmounts the panel without onClose; focus
// must land on a remaining row, not fall to <body>.
test('moving a task away returns focus to a remaining row', async ({ page }) => {
  await registerFreshUser(page)
  await seedOneTask(page)
  await page.getByRole('button', { name: 'Close' }).click()
  await submitCreate(page, 'New task', '留下')
  await reopen(page, '写方案')
  await expect(page.getByRole('dialog')).toBeVisible()

  await moveTo(page, 'Inbox')

  await expect(row(page, '写方案')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Task: 留下', exact: true })).toBeFocused()
})
