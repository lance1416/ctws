import { expect, test, type Page } from '@playwright/test'
import {
  apiPost,
  makeProject,
  makeTask,
  openProject,
  openTree,
  pickOne,
  registerFreshUser,
  serverTasks,
  submitCreate,
  taskPatched,
  WEB,
  navLink,
  openRow,
  taskNotes,
  openDay,
  pickDay,
} from './helpers'
import { dayOffset } from './days'

/**
 * What keeps the app usable as it fills up: each test is about a screen that has been lived in,
 * not a screen with three rows on it.
 */

const row = (page: Page, title: string) =>
  page
    .locator('li[data-depth]')
    .filter({ has: page.getByRole('button', { name: `Task: ${title}`, exact: true }) })

// --------------------------------------------------------------------- the finished pile

test('the tree shows what is left to do, and the count is the way back to the rest', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  await makeTask(page, pid, '写迁移', { status: 'done' })
  await makeTask(page, pid, '补测试', { status: 'cancelled' })
  await makeTask(page, pid, '配色重做')
  await openTree(page, pid)

  await expect(row(page, '配色重做')).toBeVisible()
  await expect(row(page, '写迁移')).toHaveCount(0)
  // Cancelled counts as finished: it is equally not work that is left.
  await expect(row(page, '补测试')).toHaveCount(0)

  const toggle = page.getByRole('button', { name: '1 done, 1 cancelled' })
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.click()
  await expect(row(page, '写迁移')).toBeVisible()
  await expect(row(page, '补测试')).toBeVisible()

  // Remembered per project, so the choice is not re-made on every visit.
  await page.reload()
  await expect(row(page, '写迁移')).toBeVisible()
  await page.getByRole('button', { name: 'Hide done' }).click()
  await expect(row(page, '写迁移')).toHaveCount(0)
})

test('a row just finished stays to be undone, and Hide done folds it with the rest', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  await makeTask(page, pid, '写迁移', { status: 'done' })
  await makeTask(page, pid, '配色重做')
  await openTree(page, pid)
  await expect(page.getByRole('button', { name: '1 done' })).toBeVisible()

  // Finished here: it stays where it was, greyed, a press from being undone.
  await page.getByRole('button', { name: 'Complete “配色重做”' }).click()
  await expect
    .poll(async () => (await serverTasks(page, pid)).map((t) => t.status).sort())
    .toEqual(['done', 'done'])
  await expect(row(page, '配色重做')).toBeVisible()
  // Its group reads as open, so its press folds every closed row away, this one too.
  const hide = page.getByRole('button', { name: 'Hide done' })
  await expect(hide).toHaveAttribute('aria-pressed', 'true')
  await hide.click()
  await expect(row(page, '配色重做')).toHaveCount(0)
  await expect(row(page, '写迁移')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '2 done' })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
})

test('each parent folds its own finished rows, and says how many', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const parent = await makeTask(page, pid, '接入 KaTeX')
  await makeTask(page, pid, '装依赖', { status: 'done' }, parent)
  await makeTask(page, pid, '选版本', { status: 'cancelled' }, parent)
  await makeTask(page, pid, '公式换行', {}, parent)
  await makeTask(page, pid, '另一件', {})
  await openTree(page, pid)

  // Under its parent, after the work still left: one line, at the children's depth.
  await expect(row(page, '公式换行')).toBeVisible()
  await expect(row(page, '装依赖')).toHaveCount(0)
  const fold = page
    .locator(`[data-done-group]`)
    .getByRole('button', { name: '1 done, 1 cancelled' })
  await expect(fold).toHaveAttribute('aria-pressed', 'false')
  // Not a row of the list: the list is the tasks.
  await expect(page.locator('[data-task-tree]').getByRole('listitem')).toHaveCount(3)
  // The top level has nothing finished, so it says nothing.
  await expect(page.locator('[data-done-group="top"]')).toHaveCount(0)

  await fold.click()
  await expect(row(page, '装依赖')).toBeVisible()
  await expect(row(page, '选版本')).toBeVisible()
  await expect(row(page, '装依赖')).toHaveAttribute('data-depth', '2')
  // Remembered per project.
  await page.reload()
  await expect(row(page, '装依赖')).toBeVisible()
  await page.getByRole('button', { name: 'Hide done' }).click()
  await expect(row(page, '装依赖')).toHaveCount(0)
})

