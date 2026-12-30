import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  dayInZone,
  makeProject,
  makeReading,
  makeTask,
  registerFreshUser,
  WEB,
} from './helpers'
import { addDays } from '@ctws/core/day'

/**
 * What opens from the foot of a phone or from a menu gives the focus back, closed, to the button it
 * came from, however it was closed and however deep it went, and the page stays where it was.
 */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

const named = (at: Page | Locator, name: string | RegExp) =>
  at.getByRole('button', { name, exact: typeof name === 'string' })
/** One of a menu's, or of the sheet a thing's "…" is on a phone. */
const item = (page: Page, name: string) =>
  page.getByRole('menuitem', { name }).or(page.getByRole('dialog').getByRole('button', { name }))
const layers = (page: Page) => page.locator('[role="dialog"], [role="menu"]')

/** A place on the page where there is nothing to press. */
const placeBeside = (page: Page) =>
  page.evaluate(() => {
    for (let y = 70; y < innerHeight - 90; y += 6)
      for (const x of [innerWidth - 4, 4]) {
        const at = document.elementFromPoint(x, y)
        const inside = 'a, button, input, textarea, label, [role="menu"], [role="dialog"]'
        if (at && !at.closest(inside)) return [x, y] as const
      }
    throw new Error('Nowhere to tap beside it')
  })
/** A layer takes the focus as it opens, and listens for a press beside it from the next turn on. */
const isReady = async (page: Page) => {
  await expect(layers(page).last().locator(':scope:focus, :focus')).toHaveCount(1)
  await page.evaluate(() => new Promise((done) => setTimeout(done)))
}
const tapBeside = async (page: Page) => {
  await isReady(page)
  await page.touchscreen.tap(...(await placeBeside(page)))
}
const drawn = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
/** As a finger taps: on the glass until what goes as it touches has gone, and is drawn so. */
const touch = async (page: Page, x: number, y: number) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await drawn(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  // Its click, where it has one, comes in the same turn.
  await drawn(page)
}
const fingerBeside = async (page: Page) => {
  await isReady(page)
  await touch(page, ...(await placeBeside(page)))
}
const CLOSED = {
  'by Esc': (page: Page) => page.keyboard.press('Escape'),
  'by a tap beside it': tapBeside,
  'by a finger beside it': fingerBeside,
  'by its button': (page: Page) =>
    layers(page)
      .last()
      .getByRole('button', { name: /^(Close|Cancel|Keep it)$/ })
      .last()
      .tap(),
}

/** Opens from `path` by `steps`, the first of them the button, and closes: the button has it. */
async function comesBack(
  page: Page,
  path: string,
  steps: Locator[],
  how: (keyof typeof CLOSED)[] = [
    'by Esc',
    'by a tap beside it',
    'by a finger beside it',
    'by its button',
  ],
) {
  const [button, ...deeper] = steps as [Locator, ...Locator[]]
  for (const by of how) {
    await page.goto(path)
    await button.scrollIntoViewIfNeeded()
    const at = (await button.boundingBox())!.y
    await button.tap()
    for (const step of deeper) {
      // The one it is in goes first: until then it is the one layer there is.
      const before = await layers(page).last().elementHandle()
      await step.tap()
      await expect.poll(() => before!.evaluate((el) => el.isConnected)).toBe(false)
    }
    await expect(layers(page), `${path} opened`).toHaveCount(1)
    await CLOSED[by](page)
    await expect(layers(page), `${path} closed ${by}`).toHaveCount(0)
    await expect(button, `${path} closed ${by}`).toBeFocused()
    expect((await button.boundingBox())!.y, `${path} closed ${by}`).toBe(at)
  }
}

test('a menu’s button has the focus back, and what the menu opened gives it back too', async ({
  page,
}) => {
  test.slow()
  await registerFreshUser(page)
  const zone = await accountZone(page)
  const day = addDays(dayInZone(zone), 1)
  const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Standup',
    startsLocal: `${day}T09:30`,
    timeZone: zone,
    durationMinutes: 30,
    rrule: 'FREQ=DAILY',
  })
  const { id: org } = await apiPost(page, '/organisations', { name: 'Stripe' })
  const book = await makeReading(page, { kind: 'book', title: 'Dune' })
  const project = await makeProject(page, 'Moving flat')
  const more = named(page.getByRole('main'), 'More')
  for (const path of [
    `/meetings/${meetingId}?at=${day}T09:30`,
    `/organisations/${org}`,
    `/reading/${book}`,
    `/projects/${project}`,
  ]) {
    await comesBack(page, path, [more], ['by Esc', 'by a tap beside it', 'by a finger beside it'])
    // A picker on a phone is the whole screen: there is no beside it.
    await comesBack(page, path, [more, item(page, 'Remind me…')], ['by Esc', 'by its button'])
  }
  await comesBack(
    page,
    `/reading/${book}`,
    [named(page, /^Status/)],
    ['by Esc', 'by a tap beside it', 'by a finger beside it'],
  )
  await comesBack(
    page,
    `/projects/${project}`,
    [more, item(page, 'Edit stages')],
    ['by Esc', 'by its button'],
  )
  await comesBack(
    page,
    `/projects/${project}`,
    [named(page.getByRole('main'), 'New')],
    ['by Esc', 'by a tap beside it', 'by a finger beside it'],
  )
})

