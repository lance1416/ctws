import { expect, test, type Page } from '@playwright/test'
import {
  isMove,
  makeProject,
  makeTask,
  openProject,
  openTree,
  recordMoves,
  registerFreshUser,
  routeMoves,
  seedTasks,
  serverParents,
  serverTask,
  serverTasks,
  startProject,
  submitCreate,
  taskMoved,
  navLink,
  WEB,
} from './helpers'
import { dayOffset } from './days'

type RouteUrl = Parameters<Page['route']>[0]

/**
 * A project's task list. The task module answers it at `GET /api/v1/tasks?projectId=<id>` (the
 * project belongs to the shell, so it is a filter rather than a path segment), and a URL glob
 * cannot express a query parameter -- hence a predicate.
 */
const TASK_LIST: RouteUrl = (url) =>
  url.pathname === '/api/v1/tasks' && url.searchParams.has('projectId')

// The line at the foot; dnd-kit keeps a live region of its own beside it.
const foot = (page: Page) => page.locator('[data-toast]')
/** The row's drag handle and keyboard focus carrier; its accessible name is the task title. */
const handle = (page: Page, title: string) =>
  page.getByRole('button', { name: `Task: ${title}`, exact: true })

/** What dnd-kit tells a screen reader through a drag; the Web links block's region stays empty. */
const heard = (page: Page) => page.locator('[id^="DndLiveRegion"]').filter({ hasText: /./ })

/** Resolves when a move request has been answered successfully, i.e. it is persisted. */
function movePersisted(page: Page) {
  return page.waitForResponse((r) => isMove(r.request()) && r.ok())
}

/** Adds a root task through the new-task box and waits until it shows. */
async function addTask(page: Page, title: string) {
  await submitCreate(page, 'New task', title)
  await expect(page.getByPlaceholder('New task')).toHaveValue('')
  await expect(page.getByRole('listitem').filter({ hasText: title })).toBeVisible()
}

/** Creates a project with three root tasks and returns its url. */
async function seedProject(page: Page) {
  const url = await startProject(page)
  for (const title of ['one', 'two', 'three']) await addTask(page, title)
  await expect(page.getByRole('listitem')).toHaveCount(3)
  return url
}

/** Drags one handle onto another with real pointer events. */
async function dragOnto(page: Page, from: string, to: string) {
  // Both ends have to be on screen before the boxes are read: the pointer cannot be moved to a
  // coordinate outside the viewport, and a dozen 44px rows do not fit under the header at the
  // default height.
  await handle(page, to).scrollIntoViewIfNeeded()
  await handle(page, from).scrollIntoViewIfNeeded()
  const a = await handle(page, from).boundingBox()
  const b = await handle(page, to).boundingBox()
  await page.mouse.move(a!.x + a!.width / 2, a!.y + a!.height / 2)
  await page.mouse.down()
  // dnd-kit needs a few intermediate moves before it treats this as a drag.
  await page.mouse.move(b!.x + b!.width / 2, b!.y + b!.height / 2, { steps: 10 })
  await page.mouse.up()
}

const depthOf = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title })

test('a reorder survives a reload', async ({ page }) => {
  await registerFreshUser(page)
  const url = await seedProject(page)

  const rows = page.getByRole('listitem')
  await expect(rows).toHaveText([/one/, /two/, /three/])

  // Keyboard reorder: the same drop.ts path the pointer drag uses, and deterministic in a test.
  await handle(page, 'three').focus()
  const persisted = movePersisted(page)
  await page.keyboard.press('Alt+ArrowUp')
  await expect(rows).toHaveText([/one/, /three/, /two/])
  await persisted

  await page.goto(url)
  await expect(page.getByRole('listitem')).toHaveText([/one/, /three/, /two/])
})

