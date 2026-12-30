import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, openRow } from './helpers'

const PLACES = [
  'Workbench',
  'Today',
  'Calendar',
  'Review',
  'Tasks',
  'Projects',
  'People',
  'Organisations',
  'Meetings',
  'Communication',
  'Reading',
  'Notes',
]

test('the icon bar holds the twelve places in order, the current one selected', async ({
  page,
}) => {
  await registerFreshUser(page)
  const bar = page.getByRole('navigation', { name: 'Modules' })
  // Closed by hand, so that each place has a tip.
  await bar.getByRole('button', { name: 'Collapse' }).click()
  const names = await bar
    .getByRole('link')
    .evaluateAll((links) => links.map((a) => a.getAttribute('aria-label')))
  expect(names).toEqual(PLACES)
  await expect(bar.getByRole('link', { name: 'Today' })).toHaveAttribute('aria-current', 'page')

  // A place's name and its key show beside it, on the pointer or the keyboard, over the sidebar,
  // not as the browser's slow title.
  const people = bar.getByRole('link', { name: 'People' })
  const tip = people.locator('[data-icon-tip]')
  await expect(tip).toBeHidden()
  await people.hover()
  await expect(tip).toBeVisible()
  await expect(tip).toHaveText('PeopleG E')
  const [cell, said] = [(await people.boundingBox())!, (await tip.boundingBox())!]
  expect(said.x).toBeGreaterThan(cell.x + cell.width)
  await page.mouse.move(800, 400)
  await expect(tip).toBeHidden()
  await bar.getByRole('link', { name: 'Calendar' }).focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(bar.getByRole('link', { name: 'Calendar' }).locator('[data-icon-tip]')).toBeVisible()
  await expect(people).not.toHaveAttribute('title')

  await bar.getByRole('link', { name: 'People' }).click()
  await expect(page).toHaveURL(/\/people$/)
  await expect(bar.getByRole('link', { name: 'People' })).toHaveAttribute('aria-current', 'page')
  // A kind's module brings its sidebar, named for it.
  await expect(page.getByRole('complementary', { name: 'People' })).toBeVisible()
})

test('an icon’s tip waits for a resting pointer, then follows it along the bar at once', async ({
  page,
}) => {
  // The page's timers on a clock the test turns, so 300ms is exactly that.
  await page.clock.install({ time: new Date('2026-10-22T09:00:00Z') })
  await page.setViewportSize({ width: 1200, height: 800 })
  await registerFreshUser(page)
  await page.clock.pauseAt(new Date('2026-10-22T09:01:00Z'))
  const bar = page.getByRole('navigation', { name: 'Modules' })
  const tipOf = (name: string) => bar.getByRole('link', { name }).locator('[data-icon-tip]')
  // From off the bar: signing up ends on Today's cell, whose tip has come and made the bar quick.
  await page.mouse.move(800, 400)

  await bar.getByRole('link', { name: 'People' }).hover()
  await page.clock.runFor(299)
  await expect(tipOf('People')).toBeHidden()
  await page.clock.runFor(1)
  await expect(tipOf('People')).toBeVisible()
  // One has shown: the next cell's comes with no wait, and the last one goes.
  await bar.getByRole('link', { name: 'Organisations' }).hover()
  await expect(tipOf('Organisations')).toBeVisible()
  await expect(tipOf('People')).toBeHidden()
  // Off the bar and back: a rest again.
  await page.mouse.move(800, 400)
  await expect(tipOf('Organisations')).toBeHidden()
  await bar.getByRole('link', { name: 'Meetings' }).hover()
  await page.clock.runFor(100)
  await expect(tipOf('Meetings')).toBeHidden()
  await page.clock.runFor(200)
  await expect(tipOf('Meetings')).toBeVisible()
})

test('the top bar is 48 high and the icon bar, closed, 52 wide', async ({ page }) => {
  await page.setViewportSize({ width: 1279, height: 800 })
  await registerFreshUser(page)
  // The page's banner: a page may draw a <header> of its own inside main (Today's).
  const header = await page.getByRole('banner').boundingBox()
  expect(header?.height).toBe(48)
  const bar = await page.getByRole('navigation', { name: 'Modules' }).boundingBox()
  expect(bar?.width).toBe(52)
})

test('the old addresses go where their pages went', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/things')
  await expect(page).toHaveURL(/\/$/)
  await page.goto('/tasks/today')
  await expect(page).toHaveURL(/\/today$/)
  await page.goto('/tasks/review')
  await expect(page).toHaveURL(/\/review$/)
  // Things is nowhere: not on the bar, not among search's places.
  await expect(
    page.getByRole('navigation', { name: 'Modules' }).getByRole('link', { name: 'Things' }),
  ).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('option', { name: /^Things/ })).toHaveCount(0)
})

