import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Page, type Route } from '@playwright/test'
import {
  apiPost,
  gate,
  headMore,
  joinTeam,
  makeProject,
  makeTeam,
  navLink,
  openTaskPane,
  pressSignOut,
  registerFreshUser,
  sidewaysScroll,
  test,
  WEB,
} from './helpers'
import { PHONE, undersized } from './targets'

const NAME = '死亡无效'
const OTHER = 'Marsh Lane'
const pathOf = (page: Page) => new URL(page.url()).pathname
const theSwitch = (page: Page) => page.getByRole('button', { name: /^Workspace: / })
const item = (page: Page, name: string) => page.getByRole('menuitemradio', { name })
const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const text = (page: Page) => page.getByRole('textbox', { name: 'Note', exact: true })
const question = (page: Page) => page.getByRole('alertdialog')

async function goTo(page: Page, name: string) {
  await theSwitch(page).click()
  await item(page, name).click()
}

/** A note of the workspace that the page is of, open in its editor. */
async function openNote(page: Page, team: string | null, body = 'The first line.') {
  const res = await page.request.post('/api/v1/notes', {
    headers: { ...WEB, ...(team ? { [WORKSPACE_HEADER]: team } : {}) },
    data: { title: 'The keeper', body },
  })
  expect(res.status(), await res.text()).toBe(201)
  const { id } = (await res.json()) as { id: string }
  await page.goto(`${team ? `/t/${team}` : ''}/notes/${id}`)
  await expect(text(page)).toContainText(body)
  return id
}
const bodyOf = async (page: Page, team: string | null, id: string) => {
  const res = await page.request.get(`/api/v1/notes/${id}`, {
    headers: { ...WEB, ...(team ? { [WORKSPACE_HEADER]: team } : {}) },
  })
  return ((await res.json()) as { body: string }).body
}

test('an account without a team has the header it had', async ({ page }) => {
  await registerFreshUser(page)
  const bar = page.getByRole('banner')
  await expect(bar).toMatchAriaSnapshot(`
    - banner:
      - link "Workbench": CT
      - navigation "Location":
        - link "Today"
      - button /Search everything/
      - button /Capture/
      - button "Shortcuts"
      - button /theme|light|dark/
      - button /Account/
  `)
  await expect(theSwitch(page)).toHaveCount(0)
  expect((await bar.boundingBox())!.height).toBe(48)
  await expect(bar).toHaveCSS('border-bottom-width', '1px')
  await expect(page).toHaveTitle('Today, CTWS')

  await page.setViewportSize(PHONE)
  await expect(theSwitch(page)).toHaveCount(0)
  expect((await page.getByRole('main').boundingBox())!.y).toBe(0)
})

test('the switch lists Private, then the teams as they were joined, and goes there and back', async ({
  page,
  newContext,
  baseURL,
}) => {
  const owner = await (await newContext({ baseURL: baseURL! })).newPage()
  await registerFreshUser(owner, '/')
  const older = await makeTeam(owner, OTHER)
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  await joinTeam(page, older, '2026-12-04T10:00:00Z')
  await page.goto('/tasks')
  await expect(theSwitch(page)).toHaveText('Private')
  await expect(page).toHaveTitle('Tasks, CTWS')
  const plain = await page
    .getByRole('banner')
    .evaluate((el) => getComputedStyle(el).backgroundImage)
  expect(plain).toBe('none')

  await theSwitch(page).click()
  await expect(page.getByRole('menuitemradio')).toHaveText(['PrivateCurrent', OTHER, NAME])
  await expect(item(page, 'Private')).toHaveAttribute('aria-checked', 'true')
  await item(page, NAME).click()
  await expect(theSwitch(page)).toHaveText(NAME)
  expect(pathOf(page)).toBe(`/t/${team}/`)
  await expect(page).toHaveTitle(`Workbench, ${NAME}, CTWS`)

  // On every page, with the team's colour.
  for (const [place, name] of [
    ['Tasks', `Tasks, ${NAME}, CTWS`],
    ['Notes', `Notes, ${NAME}, CTWS`],
  ] as const) {
    await navLink(page, place).click()
    await expect(page).toHaveTitle(name)
    await expect(theSwitch(page)).toHaveText(NAME)
    await expect(page.getByRole('banner')).toHaveCSS('border-bottom-color', 'rgb(0, 128, 154)')
  }

  await goTo(page, 'Private')
  await expect(theSwitch(page)).toHaveText('Private')
  expect(pathOf(page)).toBe('/')
  await expect(page).toHaveTitle('Workbench, CTWS')
})