test('indenting makes a task the child of the row above and survives a reload', async ({
  page,
}) => {
  await registerFreshUser(page)
  const url = await seedProject(page)

  await handle(page, 'two').focus()
  const persisted = movePersisted(page)
  await page.keyboard.press('Alt+ArrowRight')
  await persisted

  await page.goto(url)
  await expect(depthOf(page, 'two')).toHaveAttribute('data-depth', '2')
  // The parent, not just the depth: a move under `three` would also be depth 2.
  expect(await serverParents(page, url)).toEqual({ one: null, two: 'one', three: null })
})

test('outdenting makes a child a sibling of its parent', async ({ page }) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await seedTasks(page, url, [
    ['one', null],
    ['two', 'one'],
    ['three', null],
  ])

  await handle(page, 'two').focus()
  const persisted = movePersisted(page)
  await page.keyboard.press('Alt+ArrowLeft')
  await persisted

  await expect(depthOf(page, 'two')).toHaveAttribute('data-depth', '1')
  expect(await serverParents(page, url)).toEqual({ one: null, two: null, three: null })
  await expect(page.getByRole('listitem')).toHaveText([/one/, /two/, /three/])
})

test('Tab leaves the tree instead of being captured by it', async ({ page }) => {
  await registerFreshUser(page)
  await seedProject(page)
  const moves = recordMoves(page)

  await handle(page, 'one').focus()
  await page.keyboard.press('Tab')
  // Focus moved on and nothing was reorganised: the tree is one tab stop (a roving tabindex), so
  // Tab leaves the tree altogether, and is bound to nothing inside it.
  await expect(handle(page, 'one')).not.toBeFocused()
  await expect(handle(page, 'two')).not.toBeFocused()
  expect(await page.evaluate(() => !!document.activeElement?.closest('[data-task-tree]'))).toBe(
    false,
  )
  await expect(page.getByRole('listitem')).toHaveText([/one/, /two/, /three/])
  expect(moves).toEqual([])
})

// A 409 must roll the optimistic update back, and the optimistic update must
// have happened in the first place. Both halves are pinned here by holding the requests open:
//  - the move request is held, so the transient (optimistic) order is observable;
//  - the task-list refetch is held, because it would repaint the true order whether or not the
//    rollback ran, and this test would pass without the rollback.
test('a move shows at once, and a rejected one rolls back visibly', async ({ page }) => {
  await registerFreshUser(page)
  const url = await seedProject(page)
  const rows = page.getByRole('listitem')

  let releaseList!: () => void
  const listGate = new Promise<void>((resolve) => (releaseList = resolve))
  await page.route(TASK_LIST, async (route) => {
    await listGate
    await route.continue()
  })

  let releaseMove!: () => void
  const moveGate = new Promise<void>((resolve) => (releaseMove = resolve))
  const unrouteMoves = await routeMoves(page, async (route) => {
    await moveGate
    await route.fulfill({
      status: 409,
      contentType: 'application/problem+json',
      body: JSON.stringify({ type: 'about:blank', title: 'Conflict', status: 409 }),
    })
  })

  await handle(page, 'three').focus()
  await page.keyboard.press('Alt+ArrowUp')

  // The server has not answered, yet the row has moved: this is the optimistic update.
  await expect(rows).toHaveText([/one/, /three/, /two/])
  await expect(foot(page)).toContainText('Moved')

  releaseMove()
  // The refusal is said rather than silent. Asserted before the order: once it shows, the move
  // has failed and the rollback has had its chance to run.
  await expect(foot(page)).toHaveText('Conflict')
  await expect(rows).toHaveText([/one/, /two/, /three/])

  await unrouteMoves()
  releaseList()
  await page.goto(url)
  await expect(page.getByRole('listitem')).toHaveText([/one/, /two/, /three/])
})

test('a captured task shows up in the inbox tree', async ({ page }) => {
  await registerFreshUser(page)
  await submitCreate(page, 'Capture…', '买咩6')
  await navLink(page, 'Projects').click()
  await openProject(page, 'Inbox')
  await expect(page.getByRole('listitem').filter({ hasText: '买咩6' })).toBeVisible()
})