test('[ hides the sidebar, and the choice survives a reload', async ({ page }) => {
  await registerFreshUser(page, '/projects')
  const sidebar = page.getByRole('complementary', { name: 'Projects' })
  await expect(sidebar).toBeVisible()
  await page.getByRole('heading', { name: 'No projects yet' }).click()
  await page.keyboard.press('[')
  await expect(sidebar).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible()
  await expect(sidebar).toHaveCount(0)
  await page.keyboard.press('[')
  await expect(sidebar).toBeVisible()
})

test('the icon bar shows its names from 1280 wide, until closed by hand', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await registerFreshUser(page)
  const bar = page.getByRole('navigation', { name: 'Modules' })
  const name = bar.getByText('Organisations', { exact: true })
  await expect(name).toBeVisible()
  await bar.getByRole('button', { name: 'Collapse' }).click()
  await page.reload()
  await expect(bar.getByRole('button', { name: 'Show names' })).toBeVisible()
  await expect(name).toHaveCount(0)
})

test('the icon bar expands to names and keys, and stays expanded after a reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  await registerFreshUser(page)
  const bar = page.getByRole('navigation', { name: 'Modules' })
  await bar.getByRole('button', { name: 'Show names' }).click()
  await expect(bar.getByText('Organisations', { exact: true })).toBeVisible()
  await page.reload()
  await expect(bar.getByText('Organisations', { exact: true })).toBeVisible()
  await bar.getByRole('button', { name: 'Collapse' }).click()
  await expect(bar.getByText('Organisations', { exact: true })).toHaveCount(0)
})

test('expanding the icon bar leaves the sidebar, and the longest name fits', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await registerFreshUser(page, '/projects')
  const bar = page.getByRole('navigation', { name: 'Modules' })
  await bar.getByRole('button', { name: 'Collapse' }).click()
  await bar.getByRole('button', { name: 'Show names' }).click()
  // Naming the icons is not hiding the sidebar: `[` is what does that.
  await expect(page.getByRole('complementary', { name: 'Projects' })).toBeVisible()
  expect((await bar.boundingBox())!.width).toBe(216)
  const longest = bar.getByText('Communication', { exact: true })
  expect(await longest.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('the N prefix swallows a key that makes nothing', async ({ page }) => {
  await registerFreshUser(page)
  const before = page.url()
  // `Q` makes nothing after `N`, and must not reach anything else either.
  await page.keyboard.press('n')
  await page.keyboard.press('q')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(page.url()).toBe(before)
})

test('the inspector has its own address, survives a reload and closes on Esc', async ({ page }) => {
  await registerFreshUser(page, '/people?inspect=meeting:01a15e5c-0000-7000-8000-000000000000')
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector).toBeVisible()
  // A meeting that is not there says so in the meeting's narrow page.
  await expect(inspector).toContainText('This meeting is not here any more.')
  await expect
    .poll(() => inspector.evaluate((el) => el.contains(document.activeElement)))
    .toBe(true)
  await page.reload()
  await expect(inspector).toBeVisible()
  // The page under it stays: People is still the place.
  await expect(page.getByRole('heading', { name: 'People', level: 1 })).toBeVisible()
  await inspector.getByRole('button', { name: 'Close' }).focus()
  await page.keyboard.press('Escape')
  await expect(inspector).toHaveCount(0)
  await expect(page).toHaveURL(/\/people$/)
})

test('every place on the bar opens a page of its own, none of them a placeholder', async ({
  page,
}) => {
  await registerFreshUser(page)
  const bar = page.getByRole('navigation', { name: 'Modules' })
  for (const name of PLACES) {
    const link = bar.getByRole('link', { name, exact: true })
    const to = (await link.getAttribute('href'))!
    await link.click()
    await expect(page).toHaveURL(new URL(to, page.url()).href)
    await expect(link).toHaveAttribute('aria-current', 'page')
    // Each names itself once, even empty.
    await expect(page.getByRole('main').getByRole('heading', { level: 1 }), name).toHaveCount(1)
    await expect(page.getByText('Coming later.')).toHaveCount(0)
  }
})

/** What the server says it is: the image's tag (v0.31.5) or dev, and its commit if built with one. */
async function running(page: Page): Promise<{ version: string; commit: string | null }> {
  return (await page.request.get('/api/v1/health')).json()
}

test('the status bar says the build running, as the server does: the tag as it is', async ({
  page,
}) => {
  await registerFreshUser(page)
  const build = await running(page)
  // A release's tag or a working tree's dev, nothing written by hand.
  expect(build.version).toMatch(/^(v\d+\.\d+\.\d+|dev)$/)
  const bar = page.getByRole('contentinfo', { name: 'Status' })
  const version = bar.locator('[data-build-version]')
  // The tag as GitHub has it, word for word; the commit only for a screen reader.
  await expect(version).toHaveText(new RegExp(`^${build.version}(, Build [0-9a-f]+)?$`))
  // CI builds with its commit, so there it must be said; a stack built without one says none.
  if (process.env.CI) expect(build.commit).toMatch(/^[0-9a-f]{8}$/)
  if (build.commit) await expect(version).toHaveAttribute('title', `Build ${build.commit}`)
  // The frame's last 24, across the window, under the icon bar too.
  const box = (await bar.boundingBox())!
  const viewport = page.viewportSize()!
  expect([box.x, box.width, box.height, box.y + box.height]).toEqual([
    0,
    viewport.width,
    24,
    viewport.height,
  ])
})

test('on a phone the build is the last line of More, and there is no status bar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 852 })
  await registerFreshUser(page)
  const build = await running(page)
  await page.goto('/more')
  await expect(page.getByRole('heading', { level: 1, name: 'More' })).toBeVisible()
  await expect(page.getByRole('main').locator('[data-build-version]')).toHaveText(
    new RegExp(`^${build.version}(, Build [0-9a-f]+)?$`),
  )
  await expect(page.getByRole('contentinfo', { name: 'Status' })).toBeHidden()
})

