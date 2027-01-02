import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Locator, type Page, type Request } from '@playwright/test'
import {
  allSeen,
  comeBack,
  editorText,
  hideTab,
  joinTeam,
  makeTeam,
  nameAccount,
  pickDay,
  registerFreshUser,
  signInElsewhere,
  taskNotes,
  test,
  WEB,
} from './helpers'

// What one member changes shows on the open page of another by itself, and takes nothing out of
// the hands of whoever works there. The page's own clock is moved on, so that a turn takes no time.

const TURN = 20_000

/** Owen asks the API for `team`, or for his private workspace. */
const asking =
  (page: Page, team: string | null) =>
  async <T = { id: string }>(method: string, path: string, data?: object): Promise<T> => {
    const res = await page.request.fetch(`/api/v1${path}`, {
      method,
      headers: { ...WEB, ...(team ? { [WORKSPACE_HEADER]: team } : {}) },
      ...(data ? { data } : {}),
    })
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true)
    return (res.status() === 204 ? null : await res.json()) as T
  }

type NewContext = (options?: object) => Promise<{ newPage: () => Promise<Page> }>

/** Robin's page, and Owen, who is in a team of his and only asks the API unless he opens a page. */
async function twoMembers(page: Page, newContext: NewContext, baseURL: string | undefined) {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page)
  const his = await (await newContext({ baseURL: baseURL! })).newPage()
  await registerFreshUser(his, '/')
  await nameAccount(his, 'Owen Park')
  await joinTeam(his, team, '2026-12-04T10:00:00Z')
  await page.clock.install()
  return { team, his, owen: asking(his, team), robin: asking(page, team) }
}

/** A project of the team with these tasks, in this order; gives their ids by name. */
async function project(ask: ReturnType<typeof asking>, titles: readonly string[]) {
  const { id } = await ask('POST', '/projects', { name: 'Flat' })
  const tasks: Record<string, string> = {}
  for (const title of titles)
    tasks[title] = (await ask('POST', '/tasks', { projectId: id, title })).id
  return { id, tasks }
}

/** When each page last asked for something or was answered, and how much is on its way. */
const traffic = new WeakMap<Page, { onItsWay: number; at: number }>()
function watchTraffic(page: Page) {
  const now = { onItsWay: 0, at: performance.now() }
  traffic.set(page, now)
  const count = (by: number) => () => {
    now.onItsWay += by
    now.at = performance.now()
  }
  page.on('request', count(1))
  page.on('requestfinished', count(-1))
  page.on('requestfailed', count(-1))
}

/** All that the page asked for is in, and what it asked for after that. */
async function answered(page: Page) {
  if (!traffic.has(page)) watchTraffic(page)
  const now = traffic.get(page)!
  await expect
    .poll(() => now.onItsWay <= 0 && performance.now() - now.at > 300, { timeout: 15_000 })
    .toBe(true)
}

/** The page is open and has read all it shows. */
async function opened(page: Page, path: string) {
  await page.goto(path)
  await page.waitForLoadState('networkidle')
  watchTraffic(page)
}

/** A turn comes on the page, and with it what it reads; nobody has touched it meanwhile. */
async function aTurn(page: Page) {
  await page.clock.runFor(TURN + 1000)
  await answered(page)
  await page.clock.runFor(1000)
}

/** What the page asks of the API from now on. */
function asked(page: Page): Request[] {
  const all: Request[] = []
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/v1/')) all.push(r)
  })
  return all
}

const row = (page: Page, title: string) =>
  page.getByRole('main').getByRole('listitem').filter({ hasText: title })
const handle = (page: Page, title: string) =>
  page.getByRole('button', { name: `Task: ${title}`, exact: true })
const topOf = async (at: Locator) => (await at.boundingBox())!.y

test('a new task, a new name and a removed task show within 20 seconds', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, his, robin } = await twoMembers(page, newContext, baseURL)
  const { id, tasks } = await project(robin, ['Paint', 'Book the van'])
  // His page has the real clock, and nothing is done to it.
  await opened(his, `/t/${team}/projects/${id}`)
  await robin('POST', '/tasks', { projectId: id, title: 'Buy keys' })
  await robin('PATCH', `/tasks/${tasks['Paint']}`, { title: 'Paint the hall' })
  await robin('DELETE', `/tasks/${tasks['Book the van']}`)
  await expect(row(his, 'Buy keys')).toBeVisible({ timeout: TURN + 3000 })
  await expect(row(his, 'Paint the hall')).toBeVisible()
  await expect(row(his, 'Book the van')).toHaveCount(0)
})