test('a pointer drag up reorders the tree', async ({ page }) => {
  await registerFreshUser(page)
  const url = await seedProject(page)
  const rows = page.getByRole('listitem')

  const persisted = movePersisted(page)
  await dragOnto(page, 'three', 'one')

  await expect(rows).toHaveText([/three/, /one/, /two/])
  await expect(heard(page)).toHaveText('three moved to 1 of 3.')
  await persisted
  // Persisted, not just optimistic: the order must survive a reload.
  await page.goto(url)
  await expect(page.getByRole('listitem')).toHaveText([/three/, /one/, /two/])
})

test('a drag at the name moves the row and selects no text; the foot says what it changed', async ({
  page,
}) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  const ids = await seedTasks(page, url, [
    ['Pack the books', null],
    ['Find boxes', null],
  ])
  const books = ids.get('Pack the books')!
  await page.request.patch(`/api/v1/tasks/${books}`, {
    headers: WEB,
    data: { status: 'in_progress' },
  })
  await page.reload()
  const name = (title: string) => page.locator('[data-row-title]').filter({ hasText: title })
  const from = (await name('Find boxes').boundingBox())!
  await page.mouse.move(from.x + 10, from.y + from.height / 2)
  await page.mouse.down()
  // Sideways alone: one level in, under the row above.
  await page.mouse.move(from.x + 40, from.y + from.height / 2, { steps: 8 })
  const persisted = movePersisted(page)
  await page.mouse.up()
  await persisted
  expect(await page.evaluate(() => getSelection()!.toString())).toBe('')
  // It moved, and did not open.
  await expect(page.getByRole('complementary', { name: 'Task details' })).toHaveCount(0)
  await expect(depthOf(page, 'Find boxes')).toHaveAttribute('data-depth', '2')
  await expect(foot(page)).toContainText('Moved. “Pack the books” is no longer in progress')
  const given = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().endsWith(`/tasks/${books}`),
  )
  // The click that ends a drag is held back for a moment, and one that comes at once with it.
  await expect(async () => {
    await foot(page).getByRole('button', { name: 'Undo' }).click({ timeout: 500 })
    await expect(depthOf(page, 'Find boxes')).toHaveAttribute('data-depth', '1', { timeout: 500 })
  }).toPass()
  await given
  const status = page.getByRole('button', { name: 'Status of “Pack the books”: In progress' })
  await expect(status).toBeVisible()

  // A first subtask written under it takes the same, and says so.
  await depthOf(page, 'Pack the books').hover()
  await page.getByRole('button', { name: 'Add a subtask to “Pack the books”' }).click()
  await page.keyboard.type('Buy tape')
  await page.keyboard.press('Enter')
  await expect(foot(page)).toContainText('Added. “Pack the books” is no longer in progress')
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(status).toBeVisible()
  await expect(name('Buy tape')).toHaveCount(0)
})

// Dragging down must land after the target's whole visible block. With a childless target the
// slot is the same either way, so the target here has a child: landing between the target and
// its child would make the dragged row that child's sibling instead.
test('a pointer drag down lands after the whole block it is dropped on', async ({ page }) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await seedTasks(page, url, [
    ['aa', null],
    ['bb', null],
    ['bkid', 'bb'],
  ])
  const rows = page.getByRole('listitem')

  const persisted = movePersisted(page)
  await dragOnto(page, 'aa', 'bb')

  await expect(rows).toHaveText([/bb/, /bkid/, /aa/])
  await expect(heard(page)).toHaveText('aa moved to 2 of 2.')
  await persisted
  await expect(depthOf(page, 'aa')).toHaveAttribute('data-depth', '1')
  await expect(depthOf(page, 'bkid')).toHaveAttribute('data-depth', '2')
  await page.goto(url)
  await expect(rows).toHaveText([/bb/, /bkid/, /aa/])
  expect(await serverParents(page, url)).toEqual({ aa: null, bb: null, bkid: 'bb' })
})

