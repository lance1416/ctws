import { expect, test, type Page } from '@playwright/test'
import {
  apiPost,
  WEB,
  headNew,
  makeProject,
  makeTask,
  openDetail,
  openProject,
  registerFreshUser,
  openRow,
  editCircles,
  headMore,
} from './helpers'

/**
 * The project page: the head, the tree in a panel, and the detail as the third column rather than
 * a layer.
 *
 * - "the detail is a column, not a layer" is only provable from both ends of the width rule, and
 *   the focus trap has to be asserted present at one end and absent at the other -- a pane that
 *   always traps passes an overlay-only test, and one that never traps passes a pane-only test.
 */
const WIDE = { width: 1440, height: 1000 }
// 1024: the widest viewport still below the 1280 threshold, so it is the case a min-width rule
// gets wrong most easily.
const MEDIUM = { width: 1024, height: 800 }
const main = (page: Page) => page.getByRole('main')

// ------------------------------------------------------------------------------- the head

test('the head is the square and name, the views, New and More', async ({ page }) => {
  await registerFreshUser(page)
  const id = await makeProject(page, 'Job hunt')
  await page.goto(`/projects/${id}`)

  await expect(
    main(page).getByRole('button', { name: 'Change the colour and initials of Job hunt' }),
  ).toHaveText('JH')
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Job hunt')
  const views = main(page).getByRole('tablist', { name: 'View' })
  await expect(views.getByRole('tab', { name: 'Tree' })).toHaveAttribute('aria-selected', 'true')
  await expect(views.getByRole('tab', { name: 'Board' })).toHaveAttribute('aria-selected', 'false')
  // One Tab stop for the switch, and each tab names what it switches.
  await expect(views.getByRole('tab', { name: 'Board' })).toHaveAttribute('tabindex', '-1')
  const shown = await views.getByRole('tab', { name: 'Tree' }).getAttribute('aria-controls')
  await expect(page.locator(`[id="${shown!}"]`)).toBeVisible()
  await views.getByRole('tab', { name: 'Tree' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(views.getByRole('tab', { name: 'Board' })).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(/view=board/)
  await expect(page.locator('#project-board')).toBeVisible()
  await expect(
    page.getByRole('tablist', { name: 'Columns' }).getByRole('tab', { name: 'Status' }),
  ).toHaveAttribute('aria-controls', 'project-board')
  await page.keyboard.press('ArrowLeft')
  await expect(headNew(page)).toBeVisible()
  // Archive is in More, not a button of its own.
  await expect(main(page).getByRole('button', { name: 'Archive', exact: true })).toHaveCount(0)
  await main(page).getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.getByRole('menuitem')).toHaveText([
    /^Remind me…/,
    'Copy link',
    /^Edit stages/,
    'Archive',
    'Delete Job hunt…',
  ])
})

test('the inbox’s More has what every page’s has, and never archives or deletes it', async ({
  page,
}) => {
  await registerFreshUser(page)
  await openProject(page, 'Inbox')
  await main(page).getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.getByRole('menuitem')).toHaveText([/^Remind me…/, 'Copy link'])
})

