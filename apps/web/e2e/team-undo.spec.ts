import { WORKSPACE_HEADER } from '@ctws/contracts'
import { type Browser, expect, type Page } from '@playwright/test'
import {
  joinTeam,
  makeTeam,
  nameAccount,
  openRow,
  openTree,
  pickOne,
  registerFreshUser,
  setMeetingTime,
  taskMore,
  test,
  WEB,
} from './helpers'
import { dayOffset } from './days'

/** An Undo in a team takes back what its own action did, and leaves what somebody made of it since. */
const foot = (page: Page) => page.locator('[data-toast]')
const undo = (page: Page) => foot(page).getByRole('button', { name: 'Undo' }).click()

/** Asks the API for the account of `page`, in `team` or in its private workspace. */
const asking =
  (page: Page, team: string | null) =>
  async <T = { id: string }>(method: string, path: string, data?: object): Promise<T> => {
    const res = await page.request.fetch(`/api/v1${path}`, {
      method,
      headers: { ...WEB, ...(team ? { [WORKSPACE_HEADER]: team } : {}) },
      ...(data ? { data } : {}),
    })
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true)
    return (await res.json()) as T
  }
type Asks = ReturnType<typeof asking>

/** The account of `page` with a team, and Bo in it, who only asks the API. */
async function withBo(page: Page, browser: Browser) {
  await registerFreshUser(page)
  await nameAccount(page, 'Ada Holm')
  const team = await makeTeam(page)
  const his = await (await browser.newContext()).newPage()
  await his.goto('/')
  await registerFreshUser(his)
  await nameAccount(his, 'Bo Berg')
  await joinTeam(his, team, '2026-01-05T09:00:00Z')
  return { team, ada: asking(page, team), bo: asking(his, team) }
}

const project = async (ask: Asks, name: string) => (await ask('POST', '/projects', { name })).id
const task = async (ask: Asks, projectId: string, title: string, more: object = {}) =>
  (await ask('POST', '/tasks', { projectId, title, ...more })).id
type Task = { status: string; projectId: string; stageId: string | null; parentId: string | null }
const read = (ask: Asks, id: string) => ask<Task>('GET', `/tasks/${id}`)
const statusOf = async (ask: Asks, id: string) => (await read(ask, id)).status

const finish = (page: Page, title: string) =>
  page.getByRole('button', { name: `Mark “${title}” done` }).click()
const pick = async (page: Page, ...titles: string[]) => {
  for (const title of titles)
    await page
      .locator('[data-task-tree] [data-row-title]')
      .filter({ hasText: new RegExp(`^${title}$`) })
      .click({ modifiers: ['Shift'] })
}
/** Drags a row sideways alone: one level in, under the row above. */
async function moveUnder(page: Page, title: string) {
  const from = (await page.locator('[data-row-title]', { hasText: title }).boundingBox())!
  await page.mouse.move(from.x + 10, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + 40, from.y + from.height / 2, { steps: 8 })
  await page.mouse.up()
}
/** Opens the tree of a project on the page of its team. */
async function openTeamTree(page: Page, team: string, projectId: string, title: string) {
  await page.goto(`/t/${team}/projects/${projectId}`)
  await expect(page.locator('[data-task-tree]').getByText(title, { exact: true })).toBeVisible()
}

test('what somebody else changed after it stays, and the foot says who', async ({
  page,
  browser,
}) => {
  const { team, ada, bo } = await withBo(page, browser)
  const pid = await project(ada, 'Office')
  const id = await task(ada, pid, 'Paint')
  await openTeamTree(page, team, pid, 'Paint')

  await finish(page, 'Paint')
  await expect.poll(() => statusOf(ada, id)).toBe('done')
  await bo('PATCH', `/tasks/${id}`, { status: 'cancelled' })
  await undo(page)
  await expect(foot(page)).toHaveText('Bo Berg changed this after you. Nothing was undone.')
  await expect(foot(page).getByRole('button', { name: 'Try again' })).toHaveCount(0)
  expect(await statusOf(ada, id)).toBe('cancelled')

  const other = await task(ada, pid, 'Order')
  await openTeamTree(page, team, pid, 'Order')
  await finish(page, 'Order')
  await expect.poll(() => statusOf(ada, other)).toBe('done')
  await bo('PATCH', `/tasks/${other}`, { title: 'Order chairs' })
  await undo(page)
  await expect.poll(() => statusOf(ada, other)).toBe('todo')
})