// Dropping a row inside its own subtree is refused before any request is made.
test('dragging a parent onto its own child is refused and sends no move', async ({ page }) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await seedTasks(page, url, [
    ['pp', null],
    ['c1', 'pp'],
    ['c2', 'pp'],
  ])
  const moves = recordMoves(page)

  await dragOnto(page, 'pp', 'c1')

  await expect(page.getByRole('alert')).toHaveText('A task cannot move inside itself')
  await expect(page.getByRole('listitem')).toHaveText([/pp/, /c1/, /c2/])
  // A legal move afterwards is the one write, so the refused drop sent none.
  const legal = taskMoved(page)
  await handle(page, 'c2').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await legal
  expect(moves).toHaveLength(1)
})

// Moving past an expanded subtree must step over all of it. Landing between the subtree's root
// and its first child would silently make the moved row that subtree's child.
test('Alt+Down moves a row with children past the whole next block', async ({ page }) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await seedTasks(page, url, [
    ['mm', null],
    ['mkid', 'mm'],
    ['qq', null],
    ['qkid', 'qq'],
  ])
  const rows = page.getByRole('listitem')

  await handle(page, 'mm').focus()
  const persisted = movePersisted(page)
  await page.keyboard.press('Alt+ArrowDown')
  await persisted

  await expect(rows).toHaveText([/qq/, /qkid/, /mm/, /mkid/])
  await expect(depthOf(page, 'mm')).toHaveAttribute('data-depth', '1')
  await expect(depthOf(page, 'mkid')).toHaveAttribute('data-depth', '2')
  expect(await serverParents(page, url)).toEqual({ mm: null, mkid: 'mm', qq: null, qkid: 'qq' })
})

test('Alt+Up past an expanded parent keeps the row at its own depth', async ({ page }) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await seedTasks(page, url, [
    ['pa', null],
    ['qa', null],
    ['kid', 'qa'],
    ['ra', null],
  ])
  const rows = page.getByRole('listitem')

  await handle(page, 'ra').focus()
  const persisted = movePersisted(page)
  await page.keyboard.press('Alt+ArrowUp')
  await persisted
  await expect(rows).toHaveText([/pa/, /ra/, /qa/, /kid/])
  await expect(depthOf(page, 'ra')).toHaveAttribute('data-depth', '1')
  await expect(depthOf(page, 'kid')).toHaveAttribute('data-depth', '2')
})

// A collapsed row hides its descendants, so its visible block is shorter than its real one. The
// move must step over the visible block only, and the hidden children must stay with their parent.
test('Alt+Down past a collapsed sibling lands after it', async ({ page }) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await seedTasks(page, url, [
    ['aa', null],
    ['bb', null],
    ['bkid', 'bb'],
    ['cc', null],
  ])
  const rows = page.getByRole('listitem')
  await page.getByRole('main').getByRole('button', { name: 'Collapse' }).click()
  await expect(rows).toHaveText([/aa/, /bb/, /cc/])

  await handle(page, 'aa').focus()
  const persisted = movePersisted(page)
  await page.keyboard.press('Alt+ArrowDown')
  await persisted
  await expect(rows).toHaveText([/bb/, /aa/, /cc/])

  await page.getByRole('button', { name: 'Expand' }).click()
  await expect(rows).toHaveText([/bb/, /bkid/, /aa/, /cc/])
  expect(await serverParents(page, url)).toEqual({ aa: null, bb: null, bkid: 'bb', cc: null })
})

// Indenting under a folded row is legal, but the row would then sit inside the fold and vanish
// from the screen while staying in the database. The fold must open so the result is visible.
test('Alt+Right under a collapsed row opens it and keeps the moved row visible', async ({
  page,
}) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await seedTasks(page, url, [
    ['aa', null],
    ['akid', 'aa'],
    ['bb', null],
  ])
  const rows = page.getByRole('listitem')
  await page.getByRole('main').getByRole('button', { name: 'Collapse' }).click()
  await expect(rows).toHaveText([/aa/, /bb/])

  await handle(page, 'bb').focus()
  const persisted = movePersisted(page)
  await page.keyboard.press('Alt+ArrowRight')
  await persisted

  await expect(rows).toHaveText([/aa/, /akid/, /bb/])
  await expect(depthOf(page, 'bb')).toHaveAttribute('data-depth', '2')
  expect(await serverParents(page, url)).toEqual({ aa: null, akid: 'aa', bb: 'aa' })
  // The opened state is persisted, so a reload agrees with what was on screen.
  await page.reload()
  await expect(rows).toHaveText([/aa/, /akid/, /bb/])
})