test('an account with no team asks for nothing by itself; one in a team does in both hubs', async ({
  page,
  newContext,
  baseURL,
}) => {
  test.slow()
  const alone = await (await newContext({ baseURL: baseURL! })).newPage()
  await registerFreshUser(alone, '/')
  await alone.clock.install()
  for (const path of ['/', '/today', '/notes', '/projects']) {
    await opened(alone, path)
    const sent = asked(alone)
    await alone.clock.runFor(2 * 60_000)
    await allSeen(alone)
    expect(sent.map((r) => new URL(r.url()).pathname)).toEqual(['/api/v1/auth/registration'])
  }

  const { team } = await twoMembers(page, newContext, baseURL)
  for (const path of ['/', `/t/${team}/`]) {
    await opened(page, path)
    const sent = asked(page)
    await aTurn(page)
    const paths = sent.map((r) => new URL(r.url()).pathname)
    expect(paths.length).toBeGreaterThan(0)
    expect(paths.filter((p) => p.includes('/auth/'))).toEqual([])
    expect(new Set(sent.map((r) => r.method()))).toEqual(new Set(['GET']))
    page.removeAllListeners('request')
  }
})

test('a hidden page asks for nothing, and is up to date when it is come back to', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id } = await project(owen, ['Paint'])
  await opened(page, `/t/${team}/projects/${id}`)
  await hideTab(page)
  const sent = asked(page)
  await owen('POST', '/tasks', { projectId: id, title: 'Buy keys' })
  await page.clock.runFor(10 * TURN)
  await allSeen(page)
  expect(sent).toHaveLength(1)
  await page.evaluate(() => Reflect.deleteProperty(document, 'visibilityState'))
  await comeBack(page)
  await expect(row(page, 'Buy keys')).toBeVisible()
})

test('a computer that slept for a night asks for its list once as it wakes', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  await opened(page, `/t/${team}/tasks`)
  await page.clock.runFor(3000)
  const sent = asked(page)
  await project(owen, ['Paint'])
  await page.clock.fastForward('08:00:00')
  await page.clock.runFor(2000)
  await expect(page.getByRole('main')).toContainText('Paint')
  await answered(page)
  expect(sent.filter((r) => r.url().endsWith('/tasks?view=all'))).toHaveLength(1)
})

test('a note that one reads shows what the other writes; written by both, it keeps the words of both', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, his, owen } = await twoMembers(page, newContext, baseURL)
  const { id } = await owen('POST', '/notes', { title: 'Keys', body: 'First line' })
  const text = (p: Page) => p.getByRole('main').getByRole('textbox', { name: 'Note', exact: true })
  for (const p of [page, his]) await opened(p, `/t/${team}/notes/${id}`)
  await his.getByText('First line').click()
  await his.keyboard.press('ControlOrMeta+End')
  await his.keyboard.type(' and his')
  const stored = async () => (await owen<{ body: string }>('GET', `/notes/${id}`)).body
  await expect.poll(stored).toBe('First line and his')
  await aTurn(page)
  await expect(page.getByRole('main')).toContainText('First line and his')

  await page.getByText('First line').click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Mi')
  await his.keyboard.type(', twice')
  await expect.poll(stored).toContain('twice')
  await aTurn(page)
  await expect.poll(() => editorText(text(page))).toContain('First line and his, twice')
  // The cursor is where it was, and the focus with it.
  await page.keyboard.type('ne')
  await expect.poll(stored).toBe('First line and his, twice\nMine')
  expect(await editorText(text(page))).toBe('First line and his, twice\nMine')
})

test('a menu that is open stays, with its row, until it is closed', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id, tasks } = await project(owen, ['Paint', 'Book the van'])
  await opened(page, `/t/${team}/projects/${id}`)
  await page.getByRole('button', { name: /^Status of “Book the van”/ }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  const at = await topOf(menu)
  await owen('DELETE', `/tasks/${tasks['Paint']}`)
  await owen('DELETE', `/tasks/${tasks['Book the van']}`)
  await aTurn(page)
  await aTurn(page)
  await expect(menu).toBeVisible()
  expect(await topOf(menu)).toBe(at)
  await page.keyboard.press('Escape')
  await page.clock.runFor(4000)
  await expect(row(page, 'Book the van')).toHaveCount(0)
  await expect(row(page, 'Paint')).toHaveCount(0)
})