test('a tap beside an open menu closes it, and presses nothing that is behind it', async ({
  page,
  browserName,
}) => {
  test.slow()
  await registerFreshUser(page)
  const project = await makeProject(page, 'Moving flat')
  await makeTask(page, project, 'Book the van')
  const main = page.getByRole('main')
  // A thing's "…" is a sheet with the page out of reach behind it; the menu left is New's.
  const openNew = named(main, 'New')
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  const status = named(sheet, /^Status/)
  const inSheet = 'a button of the sheet it is in'
  for (const [what, menu, behind] of [
    ['a link', openNew, page.getByRole('link', { name: 'Today' }).last()],
    ['the button of another menu', openNew, named(main, 'More')],
    ['its own button', openNew, openNew],
    [inSheet, status, named(sheet, /^Close/)],
  ] as const)
    for (const finger of browserName === 'chromium' ? ['quick', 'slow'] : ['quick']) {
      const said = `${what}, ${finger}`
      await page.goto(`/projects/${project}`)
      if (what === inSheet) await named(main, 'Book the van').tap()
      await menu.tap()
      await isReady(page)
      const url = page.url()
      const { x, y, width, height } = (await behind.boundingBox())!
      const [at, down] = [x + width / 2, y + height / 2]
      if (finger === 'quick') await page.touchscreen.tap(at, down)
      else await touch(page, at, down)
      await expect(page.getByRole('menu'), said).toHaveCount(0)
      await expect(menu, said).toBeFocused()
      // What the press might have opened comes late: a turn of the page, and it is not there.
      await page.waitForTimeout(300)
      await expect(page.getByRole('menu'), said).toHaveCount(0)
      expect(page.url(), said).toBe(url)
      await expect(behind, said).toBeVisible()
      // And the next tap is that thing's own.
      await behind.tap()
      if (what === 'a link') await expect(page, said).toHaveURL(/today$/)
      else if (what === inSheet) await expect(sheet, said).toHaveCount(0)
      else await expect(layers(page), said).toHaveCount(1)
    }
})

test('a tap beside a message’s menu is not one that holds the message', async ({ page }) => {
  await registerFreshUser(page)
  const { id: mira } = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  await apiPost(page, '/communication', {
    channel: 'email',
    direction: 'received',
    occurredAt: '2026-10-01T10:00:00.000Z',
    subject: 'The keys',
    parties: [{ type: 'person', id: mira, role: 'from' }],
  })
  const read = await page.request.get('/api/v1/communication/threads', { headers: WEB })
  const { threads } = (await read.json()) as { threads: { id: string }[] }
  await page.goto(`/communication/threads/${threads[0]!.id}`)
  const more = named(page, 'More for The keys')
  for (const [where, y] of [
    ['at the top', 20],
    ['low on the page', 720],
  ] as const) {
    await more.tap()
    await isReady(page)
    await page.touchscreen.tap(195, y)
    await expect(layers(page), where).toHaveCount(0)
    // Longer than a message is held for its sheet.
    await page.waitForTimeout(800)
    await expect(layers(page), where).toHaveCount(0)
  }
})

test('a mouse pressed beside the menu of a row does not leave the row to slide after it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  const today = dayInZone(await accountZone(page))
  const set = await page.request.put(`/api/v1/reminders/person/${id}`, {
    headers: WEB,
    data: { onDay: today },
  })
  expect(set.ok(), await set.text()).toBe(true)
  await page.goto('/today')
  const row = page.locator(`[data-reminder="person:${id}"]`)
  const more = named(row, /^More for the reminder/)
  await more.click()
  await isReady(page)
  const button = (await more.boundingBox())!
  const y = button.y + button.height / 2
  // Beside the row too, so the release is not the row's.
  await page.mouse.click(387, y)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.mouse.move(300, y)
  await page.mouse.move(100, y, { steps: 5 })
  expect((await more.boundingBox())!.x).toBe(button.x)
})

