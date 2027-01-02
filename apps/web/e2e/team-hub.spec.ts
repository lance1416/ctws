import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Page } from '@playwright/test'
import { asksInVain, busyTeam, writing } from './busyTeam'
import { makeProject, makeTask, makeTeam, registerFreshUser, test, WEB } from './helpers'
import { PHONE, undersized } from './targets'
import { block, NAME, title } from './teamPage'

// What the hub of a team has, and what of the private workspace it has not.
test.use({ timezoneId: 'Europe/London', viewport: { width: 1440, height: 900 } })

const DAYS = { past: '2027-01-11', today: '2027-01-12', later: '2027-01-15' }

/** In the order of the icon bar. */
const PLACES = [
  ['Workbench', ''],
  ['Today', '/today'],
  ['Calendar', '/calendar'],
  ['Tasks', '/tasks'],
  ['Projects', '/projects'],
  ['Meetings', '/meetings'],
  ['Notes', '/notes'],
] as const

/** Where the links of the page itself lead, when that is a page only the private workspace has. */
const waysOut = (page: Page) =>
  page
    .getByRole('main')
    .getByRole('link')
    .evaluateAll((all) =>
      all
        .map((a) => a.getAttribute('href') ?? '')
        .filter((to) =>
          /^(\/t\/[^/]+)?\/(people|organisations|communication|reading|review|migration|today\/wrap-up)\b/.test(
            to,
          ),
        ),
    )

const hrefs = (page: Page, nav: string) =>
  page
    .getByRole('navigation', { name: nav })
    .getByRole('link')
    .evaluateAll((all) => all.map((a) => a.getAttribute('href')))

test('each place of a team opens, and asks for nothing that a team does not have', async ({
  page,
  newContext,
}) => {
  // Every page is a whole load.
  test.slow()
  const asked = asksInVain(page)
  const { team } = await busyTeam(page, async () => (await newContext()).newPage(), DAYS)
  const at = `/t/${team}`
  await page.goto(at)
  await expect(title(page)).toHaveText('Tuesday, January 12')
  expect(await hrefs(page, 'Modules')).toEqual(PLACES.map(([, path]) => at + path))
  for (const [name, path] of PLACES) {
    await page.goto(at + path)
    await expect(
      page.getByRole('navigation', { name: 'Location' }).getByText(name, { exact: true }),
    ).toBeVisible()
    await page.waitForLoadState('networkidle')
    await expect(page.getByText('Couldn’t load')).toHaveCount(0)
    await expect(page.getByText('We moved your data')).toHaveCount(0)
    expect(await waysOut(page), name).toEqual([])
  }
  expect(asked).toEqual([])
})

test('so does the page of each kind of thing', async ({ page, newContext }) => {
  // Every page is a whole load.
  test.slow()
  const asked = asksInVain(page)
  const { team, projectId, drawing, meetingId } = await busyTeam(
    page,
    async () => (await newContext()).newPage(),
    DAYS,
  )
  const note = await writing(page, team)('/notes', { title: 'The keeper', body: 'One.' })
  for (const path of [
    `/projects/${projectId}`,
    `/projects/${projectId}?task=${drawing}`,
    `/projects/${projectId}?view=board`,
    `/meetings/${meetingId}?at=${DAYS.later}T19:00`,
    `/notes/${note}`,
    `/calendar?inspect=task:${drawing}`,
    '/settings/deleted',
  ]) {
    await page.goto(`/t/${team}${path}`)
    await expect(page.getByRole('main'), path).toBeVisible()
    await page.waitForLoadState('networkidle')
    await expect(page.getByText('Couldn’t load'), path).toHaveCount(0)
    expect(await waysOut(page), path).toEqual([])
  }
  expect(asked).toEqual([])
})