test('dragging a row right under a collapsed row opens it and keeps the row visible', async ({
  page,
}) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await seedTasks(page, url, [
    ['aa', null],
    ['akid', 'aa'],
    ['bb', null],
  ])
  const rows = page.getByRole('listitem')
  await page.getByRole('main').getByRole('button', { name: 'Collapse' }).click()
  await expect(rows).toHaveText([/aa/, /bb/])

  const box = await handle(page, 'bb').boundingBox()
  const persisted = movePersisted(page)
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
  // One indent step to the right, no vertical travel.
  await page.mouse.move(box!.x + box!.width / 2 + 25, box!.y + box!.height / 2, { steps: 10 })
  await page.mouse.up()
  await persisted

  await expect(rows).toHaveText([/aa/, /akid/, /bb/])
  await expect(depthOf(page, 'bb')).toHaveAttribute('data-depth', '2')
  expect(await serverParents(page, url)).toEqual({ aa: null, akid: 'aa', bb: 'aa' })
})

test('Alt+Up on the first row and Alt+Down on the last row do nothing', async ({ page }) => {
  await registerFreshUser(page)
  await seedProject(page)
  const rows = page.getByRole('listitem')
  const moves = recordMoves(page)

  await handle(page, 'one').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await handle(page, 'three').focus()
  await page.keyboard.press('Alt+ArrowDown')

  await expect(rows).toHaveText([/one/, /two/, /three/])
  await expect(page.getByRole('alert')).toHaveCount(0)
  // A legal move afterwards is the one write, so the two at the ends sent none.
  const legal = taskMoved(page)
  await handle(page, 'two').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await legal
  expect(moves).toHaveLength(1)
})

test('collapsing hides the descendants and the fold survives a reload', async ({ page }) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await seedTasks(page, url, [
    ['pa', null],
    ['kid', 'pa'],
  ])
  const rows = page.getByRole('listitem')
  await expect(rows).toHaveCount(2)

  await page.getByRole('main').getByRole('button', { name: 'Collapse' }).click()
  await expect(rows).toHaveCount(1)

  await page.goto(url)
  await expect(rows.filter({ hasText: 'pa' })).toBeVisible()
  await expect(rows).toHaveCount(1)

  await page.getByRole('button', { name: 'Expand' }).click()
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: 'kid' })).toBeVisible()
})

test('a stale collapsed id on a leaf draws no chevron', async ({ page }) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await addTask(page, 'leaf')
  const projectId = url.split('/').pop()!
  const tasks = await serverTasks(page, projectId)
  const leafId = tasks[0]!.id
  await page.evaluate(
    ([k, v]) => localStorage.setItem(k!, v!),
    [`ctws.collapsed.${projectId}`, JSON.stringify([leafId])],
  )

  await page.goto(url)
  await expect(page.getByRole('listitem').filter({ hasText: 'leaf' })).toBeVisible()
  await expect(page.getByRole('main').getByRole('button', { name: /Expand|Collapse/ })).toHaveCount(
    0,
  )
})

// Not reachable from the keyboard (Alt+arrows can only produce clamped, legal depths), so this
// uses the pointer: a 2-high subtree dragged in front of a row at MAX_TASK_DEPTH has nowhere legal to go.
test('a too-deep drop shows a message and sends no move', async ({ page }) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  const chain: [string, string | null][] = []
  for (let i = 1; i <= 10; i++) chain.push([`chain${i}`, i === 1 ? null : `chain${i - 1}`])
  await seedTasks(page, url, [...chain, ['xx', null], ['xkid', 'xx']])
  const moves = recordMoves(page)

  await dragOnto(page, 'xx', 'chain10')

  await expect(page.getByRole('alert')).toHaveText('Too deep to move it there')
  // A legal move afterwards is the one write, so the refused drop sent none.
  const legal = taskMoved(page)
  await handle(page, 'xx').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await legal
  expect(moves).toHaveLength(1)
})