test('the workspace that the page is of is no way anywhere', async ({ page }) => {
  await registerFreshUser(page, '/')
  await makeTeam(page, NAME)
  await page.goto('/tasks')
  await goTo(page, 'Private')
  await expect(item(page, 'Private')).toHaveCount(0)
  expect(pathOf(page)).toBe('/tasks')
})

test('the teams are managed from the switch, at the private address', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  for (const at of ['/tasks', `/t/${team}/tasks`]) {
    await page.goto(at)
    await theSwitch(page).click()
    await page.getByRole('menuitem', { name: 'Manage teams' }).click()
    await expect(heading(page)).toHaveText('Teams')
    expect(pathOf(page)).toBe('/settings/teams')
  }
})

test('by the keyboard: open, choose, leave', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  await page.goto('/tasks')
  await theSwitch(page).focus()
  await page.keyboard.press('Enter')
  await expect(item(page, 'Private')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(theSwitch(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await expect(item(page, NAME)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(theSwitch(page)).toHaveText(NAME)
  expect(pathOf(page)).toBe(`/t/${team}/`)
})

test('two tabs have two workspaces, and a team’s address opens in that team', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  await page.goto('/tasks')
  const other = await page.context().newPage()
  await other.goto(`/t/${team}/tasks`)
  await expect(theSwitch(other)).toHaveText(NAME)
  await expect(other).toHaveTitle(`Tasks, ${NAME}, CTWS`)
  await page.reload()
  await expect(theSwitch(page)).toHaveText('Private')
  await navLink(other, 'Notes').click()
  await expect(other).toHaveTitle(`Notes, ${NAME}, CTWS`)
  expect(pathOf(other)).toBe(`/t/${team}/notes`)

  // Opened in a tab of its own from the list, this one stays.
  await theSwitch(page).click()
  const opened = page.context().waitForEvent('page')
  await item(page, NAME).click({ modifiers: ['ControlOrMeta'] })
  const third = await opened
  await expect(theSwitch(third)).toHaveText(NAME)
  expect(pathOf(page)).toBe('/tasks')
})

for (const from of ['private', 'team'] as const)
  test(`text typed just before the switch is saved (${from})`, async ({ page }) => {
    await registerFreshUser(page, '/')
    const team = await makeTeam(page, NAME)
    const here = from === 'team' ? team : null
    const id = await openNote(page, here)
    await text(page).click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type(' And the last one.')
    await goTo(page, from === 'team' ? 'Private' : NAME)
    await expect(theSwitch(page)).toHaveText(from === 'team' ? 'Private' : NAME)
    expect(await bodyOf(page, here, id)).toBe('The first line. And the last one.')
  })

test('the switch waits for a save on its way', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  const id = await openNote(page, team)
  const answer = gate()
  const sent = gate()
  await page.route(`**/api/v1/notes/${id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    sent.open()
    await answer.wait
    await route.fallback()
  })
  await text(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' More.')
  await goTo(page, 'Private')
  await sent.wait
  await expect(text(page)).toContainText('More.')
  expect(pathOf(page)).toBe(`/t/${team}/notes/${id}`)
  answer.open()
  await expect(theSwitch(page)).toHaveText('Private')
  expect(await bodyOf(page, team, id)).toBe('The first line. More.')
})

test('a note that cannot be saved keeps the page, and says so', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  const id = await openNote(page, team)
  await page.route(`**/api/v1/notes/${id}`, (route) =>
    route.request().method() === 'PATCH' ? route.fulfill({ status: 500 }) : route.fallback(),
  )
  await text(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' More.')
  await goTo(page, 'Private')
  await expect(question(page)).toContainText('Something you wrote isn’t saved.')
  await question(page).getByRole('button', { name: 'Keep writing' }).click()
  expect(pathOf(page)).toBe(`/t/${team}/notes/${id}`)
  await expect(text(page)).toContainText('The first line. More.')

  // Asked and answered: the browser does not ask once more.
  page.on('dialog', () => expect(false, 'the browser asked').toBe(true))
  await goTo(page, 'Private')
  await question(page).getByRole('button', { name: 'Go anyway' }).click()
  await expect(theSwitch(page)).toHaveText('Private')
})

test('a title written in place that cannot be saved keeps the page too', async ({ page }) => {
  await registerFreshUser(page, '/')
  await makeTeam(page, NAME)
  const project = await makeProject(page, 'P')
  await apiPost(page, '/tasks', { title: 'Find the lamp', projectId: project })
  await openTaskPane(page, project, 'Find the lamp')
  await page.route('**/api/v1/tasks/*', (route) =>
    route.request().method() === 'PATCH' ? route.fulfill({ status: 500 }) : route.fallback(),
  )
  const title = page
    .getByRole('dialog', { name: 'Task details' })
    .getByRole('textbox', { name: 'Title' })
  await title.fill('Find the lamp room')
  await goTo(page, NAME)
  await expect(question(page)).toContainText('Something you wrote isn’t saved.')
  await question(page).getByRole('button', { name: 'Keep writing' }).click()
  await expect(page.getByRole('dialog', { name: 'Task details' })).toContainText(
    'Find the lamp room',
  )
})

test('a line typed in Capture and not added asks first', async ({ page }) => {
  await registerFreshUser(page, '/')
  await makeTeam(page, NAME)
  await page.goto('/tasks')
  await theSwitch(page).waitFor()
  await page.keyboard.press('c')
  const box = page.getByRole('textbox', { name: 'Capture' })
  await box.fill('Ring the bell twice')
  await page.keyboard.press('Escape')
  await goTo(page, NAME)
  await expect(question(page)).toContainText('Something you wrote isn’t saved.')
  await question(page).getByRole('button', { name: 'Keep writing' }).click()
  await page.keyboard.press('c')
  await expect(box).toHaveValue('Ring the bell twice')
})

test('a form that is open asks first', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  await page.goto(`/t/${team}/projects/new`)
  await page.getByRole('textbox', { name: 'Name' }).fill('The drowned city')
  await goTo(page, 'Private')
  await expect(page.getByText('You have unsaved changes.')).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  expect(pathOf(page)).toBe(`/t/${team}/projects/new`)
  await goTo(page, 'Private')
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(theSwitch(page)).toHaveText('Private')
})

const webLink = (page: Page) => page.getByRole('form', { name: 'Add a web link' })

/** A project of the private workspace, open, in an account that has a team too. */
async function openProject(page: Page) {
  await registerFreshUser(page, '/')
  await makeTeam(page, NAME)
  const project = await makeProject(page, 'The drowned city')
  await page.goto(`/projects/${project}`)
  await theSwitch(page).waitFor()
  return project
}

/** The switch asks; the answer is to stay, and then to go. */
async function asksThenGoes(page: Page, stays: () => Promise<void>) {
  await goTo(page, NAME)
  await expect(question(page)).toContainText('Something you wrote isn’t saved.')
  await question(page).getByRole('button', { name: 'Keep writing' }).click()
  await stays()
  await goTo(page, NAME)
  await question(page).getByRole('button', { name: 'Go anyway' }).click()
  await expect(theSwitch(page)).toHaveText(NAME)
}

for (const how of ['half written', 'refused'] as const)
  test(`a web link that is ${how} asks first`, async ({ page }) => {
    await openProject(page)
    await page.route(/\/resources$/, (route) =>
      route.request().method() === 'POST' ? route.fulfill({ status: 500 }) : route.fallback(),
    )
    await page.getByRole('button', { name: 'Add a web link' }).click()
    const address = webLink(page).getByRole('textbox', { name: 'Address' })
    await address.fill('example.com/bell')
    if (how === 'refused') {
      await webLink(page).getByRole('button', { name: 'Add' }).click()
      await expect(webLink(page).getByRole('alert')).toBeVisible()
    }
    await asksThenGoes(page, () => expect(address).toHaveValue('example.com/bell'))
  })

test('a link to pin is kept where the press on the switch closes its box', async ({ page }) => {
  await openProject(page)
  const pin = page.getByRole('button', { name: 'Pin a link' }).first()
  const address = page
    .getByRole('form', { name: 'Pin a link' })
    .getByRole('textbox', { name: 'Address' })
  await pin.click()
  await address.fill('example.com/bell')
  await asksThenGoes(page, async () => {
    await pin.click()
    await expect(address).toHaveValue('example.com/bell')
  })
})

test('a stage’s name that was refused asks first', async ({ page }) => {
  const project = await openProject(page)
  await apiPost(page, '/tasks', { title: 'Find the lamp', projectId: project })
  await page.goto(`/projects/${project}`)
  await page.route('**/stages', (route) =>
    route.request().method() === 'PUT' ? route.fulfill({ status: 500 }) : route.fallback(),
  )
  await headMore(page, 'Edit stages')
  const sheet = page.getByRole('dialog', { name: 'Stages in The drowned city' })
  const box = sheet.getByRole('textbox', { name: 'New stage' })
  await sheet.getByRole('button', { name: 'Add a stage' }).click()
  await box.fill('Under water')
  await box.press('Enter')
  await expect(sheet.getByRole('alert')).toBeVisible()
  await asksThenGoes(page, () => expect(sheet).toBeVisible())
})

/** A new project of the private workspace, its Create answered as `answer` says. */
async function createProject(page: Page, answer: (route: Route) => Promise<void>) {
  await registerFreshUser(page, '/')
  await makeTeam(page, NAME)
  const sent = gate()
  await page.route('**/api/v1/projects', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent.open()
    await answer(route)
  })
  await page.goto('/projects/new')
  await page.getByRole('textbox', { name: 'Name' }).fill('The drowned city')
  await page.getByRole('button', { name: /^Create/ }).click()
  await sent.wait
}

test('a form on its way for too long asks, and goes by itself once it is saved', async ({
  page,
}) => {
  const answer = gate()
  await createProject(page, async (route) => {
    await answer.wait
    await route.fallback()
  })
  await goTo(page, NAME)
  await expect(question(page)).toContainText('Something you wrote isn’t saved.')
  expect(pathOf(page)).toBe('/projects/new')
  answer.open()
  await expect(theSwitch(page)).toHaveText(NAME)
  const res = await page.request.get('/api/v1/projects', { headers: WEB })
  expect(await res.text()).toContain('The drowned city')
})

test('a form that is refused as the person goes asks first', async ({ page }) => {
  const answer = gate()
  await createProject(page, async (route) => {
    await answer.wait
    await route.fulfill({ status: 500 })
  })
  await goTo(page, NAME)
  answer.open()
  await expect(page.getByText('You have unsaved changes.')).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('The drowned city')
  await goTo(page, NAME)
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(theSwitch(page)).toHaveText(NAME)
})

test('a message with words only in its text, refused late, is not left behind', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  await makeTeam(page, NAME)
  const { id } = await apiPost<{ id: string }>(page, '/people', { name: 'Lena Fischer' })
  const answer = gate()
  const sent = gate()
  await page.route('**/api/v1/communication', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent.open()
    await answer.wait
    await route.fulfill({ status: 500 })
  })
  await page.goto(`/people/${id}`)
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Log a message/ })
    .click()
  const said = page.getByRole('textbox', { name: 'What was said' })
  await expect(page.locator('.cm-content')).toBeVisible()
  await said.fill('The lease comes on Monday.')
  await page.getByRole('button', { name: /^Save/ }).click()
  await sent.wait
  await goTo(page, NAME)
  await expect(question(page)).toBeVisible()
  answer.open()
  await expect(question(page)).toHaveCount(0)
  await expect(page.getByText('You have unsaved changes.')).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(said).toContainText('The lease comes on Monday.')
  expect(pathOf(page)).toBe(`/people/${id}`)
})

test('the reason of a reminder that is refused asks first, and is there to send again', async ({
  page,
}) => {
  const project = await openProject(page)
  await apiPost(page, '/tasks', { title: 'Find the lamp', projectId: project })
  await openTaskPane(page, project, 'Find the lamp')
  const answer = gate()
  await page.route('**/reminders/**', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await answer.wait
    await route.fulfill({ status: 500 })
  })
  await page.locator('body').click({ position: { x: 1, y: 1 } })
  await page.keyboard.press('r')
  const dialog = page.getByRole('dialog', { name: 'Remind me about Find the lamp' })
  await dialog.getByRole('button', { name: 'Tomorrow' }).click()
  await dialog.getByLabel('Reason (optional)').fill('Ask Lena first')
  await dialog.getByRole('button', { name: 'Remind me' }).click()
  await expect(dialog).toHaveCount(0)
  await goTo(page, NAME)
  answer.open()
  await expect(question(page)).toContainText('Something you wrote isn’t saved.')
  await question(page).getByRole('button', { name: 'Keep writing' }).click()
  await page.locator('body').click({ position: { x: 1, y: 1 } })
  await page.keyboard.press('r')
  await expect(dialog.getByLabel('Reason (optional)')).toHaveValue('Ask Lena first')
  await page.unrouteAll()
  await dialog.getByRole('button', { name: 'Tomorrow' }).click()
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT')
  await dialog.getByRole('button', { name: 'Remind me' }).click()
  expect((await saved).ok()).toBe(true)
  await goTo(page, NAME)
  await expect(theSwitch(page)).toHaveText(NAME)
})

test('Discard in one form keeps what is written in another', async ({ page }) => {
  await registerFreshUser(page, '/')
  await makeTeam(page, NAME)
  const { id } = await apiPost<{ id: string }>(page, '/people', { name: 'Lena Fischer' })
  await page.goto(`/people/${id}`)
  await page.getByRole('button', { name: 'Add a web link' }).click()
  const address = webLink(page).getByRole('textbox', { name: 'Address' })
  await address.fill('example.com/bell')
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Log a message/ })
    .click()
  await page.getByRole('textbox', { name: 'Subject' }).fill('The lease')
  await goTo(page, NAME)
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(question(page)).toContainText('Something you wrote isn’t saved.')
  await question(page).getByRole('button', { name: 'Keep writing' }).click()
  await expect(address).toHaveValue('example.com/bell')
})

test('what was said not to be saved, and closed, is not asked about; it is there on return', async ({
  page,
}) => {
  const project = await openProject(page)
  await apiPost(page, '/tasks', { title: 'Find the lamp', projectId: project })
  await openTaskPane(page, project, 'Find the lamp')
  await page.route('**/api/v1/tasks/*', (route) =>
    route.request().method() === 'PATCH' ? route.fulfill({ status: 500 }) : route.fallback(),
  )
  const pane = page.getByRole('dialog', { name: 'Task details' })
  await pane.getByRole('textbox', { name: 'Title' }).fill('Find the lamp room')
  await pane.getByRole('textbox', { name: 'Title' }).press('Enter')
  await expect(pane).toContainText('Not saved: Find the lamp room')
  await pane.press('Escape')
  await expect(pane).toHaveCount(0)
  const foot = page.locator('[data-toast]')
  await expect(foot).toContainText('Couldn’t save')
  await foot.getByRole('button', { name: 'Close' }).click()
  await goTo(page, NAME)
  await expect(theSwitch(page)).toHaveText(NAME)
  await openTaskPane(page, project, 'Find the lamp')
  await expect(pane).toContainText('Not saved: Find the lamp room')
})

test('a form that is saved and stays asks nothing', async ({ page }) => {
  await registerFreshUser(page, '/')
  await makeTeam(page, NAME)
  await page.goto('/settings/profile')
  const form = page.getByRole('form', { name: 'Name and username' })
  await form.getByRole('textbox', { name: 'First' }).fill('Wren')
  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH')
  await form.getByRole('button', { name: /^Save/ }).click()
  expect((await saved).ok()).toBe(true)
  await goTo(page, NAME)
  await expect(theSwitch(page)).toHaveText(NAME)
})

test('an account without a team signs out past a web link that is half written', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  const project = await makeProject(page, 'The drowned city')
  await page.goto(`/projects/${project}`)
  await page.getByRole('button', { name: 'Add a web link' }).click()
  await webLink(page).getByRole('textbox', { name: 'Address' }).fill('example.com/bell')
  page.on('dialog', () => expect(false, 'the browser asked').toBe(true))
  await pressSignOut(page)
  await expect(page).toHaveURL(/\/login$/)
})

test('Back after a switch is the page that was left, in its own workspace', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  await page.goto('/tasks')
  await goTo(page, NAME)
  await expect(theSwitch(page)).toHaveText(NAME)
  await page.goBack()
  await expect(theSwitch(page)).toHaveText('Private')
  expect(pathOf(page)).toBe('/tasks')
  await expect(page).toHaveTitle('Tasks, CTWS')
  await page.goForward()
  await expect(theSwitch(page)).toHaveText(NAME)
  expect(pathOf(page)).toBe(`/t/${team}/`)
})

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true })

  test('the switch is a bar at the top of each page', async ({ page }) => {
    await registerFreshUser(page, '/')
    const team = await makeTeam(page, NAME)
    await page.goto('/tasks')
    const bar = page.locator('[data-space-bar]')
    expect(await bar.boundingBox()).toEqual({ x: 0, y: 0, width: PHONE.width, height: 48 })
    await theSwitch(page).click()
    expect(await undersized(page)).toEqual([])
    await item(page, NAME).click()
    await expect(theSwitch(page)).toHaveText(NAME)
    expect(pathOf(page)).toBe(`/t/${team}/`)
    for (const at of ['today', 'tasks', 'notes', 'projects', 'more']) {
      await page.goto(`/t/${team}/${at}`)
      await expect(theSwitch(page)).toHaveText(NAME)
      await expect(bar).toHaveCSS('border-bottom-color', 'rgb(0, 128, 154)')
      expect(await bar.boundingBox()).toEqual({ x: 0, y: 0, width: PHONE.width, height: 48 })
      expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
    }
  })

  test('a list’s own bar hangs under it', async ({ page }) => {
    await registerFreshUser(page, '/')
    await makeTeam(page, NAME)
    const project = await makeProject(page, 'P')
    for (let n = 0; n < 24; n++)
      await apiPost(page, '/tasks', { title: `Task ${n}`, projectId: project })
    await page.goto('/tasks')
    await expect(page.getByText('Task 23')).toHaveCount(1)
    await page.getByRole('main').evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
    const own = page.locator('[data-list-bar]')
    await expect(own).toBeVisible()
    expect((await own.boundingBox())!.y).toBe(48)
    await expect(theSwitch(page)).toBeVisible()
  })
})