for (const width of [1440, 1100, 390])
  test(`the name, the colour and the initials are changed in the head, ${width} wide`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await registerFreshUser(page)
    const id = await makeProject(page, 'Job hunt')
    await page.goto(`/projects/${id}`)
    const project = async () =>
      (await page.request.get(`/api/v1/projects/${id}`, { headers: WEB })).json()
    await main(page).getByRole('heading', { level: 1 }).getByRole('button').click()
    await main(page).getByRole('textbox', { name: 'Name' }).fill('Job search')
    await page.keyboard.press('Enter')
    const name = main(page).getByRole('heading', { level: 1, name: 'Job search' })
    await expect(name.getByRole('button')).toBeFocused()

    const square = main(page).getByRole('button', { name: /^Change the colour and initials/ })
    await square.click()
    const form = page.getByRole('dialog', { name: 'Colour and initials' })
    await form.getByRole('radio', { name: 'Teal' }).check({ force: true })
    // Nothing is changed until it is set.
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)
    await expect(square).toBeFocused()
    await expect(square).toHaveText('JH')

    await square.click()
    // Each colour is a radio named by its word, so the swatch is never the only sign (WCAG 1.4.1).
    await form.getByRole('radio', { name: 'Teal' }).check({ force: true })
    await form.getByRole('textbox', { name: 'Initials' }).fill('js')
    await form.getByRole('button', { name: 'Set' }).click()
    await expect(square).toHaveText('JS')
    await expect.poll(project).toMatchObject({ name: 'Job search', color: 'teal', initials: 'JS' })
    if (width === 390) return
    // The list beside it, on show where there is room, says so too.
    if (width === 1440)
      await expect(
        page
          .getByRole('navigation', { name: 'Projects' })
          .getByRole('link', { name: /Job search/ }),
      ).toContainText('JS')
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(square).toHaveText('JH')
  })

test('“N connections” goes to the list of them, from the board too', async ({ page }) => {
  await registerFreshUser(page)
  const id = await makeProject(page, 'Job hunt')
  for (let i = 0; i < 30; i++) await makeTask(page, id, `Task ${i}`)
  for (const givenName of ['Mira', 'Priya'])
    await apiPost(page, '/people', { givenName, projectIds: [id] })
  const heading = page.getByRole('heading', { name: 'Connections', level: 2 })
  for (const view of ['', '?view=board']) {
    await page.goto(`/projects/${id}${view}`)
    if (view) await expect(heading).toHaveCount(0)
    await page.getByRole('button', { name: '2 connections' }).click()
    await expect(heading).toBeFocused()
    await expect(heading).toBeInViewport()
    await expect(page).toHaveURL(new RegExp(`/projects/${id}$`))
  }
})

test('a project opens its page from a list of what is connected, not a panel', async ({ page }) => {
  await registerFreshUser(page)
  const id = await makeProject(page, 'Job hunt')
  const { id: monzo } = await apiPost(page, '/organisations', { name: 'Monzo' })
  await apiPost(page, '/relations', {
    from: { type: 'organisation', id: monzo },
    to: { type: 'project', id },
  })
  await page.goto(`/organisations/${monzo}`)
  await page
    .getByRole('region', { name: 'Connections' })
    .getByRole('link', { name: 'Job hunt' })
    .click()
  await expect(page).toHaveURL(new RegExp(`/projects/${id}$`))
})

test('the view is in the address, and B switches it', async ({ page }) => {
  await registerFreshUser(page)
  const id = await makeProject(page, 'P')
  await makeTask(page, id, '一条')
  await page.goto(`/projects/${id}`)
  const tab = (name: string) => main(page).getByRole('tab', { name })

  await tab('Board').click()
  await expect(page).toHaveURL(new RegExp(`/projects/${id}\\?view=board$`))
  await page.reload()
  await expect(tab('Board')).toHaveAttribute('aria-selected', 'true')
  // B from the page, not from a field.
  await page.keyboard.press('b')
  await expect(tab('Tree')).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(new RegExp(`/projects/${id}$`))
})