test('of several, the others go back and the one is named, with a way to open it', async ({
  page,
  browser,
}) => {
  const { team, ada, bo } = await withBo(page, browser)
  const pid = await project(ada, 'Office')
  const ids: string[] = []
  for (const title of ['Order', 'Paint', 'Sweep']) ids.push(await task(ada, pid, title))
  const statuses = () => Promise.all(ids.map((id) => statusOf(ada, id)))
  await openTeamTree(page, team, pid, 'Sweep')
  await pick(page, 'Order', 'Paint', 'Sweep')
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(foot(page)).toContainText('3 tasks done')
  await bo('PATCH', `/tasks/${ids[1]}`, { status: 'cancelled' })
  await undo(page)
  await expect(foot(page)).toContainText('2 put back. Bo Berg changed “Paint” after you.')
  expect(await statuses()).toEqual(['todo', 'cancelled', 'todo'])
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('Paint')
})

test('a move of several goes back with its stages, but for one that was moved on', async ({
  page,
  browser,
}) => {
  const { team, ada, bo } = await withBo(page, browser)
  const from = await project(ada, 'Office')
  const to = await project(ada, 'Garden')
  const third = await project(ada, 'Attic')
  const { stages } = await ada<{ stages: { id: string }[] }>('PUT', `/projects/${from}/stages`, {
    stages: [{ name: 'Chosen' }],
  })
  const stageId = stages[0]!.id
  const order = await task(ada, from, 'Order')
  await ada('PATCH', `/tasks/${order}`, { stageId })
  const paint = await task(ada, from, 'Paint')
  await openTeamTree(page, team, from, 'Paint')
  await pick(page, 'Order', 'Paint')
  await pickOne(page, 'Move to…', 'Garden')
  await expect(foot(page)).toContainText('2 tasks moved to Garden')
  await bo('PATCH', `/tasks/${paint}`, { projectId: third, parentId: null })
  await undo(page)
  await expect(foot(page)).toContainText('1 put back. Bo Berg changed “Paint” after you.')
  expect(await read(ada, order)).toMatchObject({ projectId: from, stageId })
  expect(await read(ada, paint)).toMatchObject({ projectId: third })
  expect(to).not.toBe(third)
})

test('a row moved or added under another goes back, with what it took from that one', async ({
  page,
  browser,
}) => {
  const { team, ada } = await withBo(page, browser)
  const pid = await project(ada, 'Office')
  const pack = await task(ada, pid, 'Pack')
  await ada('PATCH', `/tasks/${pack}`, { status: 'in_progress' })
  const boxes = await task(ada, pid, 'Boxes')
  await openTeamTree(page, team, pid, 'Boxes')
  await moveUnder(page, 'Boxes')
  await expect(foot(page)).toContainText('Moved. “Pack” is no longer in progress')
  await expect.poll(async () => (await read(ada, boxes)).parentId).toBe(pack)
  // The click that ends a drag is held back for a moment, and one that comes at once with it.
  await expect(async () => {
    await foot(page).getByRole('button', { name: 'Undo' }).click({ timeout: 500 })
  }).toPass()
  await expect.poll(async () => (await read(ada, boxes)).parentId).toBeNull()
  await expect.poll(() => statusOf(ada, pack)).toBe('in_progress')

  await page.locator('[data-row-title]', { hasText: 'Pack' }).hover()
  await page.getByRole('button', { name: 'Add a subtask to “Pack”' }).click()
  await page.keyboard.type('Buy tape')
  await page.keyboard.press('Enter')
  await expect(foot(page)).toContainText('Added. “Pack” is no longer in progress')
  await undo(page)
  await expect.poll(() => statusOf(ada, pack)).toBe('in_progress')
  await expect(page.getByText('Buy tape')).toHaveCount(0)
})