/**
 * Holds the first task-list GET of a project: the server's answer is captured immediately (so it
 * reflects the state before any create) but delivered to the page only when `release` is called.
 * Later GETs pass straight through. A fixed delay cannot do this: it would let the server see the
 * create, which makes the held response fresh and hides the bug.
 */
async function holdFirstListFetch(page: Page, glob: RouteUrl = TASK_LIST) {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  let captured!: () => void
  const heldStale = new Promise<void>((resolve) => (captured = resolve))
  let first = true
  await page.route(glob, async (route) => {
    if (route.request().method() !== 'GET' || !first) return route.continue()
    first = false
    const stale = await route.fetch()
    captured()
    await gate
    await route.fulfill({ response: stale })
  })
  return { release, heldStale }
}

// A task created while the project's first list fetch is still in flight must still appear: the
// refetch after the create has to start a new request rather than be absorbed by the stale one.
// The tree has no "New task" until it has loaded, so the task is made with N T.
test('a task created while the project is still loading appears', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  await navLink(page, 'Projects').click()

  const { release, heldStale } = await holdFirstListFetch(page)
  // Scoped to <main>: the left rail lists every project by name too. The centre column is the
  // list under test.
  await page.getByRole('main').getByRole('link', { name: 'P', exact: true }).click()
  await heldStale
  // The list is asked for before the page is drawn (its loader), so its being held says nothing
  // of the page: N T made before the page knows its project would make the task in the Inbox.
  // Exactly "P": a name is matched as a part by default, and the overview's "Projects" has a p in
  // it, so N T would go while the overview was still drawn and rightly make the task in the Inbox.
  await expect(page.getByRole('heading', { level: 1, name: 'P', exact: true })).toBeVisible()
  await page.keyboard.press('n')
  await page.keyboard.press('t')
  const dialog = page.getByRole('dialog', { name: 'New task' })
  await dialog.getByRole('textbox', { name: 'Title' }).fill('typed early')
  // What the dialog opened on, read without waiting so the timing is the test's own.
  const openedOn = await dialog
    .getByRole('button', { name: /^Projects/ })
    .getAttribute('aria-label')
  const created = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.ok() && /\/api\/v1\/tasks$/.test(r.url()),
  )
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  // Made from the project's page, it is the project's, not the Inbox's.
  expect((await created).request().postDataJSON(), `the dialog said ${openedOn}`).toMatchObject({
    projectId: pid,
  })
  release()

  await expect(page.getByRole('listitem').filter({ hasText: 'typed early' })).toBeVisible()
})

test('a capture made while the inbox is still loading appears', async ({ page }) => {
  await registerFreshUser(page)
  await navLink(page, 'Projects').click()
  const inbox = page.getByRole('main').getByRole('link', { name: 'Inbox', exact: true })
  await expect(inbox).toBeVisible()

  const { release, heldStale } = await holdFirstListFetch(page)
  await inbox.click()
  await heldStale
  await submitCreate(page, 'Capture…', 'captured early')
  release()

  await expect(page.getByRole('listitem').filter({ hasText: 'captured early' })).toBeVisible()
})

// The projects list has the same first-load hole as the task list: a project created while the
// very first GET /projects is still in flight must still appear.
test('a project created while the project list is still loading appears', async ({ page }) => {
  await registerFreshUser(page)
  const { release, heldStale } = await holdFirstListFetch(page, '**/api/v1/projects')
  await page.goto('/projects')
  await heldStale
  await page.getByRole('main').getByRole('link', { name: 'New project' }).click()
  const field = page.getByRole('textbox', { name: 'Name', exact: true })
  await field.fill('typed early')
  const created = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/projects',
  )
  await field.press('Enter')
  await created
  release()

  const rail = page.getByRole('navigation', { name: 'Projects' })
  await expect(rail.getByRole('link', { name: 'typed early' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'typed early' })).toBeVisible()
})

