import { expect, test, type Locator, type Page } from '@playwright/test'
import { TZDate } from '@date-fns/tz'
import {
  accountZone,
  apiPost,
  dayInZone,
  makeProject,
  makeTask,
  meetingToday,
  registerFreshUser,
  serverTask,
  taskPatched,
  renameTask,
  WEB,
} from './helpers'
import { addDaysYmd, dayOffset, dueAgo, nextMondayYmd } from './days'

/**
 * Today: the timeline across the top; In progress, Planned for today and Overdue on the left in
 * one set of columns; Ready to start, This week and Birthdays on the right.
 */

const block = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const rowOf = (scope: Locator, title: string) =>
  scope.getByRole('listitem').filter({ hasText: title })

/** The browser's clock at `hh:mm` today on the account's clock. */
async function clockAt(page: Page, hh: number, mm: number) {
  const zone = await accountZone(page)
  const [y, m, d] = dayInZone(zone).split('-').map(Number) as [number, number, number]
  await page.clock.install({ time: new TZDate(y, m - 1, d, hh, mm, 0, 0, zone) })
}

test('a new account sees its day with nothing planned, not an error', async ({ page }) => {
  await registerFreshUser(page)
  await expect(page.locator('#today-heading')).toBeVisible()
  await expect(block(page, 'Planned for today')).toContainText('Nothing yet')
  // The left column's blocks stand in a fixed order and are not drawn empty.
  await expect(block(page, 'In progress')).toHaveCount(0)
  await expect(block(page, 'Overdue')).toHaveCount(0)
  // On the right, one line has the names of all that have nothing.
  await expect(page.locator('[data-nothing-today]')).toHaveText(
    'Nothing in Follow up, Reminders, Get in touch, Ready to start, This week or Birthdays.',
  )
  await expect(page.locator('[data-today-side] section')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('with nothing planned, what could start is offered, each with Plan', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  await makeTask(page, pid, '量一下尺寸')
  await page.reload()
  const planned = block(page, 'Planned for today')
  await expect(planned).toContainText('Nothing yet')
  await planned.getByRole('button', { name: 'Plan “量一下尺寸” for today' }).click()
  // Planned now, as a row of the list; and no longer offered.
  await expect(rowOf(planned, '量一下尺寸').locator('[data-today-row]')).toBeVisible()
  await expect(planned).not.toContainText('Nothing yet')
  expect((await serverTask(page, pid, '量一下尺寸')).scheduledOn).toBe(
    dayInZone(await accountZone(page)),
  )
})

test('each task is in one block, and the blocks stand in the board’s order', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  await makeTask(page, pid, '甲在做', { status: 'in_progress' })
  await makeTask(page, pid, '乙今天', { scheduledOn: dayOffset(0) })
  await makeTask(page, pid, '丙逾期', { dueAt: dueAgo(3) })
  // In progress and late both: late wins, and it is shown once.
  await makeTask(page, pid, '丁又逾期又在做', { status: 'in_progress', dueAt: dueAgo(2) })
  await page.reload()
  await expect(block(page, 'This week')).toBeVisible()
  await expect(page.locator('[data-today-row]')).toHaveCount(4)

  expect(
    await page
      .getByRole('region')
      .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label'))),
  ).toEqual([
    'Timeline of the day',
    'In progress',
    'Planned for today',
    'Overdue',
    // On the right, only what holds something.
    'This week',
  ])
  await expect(page.locator('[data-nothing-today]')).toHaveText(
    'Nothing in Follow up, Reminders, Get in touch, Ready to start or Birthdays.',
  )
  for (const [title, name] of [
    ['甲在做', 'In progress'],
    ['乙今天', 'Planned for today'],
    ['丙逾期', 'Overdue'],
    ['丁又逾期又在做', 'Overdue'],
  ] as const) {
    await expect(rowOf(block(page, name), title)).toHaveCount(1)
    await expect(page.locator('[data-today-row]').filter({ hasText: title })).toHaveCount(1)
  }
})

test('the three lists share one set of columns', async ({ page }) => {
  // The failure this guards against: each list with its own columns.
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const pid = await makeProject(page, '对齐')
  const parent = await makeTask(page, pid, '一个很长很长的父任务名字，长到会被截断')
  await makeTask(page, pid, '在做的', { status: 'in_progress', dueAt: dueAgo(-1) }, parent)
  await makeTask(page, pid, '计划的', { scheduledOn: dayOffset(-3) })
  await makeTask(page, pid, '逾期的', { dueAt: dueAgo(7) })
  await page.reload()
  await expect(page.locator('[data-today-row]')).toHaveCount(3)
  const lefts = async (sel: string) =>
    page.locator(`[data-today-row]`).evaluateAll(
      (rows, s) =>
        rows.map((r) => {
          const cell = r.closest('li')!.querySelector(s)
          return cell ? Math.round(cell.getBoundingClientRect().left) : null
        }),
      sel,
    )
  // Title, path and mark start on one line in every block, whatever a row lacks.
  for (const sel of ['[data-row-title]', '[data-row-path]']) {
    const xs = await lefts(sel)
    expect(new Set(xs).size, `${sel} at ${xs.join(', ')}`).toBe(1)
  }
  const marks = (await lefts('[data-row-mark]')).filter((x) => x !== null)
  expect(marks.length).toBe(2)
  expect(new Set(marks).size).toBe(1)
  // No time label and no colour bar in front of the status.
  await expect(page.locator('main [data-row-lead]')).toHaveCount(0)
})

test('an overdue row becomes a plan with one press: Today, Tomorrow, Mon or a day picked', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '逾期')
  const due = dueAgo(2)
  for (const t of ['改到今天', '改到明天', '改到周一', '另选一天'])
    await makeTask(page, pid, t, { dueAt: due })
  await page.reload()
  const overdue = block(page, 'Overdue')

  await overdue.getByRole('button', { name: 'Plan “改到明天” for tomorrow' }).click()
  await expect(rowOf(overdue, '改到明天')).toHaveCount(0)
  // A plan, not a new deadline: the deadline stays, and tomorrow it is on Planned.
  const tomorrow = await serverTask(page, pid, '改到明天')
  expect(tomorrow.scheduledOn).toBe(dayOffset(1))
  expect(Date.parse(tomorrow.dueAt!)).toBe(Date.parse(due))

  await overdue.getByRole('button', { name: 'Plan “改到今天” for today' }).click()
  await expect(rowOf(block(page, 'Planned for today'), '改到今天')).toBeVisible()
  await expect(rowOf(overdue, '改到今天')).toHaveCount(0)

  await overdue.getByRole('button', { name: 'Plan “改到周一” for next Monday' }).click()
  await expect(rowOf(overdue, '改到周一')).toHaveCount(0)
  expect((await serverTask(page, pid, '改到周一')).scheduledOn).toBe(nextMondayYmd())

  const later = addDaysYmd(dayOffset(0), 9)
  await overdue.getByRole('button', { name: 'Plan “另选一天” for another day' }).click()
  for (let i = 0; i < 2; i++) {
    const cell = page.locator(`[data-cell="${later}"]`)
    if (await cell.isVisible()) break
    await page.getByRole('button', { name: 'Next month' }).click()
  }
  await page.locator(`[data-cell="${later}"]`).click()
  await expect(overdue).toHaveCount(0)
  expect((await serverTask(page, pid, '另选一天')).scheduledOn).toBe(later)
})