test('of a row moved under another, Try again goes on after the second write failed', async ({
  page,
  browser,
}) => {
  const { team, ada } = await withBo(page, browser)
  const pid = await project(ada, 'Office')
  const pack = await task(ada, pid, 'Pack')
  await ada('PATCH', `/tasks/${pack}`, { status: 'in_progress' })
  const boxes = await task(ada, pid, 'Boxes')
  await openTeamTree(page, team, pid, 'Boxes')
  await moveUnder(page, 'Boxes')
  await expect.poll(async () => (await read(ada, boxes)).parentId).toBe(pack)
  let failed = 0
  await page.route(`**/api/v1/tasks/${pack}`, (r) =>
    r.request().method() === 'PATCH' && failed++ === 0
      ? r.fulfill({ status: 503, body: '' })
      : r.fallback(),
  )
  await expect(async () => {
    await foot(page).getByRole('button', { name: 'Undo' }).click({ timeout: 500 })
  }).toPass()
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => statusOf(ada, pack)).toBe('in_progress')
  expect((await read(ada, boxes)).parentId).toBeNull()
  await expect(foot(page)).toHaveCount(0)
})

test('a task stays where it is when the place it came from was deleted, and the foot says so', async ({
  page,
  browser,
}) => {
  const { team, ada, bo } = await withBo(page, browser)
  const from = await project(ada, 'Office')
  await project(ada, 'Garden')
  const move = async (...titles: string[]) => {
    for (const title of titles) await task(ada, from, title)
    const parent = await task(ada, from, 'Move house')
    const paint = await task(ada, from, 'Paint', { parentId: parent })
    await openTeamTree(page, team, from, 'Paint')
    await pick(page, ...titles, 'Paint')
    await pickOne(page, 'Move to…', 'Garden')
    await expect(foot(page)).toContainText('moved to Garden')
    await expect.poll(async () => (await read(ada, paint)).parentId).toBeNull()
    await bo('DELETE', `/tasks/${parent}`)
    await undo(page)
    return paint
  }
  const stays = '“Paint” stays where it is: the place it came from was deleted.'
  const paint = await move('Order')
  await expect(foot(page)).toContainText(`1 put back. ${stays}`)
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('Paint')
  await bo('DELETE', `/tasks/${paint}`)

  // The same of one, by its own Move to….
  const parent = await task(ada, from, 'Repairs')
  const one = await task(ada, from, 'Paint', { parentId: parent })
  await page.goto(`/t/${team}/tasks/${one}`)
  await taskMore(page, 'Move to…')
  await page
    .getByRole('dialog', { name: /^Move “/ })
    .getByRole('option', { name: 'Garden' })
    .click()
  await expect(foot(page)).toContainText('Moved to Garden')
  await bo('DELETE', `/tasks/${parent}`)
  await undo(page)
  await expect(foot(page)).toContainText(stays)
  await expect(foot(page).getByRole('button', { name: 'Open' })).toBeVisible()
})

test('goes last where the one it stood before was deleted', async ({ page, browser }) => {
  const { team, ada, bo } = await withBo(page, browser)
  const from = await project(ada, 'Office')
  await project(ada, 'Garden')
  const ids: string[] = []
  for (const title of ['Order', 'Paint', 'Sweep']) ids.push(await task(ada, from, title))
  await openTeamTree(page, team, from, 'Sweep')
  await pick(page, 'Order', 'Paint')
  await pickOne(page, 'Move to…', 'Garden')
  await expect(foot(page)).toContainText('2 tasks moved to Garden')
  await bo('DELETE', `/tasks/${ids[2]}`)
  await undo(page)
  for (const id of ids.slice(0, 2))
    await expect.poll(async () => (await read(ada, id)).projectId).toBe(from)
  await expect(foot(page)).toHaveCount(0)
})

test('one that was deleted since is said to be', async ({ page, browser }) => {
  const { team, ada, bo } = await withBo(page, browser)
  const pid = await project(ada, 'Office')
  const id = await task(ada, pid, 'Paint')
  await openTeamTree(page, team, pid, 'Paint')
  await finish(page, 'Paint')
  await expect.poll(() => statusOf(ada, id)).toBe('done')
  await bo('DELETE', `/tasks/${id}`)
  await undo(page)
  await expect(foot(page)).toHaveText('“Paint” was deleted after you.')
})