test('a drag beside the menu in a sheet’s bar does not pull the sheet, and its items work', async ({
  page,
}) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Moving flat')
  await makeTask(page, project, 'Book the van')
  await page.goto(`/projects/${project}`)
  await named(page.getByRole('main'), 'Book the van').click()
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  const status = named(sheet, /^Status/)
  await status.click()
  await isReady(page)
  const top = (await sheet.boundingBox())!.y
  // On the bar: a drag from a link behind the menu would be of that link.
  await page.mouse.move(150, top + 26)
  await page.mouse.down()
  await page.mouse.move(150, top + 276, { steps: 5 })
  expect((await sheet.boundingBox())!.y).toBe(top)
  await page.mouse.up()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(sheet).toBeVisible()
  await status.click()
  await page.getByRole('menuitem').last().click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(sheet).toBeVisible()
})

test('a long press beside a menu, which ends in no click: the button has the focus, and a later press takes it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const id = await makeProject(page, 'Moving flat')
  const openNew = named(page.getByRole('main'), 'New')
  const cdp = await page.context().newCDPSession(page)
  for (const later of ['a tap', 'a mouse'] as const) {
    await page.goto(`/projects/${id}`)
    await openNew.tap()
    await isReady(page)
    const [x, y] = await placeBeside(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await expect(layers(page)).toHaveCount(0)
    // The browser takes a long press for itself: the page is told that the touch is over.
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    await expect(openNew, `before ${later}`).toBeFocused()
    await page.evaluate(() => new Promise((done) => setTimeout(done)))
    if (later === 'a tap') await page.touchscreen.tap(x, y)
    else await page.mouse.click(x, y)
    await expect(openNew, `after ${later}`).not.toBeFocused()
  }
})

test('a row of a sheet that opens the next: the button of the first has the focus back', async ({
  page,
}) => {
  test.slow()
  await registerFreshUser(page)
  const { id: note } = await apiPost(page, '/notes', { title: 'Plan', body: '# One\n\n# Two\n' })
  const { id: mira } = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  const more = named(page, 'More')
  await comesBack(page, `/notes/${note}`, [named(page, 'Outline')])
  await comesBack(page, `/notes/${note}`, [more, named(page, 'Move to a folder…')])
  await comesBack(
    page,
    `/notes/${note}`,
    [more, named(page, 'Remind me…')],
    ['by Esc', 'by its button'],
  )
  await comesBack(
    page,
    `/people/${mira}`,
    [more, named(page, 'Remind me…')],
    ['by Esc', 'by its button'],
  )
  await comesBack(
    page,
    `/people/${mira}`,
    [named(page, /^Keep in touch/)],
    ['by Esc', 'by a tap beside it', 'by a finger beside it'],
  )
  await comesBack(page, `/people/${mira}`, [more, named(page, 'Delete Mira Chen…')])
})

test('a message’s sheet, and the form it opens, give the focus back to its “…”', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id: mira } = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  await apiPost(page, '/communication', {
    channel: 'email',
    direction: 'received',
    occurredAt: '2026-10-01T10:00:00.000Z',
    subject: 'The keys',
    parties: [{ type: 'person', id: mira, role: 'from' }],
  })
  const read = await page.request.get('/api/v1/communication/threads', { headers: WEB })
  const { threads } = (await read.json()) as { threads: { id: string }[] }
  const path = `/communication/threads/${threads[0]!.id}`
  const more = named(page, 'More for The keys')
  // A menu has no button that closes it.
  await comesBack(page, path, [more], ['by Esc', 'by a tap beside it', 'by a finger beside it'])
  await comesBack(page, path, [more, item(page, 'Delete message…')])
  await comesBack(page, path, [more, item(page, 'Add to another thread…')], ['by Esc'])
})

test('Pick a date under a row gives the focus back; a day picked, the row after has it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const today = dayInZone(await accountZone(page))
  const project = await makeProject(page, 'Moving flat')
  for (const title of ['Book the van', 'Pack the books'])
    await makeTask(page, project, title, { scheduledOn: today })
  await page.goto('/today')
  const planned = page.getByRole('region', { name: 'Planned for today' })
  const rows = planned.locator('[data-phone-row]')
  await expect(rows).toHaveCount(2)
  const pick = rows.first().getByRole('button', { name: /^Pick a date for/ })
  await pick.focus()
  await pick.press('Enter')
  const sheet = page.getByRole('dialog', { name: 'Move to' })
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(pick).toBeFocused()

  await pick.press('Enter')
  await sheet.getByRole('button', { name: 'Next month' }).click()
  await sheet.locator('[data-cell]').nth(20).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first().getByRole('button').first()).toBeFocused()
})