/** Its square and its count say it is a parent; nothing on the row sets a status it would refuse. */
async function readsAsParent(page: Page, title: string, count: string) {
  const it = row(page, title)
  await expect(it.locator('[data-row-progress]')).toContainText(count)
  await expect(
    it.getByRole('button', { name: /^(Complete|Reopen|Start|Pause|Status)/ }),
  ).toHaveCount(0)
}

for (const status of ['done', 'cancelled'] as const)
  test(`a parent whose only subtask is ${status} is still a parent, and opens it`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, 'Moving')
    const parent = await makeTask(page, pid, 'Pack the kitchen')
    await makeTask(page, pid, 'Wrap the glasses', { status }, parent)
    await makeTask(page, pid, 'Call the landlord')
    await openTree(page, pid)
    const top = page.locator('[data-done-group="top"]').getByRole('button')
    await expect(top).toHaveText(`1 ${status}`)
    await top.click()
    await expect(top).toHaveText(`Hide ${status}`)
    await readsAsParent(page, 'Pack the kitchen', status === 'done' ? '1/1' : '0/0')
    await expect(row(page, 'Wrap the glasses')).toHaveCount(0)

    // Its own count is under it, and opens what it holds.
    const under = page.locator(`[data-done-group="${parent}"]`)
    await under.getByRole('button', { name: `1 ${status}` }).click()
    await expect(row(page, 'Wrap the glasses')).toHaveAttribute('data-depth', '2')
    await page.reload()
    await expect(row(page, 'Wrap the glasses')).toBeVisible()

    // From there the subtask goes back to To do, and its parent with it.
    await row(page, 'Wrap the glasses').locator('[data-row-status]').getByRole('button').click()
    await page.getByRole('menuitem', { name: 'To do', exact: true }).click()
    await expect
      .poll(async () => (await serverTasks(page, pid)).map((t) => t.status))
      .toEqual(['todo', 'todo', 'todo'])
    await expect(row(page, 'Pack the kitchen').locator('[data-row-progress]')).toContainText('0/1')
    await expect(page.locator('[data-done-group]')).toHaveCount(0)
  })

test('finished parents open a level at a time, each saying how many it holds', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving')
  const house = await makeTask(page, pid, 'Leave the flat')
  const kitchen = await makeTask(page, pid, 'Pack the kitchen', {}, house)
  await makeTask(page, pid, 'Wrap the glasses', { status: 'done' }, kitchen)
  await makeTask(page, pid, 'Box the pans', { status: 'cancelled' }, kitchen)
  await openTree(page, pid)
  const open = (group: string, name: string) =>
    page.locator(`[data-done-group="${group}"]`).getByRole('button', { name }).click()
  await open('top', '1 done')
  await readsAsParent(page, 'Leave the flat', '1/1')
  await open(house, '1 done')
  await readsAsParent(page, 'Pack the kitchen', '1/1')
  await open(kitchen, '1 done, 1 cancelled')
  await expect(row(page, 'Wrap the glasses')).toHaveAttribute('data-depth', '3')
  await expect(row(page, 'Box the pans')).toHaveAttribute('data-depth', '3')
})