test('the reason of a connection that somebody has written over stays', async ({
  page,
  browser,
}) => {
  const { team, ada, bo } = await withBo(page, browser)
  const pid = await project(ada, 'Office')
  const ends = {
    from: { type: 'task', id: await task(ada, pid, 'Paint') },
    to: { type: 'task', id: await task(ada, pid, 'Order') },
  }
  const made = await ada<{ undo: { relationId: string }[] }>('POST', '/connections', {
    ...ends,
    as: 'link',
    why: 'Same colour',
  })
  const relation = `/relations/${made.undo[0]!.relationId}`
  await page.goto(`/t/${team}/tasks/${ends.from.id}`)
  await page
    .getByRole('button', { name: /^Connect/ })
    .first()
    .click()
  const window = page.getByRole('dialog', { name: 'Connect to Paint' })
  await window.getByRole('searchbox').fill('Order')
  await page.keyboard.press('Enter')
  const why = window.getByRole('textbox', { name: /^Reason/ })
  await expect(why).toHaveValue('Same colour')
  await why.fill('Same wall')
  await why.press('Enter')
  await expect(foot(page)).toContainText('Reason saved')
  await bo('PATCH', relation, { note: 'Same day' })
  await undo(page)
  await expect(foot(page)).toHaveText('Bo Berg changed this after you. Nothing was undone.')
})