test('on a phone too, whose More has the same', async ({ page, newContext }) => {
  await page.setViewportSize(PHONE)
  const asked = asksInVain(page)
  const { team } = await busyTeam(page, async () => (await newContext()).newPage(), DAYS)
  const at = `/t/${team}`
  for (const [, path] of PLACES) {
    await page.goto(at + path)
    await expect(title(page)).toBeVisible()
    await page.waitForLoadState('networkidle')
    await expect(page.getByText('Couldn’t load')).toHaveCount(0)
  }
  const tabs = page.getByRole('navigation', { name: 'Main navigation' })
  await page.goto(`${at}/tasks`)
  await expect(tabs.getByRole('link')).toHaveText(['Today', 'Calendar', 'Tasks', 'More'])
  await expect(tabs.locator('[aria-current]')).toHaveText(['Tasks'])
  await expect(page.getByRole('main').getByRole('link', { name: 'More' })).toHaveCount(0)
  await tabs.getByRole('link', { name: 'More' }).click()
  await expect(page.getByRole('region', { name: 'Pages' }).getByRole('link')).toHaveText([
    'Workbench',
  ])
  await expect(page.getByRole('region', { name: 'Lists' }).getByRole('link')).toHaveText([
    'Tasks6',
    'Projects1',
    /^Meetings/,
    /^Notes/,
  ])
  await expect(page.getByRole('button', { name: `Search ${NAME}` })).toBeVisible()
  expect(await undersized(page)).toEqual([])
  expect(asked).toEqual([])
})

test('a page that only the private workspace has says so, and leads there', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  const made = await page.request.post('/api/v1/people', {
    headers: WEB,
    data: { name: 'Mira Holt' },
  })
  const person = `/people/${((await made.json()) as { id: string }).id}`
  const asked = asksInVain(page)
  const main = page.getByRole('main')
  for (const path of [
    '/people',
    person,
    '/organisations',
    '/communication',
    '/reading',
    '/review',
    '/today/wrap-up',
    '/migration',
  ]) {
    await page.goto(`/t/${team}${path}`)
    await expect(title(page), path).toHaveText(`Not in ${NAME}`)
    await expect(main.getByText('This is in your private workspace.')).toBeVisible()
    await expect(main.getByRole('link', { name: 'Open it there' })).toHaveAttribute('href', path)
    await expect(
      page.getByRole('navigation', { name: 'Location' }).locator('svg.lucide-lock'),
    ).toHaveCount(0)
    await page.waitForLoadState('networkidle')
  }
  await expect(page).toHaveTitle(new RegExp(`^Not in ${NAME}`))
  expect(asked).toEqual([])
  await page.goto(`/t/${team}${person}?from=search`)
  await main.getByRole('link', { name: 'Open it there' }).click()
  await expect(title(page)).toHaveText('Mira Holt')
  await expect(page).toHaveURL((url) => url.pathname + url.search === `${person}?from=search`)
})

test('search says where it looks, and offers what is there', async ({ page }) => {
  await registerFreshUser(page, '/')
  const banner = page.getByRole('banner')
  const box = page.getByRole('combobox', { name: 'Search' })
  // With one place to look in, there is nothing to say.
  await banner.getByRole('button', { name: /^Search everything/ }).click()
  await expect(box).toHaveAttribute('placeholder', 'Search, or type > for actions')
  await box.fill('dentist')
  await expect(page.getByText('No results match “dentist”.').first()).toBeVisible()

  const team = await makeTeam(page, NAME)
  await page.goto('/')
  await banner.getByRole('button', { name: /^Search Private/ }).click()
  await expect(box).toHaveAttribute('placeholder', 'Search Private, or type > for actions')
  await box.fill('dentist')
  const nothing = page.getByRole('dialog').getByRole('paragraph')
  await expect(nothing.first()).toHaveText('No results in your private workspace match “dentist”.')

  const asked = asksInVain(page)
  await page.goto(`/t/${team}`)
  await banner.getByRole('button', { name: new RegExp(`^Search ${NAME}`) }).click()
  await expect(page.getByRole('dialog', { name: `Search ${NAME}` })).toBeVisible()
  await expect(box).toHaveAttribute('placeholder', `Search ${NAME}, or type > for actions`)
  const goTo = page.getByRole('group', { name: 'Go to' }).getByRole('option')
  await expect(goTo).toHaveText([
    /^Workbench/,
    /^Today/,
    /^Calendar/,
    /^Tasks/,
    /^Projects/,
    /^Meetings/,
    /^Notes/,
  ])
  await box.fill('/')
  await expect(page.getByRole('option')).toHaveText(['Tasks', 'Projects', 'Meetings', 'Notes'])
  await box.fill('dentist')
  await expect(nothing.first()).toHaveText(`No results in ${NAME} match “dentist”.`)
  expect(asked).toEqual([])
})