test('what is typed in a box stays there, though its row is removed', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id } = await owen('POST', '/notes', { title: 'Keys', body: 'Bring them' })
  await opened(page, `/t/${team}/notes`)
  const side = page.getByRole('navigation', { name: 'Notes' })
  await side.getByRole('link', { name: 'Keys' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const box = side.getByRole('textbox', { name: 'Rename Keys' })
  await box.fill('Keys of the fl')
  await owen('DELETE', `/notes/${id}`)
  await aTurn(page)
  await aTurn(page)
  await expect(box).toBeFocused()
  await expect(box).toHaveValue('Keys of the fl')
  await page.keyboard.press('Escape')
  await page.clock.runFor(4000)
  await expect(side.getByRole('link', { name: 'Keys' })).toHaveCount(0)
})

test('a list that was scrolled stays where it is, and so does the focus', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const titles = Array.from({ length: 60 }, (_, i) => `Task ${String(i + 1).padStart(2, '0')}`)
  const { id, tasks } = await project(owen, titles)
  await opened(page, `/t/${team}/projects/${id}`)
  const mine = handle(page, 'Task 45')
  await mine.focus()
  const main = page.getByRole('main')
  expect(await main.evaluate((el) => el.scrollTop)).toBeGreaterThan(200)
  const at = await topOf(mine)
  for (const title of ['Task 01', 'Task 02', 'Task 03'])
    await owen('DELETE', `/tasks/${tasks[title]}`)
  await aTurn(page)
  await expect(row(page, 'Task 02')).toHaveCount(0)
  expect(Math.abs((await topOf(mine)) - at)).toBeLessThanOrEqual(1)
  await expect(mine).toBeFocused()

  // Its own row goes: the one before it has the focus then, and the keys go on from there.
  await owen('DELETE', `/tasks/${tasks['Task 45']}`)
  await aTurn(page)
  await expect(mine).toHaveCount(0)
  await page.clock.runFor(200)
  await expect(handle(page, 'Task 44')).toBeFocused()
})

test('a row that is being dragged is not taken from the hand', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id, tasks } = await project(owen, ['One', 'Two', 'Three'])
  await opened(page, `/t/${team}/projects/${id}`)
  await row(page, 'Three').hover()
  const [from, to] = [
    await handle(page, 'Three').boundingBox(),
    await handle(page, 'One').boundingBox(),
  ]
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2)
  await page.mouse.down()
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 10 })
  await owen('DELETE', `/tasks/${tasks['Two']}`)
  await aTurn(page)
  await aTurn(page)
  await expect(row(page, 'Two')).toHaveCount(1)
  const moved = page.waitForResponse((r) => r.request().method() !== 'GET' && r.ok())
  await page.mouse.up()
  await moved
  await aTurn(page)
  await expect(page.getByRole('main').getByRole('listitem')).toHaveText([/Three/, /One/])
})

test('a line with Undo stays, and its Undo still works', async ({ page, newContext, baseURL }) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id } = await project(owen, ['Paint', 'Book the van'])
  await opened(page, `/t/${team}/projects/${id}`)
  await page.getByRole('button', { name: /^Status of “Paint”/ }).click()
  await page.getByRole('menuitem', { name: 'Done', exact: true }).click()
  const undo = page.locator('[data-toast]').getByRole('button', { name: 'Undo' })
  await expect(undo).toBeVisible()
  await owen('POST', '/tasks', { projectId: id, title: 'Buy keys' })
  // Kept by the pointer, as by whoever is about to press it.
  await undo.hover()
  await aTurn(page)
  await expect(row(page, 'Buy keys')).toBeVisible()
  await undo.click()
  await expect(page.getByRole('button', { name: /^Status of “Paint”: To do/ })).toBeVisible()
})