test('a parent whose subtasks are all folded away folds and unfolds what it says of them', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving')
  const parent = await makeTask(page, pid, 'Pack the kitchen')
  await makeTask(page, pid, 'Wrap the glasses', { status: 'done' }, parent)
  await makeTask(page, pid, 'Call the landlord', { status: 'done' })
  await openTree(page, pid)
  await page.locator('[data-done-group="top"]').getByRole('button', { name: '2 done' }).click()
  const under = page.locator(`[data-done-group="${parent}"]`)
  await expect(under).toBeVisible()
  const handle = page.getByRole('button', { name: 'Task: Pack the kitchen' })
  await handle.focus()
  await page.keyboard.press('ArrowRight')
  // No subtask on screen to go to: not the row after, which is not one of its own.
  await expect(handle).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(under).toHaveCount(0)
  await expect(row(page, 'Pack the kitchen').getByRole('button', { name: 'Expand' })).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(under).toBeVisible()
})

test('a finished subtask of a finished parent is shown by its address', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving')
  const parent = await makeTask(page, pid, 'Pack the kitchen')
  const child = await makeTask(page, pid, 'Wrap the glasses', { status: 'done' }, parent)
  await page.goto(`/projects/${pid}?reveal=${child}`)
  await expect(page.getByRole('button', { name: 'Task: Wrap the glasses' })).toBeFocused()
  await readsAsParent(page, 'Pack the kitchen', '1/1')
})

/** One parent whose last subtask was finished here, on the desk's tree. */
async function finishedHere(page: Page) {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving')
  const parent = await makeTask(page, pid, 'Pack the kitchen')
  await makeTask(page, pid, 'Wrap the glasses', {}, parent)
  await openTree(page, pid)
  await page.getByRole('button', { name: 'Complete “Wrap the glasses”' }).click()
  await readsAsParent(page, 'Pack the kitchen', '1/1')
  await expect(row(page, 'Wrap the glasses')).toHaveAttribute('data-depth', '2')
  const fold = (group: string) => page.locator(`[data-done-group="${group}"]`).getByRole('button')
  await expect(fold('top')).toHaveText('Hide done')
  await expect(fold(parent)).toHaveText('Hide done')
  return { pid, top: fold('top'), under: fold(parent) }
}

test('a parent finished by its last subtask stays with it, and Hide done folds both', async ({
  page,
}) => {
  const { top } = await finishedHere(page)
  await top.click()
  await expect(row(page, 'Pack the kitchen')).toHaveCount(0)
  await expect(row(page, 'Wrap the glasses')).toHaveCount(0)
  await expect(top).toHaveText('1 done')
})

test('Hide done under a parent just finished folds its subtasks, not the parent', async ({
  page,
}) => {
  const { top, under } = await finishedHere(page)
  await under.click()
  await expect(row(page, 'Wrap the glasses')).toHaveCount(0)
  await expect(under).toHaveText('1 done')
  await readsAsParent(page, 'Pack the kitchen', '1/1')
  // It is its own group's to fold.
  await expect(top).toHaveText('Hide done')
  await top.click()
  await expect(row(page, 'Pack the kitchen')).toHaveCount(0)

  // Another visit has nothing just finished in it.
  await page.reload()
  await expect(top).toHaveText('1 done')
  await expect(row(page, 'Pack the kitchen')).toHaveCount(0)
})

test('the status keys on a parent say where its status comes from, and ask nothing', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving')
  const parent = await makeTask(page, pid, 'Pack the kitchen')
  await makeTask(page, pid, 'Wrap the glasses', {}, parent)
  await openTree(page, pid)
  const sent: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'PATCH') sent.push(r.url())
  })
  for (const key of ['x', 's']) {
    await page.getByRole('button', { name: 'Task: Pack the kitchen' }).focus()
    await page.keyboard.press(key)
    await expect(
      page
        .getByRole('alert')
        .filter({ hasText: 'A task with subtasks takes its status from them' }),
    ).toBeVisible()
  }
  // The same key on its subtask goes through, and it is the only one that did.
  await page.getByRole('button', { name: 'Task: Wrap the glasses' }).focus()
  await page.keyboard.press('x')
  await readsAsParent(page, 'Pack the kitchen', '1/1')
  expect(sent).toHaveLength(1)
})