test('past five overdue, the head moves them all, and All N shows the rest', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '一堆')
  for (let i = 1; i <= 7; i++) await makeTask(page, pid, `逾期${i}`, { dueAt: dueAgo(i) })
  await page.reload()
  const overdue = block(page, 'Overdue')
  await expect(overdue.locator('[data-today-row]')).toHaveCount(5)
  // The rest beside the page, which stays put.
  await overdue.getByRole('button', { name: 'All 7' }).click()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector.getByRole('heading', { name: 'Overdue' })).toBeVisible()
  await expect(inspector.getByRole('listitem')).toHaveCount(7)
  await expect(page).toHaveURL(/\/today\?inspect=list/)
  await page.keyboard.press('Escape')
  await overdue.getByRole('button', { name: /^Move all to/ }).click()
  await page.getByRole('menuitem', { name: 'Tomorrow' }).click()
  await expect(overdue).toHaveCount(0)
  // Plans only: every deadline stays where it was.
  for (let i = 1; i <= 7; i++) {
    const moved = await serverTask(page, pid, `逾期${i}`)
    expect(moved.scheduledOn).toBe(dayOffset(1))
    expect(moved.dueAt).not.toBeNull()
  }
})

test('the timeline: now, the free stretch, the meeting with Join and the timed deadline', async ({
  page,
}) => {
  await registerFreshUser(page)
  const zone = await accountZone(page)
  await meetingToday(page, 'Stripe: first screen', '14:00', zone, 45, 'https://zoom.us/j/123')
  const pid = await makeProject(page, '时间轴')
  const [y, m, d] = dayInZone(zone).split('-').map(Number) as [number, number, number]
  await makeTask(page, pid, 'Prepare the system design round', {
    dueAt: new TZDate(y, m - 1, d, 18, 0, 0, 0, zone).toISOString(),
  })
  await clockAt(page, 9, 10)
  await page.reload()

  const line = page.getByRole('region', { name: 'Timeline of the day' })
  await expect(line.locator('[data-now-line]')).toContainText('Now, 09:10')
  await expect(line.locator('[data-free]')).toHaveText('4h 50m free')
  const meeting = line.locator('[data-timeline-meeting]')
  await expect(meeting).toContainText('Stripe: first screen')
  await expect(meeting).toContainText('14:00')
  await expect(meeting.getByRole('link', { name: 'Join' })).toHaveAttribute(
    'href',
    'https://zoom.us/j/123',
  )
  const flag = line.locator('[data-timeline-due]')
  await expect(flag).toContainText('Prepare the system design round')
  await expect(flag).toContainText('18:00')
  // The heading says the time too, in figures.
  await expect(page.locator('[data-now-clock]')).toHaveText('09:10')
})

