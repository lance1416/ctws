import { expect, test, type Locator } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, textContrast, WEB } from './helpers'

// On the server pinned at Thursday, October 22, 2026, 00:30 UTC.
test.use({ timezoneId: 'Europe/London', viewport: { width: 1440, height: 900 } })

/** Its text's contrast, with nothing over it faded. */
async function reads(text: Locator) {
  await expect(text).toBeVisible()
  const faded = await text.evaluate((el) => {
    for (let n: Element | null = el; n; n = n.parentElement)
      if (getComputedStyle(n).opacity !== '1') return true
    return false
  })
  expect(faded).toBe(false)
  expect(await textContrast(text)).toBeGreaterThanOrEqual(4.5)
}

test('the review by project is a table, each cell under its head', async ({ page }) => {
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'Atlas')
  await makeTask(page, pid, 'Write the brief', { status: 'done' })
  await page.goto('/review?week=2026-10-19')
  const table = page.getByRole('table', { name: 'By project' })
  await expect(table.getByRole('columnheader')).toHaveText([
    'Project',
    /Finished/,
    /Started/,
    /Dropped/,
  ])
  const row = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: /Atlas/ }) })
  await expect(row.getByRole('cell')).toHaveCount(3)
  await expect(row.getByRole('cell').first()).toContainText('Write the brief')
})

test('the calendar is a grid of weeks', async ({ page }) => {
  await registerFreshUser(page, '/')
  await page.goto('/calendar')
  const grid = page.getByRole('grid', { name: 'October 2026' })
  await expect(grid.getByRole('columnheader')).toHaveCount(7)
  const week = grid.getByRole('row').filter({ has: page.locator('[data-day="2026-10-22"]') })
  await expect(week.getByRole('gridcell')).toHaveCount(7)
})

test('a phone’s calendar is one Tab stop, and the arrows choose the day', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page, '/')
  await page.goto('/calendar')
  const grid = page.getByRole('grid', { name: 'October' })
  await expect(grid.locator('[data-day][tabindex="0"]')).toHaveCount(1)
  const today = grid.locator('[data-day="2026-10-22"]')
  await expect(today).toHaveAttribute('aria-current', 'date')
  await today.focus()
  await page.keyboard.press('ArrowRight')
  await expect(grid.locator('[data-day="2026-10-23"]')).toBeFocused()
  await expect(page.getByRole('region', { name: 'Friday, October 23' })).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[data-day="2026-11-06"]')).toBeFocused()
  await expect(page.getByRole('grid', { name: 'November' })).toBeVisible()
})

test('a phone’s day says each kind it holds, and each kind has its own shape', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'Atlas')
  await makeTask(page, pid, 'Send the plan', { dueAt: '2026-10-27T12:00:00Z' })
  await makeTask(page, pid, 'Sign the lease', { dueAt: '2026-10-27T12:00:00Z' })
  await apiPost(page, '/meetings', {
    title: 'Weekly',
    startsLocal: '2026-10-27T14:00',
    durationMinutes: 30,
    timeZone: 'Europe/London',
  })
  const { id } = await apiPost(page, '/people', { name: 'Lena Fischer' })
  await page.request.put(`/api/v1/reminders/person/${id}`, {
    headers: WEB,
    data: { onDay: '2026-10-27', why: null },
  })
  await page.goto('/calendar')
  const day = page.locator('[data-day="2026-10-27"]')
  await expect(day).toHaveAccessibleName('Tuesday, October 27, 1 meeting, 2 deadlines, 1 reminder')
  const shapes = await day
    .locator('svg path')
    .evaluateAll((all) => all.map((p) => p.getAttribute('d')))
  expect(shapes).toHaveLength(3)
  expect(new Set(shapes).size).toBe(3)
  // Room for them under the lunar name.
  const [cell, dot] = [
    (await day.boundingBox())!,
    (await day.locator('svg').first().boundingBox())!,
  ]
  expect(dot.y + dot.height).toBeLessThanOrEqual(cell.y + cell.height)
  await expect(page.locator('[data-day] [lang="zh-Hans"]')).not.toHaveCount(0)
})

