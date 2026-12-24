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
const item = (page: Page, name: string) => page.getByRole('menuitem', { name })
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
/** As a finger taps: on the glass until what goes as it touches has gone, and is drawn so. */
const fingerBeside = async (page: Page) => {
  await isReady(page)
  const [x, y] = await placeBeside(page)
  const cdp = await page.context().newCDPSession(page)
  // Listened for before the finger is down: the click can come before a later listener is there.
  await page.evaluate(() => {
    const { dataset } = document.documentElement
    delete dataset.clicked
    addEventListener('click', () => (dataset.clicked = ''), { once: true, capture: true })
  })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await page.evaluate(
    () => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))),
  )
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(page.locator('html[data-clicked]')).toHaveCount(1)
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

test('a long press beside a menu, which ends in no click: the button has the focus, and a later press takes it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/organisations', { name: 'Stripe' })
  const more = named(page.getByRole('main'), 'More')
  const cdp = await page.context().newCDPSession(page)
  for (const later of ['a tap', 'a mouse'] as const) {
    await page.goto(`/organisations/${id}`)
    await more.tap()
    await isReady(page)
    const [x, y] = await placeBeside(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await expect(layers(page)).toHaveCount(0)
    // The browser takes a long press for itself: the page is told that the touch is over.
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    await expect(more, `before ${later}`).toBeFocused()
    await page.evaluate(() => new Promise((done) => setTimeout(done)))
    if (later === 'a tap') await page.touchscreen.tap(x, y)
    else await page.mouse.click(x, y)
    await expect(more, `after ${later}`).not.toBeFocused()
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
  await comesBack(page, `/people/${mira}`, [named(page, /^Keep in touch/)])
  await comesBack(page, `/people/${mira}/edit`, [named(page, 'Delete Mira Chen')])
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
  const more = named(page, 'More for the latest message')
  await comesBack(page, path, [more])
  await comesBack(page, path, [more, named(page, 'Delete')])
  await comesBack(page, path, [more, named(page, 'Add to another thread…')], ['by Esc'])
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