test('the now line moves with the clock, and Join goes once the meeting is over', async ({
  page,
}) => {
  await registerFreshUser(page)
  const zone = await accountZone(page)
  await meetingToday(page, 'Design review', '10:00', zone, 60, 'https://meet.example/abc')
  await clockAt(page, 10, 30)
  await page.reload()
  const line = page.getByRole('region', { name: 'Timeline of the day' })
  await expect(line.locator('[data-now-line]')).toContainText('Now, 10:30')
  // On now: nothing free until it ends.
  await expect(line.locator('[data-free]')).toHaveCount(0)
  await expect(line.getByRole('link', { name: 'Join' })).toBeVisible()
  await page.clock.fastForward('01:00:00')
  await expect(line.locator('[data-now-line]')).toContainText('Now, 11:30')
  await expect(line.getByRole('link', { name: 'Join' })).toHaveCount(0)
})

for (const width of [1440, 1100])
  test(`at ${width}, nothing on the line lies over a name or its Join`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await registerFreshUser(page)
    const zone = await accountZone(page)
    const join = 'https://meet.example/abc'
    // Two at once, a short one soon after, and three late ones near each other.
    await meetingToday(page, 'Standup', '10:00', zone, 30, join)
    await meetingToday(page, 'Design review', '10:00', zone, 60, join)
    await meetingToday(page, 'Quick check', '11:00', zone, 15, join)
    await meetingToday(page, 'Recruiter call', '16:30', zone, 30, join)
    await meetingToday(page, 'Flat viewing', '18:00', zone, 45)
    await meetingToday(page, 'Recipe app sync', '19:00', zone, 45, join)
    await clockAt(page, 9, 0)
    await page.reload()
    const line = page.getByRole('region', { name: 'Timeline of the day' })
    await expect(line.locator('[data-timeline-meeting]')).toHaveCount(6)
    await expect(line.getByRole('link', { name: 'Join' })).toHaveCount(5)
    // Every second point of each, from its frame to its middle, is its own.
    const covered = () =>
      line.getByRole('link').evaluateAll((links) =>
        links.flatMap((link) => {
          const box = link.getBoundingClientRect()
          for (let x = box.left + 1; x < box.right - 1; x += 2)
            for (const y of [box.top + 1, box.top + box.height / 2, box.bottom - 1]) {
              const top = document.elementFromPoint(x, y)
              if (top && !link.contains(top) && !top.contains(link))
                return [`${link.textContent}: ${top.className}`]
            }
          return []
        }),
      )
    await expect.poll(covered).toEqual([])
  })