test('on a phone a long name and a long title are read whole', async ({ page, browser }) => {
  const { team, ada, bo } = await withBo(page, browser)
  const name = 'Maximiliane Featherstonehaugh-Cholmondeley'
  const [givenName, familyName] = name.split(' ')
  await bo('PATCH', '/auth/me', { givenName, familyName })
  const pid = await project(ada, 'Office')
  const title = 'Ask the landlord for the plans of the second floor and the keys to the cellar'
  await task(ada, pid, 'Order')
  const id = await task(ada, pid, title)
  await openTeamTree(page, team, pid, title)
  await pick(page, 'Order', title)
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect.poll(() => statusOf(ada, id)).toBe('done')
  await bo('PATCH', `/tasks/${id}`, { status: 'cancelled' })
  await undo(page)
  const said = foot(page).getByText(
    `1 put back. ${name} changed “${title.slice(0, 60).trimEnd()}…” after you.`,
  )
  await expect(said).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  const open = foot(page).getByRole('button', { name: 'Open' })
  const cut = await said.evaluate(
    (el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight,
  )
  expect(cut).toBe(false)
  const [words, button] = [(await said.boundingBox())!, (await open.boundingBox())!]
  expect(words.x).toBeGreaterThanOrEqual(0)
  expect(button.x).toBeGreaterThanOrEqual(words.x + words.width)
  expect(button.x + button.width).toBeLessThanOrEqual(390)
})

test('a meeting goes back, unless somebody has changed it since', async ({ page, browser }) => {
  const { team, ada, bo } = await withBo(page, browser)
  const day = dayOffset(1)
  const { meetingId } = await ada<{ meetingId: string }>('POST', '/meetings', {
    title: 'Dentist',
    startsLocal: `${day}T09:00`,
    timeZone: 'UTC',
    durationMinutes: 30,
  })
  const starts = async () =>
    (await ada<{ startsLocal: string }>('GET', `/meetings/${meetingId}`)).startsLocal.slice(11)
  await page.goto(`/t/${team}/meetings/${meetingId}`)
  await setMeetingTime(page, '11:00')
  await expect(foot(page)).toContainText('Time changed')
  await expect.poll(starts).toBe('11:00')
  await undo(page)
  await expect.poll(starts).toBe('09:00')

  await setMeetingTime(page, '12:00')
  await expect(foot(page)).toContainText('Time changed')
  await expect.poll(starts).toBe('12:00')
  await bo('PATCH', `/meetings/${meetingId}`, { startsLocal: `${day}T15:00` })
  await undo(page)
  await expect(foot(page)).toHaveText('Bo Berg changed this after you. Nothing was undone.')
  expect(await starts()).toBe('15:00')
})

test('the purpose of a project goes back, unless somebody has written another', async ({
  page,
  browser,
}) => {
  const { team, ada, bo } = await withBo(page, browser)
  const pid = await project(ada, 'Office')
  await ada('PATCH', `/projects/${pid}`, { purpose: 'A quiet room' })
  await page.goto(`/t/${team}/projects/${pid}`)
  const write = async (from: string, to: string) => {
    await page.getByRole('button', { name: `Purpose: ${from}` }).click()
    const box = page.getByRole('textbox', { name: 'Purpose' })
    await box.fill(to)
    await box.press('Enter')
    await expect(foot(page).getByRole('button', { name: 'Undo' })).toBeVisible()
  }
  await write('A quiet room', 'A loud room')
  await undo(page)
  await expect(page.getByRole('button', { name: 'Purpose: A quiet room' })).toBeVisible()
  await write('A quiet room', 'A big room')
  await bo('PATCH', `/projects/${pid}`, { purpose: 'A small room' })
  await undo(page)
  await expect(foot(page)).toHaveText('Bo Berg changed this after you. Nothing was undone.')
  await expect(page.getByRole('button', { name: 'Purpose: A small room' })).toBeVisible()
})

/**
 * The page shows what it read: what Bo does after that it does not know of until its next write.
 */
test.describe('what a page did not show yet when somebody had changed it', () => {
  test('is put back, of one task and of several', async ({ page, browser }) => {
    const { team, ada, bo } = await withBo(page, browser)
    const pid = await project(ada, 'Office')
    const ids: string[] = []
    for (const title of ['Order', 'Paint', 'Sweep']) ids.push(await task(ada, pid, title))
    const statuses = () => Promise.all(ids.map((id) => statusOf(ada, id)))
    await openTeamTree(page, team, pid, 'Sweep')
    await bo('PATCH', `/tasks/${ids[0]}`, { status: 'in_progress' })
    await finish(page, 'Order')
    await expect.poll(statuses).toEqual(['done', 'todo', 'todo'])
    await undo(page)
    await expect.poll(statuses).toEqual(['in_progress', 'todo', 'todo'])

    await openTeamTree(page, team, pid, 'Sweep')
    await bo('PATCH', `/tasks/${ids[1]}`, { status: 'in_progress' })
    await pick(page, 'Paint', 'Sweep')
    await page.getByRole('button', { name: 'Mark done' }).click()
    await expect(foot(page)).toContainText('2 tasks done')
    await undo(page)
    await expect.poll(statuses).toEqual(['in_progress', 'in_progress', 'todo'])
  })

  test('is where a moved task goes back to, each of several too', async ({ page, browser }) => {
    const { team, ada, bo } = await withBo(page, browser)
    const pid = await project(ada, 'Office')
    await project(ada, 'Garden')
    const attic = await project(ada, 'Attic')
    const ids: string[] = []
    for (const title of ['House', 'Order', 'Paint', 'Sweep']) ids.push(await task(ada, pid, title))
    const [house, order, paint, sweep] = ids as [string, string, string, string]
    const placeOf = async (id: string) => {
      const { projectId, parentId } = await read(ada, id)
      return { projectId, parentId }
    }
    await openTeamTree(page, team, pid, 'Sweep')
    await bo('PATCH', `/tasks/${order}`, { projectId: attic, parentId: null })
    await bo('PATCH', `/tasks/${paint}`, { projectId: pid, parentId: house })
    await pick(page, 'Order', 'Paint', 'Sweep')
    await pickOne(page, 'Move to…', 'Garden')
    await expect(foot(page)).toContainText('3 tasks moved to Garden')
    await undo(page)
    await expect.poll(() => placeOf(order)).toEqual({ projectId: attic, parentId: null })
    expect(await placeOf(paint)).toEqual({ projectId: pid, parentId: house })
    expect(await placeOf(sweep)).toEqual({ projectId: pid, parentId: null })

    // The same of one, by its own Move to….
    await page.goto(`/t/${team}/tasks/${sweep}`)
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0)
    await bo('PATCH', `/tasks/${sweep}`, { projectId: pid, parentId: house })
    await taskMore(page, 'Move to…')
    await page
      .getByRole('dialog', { name: /^Move “/ })
      .getByRole('option', { name: 'Garden' })
      .click()
    await expect(foot(page)).toContainText('Moved to Garden')
    await undo(page)
    await expect.poll(() => placeOf(sweep)).toEqual({ projectId: pid, parentId: house })
  })

  test('is the stage that a moved task and its subtask get again, or none', async ({
    page,
    browser,
  }) => {
    const { team, ada, bo } = await withBo(page, browser)
    const pid = await project(ada, 'Office')
    await project(ada, 'Garden')
    const { stages } = await ada<{ stages: { id: string }[] }>('PUT', `/projects/${pid}/stages`, {
      stages: [{ name: 'Chosen' }],
    })
    const stageId = stages[0]!.id
    const ids: string[] = []
    for (const [title, parent, staged] of [
      ['House', null, true],
      ['Roof', 0, true],
      ['Door', 0, false],
      ['Shed', null, true],
    ] as const) {
      const more = { ...(parent === null ? {} : { parentId: ids[parent] }) }
      const id = await task(ada, pid, title, more)
      if (staged) await ada('PATCH', `/tasks/${id}`, { stageId })
      ids.push(id)
    }
    const [house, roof, door, shed] = ids as [string, string, string, string]
    const staged = async () => {
      const all = await Promise.all(ids.map((id) => read(ada, id)))
      return all.map((t) => (t.projectId === pid ? t.stageId : 'away'))
    }
    const given: string[] = []
    page.on('request', (r) => {
      const body = r.method() === 'PATCH' ? (r.postDataJSON() as { stageId?: string }) : {}
      if (body.stageId) given.push(r.url().split('/').at(-1)!)
    })
    const without = (id: string) => bo('PATCH', `/tasks/${id}`, { stageId: null })

    await openTeamTree(page, team, pid, 'Shed')
    for (const id of [house, roof, shed]) await without(id)
    await bo('PATCH', `/tasks/${door}`, { stageId })
    await pick(page, 'House', 'Shed')
    await pickOne(page, 'Move to…', 'Garden')
    await expect(foot(page)).toContainText('2 tasks moved to Garden')
    await undo(page)
    await expect.poll(staged).toEqual([null, null, stageId, null])
    await expect.poll(() => given).toEqual([door])
    await expect(foot(page)).toHaveCount(0)
    expect(await staged()).toEqual([null, null, stageId, null])

    // The same of one, by its own Move to….
    for (const id of [house, roof]) await ada('PATCH', `/tasks/${id}`, { stageId })
    await without(door)
    await openTeamTree(page, team, pid, 'Shed')
    await openRow(page, 'House')
    for (const id of [house, roof]) await without(id)
    await bo('PATCH', `/tasks/${door}`, { stageId })
    given.length = 0
    await taskMore(page, 'Move to…')
    await page
      .getByRole('dialog', { name: /^Move “/ })
      .getByRole('option', { name: 'Garden' })
      .click()
    await expect(foot(page)).toContainText('Moved to Garden')
    await undo(page)
    await expect.poll(() => given).toEqual([door])
    await expect.poll(staged).toEqual([null, null, stageId, null])
  })

  test('is what a row dragged under another gives back, its own and that one’s', async ({
    page,
    browser,
  }) => {
    const { team, ada, bo } = await withBo(page, browser)
    const pid = await project(ada, 'Office')
    const { stages } = await ada<{ stages: { id: string }[] }>('PUT', `/projects/${pid}/stages`, {
      stages: [{ name: 'Chosen' }],
    })
    const stageId = stages[0]!.id
    const pack = await task(ada, pid, 'Pack')
    const boxes = await task(ada, pid, 'Boxes')
    await openTeamTree(page, team, pid, 'Boxes')
    await bo('PATCH', `/tasks/${pack}`, { status: 'in_progress' })
    await bo('PATCH', `/tasks/${boxes}`, { stageId })
    await moveUnder(page, 'Boxes')
    await expect.poll(async () => (await read(ada, boxes)).parentId).toBe(pack)
    await expect(async () => {
      await foot(page).getByRole('button', { name: 'Undo' }).click({ timeout: 500 })
    }).toPass()
    await expect.poll(async () => (await read(ada, boxes)).parentId).toBeNull()
    await expect.poll(() => statusOf(ada, pack)).toBe('in_progress')
    expect(await read(ada, boxes)).toMatchObject({ stageId })
  })

  test('is put back of a meeting and of a project', async ({ page, browser }) => {
    const { team, ada, bo } = await withBo(page, browser)
    const day = dayOffset(1)
    const { meetingId } = await ada<{ meetingId: string }>('POST', '/meetings', {
      title: 'Dentist',
      startsLocal: `${day}T09:00`,
      timeZone: 'UTC',
      durationMinutes: 30,
    })
    const heading = page.getByRole('heading', { level: 1 })
    const rename = async (from: string, to: string) => {
      await heading.getByRole('button', { name: from, exact: true }).click()
      await page.getByRole('textbox', { name: 'Name', exact: true }).fill(to)
      await page.keyboard.press('Enter')
      await expect(foot(page).getByRole('button', { name: 'Undo' })).toBeVisible()
    }
    await page.goto(`/t/${team}/meetings/${meetingId}`)
    await expect(heading).toHaveText('Dentist')
    await bo('PATCH', `/meetings/${meetingId}`, { title: 'Dentist, with the forms' })
    await rename('Dentist', 'Doctor')
    await undo(page)
    await expect(heading).toHaveText('Dentist, with the forms')

    const pid = await project(ada, 'Office')
    await page.goto(`/t/${team}/projects/${pid}`)
    await expect(heading).toHaveText('Office')
    await bo('PATCH', `/projects/${pid}`, { name: 'The new office' })
    await rename('Office', 'Studio')
    await undo(page)
    await expect(heading).toHaveText('The new office')
  })
})

