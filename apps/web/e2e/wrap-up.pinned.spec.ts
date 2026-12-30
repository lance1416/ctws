import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  apiPost,
  comeBack,
  comeBackAndRead,
  gate,
  makeProject,
  makeReading,
  makeTask,
  projectActivityAt,
  registerFreshUser,
  tasksMadeAt,
  WEB,
  WRAPS,
} from './helpers'
import { undersized } from './targets'

/**
 * Wrapping up a day: the page, the ways to it, its note and where that is found again. On the
 * server pinned at Thursday, October 22, 2026, 00:30 UTC.
 */
test.use({ timezoneId: 'Europe/London', viewport: { width: 1440, height: 900 } })

const PAGE = '/today/wrap-up'
const NOTE = 'Notes on Thursday, October 22'
const block = (page: Page, name: string | RegExp) =>
  page.getByRole('main').getByRole('region', { name, exact: true })
const patch = async (page: Page, path: string, data: object) => {
  const res = await page.request.patch(`/api/v1${path}`, { headers: WEB, data })
  expect(res.ok(), `${path}: ${res.status()}`).toBe(true)
}

/**
 * The tasks are made the day before; on the day four are finished, one is moved on, one dropped,
 * and three planned for it are left alone.
 */
async function theDay(page: Page) {
  const ctws = await makeProject(page, 'CTWS')
  const job = await makeProject(page, 'Job hunt')
  const redesign = await makeTask(page, ctws, 'Redesign')
  const done = [
    await makeTask(page, ctws, 'Draw the day', {}, redesign),
    await makeTask(page, ctws, 'Draw the week', {}, redesign),
    await makeTask(page, ctws, 'Release v0.30.1'),
    await makeTask(page, job, 'Tailor the CV'),
  ]
  const moved = await makeTask(page, ctws, 'Draw the page list')
  const dropped = await makeTask(page, ctws, 'Drag to arrange')
  const planned = { scheduledOn: '2026-10-22' }
  const left = {
    room: await makeTask(page, ctws, 'Book the room', planned),
    email: await makeTask(page, job, 'Email the supervisor', planned),
    walk: await makeTask(page, job, 'Record the walkthrough', planned),
  }
  for (const p of [ctws, job]) projectActivityAt(p, '2026-10-21T10:00:00Z')
  for (const id of done) await patch(page, `/tasks/${id}`, { status: 'done' })
  await patch(page, `/tasks/${moved}`, { status: 'in_progress' })
  await patch(page, `/tasks/${dropped}`, { status: 'cancelled' })
  return { ctws, job, left }
}

test('the page says what the day finished, moved and dropped', async ({ page }) => {
  await registerFreshUser(page, '/')
  await theDay(page)
  await page.goto('/today')
  await page.getByRole('main').getByRole('link', { name: 'Wrap up the day' }).click()
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wrap up Thursday, October 22')
  const crumbs = page.getByRole('banner').getByRole('navigation', { name: 'Location' })
  await expect(crumbs).toContainText('Today')
  await expect(crumbs.locator('[aria-current="page"]')).toHaveText('Wrap up')

  const finished = block(page, 'Finished')
  await expect(finished.locator('[data-count]')).toHaveText('4')
  // The leaves of one parent are one line, opened in place.
  const redesign = finished.getByRole('button', { name: /^Redesign/ })
  await expect(redesign).toContainText('2')
  await expect(finished).not.toContainText('Draw the day')
  await redesign.click()
  await expect(finished).toContainText('Draw the day')
  await expect(finished.getByRole('region', { name: 'Job hunt' })).toContainText('Tailor the CV')

  await expect(block(page, 'Moved').locator('[data-day-task]')).toContainText([
    /Draw the page list.*To do → In progress/,
  ])
  await expect(block(page, 'Dropped').getByText('Drag to arrange', { exact: true })).toHaveCSS(
    'text-decoration-line',
    'line-through',
  )
  await expect(block(page, 'Also today')).toHaveCount(0)
})