test('a pinned resource is a chip with its digit, and the digit opens it', async ({ page }) => {
  await registerFreshUser(page)
  const id = await makeProject(page, 'Job hunt')
  // Outside addresses answer from here: the test is about which one opens, not the web.
  await page
    .context()
    .route(/^https:\/\/(docs\.google|github)\.com\//, (r) =>
      r.fulfill({ contentType: 'text/html', body: '<title>outside</title>' }),
    )
  await page.goto(`/projects/${id}`)
  const pinned = main(page).locator('[data-pinned-resources]')
  // With none pinned, only the offer.
  await expect(pinned.locator('[data-pinned]')).toHaveCount(0)

  const pin = async (url: string, name?: string) => {
    await main(page).getByRole('button', { name: 'Pin a link' }).click()
    const form = page.getByRole('form', { name: 'Pin a link' })
    await form.getByLabel('Address').fill(url)
    if (name) await form.getByLabel('Name (optional)').fill(name)
    return form
  }
  // An address that cannot be followed is refused, and the field says why as it is typed; a
  // scheme still being typed is not, nor an address without one, which is taken as https.
  const refused = await pin('javascript:alert(1)')
  const why = refused.getByText('Use a web address, like github.com/acme.')
  await expect(why).toBeVisible()
  await expect(refused.getByLabel('Address')).toHaveAttribute('aria-invalid', 'true')
  await expect(refused.getByRole('button', { name: 'Pin' })).toBeDisabled()
  await refused.getByLabel('Address').fill('http')
  await expect(why).toHaveCount(0)
  await refused.getByLabel('Address').fill('example.com')
  await expect(why).toHaveCount(0)
  await expect(refused.getByRole('button', { name: 'Pin' })).toBeEnabled()
  await refused.getByLabel('Address').press('Escape')

  const first = await pin('https://docs.google.com/document/d/abc/edit', 'CV master')
  // Told what it is before it is pinned.
  await expect(first.locator('[data-recognised]')).toHaveText('Google Docs')
  await first.getByRole('button', { name: 'Pin' }).click()
  await expect(pinned.locator('[data-pinned="1"]')).toHaveText('CV master1')

  // A pull request with no name of its own is called by its number.
  await (await pin('https://github.com/o/r/pull/12')).getByRole('button', { name: 'Pin' }).click()
  await expect(pinned.locator('[data-pinned="2"]')).toHaveText('#122')

  // The digit opens it, in a tab of its own; the server kept both, in their places.
  const opened = page.waitForEvent('popup')
  await page.keyboard.press('2')
  expect((await opened).url()).toBe('https://github.com/o/r/pull/12')
  await page.reload()
  await expect(pinned.locator('[data-pinned]')).toHaveText(['CV master1', '#122'])
})

test('a task opens over the tree, which does not move, at 1440', async ({ page }) => {
  await registerFreshUser(page)
  await page.setViewportSize(WIDE)
  const pid = await makeProject(page, '三栏')
  await makeTask(page, pid, '被打开的任务')
  await makeTask(page, pid, '旁边的任务')
  await page.goto(`/projects/${pid}`)

  const treePanel = page.getByRole('region', { name: 'Tasks', exact: true })
  // The tree is inside the panel, not beside it: a panel drawn around nothing would otherwise pass.
  await expect(treePanel.locator('[data-task-tree]')).toHaveCount(1)
  // The head is above it.
  const bannerBox = (await main(page).locator('header').boundingBox())!
  const closedBox = (await treePanel.boundingBox())!
  expect(bannerBox.y + bannerBox.height).toBeLessThanOrEqual(closedBox.y + 1)

  await openDetail(page, '被打开的任务')
  const dialog = page.getByRole('dialog', { name: 'Task details' })
  await expect(dialog).toHaveAttribute('data-detail-mode', 'pane')
  // No layer over the page: as a column, a click on the tree is a click on the tree.
  await expect(page.locator('[data-detail-backdrop]')).toHaveCount(0)

  const paneBox = (await dialog.boundingBox())!
  const openBox = (await treePanel.boundingBox())!
  // Over the page: the tree is where it was and as wide as it was, to the pixel.
  expect(openBox).toEqual(closedBox)
  expect(openBox.x + openBox.width).toBeGreaterThan(paneBox.x)
  expect(Math.round(paneBox.width)).toBe(400)
  // The row it was opened from says so.
  await expect(page.locator('li[aria-current]')).toContainText('被打开的任务')

  // The tree is still operable, and clicking another row loads it into the same pane with no
  // closing step in between.
  await openRow(page, '旁边的任务')
  await expect(dialog.locator('[data-detail-title]')).toHaveValue('旁边的任务')
  // ...and the detail is a sheet laid over the page -- the `float` surface -- while the tree's
  // section is no box at all, so the one thing that floats is the one thing that looks it.
  const [paneBg, panelBg, float] = await Promise.all([
    dialog.evaluate((el) => getComputedStyle(el).backgroundColor),
    treePanel.evaluate((el) => getComputedStyle(el).backgroundColor),
    page.evaluate(() => {
      const probe = document.createElement('div')
      probe.style.backgroundColor = 'var(--color-float)'
      document.body.appendChild(probe)
      const c = getComputedStyle(probe).backgroundColor
      probe.remove()
      return c
    }),
  ])
  expect(paneBg).toBe(float)
  expect(panelBg).toBe('rgba(0, 0, 0, 0)')
})