test('every name under the line can be read: three lines, then "+N more"', async ({ page }) => {
  await registerFreshUser(page)
  const zone = await accountZone(page)
  const titles = ['one', 'two', 'three', 'four', 'five'].map((n) => `Standup number ${n}`)
  for (const [i, title] of titles.slice(0, 3).entries())
    await meetingToday(page, title, `13:${i}0`, zone)
  await page.reload()

  const line = page.getByRole('region', { name: 'Timeline of the day' })
  const apart = async () => {
    const boxes: { y: number; height: number }[] = []
    for (const title of titles.slice(0, 3))
      boxes.push((await line.getByRole('link', { name: title }).boundingBox())!)
    return boxes.every((a, i) =>
      boxes.slice(i + 1).every((b) => a.y + a.height <= b.y || b.y + b.height <= a.y),
    )
  }
  await expect.poll(apart).toBe(true)
  await expect(line.getByRole('button', { name: / more, / })).toHaveCount(0)

  for (const [i, title] of titles.slice(3).entries())
    await meetingToday(page, title, `13:${i + 3}0`, zone)
  await page.reload()
  const more = line.getByRole('button', { name: /^\d more, / })
  const list = page.getByRole('list', { name: /^\d more$/ })
  await expect(list).toHaveCount(0)
  // Reached like any control, opened with Enter, and each meeting there is a link of its own.
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await expect(list.getByRole('link', { name: titles[4]! })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
})

test('the timeline says so when the meetings cannot be read, instead of a free day', async ({
  page,
}) => {
  await registerFreshUser(page)
  await meetingToday(page, 'Stripe: first screen', '14:00', await accountZone(page))
  const calendar = '**/api/v1/meetings?view=calendar*'
  await page.route(calendar, (r) => r.fulfill({ status: 500, body: '{}' }))
  await page.reload()
  const line = page.getByRole('region', { name: 'Timeline of the day' })
  await expect(line).toContainText('Couldn’t load the timeline.')
  await expect(line.locator('[data-free]')).toHaveCount(0)
  // Only the timeline: the task blocks are there as ever.
  await expect(block(page, 'Planned for today')).toBeVisible()

  await page.unroute(calendar)
  await line.getByRole('button', { name: 'Try again' }).click()
  await expect(line.locator('[data-timeline-meeting]')).toContainText('Stripe: first screen')
  await expect(line).not.toContainText('Couldn’t load')
})

test('the page takes its width in columns: half for the tasks, the rest beside them', async ({
  page,
}) => {
  await registerFreshUser(page)
  // Three blocks for the side: Reminders, Ready to start and This week.
  const task = await makeTask(page, await makeProject(page, '改版'), '量一下尺寸')
  await page.request.put(`/api/v1/reminders/task/${task}`, {
    headers: WEB,
    data: { onDay: dayInZone(await accountZone(page)) },
  })
  await page.reload()
  const grid = page.locator('[data-today-columns]')
  const share = async () => {
    const [tasks, all] = await Promise.all([
      block(page, 'Planned for today').evaluate((el) => el.getBoundingClientRect().width),
      grid.evaluate((el) => el.getBoundingClientRect().width),
    ])
    return tasks / all
  }
  // 1440 is 2 and 1, 1920 is 2 and 2, 2560 is 3 and 3.
  for (const [width, columns, side, tasks] of [
    [1440, 3, 1, 2 / 3],
    [1920, 4, 2, 1 / 2],
    [2560, 6, 3, 1 / 2],
  ] as const) {
    await page.setViewportSize({ width, height: 1000 })
    await expect(grid).toHaveAttribute('data-today-columns', String(columns))
    await expect(page.locator('[data-today-side]')).toHaveCount(side)
    expect(Math.abs((await share()) - tasks)).toBeLessThan(0.02)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
  }
})

test('the timeline runs 08 to 20 and reaches out to anything earlier', async ({ page }) => {
  await registerFreshUser(page)
  const zone = await accountZone(page)
  await meetingToday(page, 'Early call', '07:00', zone)
  await page.reload()
  const line = page.getByRole('region', { name: 'Timeline of the day' })
  await expect(line).toContainText('07')
  await expect(line).toContainText('20')
})

test('the head names the day, its lunar day with its month, and the time', async ({ page }) => {
  await registerFreshUser(page)
  const today = dayInZone(await accountZone(page))
  const [, , d] = today.split('-').map(Number) as [number, number, number]
  const month = new Date(`${today}T12:00:00Z`).toLocaleString('en-GB', {
    month: 'long',
    timeZone: 'UTC',
  })
  await expect(page.locator('#today-heading')).toContainText(`${month} ${d}`)
  // "九月十三": the month is said with the day, not the day alone.
  await expect(page.locator('[data-lunar-day]')).toHaveText(/月/)
})

test('In progress finishes with its check; the status mark finishes too, and says what it does', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '完成')
  await makeTask(page, pid, '做完它', { status: 'in_progress' })
  await makeTask(page, pid, '也做完', { scheduledOn: dayOffset(0) })
  await page.reload()
  await page
    .getByRole('button', { name: 'Mark “做完它” done' })
    .and(page.locator('[data-done-button]'))
    .click()
  await expect(block(page, 'In progress')).toHaveCount(0)
  expect((await serverTask(page, pid, '做完它')).status).toBe('done')
  await page
    .getByRole('button', { name: 'Mark “也做完” done' })
    .and(page.locator('[data-status-button]'))
    .click()
  await expect(rowOf(block(page, 'Planned for today'), '也做完')).toHaveCount(0)
})

