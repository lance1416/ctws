import { expect, test, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  dayInZone,
  makeProject,
  makeTask,
  registerFreshUser,
  renameThing,
  serverTask,
  WEB,
  taskMore,
  headMore,
  pickDay,
} from './helpers'
import { addDays } from '@ctws/core/day'

/**
 * The phone: the tab bar's capture sheet, Today in sections with its swipes, and More. At 390.
 */
const PHONE = { width: 390, height: 844 }
test.use({ viewport: PHONE, hasTouch: true })

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Main navigation' })

const serverTasks = async (page: Page, projectId: string) =>
  (
    (await (
      await page.request.get(`/api/v1/tasks?projectId=${projectId}`, { headers: WEB })
    ).json()) as {
      tasks: {
        id: string
        title: string
        parentId: string | null
        status: string
        scheduledOn: string | null
      }[]
    }
  ).tasks

test('the capture sheet: a link turns it to Reading, Add keeps it open and empty', async ({
  page,
}) => {
  await registerFreshUser(page)
  await tabs(page).getByRole('button', { name: 'Capture' }).click()
  const sheet = page.getByRole('dialog', { name: 'Capture' })
  const box = sheet.getByRole('textbox', { name: 'Capture' })
  await expect(box).toBeFocused()
  // Every control is at least 44 to touch.
  for (const control of await sheet.getByRole('button').all()) {
    const size = (await control.boundingBox())!
    const name = (await control.getAttribute('aria-label')) ?? (await control.innerText())
    expect(Math.min(size.width, size.height), name).toBeGreaterThanOrEqual(44)
  }
  for (const control of await sheet.getByRole('radio').all())
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44)

  await box.fill('https://martinfowler.com/articles/patterns')
  await expect(sheet.getByRole('radio', { name: 'Reading' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  // Nothing is offered that does nothing.
  await expect(sheet.getByRole('radio')).toHaveCount(2)

  await box.fill('Call the letting agent')
  await expect(sheet.getByRole('radio', { name: 'Task' })).toHaveAttribute('aria-checked', 'true')
  await sheet.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(sheet.getByRole('status').filter({ hasText: 'Added to' })).toBeVisible()
  await expect(box).toHaveValue('')
  await expect(sheet).toBeVisible()
})

test('Goes to is Move to…, Inbox first, and a project’s parents a step in', async ({ page }) => {
  await registerFreshUser(page)
  const jh = await makeProject(page, 'Job hunt')
  const amazon = await makeTask(page, jh, 'Amazon')
  await makeTask(page, jh, 'Phone screen', {}, amazon)
  await page.reload()
  await tabs(page).getByRole('button', { name: 'Capture' }).click()
  const sheet = page.getByRole('dialog', { name: 'Capture' })
  await sheet.getByRole('textbox', { name: 'Capture' }).fill('Ask about the team')

  await sheet.getByRole('button', { name: /^Goes to/ }).click()
  const picker = page.getByRole('dialog', { name: 'Goes to' })
  await expect(picker.getByRole('option').first()).toContainText('Inbox')
  await picker.getByRole('button', { name: 'Inside “Job hunt”' }).click()
  // A full screen shuts with its ×, the way back beside it.
  await expect(picker.getByRole('button', { name: 'Close' })).toBeVisible()
  await picker.getByRole('option', { name: /Amazon/ }).click()
  await expect(sheet.getByRole('button', { name: 'Goes to Job hunt, under Amazon' })).toBeVisible()

  await sheet.getByRole('button', { name: 'Planned', exact: true }).click()
  const day = page.getByRole('dialog', { name: 'Planned' })
  const today = dayInZone(await accountZone(page))
  await day.locator(`[data-cell="${today}"]`).click()
  await expect(sheet.getByRole('button', { name: /^Planned ./ })).toBeVisible()

  await sheet.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(sheet.getByRole('status').filter({ hasText: 'Added to' })).toBeVisible()
  const made = (await serverTasks(page, jh)).find((t) => t.title === 'Ask about the team')!
  expect([made.parentId, made.scheduledOn]).toEqual([amazon, today])
})

test('Today on a phone: sections, the circle finishes, the swipes move and finish', async ({
  page,
}) => {
  await registerFreshUser(page)
  const today = dayInZone(await accountZone(page))
  const p = await makeProject(page, 'Moving flat')
  for (const title of ['Measure the room', 'Book the van', 'Pack the books', 'Call the agent'])
    await makeTask(page, p, title, { scheduledOn: today })
  await makeTask(page, p, 'Return the keys', { dueAt: `${addDays(today, -3)}T12:00:00.000Z` })
  await page.reload()

  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible()
  const planned = page.getByRole('region', { name: 'Planned for today' })
  await expect(planned.locator('[data-phone-row]')).toHaveCount(4)
  await expect(page.getByRole('region', { name: 'Late', exact: true })).toContainText('3 days late')
  // Nothing of the desk's: no timeline, no Ready to start.
  await expect(page.getByRole('region', { name: 'Ready to start' })).toHaveCount(0)

  // The circle, at least 44 to touch, finishes it.
  const circle = planned.getByRole('button', { name: 'Done “Measure the room”' })
  expect((await circle.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await circle.click()
  await expect(planned.getByText('Measure the room')).toHaveCount(0)
  // Its line stands 12 over the tab bar, 48 high, its Undo 44 to touch.
  const line = (await page.locator('[data-toast]').boundingBox())!
  const bar = (await page.locator('[data-bottom-bar]').boundingBox())!
  expect(Math.round(bar.y - (line.y + line.height))).toBe(12)
  expect(line.height).toBeGreaterThanOrEqual(48)
  const undo = (await page
    .locator('[data-toast]')
    .getByRole('button', { name: 'Undo' })
    .boundingBox())!
  expect(Math.min(undo.width, undo.height)).toBeGreaterThanOrEqual(44)

  // Swiped left: Tomorrow takes it off today.
  const swipe = async (title: string, by: number) => {
    const row = page.locator('[data-phone-row]').filter({ hasText: title }).locator('.touch-pan-y')
    const b = (await row.boundingBox())!
    const y = b.y + b.height / 2
    const from = by < 0 ? b.x + b.width - 40 : b.x + 60
    await page.mouse.move(from, y)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) await page.mouse.move(from + (by * i) / 10, y)
    await page.mouse.up()
  }
  // Opened, it shuts on a press anywhere else.
  const front = page.locator('[data-phone-row]').filter({ hasText: 'Book the van' })
  const at = () => front.locator('.touch-pan-y').evaluate((el) => el.style.transform)
  await swipe('Book the van', -200)
  await expect.poll(at).not.toBe('translateX(0px)')
  await page.getByRole('heading', { level: 1, name: 'Today' }).click()
  await expect.poll(at).toBe('translateX(0px)')
  await swipe('Book the van', -200)
  await planned.getByRole('button', { name: 'Move “Book the van” to tomorrow' }).click()
  await expect(planned.getByText('Book the van')).toHaveCount(0)
  expect((await serverTasks(page, p)).find((t) => t.title === 'Book the van')!.scheduledOn).toBe(
    addDays(today, 1),
  )

  // Pick a date: the shared grid from the foot; a day not today takes it off.
  await swipe('Pack the books', -200)
  await planned.getByRole('button', { name: 'Pick a date for “Pack the books”' }).click()
  const sheet = page.getByRole('dialog', { name: 'Move to' })
  await expect(sheet).toContainText('Pack the books')
  await sheet.getByRole('button', { name: 'Next month' }).click()
  await sheet.locator('[data-cell$="-15"]').first().click()
  await expect(planned.getByText('Pack the books')).toHaveCount(0)

  // Swiped right: done.
  await swipe('Call the agent', 160)
  await expect(planned).toHaveCount(0)
  // The row leaves before the save lands.
  await expect
    .poll(
      async () => (await serverTasks(page, p)).find((t) => t.title === 'Call the agent')!.status,
    )
    .toBe('done')
})

test('More: search on top, the pages, every other kind, the projects, the account', async ({
  page,
}) => {
  await registerFreshUser(page)
  const p = await makeProject(page, 'Moving flat')
  await makeTask(page, p, 'Book the van')
  await makeTask(page, p, 'Pack')
  const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Referral',
    parties: [{ type: 'person', id: priya.id as string, role: 'to' }],
    awaitingReply: true,
  })
  await tabs(page).getByRole('link', { name: 'More' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'More' })).toBeVisible()
  const main = page.getByRole('main')
  await expect(main.getByRole('region', { name: 'Pages' }).getByRole('link')).toHaveText([
    /^Workbench/,
    /^Review/,
    /^Reminders/,
    'Wrap up the day',
  ])
  const kinds = main.getByRole('region', { name: 'Lists' }).getByRole('link')
  await expect(kinds).toHaveText([
    /^Tasks\s*2/,
    /^Projects/,
    /^Organisations/,
    /^Meetings/,
    /^Communication\s*1 awaiting reply/,
    /^Reading/,
    /^Notes/,
  ])
  await expect(main.getByRole('region', { name: 'Projects' }).getByRole('link')).toHaveText([
    /^Inbox/,
    /^MF\s*Moving flat\s*2/,
  ])
  await main.getByRole('button', { name: 'Search everything' }).click()
  await expect(page.getByRole('dialog', { name: 'Search everything' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await main.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page).toHaveURL(/\/settings$/)
})

test('the phone calendar: lunar names, a dot a kind, the chosen day listed', async ({ page }) => {
  await registerFreshUser(page)
  await apiPost(page, '/meetings', {
    title: 'Stripe: first screen',
    startsLocal: '2026-10-22T14:00',
    timeZone: await accountZone(page),
    durationMinutes: 45,
    joinUrl: 'https://meet.google.com/abc-defg-hij',
  })
  const p = await makeProject(page, 'Job hunt')
  await makeTask(page, p, 'Prepare the system design round', { dueAt: '2026-10-22T16:00:00.000Z' })
  await page.goto('/calendar?day=2026-10-18')

  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^October/)
  await expect(page.locator('[data-day="2026-10-18"]')).toContainText('重阳')
  await expect(page.locator('[data-day="2026-10-22"] svg')).toHaveCount(2)
  await expect(page.getByRole('gridcell', { name: /October 22/ })).toHaveAccessibleName(
    /, 1 meeting, 1 deadline$/,
  )

  await page.locator('[data-day="2026-10-22"]').click()
  const day = page.getByRole('region', { name: 'Thursday, October 22' })
  await expect(day.locator('[data-day-entry]')).toHaveText([
    /14:00\s*14:45\s*Stripe: first screen\s*Google Meet/,
    /Due\s*Prepare the system design round/,
  ])
  await day.getByRole('link', { name: /Stripe: first screen/ }).click()
  await expect(page.getByRole('link', { name: /Join/ }).first()).toBeVisible()
  // A thing's page has its way back to where it was opened from.
  await page.getByRole('main').getByRole('link', { name: 'Calendar', exact: true }).click()
  await expect(page).toHaveURL(/\/calendar/)

  // Nothing is offered that does nothing.
  await page.goto('/calendar')
  await expect(page.getByRole('button', { name: 'Next month' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'New event' })).toHaveCount(0)
})

test.describe('with your clock in London', () => {
  // "7 hours ahead" is Shanghai against London in British Summer Time, not against wherever
  // the suite happens to run.
  test.use({ timezoneId: 'Europe/London' })

  test('a person on a phone: a tap to reach them, their clock, the rest under More about', async ({
    page,
  }) => {
    // Their clock against yours on a day of their summer time and ours.
    await page.clock.setFixedTime(new Date('2026-10-18T09:24:00Z'))
    await registerFreshUser(page)
    const wang = await apiPost(page, '/people', {
      givenName: '磊',
      familyName: '王',
      city: 'Shanghai, China',
      cityKey: 'shanghai-cn',
      timeZone: 'Asia/Shanghai',
      note: 'Met at the Beijing meetup.',
      channels: [{ kind: 'phone', value: '+86 139 1234 5678', label: null }],
    })
    await page.goto(`/people/${wang.id as string}`)
    await expect(page.getByRole('link', { name: 'People' }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'Call' })).toHaveAttribute(
      'href',
      'tel:+8613912345678',
    )
    await expect(page.getByRole('link', { name: 'Text' })).toHaveAttribute(
      'href',
      'sms:+8613912345678',
    )
    // No address to write to: Email is greyed and goes nowhere.
    await expect(page.getByRole('link', { name: 'Email' })).toHaveCount(0)

    const details = page.getByRole('main').getByRole('region', { name: 'Details' })
    await expect(details.getByRole('group', { name: 'Time zone' })).toContainText(
      '17:24, 7 hours ahead',
    )
    await expect(details).toContainText('Shanghai, China')
    await expect(details).toContainText('Met at the Beijing meetup.')

    await page.getByRole('button', { name: 'More', exact: true }).first().click()
    const sheet = page.getByRole('dialog', { name: '王磊' })
    await expect(sheet.getByRole('button', { name: 'Remind me…' })).toBeVisible()
    await expect(sheet.getByRole('button', { name: /^Delete/ })).toBeVisible()
  })
})