test('when the last parent’s block and the list end together, its own done comes first', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Ends')
  for (const t of ['早做完一', '早做完二', '早做完三'])
    await makeTask(page, pid, t, { status: 'done' })
  const last = await makeTask(page, pid, '最后一个父节点')
  await makeTask(page, pid, '还开着', {}, last)
  for (const t of ['子做完一', '子做完二']) await makeTask(page, pid, t, { status: 'done' }, last)
  await openTree(page, pid)

  // The parent's "2 done" closes its block, and only then the project's "3 done".
  await expect(page.locator('[data-done-group]')).toHaveText([/2 done/, /3 done/])
  await expect(page.locator('[data-done-group]').last()).toHaveAttribute('data-done-group', 'top')
})

test('a finished parent with unfinished children is kept, not hidden with them', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const parent = await makeTask(page, pid, '接入 KaTeX', { status: 'done' })
  await makeTask(page, pid, '公式换行', {}, parent)
  await openTree(page, pid)

  // A list that loses tasks cannot be trusted. Hiding the parent would
  // take the child with it, so the parent stays and only the child is work.
  await expect(row(page, '接入 KaTeX')).toBeVisible()
  await expect(row(page, '公式换行')).toBeVisible()
  // It is not counted as hidden, because it is not hidden.
  await expect(page.getByRole('button', { name: /已完成/ })).toHaveCount(0)
})

test('a row finished right here stays put, so a mis-press can be undone from it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  await makeTask(page, pid, '配色重做')
  await openTree(page, pid)

  const patched = () => taskPatched(page)
  const handle = page.getByRole('button', { name: 'Task: 配色重做', exact: true })
  await handle.focus()
  // Each press is awaited: `x` computes the next status from the current one, so firing the
  // second before the first has landed would read a stale status and repeat it.
  let done = patched()
  await page.keyboard.press('x')
  await done
  // Deleting the row from under the cursor would take the focus with it and leave the second x
  // -- the undo -- with nothing to land on.
  await expect(row(page, '配色重做')).toBeVisible()
  await expect(handle).toBeFocused()

  done = patched()
  await page.keyboard.press('x')
  await done
  await expect(row(page, '配色重做').getByRole('img', { name: 'To do' })).toBeVisible()
})

test('a project whose every task is finished shows them folded, not an empty project', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  await makeTask(page, pid, '写迁移', { status: 'done' })
  await page.goto(`/projects/${pid}`)

  // Nothing open, but the work is there: its "1 done" line, never a list with no tasks yet.
  await expect(page.locator('[data-done-group="top"]')).toHaveText(/1 done/)
  await expect(page.getByText('No tasks in this project yet')).toHaveCount(0)
})

// --------------------------------------------------------------------- how old is this

test('an inbox row says how long it has been sitting there, and only when it must', async ({
  page,
}) => {
  await registerFreshUser(page)
  await submitCreate(page, 'Capture…', '查一下 Cloudflare Tunnel')
  await navLink(page, 'Projects').click()
  await openProject(page, 'Inbox')

  await expect(row(page, '查一下 Cloudflare Tunnel').locator('[data-row-age]')).toHaveText(
    'Captured today',
  )

  // A date is a decision someone made about this task; an age is the absence of one. Once there
  // is a plan the line has something better to say, and the age gets out of its way.
  await openRow(page, '查一下 Cloudflare Tunnel')
  await pickDay(page, 'Planned', 'today')
  await expect(row(page, '查一下 Cloudflare Tunnel').locator('[data-row-age]')).toHaveCount(0)
})

test('an ordinary project does not date its rows', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  await makeTask(page, pid, '配色重做')
  await openTree(page, pid)

  // Most rows in an ordinary tree carry no date at all, so an age on each of them would give
  // every single row a second line. Only the inbox grows without anyone deciding anything.
  await expect(row(page, '配色重做').locator('[data-row-age]')).toHaveCount(0)
})

// ------------------------------------------------------- say it where it happened