test('the keys and their help are of what a team has', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  await page.goto(`/t/${team}`)
  await expect(title(page)).toBeVisible()
  for (const key of ['e', 'o', 'v', 'x', 'r']) {
    await page.keyboard.press('g')
    await page.keyboard.press(key)
    await expect(page).toHaveURL((url) => url.pathname.replace(/\/$/, '') === `/t/${team}`)
  }
  for (const key of ['p', 'o', 'x', 'r']) {
    await page.keyboard.press('n')
    await page.keyboard.press(key)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  await page.keyboard.press('g')
  await page.keyboard.press('m')
  await expect(title(page)).toHaveText('Meetings')
  await page.keyboard.press('?')
  const help = page.getByRole('dialog', { name: /shortcuts/i })
  await expect(help.getByText('Meetings', { exact: true }).first()).toBeVisible()
  for (const word of ['People', 'Organisations', 'Review', 'Communication', 'Reading'])
    await expect(help.getByText(word, { exact: true })).toHaveCount(0)
})

test('a new team starts with a project, a task and a meeting', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  await page.goto(`/t/${team}`)
  const steps = block(page, 'Start here')
  await expect(steps.getByRole('listitem')).toHaveText([
    'New projectA game, a fair, a trip',
    'New taskWith a person, or without one',
    'New meetingFor the whole team, or for some of you',
  ])
  await writing(page, team)('/projects', { name: 'The drowned city' })
  await page.reload()
  await expect(steps.getByRole('listitem')).toHaveCount(2)
  await steps.getByRole('button', { name: /^New meeting/ }).click()
  await expect(page.getByRole('dialog', { name: 'New meeting' })).toBeVisible()
})

test('the Calendar of a team says whose each thing is', async ({ page, newContext }) => {
  const { team } = await busyTeam(page, async () => (await newContext()).newPage(), DAYS)
  await page.goto(`/t/${team}/calendar`)
  await expect(page.getByRole('list', { name: 'Key' }).getByRole('listitem')).toHaveText([
    'Meeting',
    'Due',
    'Late',
  ])
  const square = (day: string) => page.locator(`[role=gridcell][data-day="${day}"]`)
  const entry = (day: string, named: string) =>
    square(day).locator('[data-entry]').filter({ hasText: named })
  await expect(
    entry(DAYS.later, 'Draw the boss room').locator('[data-entry-people]'),
  ).toContainText('You')
  await expect(entry(DAYS.later, 'Playtest').locator('[data-entry-people]')).toContainText(
    'You, Owen',
  )
  // One for the whole team names nobody.
  await expect(entry(DAYS.today, 'Weekly sync').locator('[data-entry-people]')).toHaveCount(0)
  await expect(square(DAYS.today)).toContainText('1 planned')
  await square(DAYS.today).locator('[data-day-number]').click()
  const planned = block(page, 'Planned').getByRole('listitem')
  await expect(planned).toContainText('Pay for the build server')
  await expect(planned).toContainText('Owen')
  await expect(block(page, 'Wrap-up')).toHaveCount(0)

  await page.setViewportSize(PHONE)
  await page.goto(`/t/${team}/calendar?day=${DAYS.later}`)
  const list = page.getByRole('main').getByRole('listitem')
  await expect(list.filter({ hasText: 'Draw the boss room' })).toContainText('You')
  await expect(list.filter({ hasText: 'Playtest' })).toContainText('You, Owen')
})

test('a square counts what it has no room for, and a meeting whose members all left has nobody', async ({
  page,
  newContext,
}) => {
  const { team, projectId, idOf } = await busyTeam(
    page,
    async () => (await newContext()).newPage(),
    DAYS,
  )
  const post = writing(page, team)
  for (const named of ['One', 'Two', 'Three'])
    await post('/tasks', { projectId, title: named, dueAt: '2027-01-20T12:00:00Z' })
  await post('/meetings', {
    title: 'Sound check',
    projectId,
    startsLocal: '2027-01-21T10:00',
    durationMinutes: 50,
    timeZone: 'Europe/London',
    members: [idOf('Owen')],
  })
  const gone = await page.request.delete(`/api/v1/teams/this/members/${idOf('Owen')}`, {
    headers: { ...WEB, [WORKSPACE_HEADER]: team },
  })
  expect(gone.ok(), await gone.text()).toBe(true)

  await page.goto(`/t/${team}/calendar`)
  const square = (day: string) => page.locator(`[role=gridcell][data-day="${day}"]`)
  // Each is two lines high with its person, and there are three.
  await expect(square('2027-01-20').locator('[data-entry]')).toHaveCount(1)
  await expect(square('2027-01-20')).toContainText('+2 more')
  await expect(square('2027-01-21').locator('[data-entry-people]')).toContainText('Nobody')
  await square('2027-01-20').locator('[data-day-number]').click()
  await expect(block(page, 'Due').getByRole('listitem')).toHaveCount(3)
})