/** A panel that leaves the page in use does not hold the keyboard (WCAG 2.1.2). */
test('on a desk the detail lies over a page still in use, and Tab leaves it', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '焦点')
  await makeTask(page, pid, '开着的任务')
  const dialog = page.getByRole('dialog', { name: 'Task details' })

  for (const size of [MEDIUM, WIDE]) {
    await page.setViewportSize(size)
    await page.goto(`/projects/${pid}`)
    await openDetail(page, '开着的任务')
    await expect(dialog).toHaveAttribute('data-detail-mode', 'pane')
    await expect(page.locator('[data-detail-backdrop]')).toHaveCount(0)
    await expect(dialog).toBeFocused()
    let left = false
    for (let i = 0; i < 40 && !left; i++) {
      await page.keyboard.press('Tab')
      left = await page.evaluate(() => !document.activeElement?.closest('[role="dialog"]'))
    }
    expect(left, `Tab leaves the panel at ${size.width}`).toBe(true)
    // Leaving it with Tab is not dismissing it; Escape still closes it onto its row.
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'More', exact: true }).press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Task: 开着的任务', exact: true })).toBeFocused()
  }
})

/**
 * The trap is built on tab order, not on a selector. A control the keyboard cannot reach
 * (`display:none`, `hidden`, `inert`, a folded `<details>`) sorting last must not stop the wrap, or
 * Tab walks out of a panel the reader cannot see past. The panel has no such control of its own,
 * so this plants one as its last child.
 */
test('the overlay trap ignores a trailing control the keyboard cannot reach', async ({ page }) => {
  await registerFreshUser(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await apiPost(page, '/people', { givenName: 'Ann' })
  await page.goto('/people')
  await editCircles(page)
  const dialog = page.getByRole('dialog', { name: 'Circles' })
  await expect(dialog).toHaveAttribute('data-detail-mode', 'overlay')
  await expect.poll(() => dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true)

  // A button the selector matches and the keyboard can never land on, as the last child.
  const planted = await dialog.evaluate((panel) => {
    const probe = document.createElement('button')
    probe.type = 'button'
    probe.textContent = 'probe'
    probe.style.display = 'none'
    panel.append(probe)
    return (
      panel.querySelectorAll(
        'input, select, textarea, button, a[href], [tabindex]:not([tabindex="-1"])',
      ).length > 0 &&
      probe === panel.lastElementChild &&
      probe.offsetParent === null
    )
  })
  expect(planted, 'the hidden trailing button was planted').toBe(true)

  const inside = () => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    expect(await inside(), `Tab press ${i + 1} left the overlay`).toBe(true)
  }
  // The planted node never took focus either.
  expect(await page.evaluate(() => document.activeElement?.textContent)).not.toBe('probe')
})