test('a repeating task is open again beside the next one, which somebody has changed', async ({
  page,
  browser,
}) => {
  const { team, ada, bo } = await withBo(page, browser)
  const pid = await project(ada, 'Office')
  const repeat = { kind: 'rule', rule: 'FREQ=WEEKLY' }
  const id = await task(ada, pid, 'Water the plants', { scheduledOn: dayOffset(0), repeat })
  const nextOf = async () => (await ada<{ nextId: string | null }>('GET', `/tasks/${id}`)).nextId
  await openTeamTree(page, team, pid, 'Water the plants')
  await finish(page, 'Water the plants')
  await expect.poll(nextOf).not.toBeNull()
  await bo('PATCH', `/tasks/${await nextOf()}`, { title: 'Water the ferns' })
  await undo(page)
  await expect(foot(page)).toHaveText(
    '“Water the plants” is open again. The next one stays too: Bo Berg changed it.',
  )
  expect(await statusOf(ada, id)).toBe('todo')

  // And of several.
  const paint = await task(ada, pid, 'Paint')
  const hedge = await task(ada, pid, 'Trim the hedge', { scheduledOn: dayOffset(0), repeat })
  const following = async () =>
    (await ada<{ nextId: string | null }>('GET', `/tasks/${hedge}`)).nextId
  await openTeamTree(page, team, pid, 'Trim the hedge')
  await pick(page, 'Paint', 'Trim the hedge')
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(foot(page)).toContainText('2 tasks done')
  await bo('PATCH', `/tasks/${await following()}`, { title: 'Trim the tree' })
  await undo(page)
  await expect(foot(page)).toHaveText(
    '“Trim the hedge” is open again. The next one stays too: Bo Berg changed it.',
  )
  expect([await statusOf(ada, hedge), await statusOf(ada, paint)]).toEqual(['todo', 'todo'])
})

test('in the private workspace no request says what it left', async ({ page }) => {
  await registerFreshUser(page)
  const ask = asking(page, null)
  const pid = await project(ask, 'P')
  const ids = [await task(ask, pid, 'one'), await task(ask, pid, 'two')]
  const sent: string[] = []
  page.on('request', (r) => {
    if (['PATCH', 'DELETE'].includes(r.method())) sent.push(`${r.url()} ${r.postData() ?? ''}`)
  })
  await openTree(page, pid)
  await finish(page, 'one')
  await expect.poll(() => statusOf(ask, ids[0]!)).toBe('done')
  await undo(page)
  await expect.poll(() => statusOf(ask, ids[0]!)).toBe('todo')
  await pick(page, 'one', 'two')
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(foot(page)).toContainText('2 tasks done')
  await undo(page)
  await expect.poll(() => Promise.all(ids.map((id) => statusOf(ask, id)))).toEqual(['todo', 'todo'])
  await openRow(page, 'one')
  expect(sent.length).toBeGreaterThanOrEqual(6)
  expect(sent.filter((each) => /ifStill|untouched/.test(each))).toEqual([])
})