/** The ends of what stands in the top bar, from the left. */
const inBar = (page: Page) =>
  page.getByRole('banner').evaluate((bar) => {
    const ends = (el: Element) => {
      const { left, right } = el.getBoundingClientRect()
      return [left, right] as const
    }
    const nav = bar.querySelector('nav[aria-label="Location"]')!
    const buttons = [...bar.querySelectorAll('button')].filter((b) => !nav.contains(b))
    const places = [...nav.querySelectorAll('svg, span, a')]
    return {
      bar: ends(bar),
      // The place is as long as what it draws, cut by nothing but its own “…”.
      parts: [...buttons, nav].map(ends).toSorted((a, b) => a[0] - b[0]),
      drawn: places.map(ends),
      place: ends(nav),
      icons: [...nav.querySelectorAll('svg')].map((i) => i.getBoundingClientRect().width),
      said: [...nav.querySelectorAll('span')].at(-1)!.getBoundingClientRect().width,
    }
  })

const LONG = 'The lighthouse keepers and friends of the drowned city club x'.slice(0, 60)
for (const [width, name] of [
  [1024, NAME],
  [1024, LONG],
  [1279, LONG],
  [1280, LONG],
  [1439, LONG],
  [1440, LONG],
] as const)
  test(`the top bar at ${width} has room for the switch of “${name.slice(0, 14)}”, the place and the search`, async ({
    page,
    context,
  }) => {
    await registerFreshUser(page, '/')
    const team = await makeTeam(page, name)
    const project = await writing(page, team)('/projects', {
      name: 'The drowned city of the north',
    })
    await page.setViewportSize({ width, height: 800 })
    const isWhole = async (at: string) => {
      await expect(page.getByRole('button', { name: /^Workspace: / }).first(), at).toBeVisible()
      const { bar, parts, drawn, place, icons, said } = await inBar(page)
      for (const [i, [left, right]] of parts.entries()) {
        expect(left, `${at}: ${JSON.stringify(parts)}`).toBeGreaterThanOrEqual(
          i === 0 ? bar[0] : parts[i - 1]![1],
        )
        expect(right, at).toBeLessThanOrEqual(bar[1])
      }
      for (const [left, right] of drawn) {
        expect(left, `${at}: the place`).toBeGreaterThanOrEqual(place[0] - 0.5)
        expect(right, `${at}: the place`).toBeLessThanOrEqual(place[1] + 0.5)
      }
      for (const wide of icons) expect(wide, at).toBeGreaterThanOrEqual(12)
      // A word, or the beginning of one.
      expect(said, at).toBeGreaterThanOrEqual(24)
    }
    for (const at of ['', '/meetings', `/projects/${project}`, '/people', '/settings/profile']) {
      await page.goto(`/t/${team}${at}`)
      await expect(page.getByRole('main')).toBeVisible()
      await page.waitForLoadState('networkidle')
      await isWhole(at)
    }
    await page.goto('/communication')
    await page.waitForLoadState('networkidle')
    await isWhole('the private one')
    await page.goto(`/t/${team}/projects/${project}`)
    await page.waitForLoadState('networkidle')
    await context.setOffline(true)
    await expect(page.getByRole('banner').getByText('Offline')).toBeVisible()
    await isWhole('offline')
    await context.setOffline(false)
  })

/** What opens from the top bar, whole in the window, with the button that opened it. */
const opened = async (page: Page, button: RegExp, box: ReturnType<Page['getByRole']>) => {
  const opener = page.getByRole('banner').getByRole('button', { name: button })
  const from = (await opener.boundingBox())!
  await opener.click()
  await expect(box).toBeVisible()
  // The box of a menu grows as it opens.
  await expect.poll(() => box.evaluate((el) => el.getAnimations().length)).toBe(0)
  const at = (await box.boundingBox())!
  const { width, height } = page.viewportSize()!
  expect(at.x, `${button}`).toBeGreaterThanOrEqual(0)
  expect(at.y, `${button}`).toBeGreaterThanOrEqual(0)
  expect(at.x + at.width, `${button}`).toBeLessThanOrEqual(width)
  expect(at.y + at.height, `${button}`).toBeLessThanOrEqual(height)
  await page.keyboard.press('Escape')
  await expect(box).toBeHidden()
  return { from, at }
}