test('a row opens its task, and an edit there shows on Today without a reload', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '编辑')
  await makeTask(page, pid, '旧名字', { scheduledOn: dayOffset(0) })
  await page.reload()
  await page.locator('[data-today-row]').filter({ hasText: '旧名字' }).click()
  await renameTask(page, '新名字')
  await expect(rowOf(block(page, 'Planned for today'), '新名字')).toBeVisible()
})

test('a nested task says the task it is under, beside its project’s square', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '外层项目')
  const parent = await makeTask(page, pid, '父任务')
  await makeTask(page, pid, '子任务', { scheduledOn: dayOffset(0) }, parent)
  await page.reload()
  const path = rowOf(block(page, 'Planned for today'), '子任务').locator('[data-row-path]')
  await expect(path).toHaveText(/父任务$/)
  await expect(path.locator('[data-project-square]')).toHaveAttribute('data-project-square', pid)
})

test('Ready to start offers what waits for nothing and is not on Today already', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '可开始')
  await makeTask(page, pid, '可以开始的')
  await makeTask(page, pid, '已经计划的', { scheduledOn: dayOffset(0) })
  await page.reload()
  const ready = block(page, 'Ready to start')
  await expect(ready).toContainText('可以开始的')
  await expect(ready).not.toContainText('已经计划的')
  await ready.getByRole('button', { name: 'Start “可以开始的”' }).click()
  await expect(rowOf(block(page, 'In progress'), '可以开始的')).toBeVisible()
  // The last one gone, so is the block.
  await expect(ready).toHaveCount(0)
})

test('a task finished and reopened is offered in Ready to start again, To do', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '可开始')
  await makeTask(page, pid, '可以开始的')
  await page.goto(`/projects/${pid}`)
  let saved = taskPatched(page)
  await page
    .getByRole('button', { name: 'Mark “可以开始的” done' })
    .and(page.locator('[data-status-button]'))
    .click()
  await saved
  saved = taskPatched(page)
  await page.getByRole('button', { name: 'Reopen “可以开始的”' }).click()
  await saved
  expect((await serverTask(page, pid, '可以开始的')).status).toBe('todo')
  await page.getByRole('link', { name: 'Today' }).click()
  await expect(block(page, 'Ready to start')).toContainText('可以开始的')
})