test('a task opens over the page, and Esc gives the row its focus back', async ({ page }) => {
  await registerFreshUser(page, '/')
  await theDay(page)
  await page.goto(PAGE)
  const row = block(page, 'Finished').getByRole('button', { name: 'Release v0.30.1' })
  await row.click()
  const pane = page.getByRole('dialog', { name: 'Task details' })
  await expect(pane).toContainText('Release v0.30.1')
  await expect(block(page, 'Finished').locator('.bg-select')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(pane).toHaveCount(0)
  await expect(row).toBeFocused()
})

test('a task that cannot be read says so in its pane, and is read again', async ({ page }) => {
  await registerFreshUser(page, '/')
  await theDay(page)
  await page.goto(PAGE)
  const read = /\/api\/v1\/tasks\/[0-9a-f-]{36}$/
  await page.route(read, (r) => r.fulfill({ status: 503, body: '{}' }))
  await block(page, 'Finished').getByRole('button', { name: 'Release v0.30.1' }).click()
  const pane = page.getByRole('dialog', { name: 'Task details' })
  await expect(pane.getByRole('alert')).toHaveText('Couldn’t load the task.', { timeout: 15_000 })
  await page.unroute(read)
  await pane.getByRole('button', { name: 'Try again' }).click()
  await expect(pane).toContainText('Release v0.30.1')
})

test('what was not touched is planned on, can be undone, and comes back when it is not saved', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  const { left } = await theDay(page)
  const plan = async (id: string) =>
    (
      (await (await page.request.get(`/api/v1/tasks/${id}`)).json()) as {
        scheduledOn: string | null
      }
    ).scheduledOn
  await page.goto(PAGE)
  await expect(block(page, '3 planned and not touched').locator('[data-day-task]')).toHaveCount(3)
  // What today did not touch is not offered for today.
  await expect(page.getByRole('button', { name: /for today$/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Plan “Book the room” for tomorrow' }).click()
  const two = block(page, '2 planned and not touched')
  await expect(two).toBeVisible()
  await expect(two).not.toContainText('Book the room')
  await expect.poll(() => plan(left.room)).toBe('2026-10-23')
  await expect(page.getByText('Plan changed')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(block(page, '3 planned and not touched')).toContainText('Book the room')
  await expect.poll(() => plan(left.room)).toBe('2026-10-22')

  // The picker under the last row is whole, not cut off by its block.
  await page.getByRole('button', { name: 'Plan “Record the walkthrough” for another day' }).click()
  await page.locator('[data-cell="2026-10-30"]').click()
  await expect.poll(() => plan(left.walk)).toBe('2026-10-30')

  await page.route(`**/api/v1/tasks/${left.email}`, (r) =>
    r.request().method() === 'PATCH' ? r.fulfill({ status: 503, body: '' }) : r.fallback(),
  )
  await page.getByRole('button', { name: 'Plan “Email the supervisor” for next Monday' }).click()
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(page.locator('[data-day-task]', { hasText: 'Email the supervisor' })).toBeVisible()
  await page.unroute(`**/api/v1/tasks/${left.email}`)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => plan(left.email)).toBe('2026-10-26')

  const head = page.getByRole('button', { name: /planned and not touched/ })
  await head.click()
  await expect(page.locator('[data-day-task]', { hasText: 'Book the room' })).toHaveCount(0)
})

/** Whether what is in it is cut short, and drawn so with "…". */
const cut = (l: Locator) =>
  l.evaluate(
    (el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis',
  )

/** Every read of the page is in: what the day did, what was left, and nothing else that day. */
async function settled(page: Page) {
  for (const name of ['Finished', 'Moved', 'Dropped', '1 planned and not touched'])
    await expect(block(page, name).locator('[data-day-task]')).toBeVisible()
  await expect(block(page, 'Also today')).toHaveCount(0)
}

const LONG_PROJECT = 'Applications to graduate programmes in Europe and North America'
const LONG_TASK = 'Rewrite the long summary of everything the search redesign changed, for the team'

/** A project and tasks with long names: one finished, one moved, one dropped, one not touched. */
async function longDay(page: Page) {
  const pid = await makeProject(page, LONG_PROJECT)
  const names = ['finished', 'moved', 'dropped'].map((w) => `${LONG_TASK}, ${w}`)
  const [done, moved, dropped] = [
    await makeTask(page, pid, names[0]!),
    await makeTask(page, pid, names[1]!),
    await makeTask(page, pid, names[2]!),
  ]
  await makeTask(page, pid, LONG_TASK, { scheduledOn: '2026-10-22' })
  projectActivityAt(pid, '2026-10-21T10:00:00Z')
  await patch(page, `/tasks/${done}`, { status: 'done' })
  await patch(page, `/tasks/${moved}`, { status: 'in_progress' })
  await patch(page, `/tasks/${dropped}`, { status: 'cancelled' })
}

test('every row says its project, and a cut name is whole on hover', async ({ page }) => {
  await registerFreshUser(page, '/')
  await longDay(page)
  await page.goto(PAGE)
  await settled(page)
  // Moved: the move, then the square at the far right, as in Dropped.
  const moved = block(page, 'Moved').locator('[data-day-task]')
  const square = moved.getByText('AG', { exact: true }).locator('visible=true')
  const droppedSquare = block(page, 'Dropped')
    .getByText('AG', { exact: true })
    .locator('visible=true')
  const at = async (l: Locator) => (await l.boundingBox())!
  expect((await at(square)).x).toBe((await at(droppedSquare)).x)
  const move = moved.getByText('To do → In progress').locator('visible=true')
  const m = await at(move)
  expect(m.x + m.width).toBeLessThan((await at(square)).x)

  // Not touched: the project on a second line, the days at its right.
  const left = block(page, '1 planned and not touched').locator('[data-day-task]')
  const name = left.getByRole('button', { name: LONG_TASK, exact: true })
  const project = left.getByText(LONG_PROJECT)
  await expect(name).toHaveAttribute('title', LONG_TASK)
  expect(await cut(name.locator('[data-row-title]'))).toBe(true)
  expect(await cut(project)).toBe(true)
  expect((await at(project)).y).toBeGreaterThan((await at(name)).y)
  const tomorrow = left.getByRole('button', { name: /for tomorrow$/ })
  const p = await at(project)
  expect(p.x + p.width).toBeLessThan((await at(tomorrow)).x)
})

for (const [where, size] of [
  ['on a desk', { width: 1440, height: 900 }],
  ['on a phone', { width: 390, height: 844 }],
  ['on the narrowest phone', { width: 320, height: 844 }],
] as const)
  for (const [which, body] of [
    ['an empty', ''],
    ['a wrapping', WRAPS],
    [
      'a written',
      'Sent the forms to the office, and asked them when the room we saw last week is free again.\n\nCalled.\nBooked the room.\nPaid the fee.\nSlept.',
    ],
  ] as const)
    test(`${where} nothing moves as the editor comes to ${which} note`, async ({ page }) => {
      await page.setViewportSize(size)
      await registerFreshUser(page, '/')
      await longDay(page)
      if (body) {
        const res = await page.request.put(`/api/v1/notes/days/2026-10-22`, {
          headers: WEB,
          data: { body },
        })
        expect(res.ok(), await res.text()).toBe(true)
      }
      const editor = gate()
      await page.route(/MarkdownEditor/, async (route) => {
        await editor.wait
        await route.continue()
      })
      await page.goto(PAGE)
      await settled(page)
      const note = block(page, size.width < 1024 ? 'Notes' : NOTE)
      await expect(note.locator('textarea')).toBeVisible()
      const places = () =>
        page
          .getByRole('main')
          .getByRole('region')
          .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
      const before = await places()
      editor.open()
      await expect(note.locator('.cm-content')).toBeVisible()
      const after = await places()
      expect(after.length).toBe(before.length)
      after.forEach((box, i) => {
        expect(Math.abs(box.y - before[i]!.y), `block ${i} from the top`).toBeLessThan(1)
        expect(Math.abs(box.height - before[i]!.height), `block ${i}, its height`).toBeLessThan(1)
      })
    })

/** The word drawn at a point of the window, in a text box or in the page. */
const wordAt = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([x, y]) => {
      const at = document.caretPositionFromPoint(x!, y!)
      const node = at?.offsetNode
      const text = node instanceof HTMLTextAreaElement ? node.value : (node?.textContent ?? '')
      const before = /\S*$/.exec(text.slice(0, at?.offset))![0]
      return before + /^\S*/.exec(text.slice(at?.offset))![0]
    },
    [x, y],
  )

for (const width of [1440, 390])
  for (const where of ['in the middle of', 'at the end of'] as const)
    test(`the page stays where it is ${where} a long note as the editor comes, at ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 })
      await registerFreshUser(page, '/')
      // Every word its own, in lines of many lengths: their heights are only guessed at first.
      let n = 0
      const words = (many: number) => Array.from({ length: many }, () => `word${++n}`).join(' ')
      const body = Array.from({ length: 60 }, (_, i) => words(3 + ((i * 17) % 60))).join('\n\n')
      const res = await page.request.put(`/api/v1/notes/days/2026-10-22`, {
        headers: WEB,
        data: { body },
      })
      expect(res.ok(), await res.text()).toBe(true)
      const editor = gate()
      await page.route(/MarkdownEditor/, async (route) => {
        await editor.wait
        await route.continue()
      })
      await page.goto(PAGE)
      await expect(page.getByText('Nothing finished or moved today.')).toBeVisible()
      const note = block(page, width < 1024 ? 'Notes' : NOTE)
      const stand = note.locator('textarea')
      await expect(stand).toBeVisible()
      // The middle of the box near the top of the window, or its end 400 down.
      await stand.evaluate((el, where) => {
        let box = el.parentElement!
        while (!/auto|scroll/.test(getComputedStyle(box).overflowY) && box.parentElement)
          box = box.parentElement
        const { top, bottom, height } = el.getBoundingClientRect()
        const to = where === 'in the middle of' ? top + height / 2 : bottom - 400
        box.scrollBy({ top: to - Math.max(0, box.getBoundingClientRect().top) + 5 })
      }, where)
      const left = (await stand.boundingBox())!.x + 30
      const seen = async () => {
        const { y, height } = (await note.boundingBox())!
        const words: string[] = []
        if (where === 'in the middle of')
          for (const y of [200, 420, 640]) words.push(await wordAt(page, left, y))
        return { end: y + height, words }
      }
      const before = await seen()
      for (const w of before.words) expect(w).toMatch(/^(word\d+)?$/)
      editor.open()
      await expect(note.locator('.cm-content')).toBeAttached()
      // Until it has measured what it drew.
      await page.waitForTimeout(700)
      const after = await seen()
      expect(after.words).toEqual(before.words)
      if (where === 'at the end of') expect(Math.abs(after.end - before.end)).toBeLessThan(1)
    })

test('the @ list opens under its word in the box shown while the editor loads', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 2400 })
  await registerFreshUser(page, '/')
  await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  const res = await page.request.put(`/api/v1/notes/days/2026-10-22`, {
    headers: WEB,
    data: { body: WRAPS },
  })
  expect(res.ok(), await res.text()).toBe(true)
  await page.route(/MarkdownEditor/, () => {})
  await page.goto(PAGE)
  const stand = block(page, 'Notes').locator('textarea')
  await stand.evaluate((el: HTMLTextAreaElement) =>
    el.setSelectionRange(el.value.length, el.value.length),
  )
  await stand.pressSequentially(' @Mira')
  const list = page.getByRole('listbox', { name: 'Mention' })
  await expect(list.getByRole('option', { name: /Mira Chen/ })).toBeVisible()
  // The word is on the box's last line.
  const box = (await stand.boundingBox())!
  const under = (await list.boundingBox())!.y - (box.y + box.height)
  expect(Math.abs(under)).toBeLessThan(12)
})

test('on a phone long names are cut inside the card, and the days have a line of their own', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page, '/')
  await longDay(page)
  await page.goto(PAGE)
  await settled(page)
  for (const name of ['Finished', 'Moved', 'Dropped', '1 planned and not touched']) {
    const row = block(page, name).locator('[data-day-task]')
    const project = row.getByText(LONG_PROJECT)
    expect(await cut(project), name).toBe(true)
    const card = (await row.boundingBox())!
    const box = (await project.boundingBox())!
    expect(box.x + box.width, name).toBeLessThan(card.x + card.width)
    // Its mark first, its name on the first line, its project under the name.
    const mark = (await row.getByRole('img').first().boundingBox())!
    const words = (await row.locator('[data-opens]').boundingBox())!
    expect(mark.x + mark.width, name).toBeLessThan(words.x)
    expect(words.y + words.height, name).toBeLessThanOrEqual(box.y + 1)
  }
  // Two facts, the project cut and the move whole.
  const moved = block(page, 'Moved').locator('[data-day-task]')
  const move = moved.getByText('To do → In progress').locator('visible=true')
  expect(await cut(move)).toBe(false)
  const project = (await moved.getByText(LONG_PROJECT).boundingBox())!
  expect((await move.boundingBox())!.x - project.x - project.width).toBeGreaterThanOrEqual(8)

  const left = block(page, '1 planned and not touched').locator('[data-day-task]')
  const name = (await left.getByRole('button', { name: LONG_TASK, exact: true }).boundingBox())!
  const row = (await left.boundingBox())!
  expect(name.x + name.width).toBeGreaterThan(row.x + row.width - 20)
  const tomorrow = left.getByRole('button', { name: /for tomorrow$/ })
  expect((await tomorrow.boundingBox())!.y).toBeGreaterThanOrEqual(name.y + name.height)
  expect(await undersized(page)).toEqual([])
  // Each is pressed for itself, the row for the task.
  await tomorrow.click()
  await expect(page.getByText('Plan changed')).toBeVisible()
  await expect(left).toHaveCount(0)
  await moved.click({ position: { x: 200, y: 6 } })
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue(`${LONG_TASK}, moved`)
})

test('on a phone the way back is where it was opened from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page, '/')
  await patch(page, '/auth/me', { wrapUpAt: '01:00' })
  const main = page.getByRole('main')
  const entry = main.getByRole('link', { name: 'Wrap up the day' })
  await page.goto('/today')
  await entry.click()
  await main.getByRole('link', { name: 'Today', exact: true }).click()
  await expect(page).toHaveURL(/\/today$/)
  await page.goto('/more')
  await entry.click()
  await main.getByRole('link', { name: 'More', exact: true }).click()
  await expect(page).toHaveURL(/\/more$/)
  await page.goto(`${PAGE}?day=2026-10-21`)
  await expect(main.getByRole('link', { name: 'More', exact: true })).toBeVisible()
})

test('offline the days to plan for are greyed', async ({ page, context }) => {
  await registerFreshUser(page, '/')
  await theDay(page)
  await page.goto(PAGE)
  const tomorrow = page.getByRole('button', { name: 'Plan “Book the room” for tomorrow' })
  await expect(tomorrow).toBeVisible()
  await context.setOffline(true)
  await expect(tomorrow).toHaveAttribute('aria-disabled', 'true')
})

for (const width of [390, 320])
  test(`at ${width} a task not touched has its project whole, and its buttons under it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await registerFreshUser(page, '/')
    const pid = await makeProject(page, 'Move to Hackney')
    const name = 'Call the plumber about the kitchen'
    await makeTask(page, pid, name, { scheduledOn: '2026-10-22' })
    projectActivityAt(pid, '2026-10-21T10:00:00Z')
    await page.goto(PAGE)
    const row = block(page, '1 planned and not touched').locator('[data-day-task]')
    const project = row.getByTitle('Move to Hackney')
    await expect(project).toBeVisible()
    for (const said of [project, row.locator('[data-row-title]')])
      expect(
        await said.evaluate(
          (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
        ),
      ).toBe(true)
    const under = (await project.boundingBox())!
    const first = (await row
      .getByRole('button', { name: `Plan “${name}” for tomorrow` })
      .boundingBox())!
    // The button's area for a finger goes 6 past what is drawn.
    expect(first.y - 6).toBeGreaterThanOrEqual(under.y + under.height)
    expect(first.x).toBeCloseTo((await row.locator('[data-row-title]').boundingBox())!.x, 0)
    expect(await undersized(page)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
  })

test('a day gone by: its plan as it was, each task as it is now', async ({ page }) => {
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'CTWS')
  const planned = { scheduledOn: '2026-10-20' }
  const open = await makeTask(page, pid, 'Still open', planned)
  const since = await makeTask(page, pid, 'Finished since', planned)
  projectActivityAt(pid, '2026-10-19T10:00:00Z')
  tasksMadeAt(pid, '2026-10-19T09:00:00Z')
  await patch(page, `/tasks/${since}`, { status: 'done' })
  await page.goto(`${PAGE}?day=2026-10-20`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wrap up Tuesday, October 20')
  await expect(page.getByRole('main')).toContainText('Nothing finished or moved that day.')
  const rows = block(page, '2 planned and not touched').locator('[data-day-task]')
  const closed = rows.filter({ hasText: 'Finished since' })
  await expect(closed.getByRole('img', { name: 'Done' })).toBeVisible()
  await expect(closed.getByRole('button')).toHaveCount(1)
  await expect(closed.getByText('Finished since')).toHaveCSS('text-decoration-line', 'none')
  // Planned ahead it stays, for it was planned that day, and says for when.
  const still = rows.filter({ hasText: 'Still open' })
  await still.getByRole('button', { name: 'Plan “Still open” for tomorrow' }).click()
  await expect(still).toContainText('Tomorrow')
  await expect(still.getByRole('button')).toHaveCount(1)
  // The row says so before the server has answered.
  await expect
    .poll(async () => (await page.request.get(`/api/v1/tasks/${open}`)).json())
    .toMatchObject({ scheduledOn: '2026-10-23' })
})

test('a day still to come, or one that does not exist, is not wrapped up: today is', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  for (const said of ['abc', '2026-02-30']) {
    await page.goto(`${PAGE}?day=${said}`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wrap up Thursday, October 22')
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
  }
  await page.goto(`${PAGE}?day=2026-10-30`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wrap up Thursday, October 22')
  await expect(page.getByRole('main')).toContainText('Nothing finished or moved today.')
})

test('what else the day held opens in place, each to its own page', async ({ page }) => {
  await registerFreshUser(page, '/')
  const lena = await apiPost(page, '/people', { givenName: 'Lena', familyName: 'Fischer' })
  const message = (direction: string, subject: string, occurredAt: string) =>
    apiPost(page, '/communication', {
      direction,
      channel: 'email',
      subject,
      occurredAt,
      parties: [{ type: 'person', id: lena.id, role: direction === 'sent' ? 'to' : 'from' }],
    })
  const sent = await message('sent', 'Onsite dates', '2026-10-22T00:05:00Z')
  await message('received', 'Referral', '2026-10-21T23:30:00Z')
  await message('sent', 'The day before', '2026-10-21T10:00:00Z')
  await apiPost(page, '/meetings', {
    title: 'Atlas weekly',
    startsLocal: '2026-10-22T00:30',
    durationMinutes: 30,
    timeZone: 'Europe/London',
  })
  const book = await makeReading(page, { kind: 'book', title: 'A short book' })
  await patch(page, `/reading/${book}`, { status: 'done' })
  await page.goto(PAGE)
  const also = block(page, 'Also today')
  await expect(also.locator('[data-also]')).toHaveText([
    /Meetings held\s*1/,
    /Messages sent\s*1/,
    /Messages received\s*1/,
    /Reading finished\s*1/,
  ])
  const sentRow = also.getByRole('button', { name: /^Messages sent/ })
  await sentRow.click()
  const thread = also.getByRole('link', { name: /Onsite dates/ })
  await expect(thread).toContainText('Lena Fischer')
  await expect(thread).toContainText('01:05')
  await expect(also).not.toContainText('Referral')
  await expect(also).not.toContainText('The day before')
  await sentRow.click()
  await expect(thread).toHaveCount(0)
  await also.getByRole('button', { name: /^Meetings held/ }).click()
  await expect(also.getByRole('link', { name: /Atlas weekly/ })).toContainText('00:30')
  await also.getByRole('button', { name: /^Reading finished/ }).click()
  await expect(also.getByRole('link', { name: 'A short book' })).toHaveAttribute(
    'href',
    `/reading/${book}`,
  )
  await sentRow.click()
  await thread.click()
  await expect(page).toHaveURL(new RegExp(`/communication/threads/${sent.threadId}`))
})

test('the note of the day is found again from the calendar and the notes', async ({ page }) => {
  await registerFreshUser(page, '/')
  await page.goto(PAGE)
  const field = page.getByRole('textbox', { name: NOTE })
  await expect(field).toBeVisible()
  await expect(block(page, NOTE)).toContainText('Write, or type @ to mention someone')
  // Left without a word, there is no note.
  await page.goto('/notes')
  await expect(page.getByRole('main')).toBeVisible()
  await expect(page.getByText(NOTE)).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Days' })).toHaveCount(0)

  await page.goto(PAGE)
  await field.click()
  await page.keyboard.type('Good day for the redesign.')
  await expect(block(page, NOTE)).toContainText('Saved')

  await page.goto('/calendar')
  const square = page.locator('[data-day="2026-10-22"]')
  await expect(square.getByRole('img', { name: 'Wrap-up note' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Wrap-up note' })).toHaveCount(1)
  await square.click()
  const panel = page.getByRole('region', { name: 'Wrap-up' })
  await panel.getByRole('link', { name: 'Nothing finished' }).click()
  await expect(field).toContainText('Good day for the redesign.')

  await page.goto('/notes')
  const row = page
    .getByRole('navigation', { name: 'Notes' })
    .getByRole('region', { name: 'Days' })
    .getByRole('link', { name: 'Thu, Oct 22' })
  await row.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wrap up Thursday, October 22')
  await expect(field).toContainText('Good day for the redesign.')

  // Emptied, it is taken away; written again, there is one again.
  await field.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  const kept = async () =>
    ((await (await page.request.get('/api/v1/notes/days/2026-10-22')).json()) as { note: unknown })
      .note
  await expect.poll(kept).toBeNull()
  await page.keyboard.type('Again.')
  await expect.poll(kept).toMatchObject({ body: 'Again.' })
})

test('a note that cannot be read is not opened for writing; the rest of the day is there', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  await theDay(page)
  await page.route('**/api/v1/notes/days/*', (r) => r.fulfill({ status: 500, body: '' }))
  await page.goto(PAGE)
  await expect(block(page, NOTE)).toContainText('Couldn’t load the note.')
  await expect(page.getByRole('textbox', { name: NOTE })).toHaveCount(0)
  await expect(block(page, 'Finished')).toContainText('Release v0.30.1')
  await page.unroute('**/api/v1/notes/days/*')
  await block(page, NOTE).getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('textbox', { name: NOTE })).toBeVisible()

  await page.route('**/api/v1/tasks?view=day*', (r) => r.fulfill({ status: 500, body: '' }))
  await page.reload()
  await expect(block(page, 'Finished')).toContainText('Couldn’t load what was finished.')
  await expect(page.getByRole('textbox', { name: NOTE })).toBeVisible()
})

test('after the account’s time Today offers it; with the time off only the button does', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  await page.goto('/settings/preferences')
  const wrapUp = page.getByRole('region', { name: 'Wrap-up' })
  await wrapUp.getByRole('button', { name: 'Remind me at 18:00' }).click()
  await page.getByRole('menuitemradio', { name: '01:00' }).click()
  await expect(wrapUp).toContainText('Saved')
  await page.goto('/today')
  const line = page.locator('[data-wrap-up-line]')
  await expect(line).toContainText('See what you did today and move the rest.')
  await line.getByRole('link', { name: 'Wrap up the day' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wrap up Thursday, October 22')

  await page.goto('/settings/preferences')
  await wrapUp.getByRole('radio', { name: 'Off' }).click()
  await expect(wrapUp).toContainText('Saved')
  await expect(wrapUp.getByRole('button', { name: /^Remind me at/ })).toHaveCount(0)
  await page.goto('/today')
  await expect(page.getByRole('main').getByRole('link', { name: 'Wrap up the day' })).toHaveCount(1)
  await expect(line).toHaveCount(0)
  // Turned on again, it is the usual time.
  await page.goto('/settings/preferences')
  await wrapUp.getByRole('radio', { name: 'On' }).click()
  await expect(wrapUp.getByRole('button', { name: 'Remind me at 18:00' })).toBeVisible()
})

test('on a phone it is in More, in one column, each thing 44 to press', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page, '/')
  await theDay(page)
  await patch(page, '/auth/me', { wrapUpAt: '01:00' })
  await page.goto('/today')
  await expect(page.locator('[data-wrap-up-line]')).toBeVisible()
  await page.goto('/more')
  await page
    .getByRole('region', { name: 'Pages' })
    .getByRole('link', { name: 'Wrap up the day' })
    .click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wrap up Thu, Oct 22')
  await expect(page.getByRole('main').getByRole('link')).toHaveText(['More'])
  await expect(block(page, '3 planned and not touched')).toBeVisible()
  const heads = await page.getByRole('main').getByRole('heading', { level: 2 }).allTextContents()
  expect(heads).toEqual(['Finished', 'Notes', 'Moved', 'Dropped', '3 planned and not touched'])
  await expect(block(page, 'Moved')).toContainText('To do → In progress')
  expect(await undersized(page)).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await block(page, 'Moved')
    .getByRole('button', { name: /Draw the page list/ })
    .click()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('CTWS')
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Draw the page list')
  await page.keyboard.press('Escape')
  await page.goto('/calendar?day=2026-10-22')
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Wrap-up\s*4 finished$/ })
    .click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wrap up Thu, Oct 22')
})

test('a day note of another year is called with its year', async ({ page }) => {
  await registerFreshUser(page, '/')
  for (const day of ['2025-10-22', '2026-10-21'])
    await page.request.put(`/api/v1/notes/days/${day}`, { headers: WEB, data: { body: day } })
  const LAST_YEAR = 'Notes on Wednesday, October 22, 2025'
  await page.goto('/notes')
  const days = page
    .getByRole('navigation', { name: 'Notes' })
    .getByRole('region', { name: 'Days' })
    .getByRole('link')
  await expect(days).toHaveText(['Wed, Oct 21', 'Wed, Oct 22, 2025'])
  const last = days.last().getByText('Wed, Oct 22, 2025')
  await expect(last).toHaveAttribute('title', LAST_YEAR)
  expect(await cut(last)).toBe(false)
  await expect(page.getByRole('main')).toContainText(LAST_YEAR)
  await days.filter({ hasText: '2025' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Wrap up Wednesday, October 22, 2025',
  )
  await expect(page.getByRole('textbox', { name: LAST_YEAR })).toContainText('2025-10-22')

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/notes')
  const rows = page.getByRole('main').locator('[data-note]')
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: LAST_YEAR })).toHaveCount(1)
  // By what it is called, which its text does not say.
  for (const asked of ['October 22, 2025', 'Oct 22, 2025']) {
    await page.getByRole('main').getByRole('searchbox').fill(asked)
    await expect(rows, asked).toHaveCount(1)
    await expect(rows, asked).toContainText(LAST_YEAR)
  }
})

const HOUR = 3_600_000

/**
 * Both clocks put at `from`, the browser's and the one the server says with the account, and what
 * moves them on together: with one alone, the next read of the account would take the page back.
 */
async function clocksFrom(page: Page, from: string): Promise<(ms: number) => Promise<void>> {
  let now = Date.parse(from)
  await page.route('**/api/v1/auth/me', async (r) => {
    const res = await r.fetch()
    const me = (await res.json()) as object
    await r.fulfill({ response: res, json: { ...me, now: new Date(now).toISOString() } })
  })
  await page.clock.install({ time: new Date(now) })
  return async (ms) => {
    now += ms
    await page.clock.fastForward(ms)
  }
}

const noteOf = async (page: Page, day: string) =>
  ((await (await page.request.get(`/api/v1/notes/days/${day}`)).json()) as { note: unknown }).note

test('open past midnight, it is still the day that was opened, and its words go there', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  await theDay(page)
  const later = await clocksFrom(page, '2026-10-22T00:30:00Z')
  await page.goto(PAGE)
  const field = page.getByRole('textbox', { name: NOTE })
  await field.click()
  await page.keyboard.type('Before midnight.')
  await page.clock.runFor(5_000)
  await expect(block(page, NOTE)).toContainText('Saved')

  await later(23 * HOUR)
  // The day has turned: the page no longer speaks of today, and names the day it is.
  await expect(page.getByRole('main')).not.toContainText(/\d\d:\d\d/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wrap up Thursday, October 22')
  await expect(block(page, 'Finished').locator('[data-count]')).toHaveText('4')

  await expect(field).toContainText('Before midnight.')
  await field.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' After it.')
  await page.clock.runFor(5_000)
  await expect
    .poll(() => noteOf(page, '2026-10-22'))
    .toMatchObject({ body: 'Before midnight. After it.' })
  expect(await noteOf(page, '2026-10-23')).toBeNull()

  // Opened anew, it is the new day's.
  await page.goto('/today')
  await page.getByRole('main').getByRole('link', { name: 'Wrap up the day' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wrap up Friday, October 23')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('open past the last midnight of a year, the day gets its year and keeps the words', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  const later = await clocksFrom(page, '2026-12-31T23:30:00Z')
  await page.goto(PAGE)
  const heading = page.getByRole('heading', { level: 1 })
  await expect(heading).toHaveText('Wrap up Thursday, December 31')
  await page.getByRole('textbox', { name: 'Notes on Thursday, December 31' }).click()
  await page.keyboard.type('The old year')

  await later(HOUR)
  await expect(heading).toHaveText('Wrap up Thursday, December 31, 2026')
  const field = page.getByRole('textbox', { name: 'Notes on Thursday, December 31, 2026' })
  // The same field, still being written in.
  await expect(field).toBeFocused()
  await page.keyboard.type(', and the new.')
  await page.clock.runFor(5_000)
  await expect
    .poll(() => noteOf(page, '2026-12-31'))
    .toMatchObject({ body: 'The old year, and the new.' })
  expect(await noteOf(page, '2027-01-01')).toBeNull()

  await page.goto('/notes')
  await expect(
    page.getByRole('navigation', { name: 'Notes' }).getByRole('region', { name: 'Days' }),
  ).toContainText('Thu, Dec 31, 2026')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

const DAY = '2026-10-22'
const DAY_API = `**/api/v1/notes/days/${DAY}`
/** Written in another tab: blank, the note is taken away. */
const writtenElsewhere = async (page: Page, body: string) => {
  const res = await page.request.put(`/api/v1/notes/days/${DAY}`, { headers: WEB, data: { body } })
  expect(res.ok()).toBe(true)
}
/** This tab is come back to: the day's note is read again. */
const comeBackToDay = (page: Page) => comeBackAndRead(page, new RegExp(`/notes/days/${DAY}$`))

test('a day’s note emptied in another tab empties here, and what is written next is new', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  await writtenElsewhere(page, 'Old words')
  await page.goto(PAGE)
  const note = block(page, NOTE)
  const field = note.getByRole('textbox')
  await expect(field).toHaveText('Old words')
  await writtenElsewhere(page, '')
  await comeBackToDay(page)
  await expect(field).not.toContainText('Old words')
  await expect(note.getByText('Saved')).toHaveCount(0)
  await field.click()
  await page.keyboard.type('New')
  await expect(note.getByText('Saved')).toBeVisible()
  expect(await noteOf(page, DAY)).toMatchObject({ body: 'New' })
  // Emptied and written again there, it is read here as any other change.
  await writtenElsewhere(page, '')
  await writtenElsewhere(page, 'Theirs')
  await comeBackToDay(page)
  await expect(field).toHaveText('Theirs')
})

test('a day’s note emptied in another tab keeps the words not yet saved here', async ({ page }) => {
  await registerFreshUser(page, '/')
  await writtenElsewhere(page, 'One')
  await page.goto(PAGE)
  const note = block(page, NOTE)
  const field = note.getByRole('textbox')
  await expect(field).toHaveText('One')
  await writtenElsewhere(page, '')
  // Its save fails, so the words are still only here as the note is read again.
  await page.route(DAY_API, (r) =>
    r.request().method() === 'PUT' ? r.fulfill({ status: 503, body: '' }) : r.continue(),
  )
  await field.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' two')
  const failed = note.getByRole('alert')
  await expect(failed).toBeVisible()
  await comeBackToDay(page)
  await expect(field).toHaveText('One two')
  await page.unroute(DAY_API)
  await note.getByRole('button', { name: 'Try again' }).click()
  await expect(note.getByText('Saved')).toBeVisible()
  expect(await noteOf(page, DAY)).toMatchObject({ body: 'One two' })
})

for (const when of ['before', 'after'] as const)
  test(`words deleted ${when} a first save’s answer is lost are gone from the server as well`, async ({
    page,
  }) => {
    await registerFreshUser(page, '/')
    await page.goto(PAGE)
    const note = block(page, NOTE)
    const field = note.getByRole('textbox')
    await expect(field).toBeVisible()
    // The first save lands, and its answer does not come back.
    const lost = gate()
    let saves = 0
    await page.route(DAY_API, async (r) => {
      if (r.request().method() !== 'PUT' || ++saves > 1) return r.continue()
      await r.fetch()
      await lost.wait
      await r.fulfill({ status: 504, body: '' })
    })
    const clear = async () => {
      await field.click()
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.press('Backspace')
      await expect(field).not.toContainText('Hello')
    }
    await field.click()
    await page.keyboard.type('Hello')
    await expect.poll(() => noteOf(page, DAY)).toMatchObject({ body: 'Hello' })
    if (when === 'before') await clear()
    lost.open()
    if (when === 'after') {
      // Read back on the server, it is saved after all.
      await expect(note.getByText('Saved', { exact: true })).toBeVisible()
      await clear()
    }
    // Sent again by itself, at the latest after the pause a failed save has.
    await expect.poll(() => noteOf(page, DAY), { timeout: 20_000 }).toBeNull()
    await expect(note.getByRole('alert')).toHaveCount(0)
    await comeBackToDay(page)
    await expect(field).not.toContainText('Hello')
  })

for (const when of ['before', 'after'] as const)
  test(`a day read as empty before its first save, and heard of ${when} the save is answered, keeps the words`, async ({
    page,
  }) => {
    await registerFreshUser(page, '/')
    await page.goto(PAGE)
    const note = block(page, NOTE)
    const field = note.getByRole('textbox')
    await expect(field).toBeVisible()
    const [asked, read, save] = [gate(), gate(), gate()]
    let old = true
    await page.route(DAY_API, async (r) => {
      if (r.request().method() === 'PUT') {
        const answer = await r.fetch()
        await save.wait
        return r.fulfill({ response: answer })
      }
      if (!old) return r.continue()
      old = false
      const answer = await r.fetch()
      asked.open()
      await read.wait
      // The page may have called it back.
      await r.fulfill({ response: answer }).catch(() => {})
    })
    await comeBack(page)
    await asked.wait
    await field.click()
    await page.keyboard.type('First words')
    await expect.poll(() => noteOf(page, DAY)).toMatchObject({ body: 'First words' })
    if (when === 'before') {
      const heard = page.waitForResponse(
        (r) => r.url().endsWith(`/notes/days/${DAY}`) && r.request().method() === 'GET',
      )
      read.open()
      await heard
      await expect(field).toHaveText('First words')
      save.open()
    } else {
      save.open()
      await expect(note.getByText('Saved')).toBeVisible()
      read.open()
    }
    await expect(note.getByText('Saved')).toBeVisible()
    await comeBackToDay(page)
    await expect(field).toHaveText('First words')
    await expect(note.getByText('Saved')).toBeVisible()
  })