test('on a phone the inspector is a sheet over the whole screen: ×, ‹ once deeper, …', async ({
  page,
}) => {
  await registerFreshUser(page)
  const today = dayInZone(await accountZone(page))
  const p = await makeProject(page, 'Moving flat')
  const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
  const task = await makeTask(page, p, 'Book the van', { scheduledOn: today })
  await apiPost(page, '/relations', {
    from: { type: 'task', id: task },
    to: { type: 'person', id: priya.id },
  })
  await page.reload()

  await page
    .locator('[data-phone-row]')
    .filter({ hasText: 'Book the van' })
    .getByRole('button', { name: /^Book the van/ })
    .click()
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  await expect(sheet).toBeVisible()
  // It covers the tab bar: the whole screen but the status bar.
  const box = (await sheet.boundingBox())!
  expect(box.y + box.height).toBeGreaterThanOrEqual(PHONE.height - 1)
  await expect(sheet.getByRole('button', { name: 'Close' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'More', exact: true })).toHaveCount(1)
  await expect(sheet.getByRole('button', { name: 'Open full page' })).toHaveCount(0)

  // Something opened in it takes its place, with ‹ back beside ×.
  await sheet
    .getByRole('region', { name: 'Connections' })
    .getByRole('button', { name: 'Priya Nair', exact: true })
    .click()
  const back = sheet.getByRole('button', { name: /^Back to/ })
  await expect(back).toBeVisible()
  await back.click()
  await expect(back).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toHaveCount(0)
})