test('a refused creation is reported at the input, which keeps what was typed', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  await makeTask(page, pid, '配色重做')
  await openTree(page, pid)

  // Over the contract's 500-character ceiling, so the server refuses it -- a real failure path,
  // not a stubbed one.
  const tooLong = '很'.repeat(600)
  const box = page.getByRole('textbox', { name: 'New task' })
  await box.fill(tooLong)
  await page.keyboard.press('Enter')

  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Couldn’t save. What you typed is still here.')
  await expect(box).toHaveAttribute('aria-invalid', 'true')
  // The message is wired to the box, so a screen reader meets it as the box's own problem rather
  // than as a loose line somewhere on the page.
  expect(await alert.getAttribute('id')).toBe(await box.getAttribute('aria-describedby'))
  // What was typed is the user's, not the request's.
  await expect(box).toHaveValue(tooLong)

  // A title the server accepts clears it.
  await box.fill('写变更日志')
  await page.keyboard.press('Enter')
  await expect(row(page, '写变更日志')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

// ------------------------------------------------------------ a save that changed nothing

// ----------------------------------------------------------------- the shell's own surfaces

test('a code fence is highlighted, and an unlabelled one is left alone', async ({ page }) => {
  await registerFreshUser(page)
  const note = ['```ts', 'const a = 1', '```', '', '```', 'plain output 42', '```'].join('\n')
  const person = await apiPost<{ id: string }>(page, '/people', { name: '写 rollup', note })
  await page.goto(`/people/${person.id}`)
  const notes = page.locator('[data-note-md]')
  // highlight.js ran: the keyword is its own element, wearing this app's token rather than a
  // theme's hex (the colour itself is asserted in the unit tests over styles.css).
  await expect(notes.locator('.hljs-keyword').first()).toHaveText('const')
  // The second fence carries no language, so nothing guessed at it: no spans, just the text.
  const fences = notes.locator('pre code')
  await expect(fences.nth(1)).toHaveText('plain output 42\n')
  await expect(fences.nth(1).locator('span')).toHaveCount(0)
})

test('the Projects sidebar makes a project from its head', async ({ page }) => {
  await registerFreshUser(page)
  await navLink(page, 'Projects').click()
  const sidebar = page.getByRole('complementary', { name: 'Projects' })
  await sidebar.getByRole('link', { name: 'New project' }).click()
  const box = page.getByRole('textbox', { name: 'Name', exact: true })
  await expect(box).toBeFocused()
  await box.fill('求职')
  await page.keyboard.press('Enter')

  // Straight into it: naming a line of work is the start of putting something in it.
  await expect(page.getByRole('heading', { level: 1, name: '求职' })).toBeVisible()
  await expect(sidebar.getByRole('link', { name: '求职' })).toBeVisible()
})

test('the detail pane closes from the corner, and Escape unwinds one level at a time', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  await makeTask(page, pid, '配色重做')
  await openTree(page, pid)
  await openRow(page, '配色重做')

  const pane = page.getByRole('dialog')
  await expect(pane).toBeVisible()
  // There is no Close button in the control row: it is a ✕ in the corner, carrying the
  // word as its accessible name for anyone who cannot see it.
  const close = pane.locator('[data-detail-close]')
  await expect(close).toHaveAccessibleName('Close')
  await expect(close).toHaveText('')
  await close.click()
  await expect(pane).toHaveCount(0)

  // Escape out of the notes, or of a menu, lands on the pane, not out of it.
  await openRow(page, '配色重做')
  await (await taskNotes(page)).click()
  await page.keyboard.press('Escape')
  await expect(pane).toHaveCount(1)
  await openDay(page, 'Due')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Due' })).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Task details' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(pane).toHaveCount(0)
})

test('a parent row says how far its leaves are, in its own column', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const live = await makeTask(page, pid, '接入 KaTeX')
  await makeTask(page, pid, '装依赖', { status: 'done' }, live)
  await makeTask(page, pid, '公式换行', { status: 'in_progress' }, live)
  const quiet = await makeTask(page, pid, '写变更日志')
  await makeTask(page, pid, '列个提纲', {}, quiet)

  await openTree(page, pid)
  // Half its leaves done: the bar and the count, and the square where a leaf has its status.
  await expect(row(page, '接入 KaTeX').locator('[data-row-progress]')).toContainText('1/2')
  await expect(row(page, '接入 KaTeX').locator('[data-progress-square]')).toHaveAttribute(
    'data-progress-square',
    '50',
  )
  await expect(row(page, '写变更日志').locator('[data-row-progress]')).toContainText('0/1')
  // Leaves never carry one: their progress is the mark at the head of the row.
  await expect(row(page, '公式换行').locator('[data-row-progress]')).toHaveText('')
})