test('a phone’s day with more kinds than it has room for says that there are more', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'Atlas')
  await makeTask(page, pid, 'Send the plan', { dueAt: '2026-10-27T12:00:00Z' })
  await apiPost(page, '/meetings', {
    title: 'Weekly',
    startsLocal: '2026-10-27T14:00',
    durationMinutes: 30,
    timeZone: 'Europe/London',
  })
  const { id } = await apiPost(page, '/people', { name: 'Lena Fischer' })
  await page.goto('/calendar')
  const day = page.locator('[data-day="2026-10-27"]')
  await expect(day).toHaveAccessibleName('Tuesday, October 27, 1 meeting, 1 deadline')
  await expect(day.locator('svg')).toHaveCount(2)
  const more = day.locator('[data-more]')
  await expect(more).toHaveCount(0)

  await apiPost(page, '/people', {
    name: 'Mira Holt',
    birthday: { calendar: 'solar', month: 10, day: 27 },
  })
  await page.request.put(`/api/v1/reminders/person/${id}`, {
    headers: WEB,
    data: { onDay: '2026-10-27', why: null },
  })
  await page.reload()
  await expect(day).toHaveAccessibleName(
    'Tuesday, October 27, 1 meeting, 1 deadline, 1 birthday, 1 reminder',
  )
  // Two kinds, then the plus in the third place.
  await expect(day.locator('svg')).toHaveCount(3)
  await expect(day.locator('svg').nth(2)).toHaveAttribute('data-more')

  // The day's rows start with the signs themselves, the one the plus stands for as well.
  await makeTask(page, pid, 'Print the plan', { scheduledOn: '2026-10-27' })
  await page.reload()
  await day.click()
  const list = page.getByRole('main').getByRole('listitem')
  const signOf = (title: string) =>
    list
      .filter({ hasText: title })
      .locator('[data-sign]')
      .evaluateAll((all) => all.map((s) => s.getAttribute('data-sign')))
  await expect(list.filter({ hasText: 'Weekly' })).toBeVisible()
  expect(await signOf('Weekly')).toEqual(['occurrence'])
  expect(await signOf('Send the plan')).toEqual(['due'])
  expect(await signOf('Mira Holt')).toEqual(['birthday'])
  expect(await signOf('Lena Fischer')).toEqual(['reminder'])
  expect(await signOf('Print the plan')).toEqual([])
})

test('a phone’s signs say what is late, near and further off, in the month and in the day', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'Atlas')
  const at = (day: string) => ({ dueAt: `2026-10-${day}T12:00:00Z` })
  await makeTask(page, pid, 'Late one', at('20'))
  await makeTask(page, pid, 'Met late', { ...at('20'), status: 'done' })
  await makeTask(page, pid, 'Met', { ...at('21'), status: 'done' })
  await makeTask(page, pid, 'Today’s', at('22'))
  await makeTask(page, pid, 'Tomorrow’s', at('23'))
  await makeTask(page, pid, 'Later', at('24'))
  const ana = await apiPost(page, '/people', { name: 'Ana' })
  for (const day of ['19', '26'])
    await apiPost(page, '/communication', {
      direction: 'sent',
      channel: 'email',
      parties: [{ type: 'person', id: ana.id, role: 'to' }],
      subject: `Asked for the ${day}th`,
      awaitingReply: true,
      followUpOn: `2026-10-${day}`,
    })
  await page.goto('/calendar')
  const day = (n: string) => page.locator(`[data-day="2026-10-${n}"]`)
  const fill = (of: Locator) => of.evaluate((el) => getComputedStyle(el).fill)
  const colour = (token: string) =>
    page.evaluate((name) => {
      const probe = document.createElement('i')
      probe.style.color = `var(--color-${name})`
      document.body.append(probe)
      const said = getComputedStyle(probe).color
      probe.remove()
      return said
    }, token)
  await expect(day('20').locator('[data-sign]')).toHaveCount(1)
  for (const [n, sign, token] of [
    ['20', 'due', 'stop'],
    ['21', 'due', 'muted'],
    ['22', 'due', 'warn'],
    ['23', 'due', 'warn'],
    ['24', 'due', 'muted'],
    ['19', 'follow-up', 'stop'],
    ['26', 'follow-up', 'communication'],
  ] as const) {
    expect(await fill(day(n).locator(`[data-sign="${sign}"]`)), n).toBe(await colour(token))
  }
  await day('20').click()
  const row = (title: string) =>
    page.getByRole('main').getByRole('listitem').filter({ hasText: title }).locator('[data-sign]')
  await expect(row('Late one')).toBeVisible()
  expect(await fill(row('Late one'))).toBe(await colour('stop'))
  expect(await fill(row('Met late'))).toBe(await colour('muted'))
})

for (const colorScheme of ['light', 'dark'] as const)
  test(`in ${colorScheme}, a blocked task and a day beside the month read clearly`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme })
    await registerFreshUser(page, '/')
    const pid = await makeProject(page, 'Atlas')
    const first = await makeTask(page, pid, 'Get the permit')
    const second = await makeTask(page, pid, 'Start the work', { scheduledOn: '2026-10-22' })
    await page.request.put(`/api/v1/tasks/${second}/dependencies/${first}`, { headers: WEB })
    await page.goto('/today')
    await reads(page.getByRole('main').getByText('Start the work', { exact: true }).first())

    await page.goto(`/projects/${pid}?task=${second}`)
    await page
      .getByRole('dialog', { name: 'Task details' })
      .getByRole('button', { name: /^Planned/ })
      .click()
    await reads(page.locator('[data-cell="2026-11-01"]').first())
  })

test('meetings close to each other each have a name wide enough to press', async ({ page }) => {
  await registerFreshUser(page, '/')
  for (const [title, at] of [
    ['One', '14:00'],
    ['Two', '15:00'],
    ['Three', '16:00'],
  ])
    await apiPost(page, '/meetings', {
      title,
      startsLocal: `2026-10-22T${at}`,
      durationMinutes: 15,
      timeZone: 'Europe/London',
      joinUrl: 'https://meet.example.com/x',
    })
  await page.goto('/today')
  const links = page
    .getByRole('region', { name: 'Timeline of the day' })
    .locator('[data-timeline-meeting] a')
  await expect(links.first()).toBeVisible()
  for (const link of await links.all())
    expect((await link.boundingBox())!.width).toBeGreaterThanOrEqual(24)
})