test('on a phone a delete asks from the foot, its answers across it, Delete first', async ({
  page,
}) => {
  await registerFreshUser(page)
  const mira = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  await page.goto(`/people/${mira.id as string}`)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Delete Mira Chen' }).click()
  const ask = page.getByRole('alertdialog', { name: 'Delete Mira Chen' })
  await expect(ask).toContainText('Delete Mira Chen?')
  const answers = ask.getByRole('button')
  await expect(answers).toHaveText(['Delete Mira Chen', 'Cancel'])
  const [first, second] = [
    (await answers.nth(0).boundingBox())!,
    (await answers.nth(1).boundingBox())!,
  ]
  expect(first.y).toBeLessThan(second.y)
  expect(first.width).toBeGreaterThan(PHONE.width - 60)
  await answers.nth(1).click()
  await expect(ask).toHaveCount(0)
})

test('the swipe is only a shortcut: a row’s actions are reached as they are, and in its sheet', async ({
  page,
}) => {
  await registerFreshUser(page)
  const today = dayInZone(await accountZone(page))
  const p = await makeProject(page, 'Moving flat')
  for (const title of ['Book the van', 'Pack the books'])
    await makeTask(page, p, title, { scheduledOn: today })
  await page.reload()
  const planned = page.getByRole('region', { name: 'Planned for today' })

  // Reached by the keyboard or a screen reader, not hidden behind the swipe; reaching it opens the row.
  const later = planned.getByRole('button', { name: 'Move “Book the van” to tomorrow' })
  await later.focus()
  await expect(later).toBeInViewport()
  await later.press('Enter')
  await expect(planned.getByText('Book the van')).toHaveCount(0)

  // In the sheet its name opens, the plan is a press away.
  await planned.getByRole('button', { name: /^Pack the books/ }).click()
  expect(await pickDay(page, 'Planned', 'tomorrow')).toEqual({ scheduledOn: addDays(today, 1) })
  await expect
    .poll(
      async () =>
        (await serverTasks(page, p)).find((t) => t.title === 'Pack the books')!.scheduledOn,
    )
    .toBe(addDays(today, 1))
})