test('a delete question asked on one project does not follow to the next', async ({ page }) => {
  await registerFreshUser(page)
  await page.setViewportSize(WIDE)
  const a = await makeProject(page, 'Alpha')
  await makeTask(page, a, 'Only in Alpha')
  const b = await makeProject(page, 'Beta')
  await page.goto(`/projects/${b}`)
  await page.goto(`/projects/${a}`)
  await headMore(page, /^Delete /)
  await expect(page.getByRole('alertdialog')).toBeVisible()

  // The question is modal, so the page under it cannot be clicked; Back still leaves it.
  await page.goBack()
  await expect(page).toHaveURL(`/projects/${b}`)
  await expect(page.getByRole('heading', { name: 'Beta', level: 1 })).toBeVisible()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
})

test('the delete question still asks when counting what goes with the project fails', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Alpha')
  await page.route(`**/api/v1/tasks?projectId=${pid}`, (r) => r.fulfill({ status: 500 }))
  await page.goto(`/projects/${pid}`)
  await headMore(page, /^Delete /)
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Delete Alpha? Everything in it goes.')
  await expect(ask.getByRole('button', { name: /^Delete/ })).toBeEnabled()
})

test('the tree says it is reading, or that it could not, and is never an empty project then', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Slow')
  await makeTask(page, pid, 'Somewhere')
  const tree = page.getByRole('region', { name: 'Tasks' })

  // Held back, it draws grey rows under its column names, and no "New task" yet.
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/api/v1/tasks?projectId=*', async (route) => {
    await held
    await route.continue()
  })
  await page.goto(`/projects/${pid}`)
  await expect(tree.locator('[aria-busy="true"]')).toBeVisible()
  await expect(tree.getByRole('textbox', { name: 'New task' })).toHaveCount(0)
  await expect(page.getByText('No tasks in this project yet')).toHaveCount(0)
  release()
  await expect(tree.getByRole('listitem').filter({ hasText: 'Somewhere' })).toBeVisible()
  await page.unroute('**/api/v1/tasks?projectId=*')

  // Failing, it says so in its block with a way to try again, which brings the rows back.
  let failing = true
  await page.route('**/api/v1/tasks?projectId=*', (route) =>
    failing ? route.fulfill({ status: 500, body: '{}' }) : route.continue(),
  )
  await page.reload()
  await expect(tree.getByRole('alert')).toHaveText('Couldn’t load the tasks.')
  await expect(tree.getByRole('textbox', { name: 'New task' })).toHaveCount(0)
  failing = false
  await tree.getByRole('button', { name: 'Try again' }).click()
  await expect(tree.getByRole('listitem').filter({ hasText: 'Somewhere' })).toBeVisible()
})

test('a node linked to an organisation carries its mark after the name', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Job hunt')
  const stripe = await makeTask(page, pid, 'Stripe')
  await makeTask(page, pid, 'Update the CV')
  const org = await apiPost(page, '/organisations', { name: 'Stripe' })
  await apiPost(page, '/relations', {
    from: { type: 'task', id: stripe },
    to: { type: 'organisation', id: org.id },
  })
  await page.goto(`/projects/${pid}`)

  // The building after the name, saying which, and on no other row.
  const row = page.locator('[data-task-tree] li').filter({ hasText: 'Stripe' })
  await expect(
    row.locator('[data-row-organisation]').getByRole('link', { name: 'Stripe' }),
  ).toHaveAttribute('title', /Stripe/)
  await expect(page.locator('[data-row-organisation]')).toHaveCount(1)
})