// ----------------------------------------------------------------- a project can be edited

test('a project is renamed on its edit page, the inbox included', async ({ page }) => {
  await registerFreshUser(page)
  const { projects } = await (await page.request.get('/api/v1/projects')).json()
  const inbox = projects.find((p: { isInbox: boolean }) => p.isInbox)
  await page.goto(`/projects/${inbox.id}`)

  // The inbox was stuck being called "Inbox" in an otherwise Chinese app: its More edits it too.
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Edit project' }).click()
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('收件箱')
  await page.getByRole('button', { name: /^Save/ }).click()

  await expect(page.getByRole('heading', { level: 1, name: '收件箱' })).toBeVisible()
  // The sidebar says so too, from the same cache entry.
  await expect(page.locator('nav').getByRole('link', { name: '收件箱' })).toBeVisible()
  const after = await (await page.request.get('/api/v1/projects')).json()
  expect(after.projects.find((p: { id: string }) => p.id === inbox.id).name).toBe('收件箱')
})

test('a project colour is picked on its edit page, named in words', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const before = await (await page.request.get('/api/v1/projects')).json()
  expect(before.projects.find((p: { id: string }) => p.id === pid).color).not.toBe('pink')

  await page.goto(`/projects/${pid}/edit`)
  // Each colour is a radio named by its word, so the swatch is never the only sign (WCAG 1.4.1).
  await page.getByTitle('Pink').click()
  await expect(page.getByRole('radio', { name: 'Pink' })).toBeChecked()
  const written = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().includes(`/projects/${pid}`),
  )
  await page.getByRole('button', { name: /^Save/ }).click()
  expect((await written).request().postDataJSON()).toMatchObject({ color: 'pink' })
  await expect(page.getByRole('heading', { level: 1, name: '改版' })).toBeVisible()
})

test('a finished task opens from the review, to be read', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const id = await makeTask(page, pid, '写迁移')
  await page.request.patch(`/api/v1/tasks/${id}`, {
    headers: WEB,
    data: { status: 'done', notes: '先问清需求' },
  })

  // With no Done view, the week it was finished in is where it is read.
  await page.goto('/review')
  await page.getByRole('button', { name: 'Next week' }).click()
  await page.getByRole('main').getByText('写迁移', { exact: true }).click()
  // Beside the review, in the inspector: reading it does not mean finding it again in its tree.
  const pane = page.getByRole('complementary', { name: 'Inspector' })
  await expect(pane).toContainText('先问清需求')
})

// ----------------------------------------------------------- doing something to five rows