test('while the server is away nothing is said and hardly anything is asked', async ({
  page,
  newContext,
  baseURL,
}) => {
  test.slow()
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id } = await project(owen, ['Paint'])
  for (const path of [`/projects/${id}`, '/', '/today']) {
    await opened(page, `/t/${team}${path}`)
    // The time of day goes on by itself.
    const said = async () => (await page.getByRole('main').innerText()).replace(/\d\d:\d\d/g, '')
    const before = await said()
    await page.route('**/api/v1/**', (route) => route.abort())
    const sent = asked(page)
    for (let i = 0; i < 9; i++) await aTurn(page)
    expect(await said()).toBe(before)
    await expect(page.locator('[data-toast]')).toHaveCount(0)
    expect(sent.length).toBeGreaterThan(0)
    expect(sent.length).toBeLessThanOrEqual(5)
    await page.unroute('**/api/v1/**')
    page.removeAllListeners('request')
  }
})

test('a note that is open says that it was deleted', async ({ page, newContext, baseURL }) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id } = await owen('POST', '/notes', { title: 'Keys', body: 'Bring them' })
  await opened(page, `/t/${team}/notes/${id}`)
  await owen('DELETE', `/notes/${id}`)
  await aTurn(page)
  await expect(page.locator('[data-deleted-notice]')).toContainText('This note was deleted')
})

test('notes are not taken away while they are written in, though their task is', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id, tasks } = await project(owen, ['Paint', 'Book the van'])
  await opened(page, `/t/${team}/projects/${id}?task=${tasks['Paint']}`)
  const notes = await taskNotes(page)
  await notes.click()
  await page.keyboard.type('Two coats')
  const saved = async () => (await owen<{ notes: string }>('GET', `/tasks/${tasks['Paint']}`)).notes
  await page.clock.runFor(1000)
  await expect.poll(saved).toBe('Two coats')
  await owen('DELETE', `/tasks/${tasks['Paint']}`)
  await aTurn(page)
  await expect(notes).toBeFocused()
  await page.keyboard.type(', white')
  expect(await editorText(notes)).toBe('Two coats, white')
  // Not saved any more, which the pane says: it stays with the words.
  await aTurn(page)
  await aTurn(page)
  expect(await editorText(notes)).toBe('Two coats, white')
})

const pane = (page: Page) => page.getByRole('dialog', { name: 'Task details' })
const withinPane = (page: Page) => pane(page).evaluate((el) => el.contains(document.activeElement))

test('a task that is read stays open as another moves it, until it is closed', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id, tasks } = await project(owen, ['Paint', 'Book the van'])
  const garden = await owen('POST', '/projects', { name: 'Garden' })
  await opened(page, `/t/${team}/projects/${id}`)
  await row(page, 'Paint').locator('[data-row-title]').click()
  await expect(pane(page)).toBeVisible()
  await owen('PATCH', `/tasks/${tasks['Paint']}`, { projectId: garden.id, parentId: null })
  await aTurn(page)
  await expect(row(page, 'Paint')).toHaveCount(0)
  await expect(pane(page).locator('[data-detail-path]')).toHaveText('Garden')
  expect(await withinPane(page)).toBe(true)
  // It goes on by its own read.
  await owen('PATCH', `/tasks/${tasks['Paint']}`, { title: 'Paint the fence' })
  await aTurn(page)
  await expect(pane(page).locator('[data-detail-title]')).toHaveValue('Paint the fence')
  await page.keyboard.press('Escape')
  await expect(pane(page)).toHaveCount(0)
  await aTurn(page)
  await expect(pane(page)).toHaveCount(0)
})

test('a task that another moved stays open to who sets a day on it, or writes to another task', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id, tasks } = await project(owen, ['Paint', 'Book the van'])
  const garden = await owen('POST', '/projects', { name: 'Garden' })
  const toGarden = (title: string) =>
    owen('PATCH', `/tasks/${tasks[title]}`, { projectId: garden.id, parentId: null })
  await opened(page, `/t/${team}/projects/${id}?task=${tasks['Paint']}`)
  await toGarden('Paint')
  await pickDay(page, 'Planned', 'tomorrow')
  await answered(page)
  await expect(row(page, 'Paint')).toHaveCount(0)
  await expect(pane(page).locator('[data-detail-path]')).toHaveText('Garden')

  // The status of another task, changed here just before the read that misses the open one.
  await row(page, 'Book the van').locator('[data-row-title]').click()
  await expect(pane(page).locator('[data-detail-title]')).toHaveValue('Book the van')
  const order = await owen('POST', '/tasks', { projectId: id, title: 'Order' })
  await aTurn(page)
  await expect(row(page, 'Order')).toBeVisible()
  await toGarden('Book the van')
  await page.getByRole('button', { name: /^Status of “Order”/ }).click()
  await page.getByRole('menuitem', { name: 'Done', exact: true }).click()
  await answered(page)
  await expect(row(page, 'Book the van')).toHaveCount(0)
  await expect(pane(page).locator('[data-detail-path]')).toHaveText('Garden')
  expect((await owen<{ status: string }>('GET', `/tasks/${order.id}`)).status).toBe('done')
})