test('a tap beside an open small panel closes it, and presses nothing that is behind it', async ({
  page,
}) => {
  test.slow()
  await registerFreshUser(page)
  const project = await makeProject(page, 'Moving flat')
  await makeTask(page, project, 'Book the van')
  const main = page.getByRole('main')
  const calendar = page.locator('[data-calendar-open]')
  /** A tap in the middle of `behind`, with a panel open over the page. */
  const tapOn = async (behind: Locator, finger: 'quick' | 'slow') => {
    const { x, y, width, height } = (await behind.boundingBox())!
    const [at, down] = [x + width / 2, y + height / 2]
    if (finger === 'quick') await page.touchscreen.tap(at, down)
    else await touch(page, at, down)
    await page.waitForTimeout(300)
  }

  // A day's calendar in a task's sheet, the sheet's own × behind it.
  for (const finger of ['quick', 'slow'] as const) {
    await page.goto(`/projects/${project}`)
    await named(main, 'Book the van').tap()
    const sheet = page.getByRole('complementary', { name: 'Inspector' })
    const planned = named(sheet, /^Planned:/)
    await planned.tap()
    await expect(calendar).toHaveCount(1)
    await tapOn(named(sheet, /^Close/), finger)
    await expect(calendar, finger).toHaveCount(0)
    await expect(sheet, finger).toBeVisible()
    await expect(planned, finger).toBeFocused()
  }

  // A swipe down from the sheet's × closes the calendar alone; the sheet's pull is its own again.
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  const planned = named(sheet, /^Planned:/)
  const close = (await named(sheet, /^Close/).boundingBox())!
  const [x, y] = [close.x + close.width / 2, close.y + close.height / 2]
  const cdp = await page.context().newCDPSession(page)
  const swipe = async (from: [number, number], by: number) => {
    const at = (down: number) => [{ x: from[0], y: from[1] + down }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
    for (let step = 1; step <= 5; step++)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: at((by * step) / 5),
      })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await drawn(page)
  }
  await planned.tap()
  await expect(calendar).toHaveCount(1)
  await swipe([x, y], 200)
  await expect(calendar).toHaveCount(0)
  await expect(sheet).toBeVisible()
  await swipe([150, (await sheet.boundingBox())!.y + 26], 500)
  await expect(sheet).toHaveCount(0)

  // A form's calendars, a channel behind them.
  await page.goto('/communication')
  // Two, once the empty list is read: the head's, and the one it offers.
  await main.getByRole('button', { name: 'Log a message' }).first().tap()
  const channel = page.getByRole('radio', { name: 'Call', exact: true })
  await page.getByRole('switch', { name: 'Waiting for a reply' }).tap()
  const change = named(page, 'Follow up on')
  await change.tap()
  const month = page.getByRole('dialog', { name: 'Follow up on' })
  await isReady(page)
  await tapOn(channel, 'quick')
  await expect(month).toHaveCount(0)
  await expect(channel).not.toBeChecked()
  await expect(change).toBeFocused()

  // What is typed in a day's box counts, as by any press beside it.
  const day = page.getByRole('textbox', { name: 'When, day' })
  await named(page, 'Open the calendar').tap()
  await day.fill('2030-03-05')
  await tapOn(channel, 'quick')
  await expect(calendar).toHaveCount(0)
  await expect(channel).not.toBeChecked()
  await expect(day).toHaveValue('Mar 5, 2030')

  // The form that pins a resource, a button of the page behind it.
  const { id: cv } = await apiPost(page, '/resources', {
    owner: { type: 'project', id: project },
    url: 'https://docs.example.com/cv',
  })
  const pinned = await page.request.patch(`/api/v1/resources/${cv}`, {
    headers: WEB,
    data: { pinnedRank: 1 },
  })
  expect(pinned.ok()).toBe(true)
  await page.goto(`/projects/${project}`)
  await named(main, 'Pin a link').tap()
  const pin = page.getByRole('textbox', { name: 'Address' })
  await expect(pin).toBeFocused()
  await tapOn(named(main, 'New'), 'quick')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(pin).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // The New of a project's page on a phone.
  await named(main, 'New').tap()
  await expect(page.getByRole('menu')).toHaveCount(1)
  const url = page.url()
  await tapOn(page.getByRole('link', { name: 'Today' }).last(), 'quick')
  await expect(page.getByRole('menu')).toHaveCount(0)
  expect(page.url()).toBe(url)
})