test('This week counts what each project closed, and says when one has gone quiet', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '本周')
  await makeTask(page, pid, '做完的', { status: 'done' })
  await makeTask(page, pid, '还开着的')
  await page.reload()
  const week = block(page, 'This week')
  const row = week.locator(`[data-week-row="${pid}"]`)
  await expect(row.getByLabel('1 closed this week')).toBeVisible()
  // The inbox is not a line of work.
  await expect(week).not.toContainText('Inbox')
})

test('a failed read is said in its block, and the rest of the page keeps working', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.route('**/api/v1/tasks?view=today', (r) => r.fulfill({ status: 500, body: '{}' }))
  await page.reload()
  await expect(page.getByText('Couldn’t load the tasks for today.')).toBeVisible()
  await expect(page.locator('[data-nothing-today]')).toBeVisible()
})

test('an open Today asks the server again when the day turns', async ({ page }) => {
  await registerFreshUser(page)
  const zone = await accountZone(page)
  const [y, m, d] = dayInZone(zone).split('-').map(Number) as [number, number, number]
  await page.clock.install({ time: new TZDate(y, m - 1, d, 23, 59, 58, 0, zone) })
  await page.goto('/today')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

  const asked = (view: string) =>
    page.waitForRequest((r) => new URL(r.url()).searchParams.get('view') === view)
  const again = Promise.all([asked('today'), asked('ready'), asked('movement')])
  await page.clock.runFor(5_000)
  await again
})

test('on a phone a long row keeps its mark and cuts its title, the page no wider', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page)
  const pid = await makeProject(page, '窄屏')
  await makeTask(page, pid, '窄屏上一条很长很长的任务标题也不应该把页面撑宽', { dueAt: dueAgo(2) })
  await page.reload()
  const row = page.locator('[data-phone-row]').first()
  await expect(row).toBeVisible()
  await expect(row.locator('[data-row-mark]')).toHaveText('2 days late')
  await expect(row).toContainText('窄屏')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('a birthday whose reminder has come round is listed', async ({ page }) => {
  await registerFreshUser(page)
  const tomorrow = dayOffset(1)
  const [, m, d] = tomorrow.split('-').map(Number) as [number, number, number]
  await apiPost(page, '/people', {
    name: '外婆',
    birthday: { calendar: 'solar', month: m, day: d, year: null, leapMonth: false, remindLead: 7 },
  })
  await page.reload()
  await expect(block(page, 'Birthdays').locator('[data-birthday-row]')).toContainText('外婆')
})

test('in progress and ready to start show five, and All N opens the rest beside Today', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '很多')
  for (let i = 1; i <= 7; i++) await makeTask(page, pid, `在做${i}`, { status: 'in_progress' })
  for (let i = 1; i <= 6; i++) await makeTask(page, pid, `可以开始${i}`)
  await page.reload()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })

  const doing = block(page, 'In progress')
  await expect(doing.locator('[data-today-row]')).toHaveCount(5)
  await doing.getByRole('button', { name: 'All 7' }).click()
  await expect(inspector.getByRole('heading', { name: 'In progress' })).toBeVisible()
  await expect(inspector.getByRole('listitem')).toHaveCount(7)
  // A row opens that task in its place, with the way back to the list.
  await inspector.getByRole('button', { name: '在做3', exact: true }).click()
  // Where it is in the list, and the next one a key away.
  const back = inspector.getByRole('button', { name: /^In progress/ })
  await expect(back).toContainText(/\d of 7/)
  const at = Number((await back.textContent())!.match(/(\d) of 7/)![1])
  // The row pressed is gone, and the keys are the panel's once it has the focus.
  await expect
    .poll(() => inspector.evaluate((el) => el.contains(document.activeElement)))
    .toBe(true)
  await page.keyboard.press('ArrowDown')
  await expect(back).toContainText(`${at + 1} of 7`)
  await page.keyboard.press('ArrowUp')
  await expect(back).toContainText(`${at} of 7`)
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(inspector.getByRole('heading', { name: 'In progress' })).toBeVisible()
  await expect(inspector.getByRole('listitem')).toHaveCount(7)
  await page.keyboard.press('Escape')

  const ready = block(page, 'Ready to start')
  await expect(ready.locator('[data-ready-row]')).toHaveCount(5)
  await ready.getByRole('button', { name: 'All 6' }).click()
  await expect(inspector.getByRole('heading', { name: 'Ready to start' })).toBeVisible()
  await expect(inspector.getByRole('listitem')).toHaveCount(6)
})