test('a refused move puts the fold it opened back', async ({ page }) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await seedTasks(page, url, [
    ['aa', null],
    ['akid', 'aa'],
    ['bb', null],
  ])
  const rows = page.getByRole('listitem')
  await page.getByRole('main').getByRole('button', { name: 'Collapse' }).click()
  await expect(rows).toHaveText([/aa/, /bb/])

  // The drop unfolds `aa` so the moved row lands somewhere visible. The server then refuses it.
  const unrouteMoves = await routeMoves(page, (r) => r.fulfill({ status: 500, body: '{}' }))
  const box = (await handle(page, 'bb').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 25, box.y + box.height / 2, { steps: 10 })
  await page.mouse.up()
  await expect(foot(page)).toContainText('Couldn’t save')

  // Nothing landed there, so nothing should have been opened: the tree is exactly as it was.
  await expect(rows).toHaveText([/aa/, /bb/])
  await unrouteMoves()
  // The fold is remembered that way, not just drawn that way.
  await page.reload()
  await expect(rows).toHaveText([/aa/, /bb/])
})

test('a selected row says it is selected', async ({ page }) => {
  await registerFreshUser(page)
  const projectId = await makeProject(page, 'Pick')
  await makeTask(page, projectId, 'One')
  await makeTask(page, projectId, 'Two')
  await openTree(page, projectId)
  const rowOf = (title: string) =>
    page
      .locator('li[data-depth]')
      .filter({ has: page.getByRole('button', { name: `Task: ${title}`, exact: true }) })
  await rowOf('Two')
    .locator('[data-row-title]')
    .click({ modifiers: ['Shift'] })
  await expect(page.locator('[data-selection-bar]')).toContainText('1 selected')
  // Said in words a screen reader reads: a list item cannot carry aria-selected.
  await expect(rowOf('Two')).toContainText('Selected')
  await expect(rowOf('One')).not.toContainText('Selected')
})

test('two quick moves reach the server one after the other, in the order they were made', async ({
  page,
}) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await seedTasks(page, url, [
    ['aa', null],
    ['bb', null],
    ['cc', null],
  ])
  const held: (() => Promise<void>)[] = []
  const unrouteMoves = await routeMoves(page, (route) => {
    held.push(() => route.continue())
  })
  const sent = recordMoves(page)

  await handle(page, 'aa').focus()
  await page.keyboard.press('Alt+ArrowDown')
  await page.keyboard.press('Alt+ArrowDown')
  await expect.poll(() => sent.length).toBe(1)
  // The second waits for the first's answer rather than racing it to the server.
  await page.waitForTimeout(300)
  expect(sent).toHaveLength(1)

  await held.shift()!()
  await expect.poll(() => sent.length).toBe(2)
  await held.shift()!()
  await unrouteMoves()
  await expect(page.getByRole('listitem')).toHaveText([/bb/, /cc/, /aa/])
  // The server holds the same order.
  await page.reload()
  await expect(page.getByRole('listitem')).toHaveText([/bb/, /cc/, /aa/])
})