test('a project on a phone: its tree alone, a row 44 and over, tags under its name', async ({
  page,
}) => {
  await registerFreshUser(page)
  const jh = await makeProject(page, 'Job hunt')
  const amazon = await makeTask(page, jh, 'Amazon')
  await makeTask(page, jh, 'Phone screen', { dueAt: '2020-01-01T12:00:00.000Z' }, amazon)
  await makeTask(page, jh, 'Onsite', {}, amazon)
  await page.goto(`/projects/${jh}`)

  await expect(page.getByRole('link', { name: 'Projects' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Job hunt' })).toBeVisible()
  // One view: no Tree and Board to switch between.
  await expect(page.getByRole('radio', { name: /Board/ })).toHaveCount(0)
  const rows = page.locator('[data-phone-tree-row]')
  await expect(rows).toHaveCount(3)
  for (const row of await rows.all())
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  // What opens it, not only the row it sits in.
  for (const name of await page.locator('[data-phone-tree-row] button:not([aria-label])').all())
    expect((await name.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expect(rows.filter({ hasText: 'Amazon' })).toContainText('0/2')
  await expect(rows.filter({ hasText: 'Phone screen' })).toContainText(/\w{3} \d+/)

  // The circle finishes a leaf, and it stays to be undone, as on a desk; undone, it is
  // what it was. Finished again, Hide done folds it with the rest.
  await page.getByRole('button', { name: 'Done “Onsite”' }).click()
  await expect(page.getByRole('button', { name: 'Not done “Onsite”' })).toBeVisible()
  await page.getByRole('button', { name: 'Not done “Onsite”' }).click()
  await expect(page.getByRole('button', { name: 'Done “Onsite”' })).toBeVisible()
  await expect.poll(async () => (await serverTask(page, jh, 'Onsite')).status).toBe('todo')
  await page.getByRole('button', { name: 'Done “Onsite”' }).click()
  await expect(page.getByRole('button', { name: 'Not done “Onsite”' })).toBeVisible()
  await page.getByRole('button', { name: 'Hide done' }).click()
  await expect(rows.filter({ hasText: 'Onsite' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '1 done' })).toBeVisible()
  // The name opens it in the sheet.
  await rows
    .filter({ hasText: 'Phone screen' })
    .getByRole('button', { name: /^Phone screen/ })
    .click()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeVisible()
  await page
    .getByRole('complementary', { name: 'Inspector' })
    .getByRole('button', { name: 'Close' })
    .click()
  // Gone, with its own "…", before the page's is pressed.
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toHaveCount(0)

  // Edit stages is under "…".
  await headMore(page, 'Edit stages')
  await expect(page.getByRole('dialog', { name: /Stages in Job hunt/ })).toBeVisible()
})

test('on a phone a finished parent says how many it holds, and opens them', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving')
  const parent = await makeTask(page, pid, 'Pack the kitchen')
  await makeTask(page, pid, 'Wrap the glasses', { status: 'done' }, parent)
  await page.goto(`/projects/${pid}`)
  const rows = page.locator('[data-phone-tree-row]')
  await page.locator('[data-done-group="top"]').getByRole('button', { name: '1 done' }).click()
  await expect(rows.filter({ hasText: 'Pack the kitchen' })).toContainText('1/1')
  await page
    .locator(`[data-done-group="${parent}"]`)
    .getByRole('button', { name: '1 done' })
    .click()
  await page.getByRole('button', { name: 'Not done “Wrap the glasses”' }).click()
  await expect
    .poll(async () => (await serverTasks(page, pid)).map((t) => t.status))
    .toEqual(['todo', 'todo'])
  await expect(rows.filter({ hasText: 'Pack the kitchen' })).toContainText('0/1')
})

test('a mention clicked in the sheet takes its place, ‹ back to what mentioned it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const today = dayInZone(await accountZone(page))
  const mira = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  const p = await makeProject(page, 'Job hunt')
  await makeTask(page, p, 'Prepare the round', {
    scheduledOn: today,
    notes: `Ask [@Mira Chen](ctws://person/${mira.id as string}) which questions came up.`,
  })
  await page.reload()
  await page
    .locator('[data-phone-row]')
    .filter({ hasText: 'Prepare the round' })
    .getByRole('button', { name: /^Prepare the round/ })
    .click()
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  await sheet.locator('[data-mention="person"]').click()
  await expect(page).toHaveURL(/inspect=person/)
  await sheet.getByRole('button', { name: /^Back to/ }).click()
  await expect(page).toHaveURL(/inspect=task/)
})

test('a repeating meeting asks "Change which?" from the foot, Change over Cancel', async ({
  page,
}) => {
  await registerFreshUser(page)
  const day = addDays(dayInZone(await accountZone(page)), 1)
  const made = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Standup',
    startsLocal: `${day}T09:30`,
    timeZone: await accountZone(page),
    durationMinutes: 30,
    rrule: 'FREQ=DAILY',
  })
  await page.goto(`/meetings/${made.meetingId}?at=${day}T09:30`)
  await renameThing(page, 'Standup, renamed')
  const ask = page.getByRole('dialog', { name: 'This meeting repeats. Change which?' })
  const change = ask.getByRole('button', { name: 'Change', exact: true })
  const cancel = ask.getByRole('button', { name: 'Cancel', exact: true })
  const [e, c] = [(await change.boundingBox())!, (await cancel.boundingBox())!]
  // One over the other, each the sheet's width.
  expect(e.y).toBeLessThan(c.y)
  expect(e.width).toBe(c.width)
  expect(e.width).toBeGreaterThan(PHONE.width - 48)
  await ask.getByRole('radio', { name: /The whole series/ }).check()
  await change.click()
  await expect(ask).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Standup, renamed')
})

test('offline, a tap on the greyed Save says why from the foot', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/communication')
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Log a message/ })
    .first()
    .click()
  const bar = page.locator('[data-phone-form-bar]')
  await expect(bar).toBeVisible()
  await page.context().setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  const save = bar.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toHaveAttribute('aria-disabled', 'true')
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/communication')) writes.push(r.url())
  })
  // aria-disabled: a tap the browser still delivers, which the actionability check would refuse.
  await save.click({ force: true })
  await expect(page.getByRole('dialog', { name: 'Not now' })).toContainText(/Nothing can be saved/)
  expect(writes).toEqual([])
  await page.context().setOffline(false)
})