test('on the page with all tasks, one that another moves is open once, and said once as it goes', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { tasks } = await project(owen, ['Paint', 'Book the van'])
  const garden = await owen('POST', '/projects', { name: 'Garden' })
  await owen('POST', '/tasks', { projectId: garden.id, title: 'Mow' })
  await opened(page, `/t/${team}/tasks`)
  await row(page, 'Paint').locator('[data-row-title]').click()
  await expect(pane(page)).toBeVisible()
  await owen('PATCH', `/tasks/${tasks['Paint']}`, { projectId: garden.id, parentId: null })
  await aTurn(page)
  await expect(pane(page).locator('[data-detail-path]')).toHaveText('Garden')
  // None under it either, which its role does not show.
  await expect(page.locator('[role="dialog"][aria-label="Task details"]')).toHaveCount(1)
  expect(await withinPane(page)).toBe(true)

  const said: string[] = []
  await page.exposeFunction('heard', (text: string) => void said.push(text))
  await page.evaluate(() => {
    const foot = () => document.querySelector('[data-toast]')?.textContent ?? ''
    let last = foot()
    new MutationObserver(() => {
      const now = foot()
      if (now !== last && now) (window as unknown as { heard: (t: string) => void }).heard(now)
      last = now
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  await owen('DELETE', `/tasks/${tasks['Paint']}`)
  await aTurn(page)
  await expect(pane(page)).toHaveCount(0)
  await expect(page.locator('[data-toast]')).toHaveText('“Paint” was deleted.')
  await page.clock.runFor(30_000)
  await expect(page.locator('[data-toast]')).toHaveCount(0)
  expect(said).toEqual(['“Paint” was deleted.'])
})

test('a filter of the person’s own that leaves the open task out closes it', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { tasks } = await project(owen, ['Paint', 'Paint the fence'])
  await owen('PATCH', `/tasks/${tasks['Paint the fence']}`, { status: 'in_progress' })
  await opened(page, `/t/${team}/tasks?q=paint`)
  const list = page.locator('[data-found-tasks]')
  await list.getByText('Paint', { exact: true }).click()
  await expect(pane(page).locator('[data-detail-title]')).toHaveValue('Paint')
  await page.getByRole('searchbox', { name: 'Find a task' }).fill('paint the')
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(pane(page)).toHaveCount(0)
  await expect(page).not.toHaveURL(/task=/)
})

test('a task that the person moves or deletes themselves closes', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id, tasks } = await project(owen, ['Paint', 'Book the van', 'Order'])
  const garden = await owen('POST', '/projects', { name: 'Garden' })
  await opened(page, `/t/${team}/projects/${id}?task=${tasks['Paint']}`)
  const more = async (name: string) => {
    await pane(page).getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name }).click()
  }
  await more('Move to…')
  await page
    .getByRole('dialog', { name: /^Move “/ })
    .getByRole('option', { name: 'Garden' })
    .click()
  await expect(pane(page)).toHaveCount(0)
  await expect(page.locator('[data-toast]')).toContainText('Moved to Garden')

  // One that stayed as another moved it closes as it is deleted here.
  await aTurn(page)
  await row(page, 'Book the van').locator('[data-row-title]').click()
  await expect(pane(page)).toBeVisible()
  await owen('PATCH', `/tasks/${tasks['Book the van']}`, { projectId: garden.id, parentId: null })
  await aTurn(page)
  await expect(pane(page).locator('[data-detail-path]')).toHaveText('Garden')
  await more('Delete')
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Delete/ })
    .click()
  await expect(pane(page)).toHaveCount(0)
  await expect(page.locator('[data-toast]').getByRole('button', { name: 'Undo' })).toBeVisible()
})

