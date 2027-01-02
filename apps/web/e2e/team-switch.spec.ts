import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Page } from '@playwright/test'
import {
  apiPost,
  gate,
  joinTeam,
  makeProject,
  makeTeam,
  navLink,
  openTaskPane,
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