test('a row’s hover controls stand clear of its due day', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const parent = await makeTask(page, pid, 'Parent')
  await makeTask(page, pid, 'Leaf', { dueAt: `${dayOffset(3)}T12:00:00Z` }, parent)
  for (const width of [1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    await openTree(page, pid)
    const leaf = page.locator('li[data-depth="2"]')
    await leaf.hover()
    const start = leaf.getByRole('button', { name: 'Start “Leaf”' })
    await expect(start).toBeVisible()
    const acts = (await leaf.locator('[data-row-acts]').boundingBox())!
    // At the row's right end with its "…", after every column.
    for (const cell of await leaf
      .locator('[data-row-title], button[aria-label^="Status of"], [data-row-due]')
      .all()) {
      const box = await cell.boundingBox()
      if (box) expect(box.x + box.width, `at ${width}`).toBeLessThanOrEqual(acts.x)
    }
    const more = (await leaf.getByRole('button', { name: 'More for “Leaf”' }).boundingBox())!
    expect(acts.x + acts.width, `at ${width}`).toBeLessThanOrEqual(more.x)
  }
  // A click on the day opens the task, as anywhere on the row; it starts nothing.
  await page.locator('[data-row-due]').click()
  await expect(page.locator('[data-detail-mode]')).toContainText('Leaf')
  expect((await serverTask(page, pid, 'Leaf')).status).toBe('todo')
  // A parent takes its status from its subtasks: nothing to start.
  await expect(page.getByRole('button', { name: 'Start “Parent”' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add a subtask to “Parent”' })).toHaveCount(1)
})

test('Alt+↑ and Alt+↓ stop at the edge of the parent', async ({ page }) => {
  await registerFreshUser(page)
  const url = await startProject(page)
  await seedTasks(page, url, [
    ['alpha', null],
    ['beta', null],
    ['b1', 'beta'],
    ['b2', 'beta'],
    ['gamma', null],
  ])
  const moves = recordMoves(page)
  await handle(page, 'b1').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await handle(page, 'b2').focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(page.getByRole('listitem')).toHaveText([/alpha/, /beta/, /b1/, /b2/, /gamma/])
  // A move inside it is the one write, so those two sent none.
  const legal = taskMoved(page)
  await page.keyboard.press('Alt+ArrowUp')
  await legal
  expect(moves).toHaveLength(1)
  await expect(page.getByRole('listitem')).toHaveText([/alpha/, /beta/, /b2/, /b1/, /gamma/])
})

test('a press in the middle of a row opens its task, however long its name', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const res = await page.request.put(`/api/v1/projects/${pid}/stages`, {
    headers: WEB,
    data: { stages: [{ name: 'Waiting for documents' }] },
  })
  const { stages } = (await res.json()) as { stages: { id: string }[] }
  const LONG = 'Draw the first screens and ask two friends to try them before the end of the week'
  const facts = {
    dueAt: `${dayOffset(3)}T12:00:00Z`,
    scheduledOn: dayOffset(1),
    stageId: stages[0]!.id,
  }
  for (const title of ['Buy seeds', LONG]) await makeTask(page, pid, title, facts)
  for (const width of [1440, 1280])
    for (const title of ['Buy seeds', LONG]) {
      await page.setViewportSize({ width, height: 900 })
      await openTree(page, pid)
      const row = page.locator('li[data-depth]').filter({ hasText: title })
      const { x, y, width: w, height: h } = (await row.boundingBox())!
      // As a hand comes to it: over the row first, so what hovering shows is there.
      await page.mouse.move(x + 30, y + 4)
      await expect(row.getByRole('button', { name: /^Start/ })).toBeVisible()
      await page.mouse.move(x + w / 2, y + h / 2, { steps: 4 })
      await page.mouse.down()
      await page.mouse.up()
      await expect(page.locator('[data-detail-mode]'), `${title}, ${width}`).toContainText(title)
    }
})

test('from the keyboard a row’s “…” opens by its key, and gives the row the focus back', async ({
  page,
}) => {
  await registerFreshUser(page)
  await seedProject(page)
  const row = handle(page, 'one')
  // Not a tab stop, and still a button by its name.
  await expect(page.getByRole('button', { name: 'More for “one”' })).toHaveAttribute(
    'tabindex',
    '-1',
  )
  for (const press of ['.', 'Shift+F10']) {
    await row.focus()
    await page.keyboard.press(press)
    await expect(page.getByRole('menuitem', { name: 'Delete…' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(row).toBeFocused()
  }
  await page.keyboard.press('.')
  await page.getByRole('menuitem', { name: 'Move down' }).press('Enter')
  await expect(page.getByRole('listitem')).toHaveText([/two/, /one/, /three/])
  await expect(row).toBeFocused()
})