test('the open project’s outline in the sidebar lists its open parents and its own leaves', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Job hunt')
  const amazon = await makeTask(page, pid, 'Amazon')
  const role = await makeTask(page, pid, 'SDE II, AWS Payments', {}, amazon)
  await makeTask(page, pid, 'System design round', {}, role)
  await makeTask(page, pid, 'Update the LinkedIn headline')
  // What is finished goes, a leaf or a parent with all it holds, so a long project stays short.
  await makeTask(page, pid, 'Write the cover letter', { status: 'done' })
  const shopify = await makeTask(page, pid, 'Shopify')
  await makeTask(page, pid, 'Final round', { status: 'cancelled' }, shopify)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/projects/${pid}`)

  // Parents at every depth and the project's own leaves, in the tree's order;
  // a leaf under a parent is the page's to show.
  const outline = page
    .getByRole('complementary', { name: 'Projects' })
    .locator('[data-project-outline]')
  await expect(outline.locator('[data-outline-title]')).toHaveText([
    'Amazon',
    'SDE II, AWS Payments',
    'Update the LinkedIn headline',
  ])
  // A click opens it on the page, in the inspector.
  await outline.getByRole('button', { name: 'SDE II, AWS Payments' }).click()
  await expect(
    page.getByRole('dialog', { name: 'Task details' }).locator('[data-detail-title]'),
  ).toHaveText('SDE II, AWS Payments')
  await expect(outline.getByRole('button', { name: 'SDE II, AWS Payments' })).toHaveAttribute(
    'aria-current',
    'true',
  )
})

test('the inbox is a tree to empty: Move to… takes a line to a project', async ({ page }) => {
  await registerFreshUser(page)
  const ctws = await makeProject(page, 'CTWS')
  const projects = (await (await page.request.get('/api/v1/projects')).json()) as
    { id: string; isInbox: boolean }[] | { projects: { id: string; isInbox: boolean }[] }
  const list = Array.isArray(projects) ? projects : projects.projects
  const inbox = list.find((p) => p.isInbox)!.id
  for (const t of ['想到的一句', '另一句']) await makeTask(page, inbox, t)
  await page.goto(`/projects/${inbox}?view=board`)

  // No Tree and Board here, and the tree whatever the address says.
  await expect(page.getByRole('tab', { name: 'Board' })).toHaveCount(0)
  await expect(page.locator('[data-task-tree]')).toBeVisible()

  const row = page.locator('[data-task-tree] li').filter({ hasText: '想到的一句' })
  await row.hover()
  await row.getByRole('button', { name: 'Move “想到的一句” to…' }).click()
  const picker = page.getByRole('dialog').filter({ hasText: 'Move “想到的一句” to' })
  await picker.getByRole('combobox', { name: 'Search' }).fill('CT')
  // Projects only, and never the inbox it is in.
  await expect(picker.getByRole('option')).toHaveCount(1)
  await picker.getByRole('option', { name: /CTWS/ }).click()

  await expect(picker).toHaveCount(0)
  await expect(row).toHaveCount(0)
  await expect(page.locator('[data-task-tree] li')).toHaveCount(1)
  const moved = await page.request.get(`/api/v1/tasks?projectId=${ctws}`)
  expect(
    ((await moved.json()) as { tasks: { title: string }[] }).tasks.map((t) => t.title),
  ).toEqual(['想到的一句'])

  // From the keyboard: M on a focused row opens the same picker, and the help says so.
  await page.getByRole('button', { name: 'Task: 另一句', exact: true }).focus()
  await page.keyboard.press('m')
  await expect(page.getByRole('dialog').filter({ hasText: 'Move “另一句” to' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toContainText(
    'Move to a project, in the inbox',
  )
})

test('Move to… goes inside a project to put a line under one of its parents', async ({ page }) => {
  await registerFreshUser(page)
  const jh = await makeProject(page, 'Job hunt')
  await makeProject(page, 'Journal')
  const amazon = await makeTask(page, jh, 'Amazon')
  await makeTask(page, jh, 'Phone screen', {}, amazon)
  const stripe = await makeTask(page, jh, 'Stripe')
  await makeTask(page, jh, 'Take-home', {}, stripe)
  await makeTask(page, jh, 'A leaf')
  const projects = (await (await page.request.get('/api/v1/projects')).json()) as {
    projects: { id: string; isInbox: boolean }[]
  }
  const inbox = projects.projects.find((p) => p.isInbox)!.id
  await makeTask(page, inbox, 'Ask about the team')
  await page.goto(`/projects/${inbox}`)

  // M, "job", →, Amazon, Enter.
  await page.getByRole('button', { name: 'Task: Ask about the team', exact: true }).focus()
  await page.keyboard.press('m')
  const picker = page.getByRole('dialog').filter({ hasText: 'Move “Ask about the team” to' })
  await page.keyboard.type('j')
  // A project with parents ends in "›"; one without has none.
  await expect(picker.getByRole('option', { name: /Journal/ })).toBeVisible()
  await expect(picker.getByRole('button', { name: 'Inside “Journal”' })).toHaveCount(0)
  await expect(picker.getByRole('button', { name: 'Inside “Job hunt”' })).toBeVisible()
  await page.keyboard.type('ob')
  await expect(picker.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('ArrowRight')

  // The parents, in the tree's order, no leaves and no "Top of" row; ← would go back.
  const parents = picker.getByRole('listbox', { name: 'Parents in Job hunt' })
  await expect(parents.getByRole('option')).toHaveText([/Amazon$/, /Stripe$/])
  await page.keyboard.press('ArrowLeft')
  await expect(picker.getByRole('option', { name: /Job hunt/ })).toBeVisible()
  await expect(picker.getByRole('combobox', { name: 'Search' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(parents.getByRole('option')).toHaveText([/Amazon$/, /Stripe$/])
  await page.keyboard.type('ama')
  await expect(parents.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')

  await expect(picker).toHaveCount(0)
  await expect(
    page.getByRole('status').filter({ hasText: 'Moved to Job hunt › Amazon' }),
  ).toBeVisible()
  const under = (await (await page.request.get(`/api/v1/tasks?projectId=${jh}`)).json()) as {
    tasks: { title: string; parentId: string | null }[]
  }
  expect(under.tasks.find((t) => t.title === 'Ask about the team')?.parentId).toBe(amazon)
})

test('M does nothing on a row outside the inbox', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'CTWS')
  await makeTask(page, pid, 'A line')
  await page.goto(`/projects/${pid}`)
  await page.getByRole('button', { name: 'Task: A line', exact: true }).focus()
  await page.keyboard.press('m')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

const rowOf = (page: Page, title: string) =>
  page.locator('[data-task-tree] > li').filter({ hasText: title })
const titles = (page: Page) => page.locator('[data-task-tree] [data-row-title]')

for (const width of [1440, 1100, 390])
  test(`a row’s “…” moves it, plans it and deletes it, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await registerFreshUser(page)
    const pid = await makeProject(page, 'Job hunt')
    for (const t of ['One', 'Two', 'Three']) await makeTask(page, pid, t)
    await page.goto(`/projects/${pid}`)
    const more = (title: string) => page.getByRole('button', { name: `More for “${title}”` })
    const item = (name: string) =>
      page
        .getByRole('menuitem', { name, exact: true })
        .or(page.getByRole('dialog').getByRole('button', { name, exact: true }))
    if (width === 390) expect((await more('One').boundingBox())!.width).toBeGreaterThanOrEqual(44)

    // The first goes no higher.
    await more('One').click()
    await expect(item('Move down')).toBeVisible()
    await expect(item('Move up')).toHaveCount(0)
    await item('Move down').click()
    await expect(titles(page)).toHaveText(['Two', 'One', 'Three'])
    await expect(more('One')).toBeFocused()

    await more('One').click()
    await item('Plan for a day…').click()
    await page.getByRole('button', { name: 'Planned, “One” tomorrow' }).click()
    await expect(rowOf(page, 'One')).toContainText('Tomorrow')
    await expect(more('One')).toBeFocused()

    // The page is still the project's: nothing opened behind the menu.
    await expect(page).toHaveURL(new RegExp(`/projects/${pid}$`))
    await more('One').click()
    await item('Delete…').click()
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: /^Delete/ })
      .click()
    await expect(titles(page)).toHaveText(['Two', 'Three'])
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  })