test('on a phone More says what the number beside Review counts', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page)
  const review = page.getByRole('main').getByRole('link', { name: /^Review/ })
  await page.goto('/more')
  await expect(review).toHaveAccessibleName('Review 0 finished this week')
  const pid = await makeProject(page, 'Garden')
  await makeTask(page, pid, 'Sow the peas', { status: 'done' })
  await page.reload()
  await expect(review).toHaveAccessibleName('Review 1 finished this week')
})

test('the inspector and the task pane end above the status bar, which stays in sight', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page, '/people?inspect=meeting:01a15e5c-0000-7000-8000-000000000000')
  const status = (await page.locator('footer[aria-label="Status"]').boundingBox())!
  const bottom = async (panel: Locator) => {
    const box = (await panel.boundingBox())!
    return box.y + box.height
  }
  // The inspector, beside the page.
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector).toBeVisible()
  expect(await bottom(inspector)).toBeLessThanOrEqual(status.y + 0.5)
  await page.keyboard.press('Escape')

  // A task's pane, which is a dialog of its own.
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, 'A task')
  await page.goto(`/projects/${pid}`)
  await openRow(page, 'A task')
  const pane = page.getByRole('dialog', { name: 'Task details' })
  await expect(pane).toBeVisible()
  expect(await bottom(pane)).toBeLessThanOrEqual(status.y + 0.5)
})

// What is drawn for a screen reader alone, or waits behind a swiped row, is laid out from the
// nearest positioned box: in a long list with none, it stretches the document past the frame.
test('a long page scrolls inside the frame, never the document', async ({ page }) => {
  await registerFreshUser(page)
  const firm = await apiPost(page, '/organisations', { name: 'Harbour & Lane LLP' })
  const pid = await makeProject(page, 'Job hunt')
  const sarah = await apiPost(page, '/people', { givenName: 'Sarah', familyName: 'Whitfield' })
  await Promise.all([
    ...Array.from({ length: 30 }, (_, i) =>
      apiPost(page, '/communication', {
        direction: 'sent',
        channel: 'email',
        parties: [
          { type: 'organisation', id: firm.id },
          { type: 'person', id: sarah.id, role: 'to' },
        ],
        subject: `Message ${i}`,
        awaitingReply: true,
        followUpOn: '2030-01-01',
      }),
    ),
    ...Array.from({ length: 30 }, (_, i) =>
      makeTask(page, pid, `Task ${i}`, { status: 'in_progress', dueAt: '2030-01-01T09:00:00Z' }),
    ),
    ...Array.from({ length: 20 }, (_, i) => makeProject(page, `Project ${i}`)),
  ])
  const org = `/organisations/${firm.id}`
  // Each with something from the far end of it, so it is measured whole.
  const pages: [path: string, last: Locator][] = [
    [org, page.locator('[data-timeline-entry]').nth(29)],
    [`/communication`, page.locator('[data-thread]').nth(4)],
    [`/projects/${pid}`, page.getByText('Task 29', { exact: true }).first()],
    ['/more', page.getByRole('main').getByText('Project 19', { exact: true })],
    [`/today?inspect=organisation:${firm.id}`, page.getByLabel('Inspector')],
  ]
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size)
    for (const [path, last] of pages) {
      await page.goto(path)
      await expect(last).toBeAttached()
      const past = await page.evaluate(() => {
        const doc = document.scrollingElement!
        doc.scrollTo(0, 1e6)
        return { top: doc.scrollTop, over: doc.scrollHeight - window.innerHeight }
      })
      expect(past, `${path} at ${size.width}`).toEqual({ top: 0, over: 0 })
    }
  }
})