test('what opens from the top bar of a team lies inside the window', async ({ page, context }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, LONG)
  const capture = page.getByRole('dialog', { name: 'Capture' })
  for (const width of [1024, 1279, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`/t/${team}/meetings`)
    await page.waitForLoadState('networkidle')
    await opened(page, /^Capture/, capture)
    await opened(page, /^Search/, page.getByRole('dialog', { name: /^Search/ }))
    await opened(page, /^Workspace: /, page.getByRole('menu'))
    await opened(page, /^Account/, page.getByRole('menu'))
    await context.setOffline(true)
    await expect(page.getByRole('banner').getByText('Offline')).toBeVisible()
    await opened(page, /^Capture/, capture)
    await context.setOffline(false)
  }
})

test('without a team, Capture opens under the left end of its button', async ({ page }) => {
  await registerFreshUser(page, '/')
  for (const width of [1024, 1279, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    const { from, at } = await opened(
      page,
      /^Capture/,
      page.getByRole('dialog', { name: 'Capture' }),
    )
    expect(Math.abs(at.x - from.x)).toBeLessThan(1)
  }
})

test('without a team, the top bar is as it was', async ({ page }) => {
  await registerFreshUser(page, '/')
  for (const width of [1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    const wide = (name: RegExp) =>
      page
        .getByRole('banner')
        .getByRole('button', { name })
        .evaluate((b) => b.getBoundingClientRect())
    const [search, capture] = [await wide(/^Search everything/), await wide(/^Capture/)]
    expect([search.width, capture.width]).toEqual([360, 240])
    // In the middle of what is inside the bar's edges.
    expect(Math.abs((search.left + capture.right) / 2 - (width - 2) / 2)).toBeLessThan(1)
  }
})

test('what is captured in a team is a task', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  for (const size of [PHONE, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size)
    await page.goto(`/t/${team}`)
    await page.getByRole('button', { name: /^Capture/ }).click()
    const capture = page.getByRole('dialog', { name: 'Capture' })
    const line = capture.getByRole('textbox', { name: 'Capture' })
    await line.fill('https://example.com/font')
    await expect(capture.getByRole('button', { name: /^Add/ })).toBeEnabled()
    await expect(capture.getByRole('radio')).toHaveCount(0)
    await expect(capture).not.toContainText(/reading/i)
  }
})

test('the private workspace at a team’s address is at its own', async ({ page }) => {
  await registerFreshUser(page, '/')
  await makeTeam(page, NAME)
  const me = (await (await page.request.get('/api/v1/auth/me', { headers: WEB })).json()) as {
    workspaceId: string
  }
  await page.goto(`/t/${me.workspaceId}/`)
  await expect(page).toHaveURL((url) => url.pathname === '/')
  await expect(page.getByRole('navigation', { name: 'Modules' }).getByText('People')).toBeVisible()
})

test('what was moved to the new layout is told at the private address', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  const asked = asksInVain(page)
  await page.goto(`/t/${team}/settings/data`)
  await expect(page).toHaveURL((url) => url.pathname === '/settings/data')
  await expect(block(page, 'Your data in the new layout')).toBeVisible()
  expect(asked.filter((a) => a.includes('Not sent'))).toEqual([])
})

test('a private workspace has all its places, with a team or without', async ({ page }) => {
  await registerFreshUser(page, '/')
  const all = [
    '/',
    '/today',
    '/calendar',
    '/review',
    '/tasks',
    '/projects',
    '/people',
    '/organisations',
    '/meetings',
    '/communication',
    '/reading',
    '/notes',
  ]
  await expect(title(page)).toBeVisible()
  expect(await hrefs(page, 'Modules')).toEqual(all)
  await makeTeam(page, NAME)
  await makeTask(page, await makeProject(page, 'Work'), 'Ask for a rise')
  await page.goto('/today')
  await expect(page.getByRole('link', { name: 'Wrap up the day' }).first()).toBeVisible()
  await expect(page.locator('[data-task-person]')).toHaveCount(0)
  expect(await hrefs(page, 'Modules')).toEqual(all)
})