test('a job on a phone: where with its ×, as what under it, then from and to', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/people/new')
  await page.getByRole('button', { name: 'Add a job' }).click()
  const role = page.getByRole('textbox', { name: 'Role 1', exact: true })
  const where = page.getByRole('combobox', { name: 'Organisation of job 1' })
  const remove = page.getByRole('button', { name: 'Remove job 1' })
  const from = page.getByLabel('Job 1 from')
  const [w, r, x, f] = [
    (await where.boundingBox())!,
    (await role.boundingBox())!,
    (await remove.boundingBox())!,
    (await from.boundingBox())!,
  ]
  // At the end of the line that names the first box.
  expect(x.y).toBeLessThan(w.y)
  expect(x.x + x.width).toBeGreaterThan(w.x + w.width - 8)
  expect(r.y).toBeGreaterThan(w.y + w.height)
  expect(f.y).toBeGreaterThan(r.y + r.height)
})

test('Move to… takes a project, then a parent in it', async ({ page }) => {
  await registerFreshUser(page)
  const today = dayInZone(await accountZone(page))
  const inbox = await makeProject(page, 'Errands')
  const jh = await makeProject(page, 'Job hunt')
  const amazon = await makeTask(page, jh, 'Amazon')
  await makeTask(page, jh, 'Onsite', {}, amazon)
  const loose = await makeTask(page, inbox, 'Send the thank-you', { scheduledOn: today })
  await page.reload()
  await page
    .locator('[data-phone-row]')
    .filter({ hasText: 'Send the thank-you' })
    .getByRole('button', { name: /^Send the thank-you/ })
    .click()
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  await expect(sheet).toBeVisible()
  await taskMore(page, 'Move to…')
  const picker = page.getByRole('dialog', { name: /^Move “Send the thank-you” to/ })
  await picker.getByRole('button', { name: 'Inside “Job hunt”' }).click()
  await picker.getByRole('option', { name: /Amazon/ }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'Moved to Job hunt › Amazon' }),
  ).toBeVisible()
  await expect
    .poll(async () => (await serverTasks(page, jh)).find((t) => t.id === loose)?.parentId)
    .toBe(amazon)
})