test('shift-click picks rows, and the bar finishes them in one press', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  for (const t of ['写迁移', '补测试', '接好验证器', '量一遍对比度']) await makeTask(page, pid, t)
  await openTree(page, pid)

  // A plain click still opens the detail, which is the gesture that must not become a mode.
  await openRow(page, '写迁移')
  await expect(page.getByRole('dialog', { name: 'Task details' })).toBeVisible()
  await page.locator('[data-detail-close]').click()
  await expect(page.locator('[data-selection-bar]')).toHaveCount(0)

  await row(page, '写迁移')
    .locator('[data-row-title]')
    .click({ modifiers: ['Shift'] })
  await row(page, '补测试')
    .locator('[data-row-title]')
    .click({ modifiers: ['Shift'] })
  await row(page, '接好验证器')
    .locator('[data-row-title]')
    .click({ modifiers: ['Shift'] })
  // Shift does not open anything.
  await expect(page.getByRole('dialog', { name: 'Task details' })).toHaveCount(0)
  await expect(page.locator('[data-selection-bar]')).toContainText('3 selected')

  // Shift again takes one back out.
  await row(page, '接好验证器')
    .locator('[data-row-title]')
    .click({ modifiers: ['Shift'] })
  await expect(page.locator('[data-selection-bar]')).toContainText('2 selected')

  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(page.locator('[data-selection-bar]')).toHaveCount(0)
  const after = await serverTasks(page, pid)
  const byTitle = Object.fromEntries(
    (after as { title: string; status: string }[]).map((t) => [t.title, t.status]),
  )
  expect(byTitle).toMatchObject({ 写迁移: 'done', 补测试: 'done', 接好验证器: 'todo' })
})

test('the rail count follows tasks finished from the tree', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '今天的三件')
  for (const t of ['一件', '两件', '三件'])
    await makeTask(page, pid, t, { scheduledOn: dayOffset(0) })
  await openTree(page, pid)
  // How many are planned for today, from the server the Today page reads.
  const planned = async () =>
    ((await (await page.request.get('/api/v1/tasks?view=today')).json()) as { tasks?: unknown[] })
      .tasks?.length ?? -1

  for (const t of ['一件', '两件', '三件']) await row(page, t).click({ modifiers: ['Shift'] })
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(page.locator('[data-selection-bar]')).toHaveCount(0)
  await expect.poll(planned).toBe(0)
})

test('the bar moves the picked rows to another project', async ({ page }) => {
  await registerFreshUser(page)
  const from = await makeProject(page, '改版')
  const to = await makeProject(page, '求职')
  await makeTask(page, from, '改简历')
  await makeTask(page, from, '留在这儿的')
  await openTree(page, from)

  await row(page, '改简历')
    .locator('[data-row-title]')
    .click({ modifiers: ['Shift'] })
  await pickOne(page, 'Move to project', '求职')

  await expect(row(page, '改简历')).toHaveCount(0)
  const moved = await serverTasks(page, to)
  expect((moved as { title: string; parentId: null }[]).map((t) => t.title)).toEqual(['改简历'])
  // It lands at the destination's root: keeping its old parent would mean moving the parent too.
  expect(moved[0]!.parentId).toBeNull()
})