test('a task that another deletes closes, and the foot says so after what it has to say', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id, tasks } = await project(owen, ['Paint', 'Book the van'])
  await opened(page, `/t/${team}/projects/${id}`)
  await page.getByRole('button', { name: /^Status of “Book the van”/ }).click()
  await page.getByRole('menuitem', { name: 'Done', exact: true }).click()
  const foot = page.locator('[data-toast]')
  const undo = foot.getByRole('button', { name: 'Undo' })
  await row(page, 'Paint').locator('[data-row-title]').click()
  await expect(pane(page)).toBeVisible()
  await undo.hover()
  await owen('DELETE', `/tasks/${tasks['Paint']}`)
  await aTurn(page)
  await expect(pane(page)).toHaveCount(0)
  await expect(undo).toBeVisible()
  // No other task has the keys.
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await page.mouse.move(5, 5)
  await page.clock.runFor(12_000)
  await expect(foot).toHaveText('“Paint” was deleted.')
})

test('who thinks for a while in the notes of a task goes on in them', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, owen } = await twoMembers(page, newContext, baseURL)
  const { id, tasks } = await project(owen, ['Paint', 'Book the van'])
  const garden = await owen('POST', '/projects', { name: 'Garden' })
  await opened(page, `/t/${team}/projects/${id}?task=${tasks['Paint']}`)
  const notes = await taskNotes(page)
  await notes.click()
  await page.keyboard.type('Two coats')
  const task = (title: string) =>
    owen<{ notes: string; status: string }>('GET', `/tasks/${tasks[title]}`)
  await page.clock.runFor(1000)
  await expect.poll(async () => (await task('Paint')).notes).toBe('Two coats')
  await owen('PATCH', `/tasks/${tasks['Paint']}`, { projectId: garden.id, parentId: null })
  const was = await task('Book the van')
  await aTurn(page)
  await aTurn(page)
  await aTurn(page)
  await expect(notes).toBeFocused()
  await page.keyboard.type(' xd')
  await page.clock.runFor(1000)
  await expect.poll(async () => (await task('Paint')).notes).toBe('Two coats xd')
  expect(await task('Book the van')).toEqual(was)
})

test('a text that is not saved stays as its writer is taken out, and the team is asked no more', async ({
  page,
  newContext,
  baseURL,
}) => {
  const { team, his, robin, owen } = await twoMembers(page, newContext, baseURL)
  const { id } = await owen('POST', '/notes', { title: 'Keys', body: 'First line' })
  const me = await asking(his, null)<{ id: string }>('GET', '/auth/me')
  await his.clock.install()
  await opened(his, `/t/${team}/notes/${id}`)
  await his.route('**/api/v1/**', (route) =>
    route.request().method() === 'GET' ? route.fallback() : route.abort(),
  )
  await his.getByText('First line').click()
  await his.keyboard.press('ControlOrMeta+End')
  await his.keyboard.type(' and his')
  await his.clock.runFor(1000)
  await robin('DELETE', `/teams/this/members/${me.id}`)
  await aTurn(his)
  await expect(his.locator('[data-out-of-team]')).toContainText('This text is not saved.')
  const sent = asked(his)
  await aTurn(his)
  await aTurn(his)
  await expect(his.getByRole('main')).toContainText('First line and his')
  expect(sent.map((r) => `${r.method()} ${r.url()}`)).toEqual([])
})

for (const where of ['the private workspace', 'a page of the team'])
  test(`another account that signs in beside ${where} changes nothing on it`, async ({
    page,
    newContext,
    baseURL,
  }) => {
    const { team, owen } = await twoMembers(page, newContext, baseURL)
    const { id } = await project(owen, ['Paint'])
    const path = where === 'a page of the team' ? `/t/${team}/projects/${id}` : '/projects'
    await opened(page, path)
    const before = await page.getByRole('main').innerText()
    await signInElsewhere(page)
    await asking(page, null)('POST', '/projects', { name: 'Theirs' })
    const sent = asked(page)
    await aTurn(page)
    await aTurn(page)
    expect(sent.length).toBeGreaterThan(0)
    expect(await page.getByRole('main').innerText()).toBe(before)
    expect(new URL(page.url()).pathname).toBe(path)
  })