test('Move to… ends with the Inbox, under a line: picked, and said at the foot', async ({
  page,
}) => {
  await registerFreshUser(page)
  const jh = await makeProject(page, 'Job hunt')
  const stray = await makeTask(page, jh, 'Call the letting agent')
  await page.goto(`/projects/${jh}?inspect=task:${stray}`)
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  await expect(sheet).toBeVisible()
  await taskMore(page, 'Move to…')
  const picker = page.getByRole('dialog', { name: /^Move “Call the letting agent” to/ })
  const options = picker.getByRole('option')
  await expect(options.last()).toContainText('Inbox')
  // A way back, not a place to go into.
  await expect(picker.getByRole('button', { name: 'Inside “Inbox”' })).toHaveCount(0)
  await options.last().click()
  await expect(page.getByRole('status').filter({ hasText: 'Moved to Inbox' })).toBeVisible()
  const projects = (await (
    await page.request.get('/api/v1/projects', { headers: WEB })
  ).json()) as {
    projects: { id: string; isInbox: boolean }[]
  }
  const inbox = projects.projects.find((p) => p.isInbox)!.id
  await expect.poll(async () => (await serverTasks(page, inbox)).map((t) => t.id)).toContain(stray)
})

test('the review on a phone: ‹ Weeks to the list of weeks, a week back to it; More is the tab', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.goto('/review')
  await expect(tabs(page).getByRole('link', { name: 'More' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await page.getByRole('link', { name: 'Weeks' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Weeks' })).toBeVisible()
  await page.getByRole('navigation', { name: 'Weeks' }).getByRole('button').first().click()
  await expect(page.getByRole('heading', { level: 1, name: /^Week of / })).toBeVisible()

  // Or back in the browser without choosing one, to the week that was open.
  const week = page.getByRole('heading', { level: 1, name: /^Week of / })
  const chosen = await week.innerText()
  await page.getByRole('button', { name: 'Previous week' }).click()
  await expect(week).not.toHaveText(chosen)
  const before = await week.innerText()
  await page.getByRole('link', { name: 'Weeks' }).click()
  await page.goBack()
  await expect(week).toHaveText(before)
  // The page over the weeks is More.
  await page.getByRole('link', { name: 'Weeks' }).click()
  await page.getByRole('main').getByRole('link', { name: 'More' }).click()
  await expect(page).toHaveURL(/\/more$/)
})

test('the report of the move on a phone goes back to Data, where it is opened', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.goto('/migration')
  await page.getByRole('main').getByRole('link', { name: 'Data' }).click()
  await expect(page).toHaveURL(/\/settings\/data$/)
})

test('a task in the inbox is not offered the Inbox to move back to', async ({ page }) => {
  await registerFreshUser(page)
  await makeProject(page, 'Job hunt')
  const projects = (await (
    await page.request.get('/api/v1/projects', { headers: WEB })
  ).json()) as {
    projects: { id: string; isInbox: boolean }[]
  }
  const inbox = projects.projects.find((p) => p.isInbox)!.id
  const stray = await makeTask(page, inbox, 'Call the bank')
  await page.goto(`/projects/${inbox}?inspect=task:${stray}`)
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  await expect(sheet).toBeVisible()
  await taskMore(page, 'Move to…')
  const picker = page.getByRole('dialog', { name: /^Move “Call the bank” to/ })
  await expect(picker.getByRole('option').first()).toContainText('Job hunt')
  await expect(picker.getByRole('option').filter({ hasText: 'Inbox' })).toHaveCount(0)
})

test('Today keeps each block to five on a phone, the rest behind All N', async ({ page }) => {
  await registerFreshUser(page)
  const p = await makeProject(page, 'Job hunt')
  for (let i = 1; i <= 8; i++) await makeTask(page, p, `Under way ${i}`, { status: 'in_progress' })
  const day = dayInZone(await accountZone(page))
  for (let i = 1; i <= 7; i++)
    await makeTask(page, p, `Late ${i}`, { dueAt: `${addDays(day, -i)}T12:00:00Z` })
  await page.goto('/today')

  const block = (name: string) => page.getByRole('region', { name })
  await expect(block('In progress').getByRole('listitem')).toHaveCount(5)
  await expect(block('Late').getByRole('listitem')).toHaveCount(5)
  await expect(block('Late').getByRole('button', { name: 'All 7' })).toBeVisible()

  // All of them, from the foot, in the sheet; one opened there has the way back to the list.
  await block('Late').getByRole('button', { name: 'All 7' }).click()
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  await expect(sheet.getByRole('heading', { name: 'Late', exact: true })).toBeVisible()
  await expect(sheet.getByRole('listitem')).toHaveCount(7)
  await sheet.getByRole('button', { name: 'Late 7', exact: true }).click()
  await expect(sheet.getByRole('button', { name: /^Back to Late/ })).toBeVisible()
  // Where it is in the list is said on the desk, beside the ways along it.
  await expect(sheet.getByText('7 of 7')).toHaveCount(0)
})

test('the capture sheet: Enter adds, and the way to the Inbox puts the sheet away', async ({
  page,
}) => {
  await registerFreshUser(page)
  await tabs(page).getByRole('button', { name: 'Capture' }).click()
  const sheet = page.getByRole('dialog', { name: 'Capture' })
  const box = sheet.getByRole('textbox', { name: 'Capture' })
  await box.fill('Call the letting agent')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  await sheet.getByRole('link', { name: 'Inbox' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.getByText('Call the letting agent').first()).toBeVisible()
})

test('no tab is chosen on the page the app starts on, from More too', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/')
  await expect(tabs(page).getByRole('link')).toHaveText(['Today', 'Calendar', 'People', 'More'])
  const chosen = tabs(page).locator('[aria-current]')
  await expect(chosen).toHaveCount(0)
  await tabs(page).getByRole('link', { name: 'More' }).click()
  await expect(chosen).toHaveText('More')
  await page.getByRole('main').getByRole('link', { name: 'Workbench' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(chosen).toHaveCount(0)
})