test('the project title gets the width it needs, not the width it can shrink to', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/projects/${pid}`)

  // Measured, not read: a title truncated to a few characters still passes every assertion that
  // matches it by name, because truncation is CSS and the accessible name is whole.
  const heading = page.getByRole('heading', { level: 1, name: '改版' })
  const cut = await heading.evaluate((el) => {
    const inner = el.querySelector('button') ?? el
    return inner.scrollWidth > inner.clientWidth + 1
  })
  expect(cut, 'the project name is truncated at desk width').toBe(false)
})

test('a half-failed bulk action leaves exactly what still needs doing', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const a = await makeTask(page, pid, '写迁移')
  const b = await makeTask(page, pid, '补测试')
  await openTree(page, pid)

  await row(page, '写迁移')
    .locator('[data-row-title]')
    .click({ modifiers: ['Shift'] })
  await row(page, '补测试')
    .locator('[data-row-title]')
    .click({ modifiers: ['Shift'] })
  await expect(page.locator('[data-selection-bar]')).toContainText('2 selected')

  // One of the two is refused. The other really happens -- that is what makes this about partial
  // failure rather than about failure.
  await page.route(`**/api/v1/tasks/${b}`, (r) =>
    r.request().method() === 'PATCH' ? r.fulfill({ status: 500, body: '{}' }) : r.continue(),
  )
  await page.getByRole('button', { name: 'Mark done' }).click()

  await expect(page.locator('[data-toast]')).toContainText('1 of 2 tasks couldn’t be saved')
  // The one that worked has left the selection; the one that did not is still in it, so pressing
  // again retries precisely that and does not re-do the first.
  await expect(page.locator('[data-selection-bar]')).toContainText('1 selected')
  expect(a).toBeTruthy()
  const server = await serverTasks(page, pid)
  const byTitle = Object.fromEntries(
    (server as { title: string; status: string }[]).map((t) => [t.title, t.status]),
  )
  expect(byTitle).toMatchObject({ 写迁移: 'done', 补测试: 'todo' })

  // The retry goes through once the refusal stops.
  await page.unroute(`**/api/v1/tasks/${b}`)
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(page.locator('[data-selection-bar]')).toHaveCount(0)
})

test('the bar finishes the picked leaves, whatever has subtasks among the rows', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const big = await makeTask(page, pid, '大件')
  await makeTask(page, pid, '第一步', {}, big)
  await makeTask(page, pid, '第二步', {}, big)
  await makeTask(page, pid, '另一件')
  await openTree(page, pid)
  const pick = (title: string) =>
    row(page, title)
      .locator('[data-row-title]')
      .click({ modifiers: ['Shift'] })
  const statuses = async () =>
    Object.fromEntries((await serverTasks(page, pid)).map((t) => [t.title, t.status]))

  // The one with subtasks first: it is not marked, and one of them is still open.
  for (const t of ['大件', '另一件', '第一步']) await pick(t)
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(page.locator('[data-selection-bar]')).toContainText('1 selected')
  await expect(page.getByRole('alert')).toHaveText(
    'A task with subtasks takes its status from them',
  )
  expect(await statuses()).toEqual({
    大件: 'in_progress',
    第一步: 'done',
    第二步: 'todo',
    另一件: 'done',
  })

  // With the last one picked too, it comes done by itself, and nothing is left picked or said.
  await pick('第二步')
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(page.locator('[data-selection-bar]')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(await statuses()).toMatchObject({ 大件: 'done', 第二步: 'done' })
})

test('a refused bulk Done counts as left only what Done would mark', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const big = await makeTask(page, pid, '大件')
  await makeTask(page, pid, '第一步', {}, big)
  await makeTask(page, pid, '第二步', {}, big)
  const other = await makeTask(page, pid, '另一件')
  await openTree(page, pid)
  for (const t of ['大件', '第一步', '另一件'])
    await row(page, t)
      .locator('[data-row-title]')
      .click({ modifiers: ['Shift'] })

  await page.route(`**/api/v1/tasks/${other}`, (r) =>
    r.request().method() === 'PATCH' ? r.fulfill({ status: 500, body: '{}' }) : r.continue(),
  )
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(page.locator('[data-toast]')).toContainText('1 of 2 tasks couldn’t be saved')
})

test('a picked row that leaves the view leaves the selection too', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '改版')
  const parent = await makeTask(page, pid, '大件')
  await makeTask(page, pid, '藏起来的', {}, parent)
  await makeTask(page, pid, '看得见的')
  await openTree(page, pid)

  await row(page, '藏起来的')
    .locator('[data-row-title]')
    .click({ modifiers: ['Shift'] })
  await row(page, '看得见的')
    .locator('[data-row-title]')
    .click({ modifiers: ['Shift'] })
  await expect(page.locator('[data-selection-bar]')).toContainText('2 selected')

  // Folded away: what Mark done acts on is what can be seen.
  await page.getByRole('button', { name: 'Collapse' }).click()
  await expect(row(page, '藏起来的')).toHaveCount(0)
  await expect(page.locator('[data-selection-bar]')).toContainText('1 selected')
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(page.locator('[data-selection-bar]')).toHaveCount(0)

  const after = await serverTasks(page, pid)
  const byTitle = Object.fromEntries(
    (after as { title: string; status: string }[]).map((t) => [t.title, t.status]),
  )
  expect(byTitle).toMatchObject({ 藏起来的: 'todo', 看得见的: 'done' })
})