test('offline, what would save on Today is greyed and says why', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '离线')
  await makeTask(page, pid, '晚了的', { dueAt: dueAgo(2) })
  await makeTask(page, pid, '可以开始的')
  await page.reload()
  const overdue = block(page, 'Overdue')
  await expect(overdue.locator('[data-today-row]')).toHaveCount(1)
  await page.context().setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))

  const today = overdue.getByRole('button', { name: /^Plan “晚了的” for today/ })
  await expect(today).toHaveAttribute('aria-disabled', 'true')
  await expect(today).toHaveAttribute('title', /Nothing can be saved/)
  // Pressed anyway, nothing happens.
  await today.dispatchEvent('click')
  await expect(overdue.locator('[data-today-row]')).toHaveCount(1)
  const start = block(page, 'Ready to start').getByRole('button', { name: 'Start “可以开始的”' })
  await expect(start).toHaveAttribute('aria-disabled', 'true')

  // Back online, they act again.
  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(today).not.toHaveAttribute('aria-disabled', 'true')
})

test('a row opened from the full list has the list’s action, and using it goes back to the list', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '很晚')
  for (let i = 1; i <= 7; i++) await makeTask(page, pid, `晚${i}`, { dueAt: dueAgo(i) })
  await page.reload()
  await block(page, 'Overdue').getByRole('button', { name: 'All 7' }).click()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await inspector.getByRole('button', { name: '晚3', exact: true }).click()
  // The task's own page, with Overdue's plan buttons under its facts.
  const plan = inspector.getByRole('button', { name: 'Plan “晚3” for today' })
  await expect(plan).toBeVisible()
  await plan.click()
  // Off the list, and back on it.
  await expect(inspector.getByRole('heading', { name: 'Overdue' })).toBeVisible()
  await expect(inspector.getByRole('listitem')).toHaveCount(6)
})

// A task's column lies over the page, or over the full list's column.
test('a task opened on Today takes no width from it, the full list open or not', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const pid = await makeProject(page, '很多')
  for (let i = 1; i <= 7; i++) await makeTask(page, pid, `在做${i}`, { status: 'in_progress' })
  await page.reload()
  const doing = block(page, 'In progress')
  // What is left empty between the page's own blocks and the main area's right edge.
  const spare = () =>
    page.getByRole('main').evaluate((main) => {
      const ends = [...main.querySelectorAll('section')]
        // The open task's column is drawn from in here too.
        .filter((s) => !s.closest('[role="dialog"]'))
        .map((s) => s.getBoundingClientRect().right)
      return main.getBoundingClientRect().right - Math.max(...ends)
    })
  const details = page.getByRole('dialog', { name: 'Task details' })
  const open = () => doing.locator('[data-today-row]').first().getByText(/在做/).first().click()

  const edge = await spare()
  await open()
  await expect(details).toBeVisible()
  expect(await spare()).toBe(edge)
  await page.keyboard.press('Escape')
  await expect(details).toHaveCount(0)

  await doing.getByRole('button', { name: 'All 7' }).click()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeVisible()
  await open()
  await expect(details).toBeVisible()
  expect(await spare()).toBe(edge)
})

test('on a phone what has nothing is named at the end, in one line', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page)
  const nothing = page.locator('[data-nothing-today]')
  await expect(nothing).toHaveText('Nothing in Follow up, Reminders, Get in touch or Birthdays.')
  const task = await makeTask(page, await makeProject(page, 'Flat'), 'Call the agent')
  await page.request.put(`/api/v1/reminders/task/${task}`, {
    headers: WEB,
    data: { onDay: dayInZone(await accountZone(page)) },
  })
  await page.reload()
  await expect(nothing).toHaveText('Nothing in Follow up, Get in touch or Birthdays.')
})
