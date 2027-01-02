import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Locator, type Page } from '@playwright/test'
import {
  captureBox,
  gate,
  joinTeam,
  makeProject,
  makeTeam,
  nameAccount,
  openCapture,
  openNewTask,
  pickOne,
  registerFreshUser,
  test,
  WEB,
} from './helpers'
import { PHONE, undersized } from './targets'

// Where a new thing goes: the private workspace, or a team that the person chose, and never a place
// that the form did not show.

const TEAM = '死亡无效'

/** Somebody in a team that has a project of its own; asks the server in either workspace. */
async function inATeam(page: Page) {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, TEAM)
  const own = await makeProject(page, 'Move to Hackney')
  const ask = async <T = { id: string }>(
    method: string,
    path: string,
    { data, of = null }: { data?: object; of?: string | null } = {},
  ): Promise<T> => {
    const res = await page.request.fetch(`/api/v1${path}`, {
      method,
      headers: { ...WEB, ...(of ? { [WORKSPACE_HEADER]: of } : {}) },
      ...(data ? { data } : {}),
    })
    expect(res.ok(), `${method} ${path}: ${res.status()}`).toBe(true)
    return (await res.json()) as T
  }
  const art = (await ask('POST', '/projects', { data: { name: 'Art and sound' }, of: team })).id
  await page.goto('/projects')
  return { team, own, art, ask }
}
type Ask = Awaited<ReturnType<typeof inATeam>>['ask']

type Task = {
  id: string
  title: string
  projectId: string
  parentId: string | null
  assignee: { name: string } | null
}
/** Every open task of one workspace. */
const tasksOf = async (ask: Ask, of: string | null) =>
  (await ask<{ tasks: Task[] }>('GET', '/tasks?view=all', { of })).tasks
const titlesOf = async (ask: Ask, of: string | null) =>
  (await tasksOf(ask, of)).map((t) => t.title).sort()
const projectsOf = async (ask: Ask, of: string | null) =>
  (
    await ask<{ projects: { id: string; name: string; isInbox: boolean }[] }>('GET', '/projects', {
      of,
    })
  ).projects

const capture = (page: Page) => page.getByRole('dialog', { name: 'Capture' })
const savedIn = (where: Page | Locator) => where.getByRole('button', { name: /^Saved in: / })
const choose = (where: Page | Locator, name: string) => pickOne(where, 'Saved in', name)
const lands = (page: Page) => capture(page).getByRole('button', { name: /^Goes to/ })
const foot = (page: Page) => page.locator('[data-toast]')
const newTask = (page: Page) => page.getByRole('dialog', { name: 'New task' })
const title = (where: Locator) => where.getByRole('textbox', { name: 'Title' })
/** The workspace each write to this path named, in order; null for the private one. */
function writesTo(page: Page, path: string) {
  const all: (string | null)[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === `/api/v1${path}`)
      all.push(r.headers()[WORKSPACE_HEADER] ?? null)
  })
  return all
}

test('without a team nothing says where a new thing goes, and no request names a workspace', async ({
  page,
}) => {
  await registerFreshUser(page, '/projects')
  const own = await makeProject(page, 'Move to Hackney')
  const named: string[] = []
  page.on('request', (r) => {
    if (r.headers()[WORKSPACE_HEADER]) named.push(r.url())
  })
  await openCapture(page)
  await expect(lands(page)).toBeVisible()
  await expect(savedIn(page)).toHaveCount(0)
  await expect(page.locator('[data-saved-in]')).toHaveCount(0)
  await expect(capture(page).getByRole('radio')).toHaveText(['Task', 'Reading'])
  await page.keyboard.press('Escape')
  await page.goto(`/projects/${own}`)
  await openNewTask(page)
  await expect(title(newTask(page))).toBeVisible()
  await expect(newTask(page)).not.toContainText('Goes to')
  await page.keyboard.press('Escape')
  await page.goto('/projects/new')
  await expect(page.getByLabel('Name', { exact: true })).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText('Goes to')
  await page.goto('/notes/new')
  await expect(page.getByText('Not connected')).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText('Goes to')
  expect(named).toEqual([])
})

test('a captured line goes to the team chosen, says so with a way to it, and the next is private again', async ({
  page,
}) => {
  const { team, art, ask } = await inATeam(page)
  const box = await openCapture(page)
  await expect(savedIn(page)).toHaveText('Private')
  await box.fill('Draw the harbour #Move to Hackney')
  await expect(lands(page)).toHaveText(/Move to Hackney$/)
  await choose(capture(page), TEAM)
  // The project is of the other workspace: it is words again, and the list is the team's.
  await expect(lands(page)).toHaveText('Inbox')
  await lands(page).click()
  await expect(page.getByRole('menuitem')).toHaveText(['Inbox', /Art and sound$/])
  await page.getByRole('menuitem', { name: 'Art and sound' }).click()
  await capture(page).getByRole('button', { name: 'Person: No person' }).click()
  await page.getByRole('menuitemradio', { name: /^Robin Hale/ }).click()
  await box.fill('Draw the harbour')
  await box.press('Enter')
  const landed = capture(page)
    .getByRole('status')
    .filter({ hasText: `Added to ${TEAM}` })
  await expect(landed).toBeVisible()
  await expect(box).toHaveValue('')
  await expect(savedIn(page)).toHaveText('Private')
  await expect(lands(page)).toHaveText('Inbox')
  await expect(capture(page).locator('[data-person-chip]')).toHaveCount(0)
  expect(await tasksOf(ask, team)).toMatchObject([
    { title: 'Draw the harbour', projectId: art, assignee: { name: 'Robin Hale' } },
  ])
  expect(await titlesOf(ask, null)).toEqual([])

  await box.fill('Renew the passport')
  await box.press('Enter')
  await expect(
    capture(page).getByRole('status').filter({ hasText: 'Added to Inbox' }),
  ).toBeVisible()
  expect(await titlesOf(ask, null)).toEqual(['Renew the passport'])
  expect(await titlesOf(ask, team)).toEqual(['Draw the harbour'])

  await choose(capture(page), TEAM)
  await box.fill('Bell')
  await box.press('Enter')
  await capture(page).getByRole('link', { name: TEAM }).click()
  await expect(page).toHaveURL(new RegExp(`/t/${team}/projects/[^/]+\\?task=`))
  await expect(page.getByRole('dialog', { name: 'Task details' })).toContainText('Bell')
})

test('a pasted link is a pinned link in a team, and reading in the private workspace', async ({
  page,
}) => {
  const { team, art, ask } = await inATeam(page)
  const links = (of: string, on: string) =>
    ask<{ resources: { url: string }[] }>('GET', `/resources?type=project&id=${on}`, { of })
  const box = await openCapture(page)
  await box.fill('https://files.example.com/bell')
  await expect(capture(page).getByRole('radio', { name: 'Reading' })).toBeChecked()
  await choose(capture(page), TEAM)
  await expect(capture(page).getByRole('radio')).toHaveText(['Task', 'Pinned link'])
  await expect(capture(page).getByRole('radio', { name: 'Pinned link' })).toBeChecked()
  await expect(capture(page)).toContainText('A link becomes a pinned link.')
  await expect(lands(page)).toHaveText('Whole team')
  await box.press('Enter')
  await expect(capture(page).getByRole('status').filter({ hasText: TEAM })).toBeVisible()
  const inbox = (await projectsOf(ask, team)).find((p) => p.isInbox)!.id
  expect((await links(team, inbox)).resources).toMatchObject([
    { url: 'https://files.example.com/bell' },
  ])

  // On a project it takes a digit; words that are no address are no link.
  await choose(capture(page), TEAM)
  await box.fill('Bell')
  await capture(page).getByRole('radio', { name: 'Pinned link' }).click()
  await expect(capture(page)).toContainText('Use a web address')
  await expect(capture(page).getByRole('button', { name: /^Add/ })).toBeDisabled()
  await box.fill('https://files.example.com/build')
  await lands(page).click()
  await page.getByRole('menuitem', { name: 'Art and sound' }).click()
  await box.press('Enter')
  await expect(box).toHaveValue('')
  expect((await links(team, art)).resources).toMatchObject([{ pinnedRank: 1 }])

  await box.fill('https://files.example.com/novel')
  await box.press('Enter')
  await expect(capture(page).getByRole('status').filter({ hasText: 'To read' })).toBeVisible()
  expect(await ask('GET', '/reading')).toMatchObject({
    reading: [{ url: 'https://files.example.com/novel' }],
  })
  expect(await titlesOf(ask, team)).toEqual([])
})

test('“Try again” sends a line to the same team, and it is there once', async ({ page }) => {
  const { team, ask } = await inATeam(page)
  let down = true
  await page.route('**/api/v1/tasks', (r) =>
    down && r.request().method() === 'POST'
      ? r.fulfill({ status: 503, json: { title: 'Down' } })
      : r.fallback(),
  )
  const sent = writesTo(page, '/tasks')
  const box = await openCapture(page)
  await box.fill('Bell')
  await choose(capture(page), TEAM)
  await capture(page).getByRole('button', { name: /^Add/ }).click()
  await expect(capture(page)).toContainText('Couldn’t save. What you typed is still here.')
  await expect(savedIn(page)).toHaveText(TEAM)
  down = false
  await capture(page).getByRole('button', { name: 'Try again' }).click()
  await expect(box).toHaveValue('')
  expect(new Set(sent)).toEqual(new Set([team]))
  expect(await titlesOf(ask, team)).toEqual(['Bell'])
  expect(await titlesOf(ask, null)).toEqual([])
})

test('a line keeps its team over a reload; an empty box, and a project’s own Add, are private', async ({
  page,
}) => {
  const { own } = await inATeam(page)
  page.on('dialog', (d) => void d.accept())
  const box = await openCapture(page)
  await choose(capture(page), TEAM)
  // Nothing written: closed and opened again, it starts anew.
  await box.press('Escape')
  await openCapture(page)
  await expect(savedIn(page)).toHaveText('Private')
  await choose(capture(page), TEAM)
  await box.fill('Bell')
  await page.reload()
  await openCapture(page)
  await expect(box).toHaveValue('Bell')
  await expect(savedIn(page)).toHaveText(TEAM)
  // "New reading" is for the private workspace: the line for the team waits, and is back after.
  await box.press('Escape')
  await page.goto('/reading')
  await page.getByRole('main').getByRole('button', { name: /^New/ }).first().click()
  await expect(box).toHaveValue('')
  await expect(savedIn(page)).toHaveText('Private')
  await expect(capture(page).getByRole('radio', { name: 'Reading' })).toBeChecked()
  await box.press('Escape')
  await page.goto(`/projects/${own}`)
  await openCapture(page)
  await expect(box).toHaveValue('Bell')
  await expect(savedIn(page)).toHaveText(TEAM)
})

test('what is kept of a form of the private page is not in the team, and the reverse', async ({
  page,
}) => {
  const { team } = await inATeam(page)
  page.on('dialog', (d) => void d.accept())
  await (await openCapture(page)).fill('Renew the passport')
  await page.goto(`/t/${team}/projects`)
  await expect(await openCapture(page)).toHaveValue('')
  // Opened in the team, it is fixed.
  await expect(savedIn(page)).toHaveCount(0)
  await expect(capture(page).locator('[data-saved-in]')).toHaveText(TEAM)
  await captureBox(page).fill('Bell')
  await page.goto('/projects')
  await expect(await openCapture(page)).toHaveValue('Renew the passport')
  await expect(savedIn(page)).toHaveText('Private')
})

test('in a team’s own page a link is pinned, and a task can have its person', async ({ page }) => {
  const { team, ask } = await inATeam(page)
  await page.goto(`/t/${team}/projects`)
  const box = await openCapture(page)
  await box.fill('https://files.example.com/bell')
  await expect(capture(page).getByRole('radio', { name: 'Pinned link' })).toBeChecked()
  await box.press('Enter')
  await expect(
    capture(page).getByRole('status').filter({ hasText: 'Added to Whole team' }),
  ).toBeVisible()
  await box.fill('Bell')
  await capture(page).getByRole('button', { name: 'Person: No person' }).click()
  await page.getByRole('menuitemradio', { name: /^Robin Hale/ }).click()
  await box.press('Enter')
  await expect(box).toHaveValue('')
  expect(await tasksOf(ask, team)).toMatchObject([
    { title: 'Bell', assignee: { name: 'Robin Hale' } },
  ])
  expect(await titlesOf(ask, null)).toEqual([])
})

test('New task: another workspace clears the project, the parent and the person', async ({
  page,
}) => {
  const { team, own, art, ask } = await inATeam(page)
  await ask('POST', '/tasks', { data: { title: 'Pack the books', projectId: own } })
  const bell = await ask('POST', '/tasks', {
    data: { title: 'Sounds', projectId: art },
    of: team,
  })
  await page.goto(`/projects/${own}`)
  await openNewTask(page)
  const form = newTask(page)
  await title(form).fill('Record the bell')
  await pickOne(form, 'Put it under', /Pack the books/)
  await choose(form, TEAM)
  await expect(form.getByRole('button', { name: 'Put it under: Top level' })).toBeVisible()
  await expect(form.getByRole('button', { name: 'Projects: Inbox' })).toBeVisible()
  await expect(form.getByText('People', { exact: true })).toHaveCount(0)
  await pickOne(form, 'Projects', 'Art and sound')
  await pickOne(form, 'Put it under', /Sounds/)
  await form.getByRole('button', { name: 'Assign to me' }).click()
  await choose(form, 'Private')
  await expect(form.getByRole('button', { name: 'Projects: Move to Hackney' })).toBeVisible()
  await expect(form.getByRole('button', { name: 'Put it under: Top level' })).toBeVisible()
  await choose(form, TEAM)
  await expect(form.getByRole('button', { name: 'Projects: Inbox' })).toBeVisible()
  await expect(form.getByRole('button', { name: 'Person: No person' })).toBeVisible()
  await pickOne(form, 'Projects', 'Art and sound')
  await pickOne(form, 'Put it under', /Sounds/)
  await form.getByRole('button', { name: 'Assign to me' }).click()
  await form.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(form).toHaveCount(0)
  await expect(foot(page)).toContainText(`Added to ${TEAM}`)
  // What would take it back is on another page: here there is only the way to it.
  await expect(foot(page).getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+z')
  expect((await tasksOf(ask, team)).find((t) => t.title === 'Record the bell')).toMatchObject({
    projectId: art,
    parentId: bell.id,
    assignee: { name: 'Robin Hale' },
  })
  expect(await titlesOf(ask, null)).toEqual(['Pack the books'])
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(page).toHaveURL(new RegExp(`/t/${team}/projects/${art}\\?task=`))
})

test('New task: with “add another” the next one is private again, in the project it was opened on', async ({
  page,
}) => {
  const { team, own, ask } = await inATeam(page)
  await page.goto(`/projects/${own}`)
  await openNewTask(page)
  const form = newTask(page)
  await title(form).fill('Record the bell')
  await choose(form, TEAM)
  await title(form).press('ControlOrMeta+Enter')
  await expect(title(form)).toHaveValue('')
  await expect(savedIn(form)).toHaveText('Private')
  await expect(form.getByRole('button', { name: 'Projects: Move to Hackney' })).toBeVisible()
  await title(form).fill('Pack the books')
  await title(form).press('ControlOrMeta+Enter')
  await expect(title(form)).toHaveValue('')
  expect(await titlesOf(ask, team)).toEqual(['Record the bell'])
  expect(await tasksOf(ask, null)).toMatchObject([{ title: 'Pack the books', projectId: own }])
})

test('New task: a draft keeps its team and project over a reload, and a failed save is sent there', async ({
  page,
}) => {
  const { team, own, art, ask } = await inATeam(page)
  page.on('dialog', (d) => void d.accept())
  let down = true
  await page.route('**/api/v1/tasks', (r) =>
    down && r.request().method() === 'POST'
      ? r.fulfill({ status: 503, json: { title: 'Down' } })
      : r.fallback(),
  )
  const sent = writesTo(page, '/tasks')
  await page.goto(`/projects/${own}`)
  await openNewTask(page)
  const form = newTask(page)
  await title(form).fill('Record the bell')
  await choose(form, TEAM)
  await pickOne(form, 'Projects', 'Art and sound')
  await page.reload()
  await openNewTask(page)
  await expect(title(form)).toHaveValue('Record the bell')
  await expect(savedIn(form)).toHaveText(TEAM)
  await expect(form.getByRole('button', { name: 'Projects: Art and sound' })).toBeVisible()
  const create = form.getByRole('button', { name: 'Create', exact: true })
  await create.click()
  await expect(form.getByRole('alert')).toBeVisible()
  await expect(savedIn(form)).toHaveText(TEAM)
  down = false
  await create.click()
  await expect(form).toHaveCount(0)
  expect(new Set(sent)).toEqual(new Set([team]))
  expect(await tasksOf(ask, team)).toMatchObject([{ title: 'Record the bell', projectId: art }])
  expect(await titlesOf(ask, null)).toEqual([])
})

test('New task: a save that fails after the form is closed comes back with its team', async ({
  page,
}) => {
  const { team, own, ask } = await inATeam(page)
  const held = gate()
  let down = true
  await page.route('**/api/v1/tasks', async (r) => {
    if (!down || r.request().method() !== 'POST') return r.fallback()
    await held.wait
    return r.fulfill({ status: 503, json: { title: 'Down' } })
  })
  await page.goto(`/projects/${own}`)
  await openNewTask(page)
  await title(newTask(page)).fill('Record the bell')
  await choose(newTask(page), TEAM)
  await newTask(page).getByRole('button', { name: 'Create', exact: true }).click()
  await page.keyboard.press('Escape')
  held.open()
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(savedIn(newTask(page))).toHaveText(TEAM)
  down = false
  await newTask(page).getByRole('button', { name: 'Create', exact: true }).click()
  await expect(foot(page)).toContainText(`Added to ${TEAM}`)
  expect(await titlesOf(ask, team)).toEqual(['Record the bell'])
  expect(await titlesOf(ask, null)).toEqual([])
})

test('a team they were taken out of since: nothing is sent until they choose, and the words stay', async ({
  page,
  browser,
}) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, TEAM)
  const other = await (await browser.newContext({ baseURL: new URL(page.url()).origin })).newPage()
  await registerFreshUser(other, '/')
  await nameAccount(other, 'Owen Park')
  await joinTeam(other, team, '2026-12-04T10:00:00Z')
  const owen = (await (await other.request.get('/api/v1/auth/me', { headers: WEB })).json()) as {
    id: string
  }
  await other.goto('/projects')
  const box = await openCapture(other)
  await choose(capture(other), TEAM)
  await box.fill('Bell')
  const removed = await page.request.delete(`/api/v1/teams/this/members/${owen.id}`, {
    headers: { ...WEB, [WORKSPACE_HEADER]: team },
  })
  expect(removed.ok(), await removed.text()).toBe(true)
  const sent = writesTo(other, '/tasks')
  await box.press('Enter')
  const said = `You are not in ${TEAM} any more. Choose where this goes.`
  await expect(capture(other)).toContainText(said)
  await expect(box).toHaveValue('Bell')
  await expect(capture(other).getByRole('button', { name: /^Add/ })).toBeDisabled()
  const before = sent.length
  await box.press('Enter')
  expect(sent.every((w) => w === team)).toBe(true)
  expect(sent).toHaveLength(before)
  await choose(capture(other), 'Private')
  await expect(box).toHaveValue('Bell')
  await box.press('Enter')
  await expect(
    capture(other).getByRole('status').filter({ hasText: 'Added to Inbox' }),
  ).toBeVisible()
  await other.context().close()
})

test('a meeting, a project and a link go to the team chosen, and a reload keeps it', async ({
  page,
}) => {
  const { team, own, art, ask } = await inATeam(page)
  page.on('dialog', (d) => void d.accept())
  await page.goto('/meetings')
  const openMeeting = async () => {
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page
      .getByRole('main')
      .getByRole('button', { name: /^New meeting/ })
      .first()
      .click()
  }
  await openMeeting()
  const meeting = page.getByRole('dialog', { name: 'New meeting' })
  await title(meeting).fill('Playtest')
  await pickOne(meeting, 'Projects', 'Move to Hackney')
  await choose(meeting, TEAM)
  await expect(meeting.getByRole('button', { name: 'Projects: No project' })).toBeVisible()
  await expect(meeting.getByRole('button', { name: 'Attending: Whole team' })).toBeVisible()
  await pickOne(meeting, 'Projects', 'Art and sound')
  await page.reload()
  await openMeeting()
  await expect(title(meeting)).toHaveValue('Playtest')
  await expect(savedIn(meeting)).toHaveText(TEAM)
  await expect(meeting.getByRole('button', { name: 'Projects: Art and sound' })).toBeVisible()
  const made = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/api/v1/meetings'),
  )
  await meeting.getByRole('button', { name: 'Create', exact: true }).click()
  expect(await (await made).json()).toMatchObject({
    title: 'Playtest',
    projectId: art,
    members: { wholeTeam: true },
  })
  await expect(meeting).toHaveCount(0)
  await expect(foot(page)).toContainText(`Added to ${TEAM}`)
  await expect(page).toHaveURL((url) => url.pathname === '/meetings')

  await page.goto('/projects/new')
  await page.getByLabel('Name', { exact: true }).fill('Chapter two')
  await choose(page, TEAM)
  await page.reload()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Chapter two')
  await expect(savedIn(page)).toHaveText(TEAM)
  await page
    .getByRole('button', { name: /^Create project/ })
    .filter({ visible: true })
    .click()
  await expect(page).toHaveURL((url) => url.pathname === '/projects')
  await expect(foot(page)).toContainText(`Added to ${TEAM}`)
  expect((await projectsOf(ask, team)).map((p) => p.name)).toContain('Chapter two')
  expect((await projectsOf(ask, null)).map((p) => p.name)).not.toContain('Chapter two')

  const pin = page.getByRole('dialog', { name: 'Pin a link' })
  const openPin = async () => {
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.keyboard.press('n')
    await page.keyboard.press('l')
  }
  await page.goto('/tasks')
  await openPin()
  await pin.getByLabel('Web address').fill('https://files.example.com/bell')
  await pickOne(pin, 'Projects', 'Move to Hackney')
  await choose(pin, TEAM)
  await expect(pin.locator('[data-pin-where]')).toHaveText('Pins for Whole team')
  await page.reload()
  await openPin()
  await expect(savedIn(pin)).toHaveText(TEAM)
  await pin.getByRole('button', { name: 'Pin', exact: true }).click()
  await expect(pin).toHaveCount(0)
  await expect(foot(page)).toContainText(`Added to ${TEAM}`)
  await openPin()
  await expect(savedIn(pin)).toHaveText('Private')
  await page.keyboard.press('Escape')
  expect(
    (await ask<{ resources: [] }>('GET', `/resources?type=project&id=${own}`)).resources,
  ).toEqual([])
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(page).toHaveURL(new RegExp(`/t/${team}/?$`))
  await expect(page.getByRole('region', { name: 'Pinned links', exact: true })).toContainText(
    'files.example.com',
  )
})

test('a new note is written on the page of the team chosen, and none of it is saved here', async ({
  page,
}) => {
  const { team, ask } = await inATeam(page)
  const sent = writesTo(page, '/notes')
  await page.goto('/notes/new')
  await expect(savedIn(page)).toHaveText('Private')
  await choose(page, TEAM)
  await expect(page).toHaveURL((url) => url.pathname.startsWith(`/t/${team}/notes/`))
  await expect(page.locator('[data-saved-in]')).toHaveText(TEAM)
  await page.getByRole('textbox', { name: 'Title' }).fill('The keeper')
  await expect(page).toHaveURL(new RegExp(`/t/${team}/notes/(?!new)`))
  expect(sent).toEqual([team])
  const notes = (of: string | null) =>
    ask<{ notes: { title: string }[] }>('GET', '/notes', { of }).then((a) => a.notes)
  expect(await notes(null)).toEqual([])
  expect(await notes(team)).toMatchObject([{ title: 'The keeper' }])
})

test('a note with its first words, not saved yet, takes them along', async ({ page }) => {
  const { team } = await inATeam(page)
  const sent: (string | null)[] = []
  let down = true
  await page.route('**/api/v1/notes', (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    if (down) return r.fulfill({ status: 422, json: { title: 'Refused' } })
    sent.push(r.request().headers()[WORKSPACE_HEADER] ?? null)
    return r.fallback()
  })
  await page.goto('/notes/new')
  await page.getByRole('textbox', { name: 'Title' }).fill('The keeper')
  await expect(page.getByRole('main').getByText('Refused')).toBeVisible()
  down = false
  await choose(page, TEAM)
  await expect(page).toHaveURL(new RegExp(`/t/${team}/notes/(?!new)`))
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('The keeper')
  expect(sent).toEqual([team])
})

test('a note whose move to a team is refused keeps its words here, and none wait in the team', async ({
  page,
}) => {
  const { team } = await inATeam(page)
  await page.route('**/api/v1/notes', (r) =>
    r.request().method() === 'POST'
      ? r.fulfill({ status: 422, json: { title: 'Refused' } })
      : r.fallback(),
  )
  await page.route('**/api/v1/teams/this/members', (r) => r.fulfill({ status: 500, body: '' }))
  await page.goto('/notes/new')
  await page.getByRole('textbox', { name: 'Title' }).fill('The keeper')
  await expect(page.getByRole('main').getByText('Refused')).toBeVisible()
  await choose(page, TEAM)
  await expect(foot(page)).toContainText('Couldn’t')
  await expect(page).toHaveURL((url) => url.pathname === '/notes/new')
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('The keeper')
  const waiting = await page.evaluate(
    (t) => Object.keys(sessionStorage).filter((k) => k.startsWith(`t/${t}`) && k.includes('note')),
    team,
  )
  expect(waiting).toEqual([])
})

test('on a phone: the same choice, each target a finger’s size', async ({ page }) => {
  await page.setViewportSize(PHONE)
  const { team, art, ask } = await inATeam(page)
  await ask('POST', '/tasks', { data: { title: 'Sounds', projectId: art }, of: team })
  const box = await openCapture(page)
  await box.fill('Bell')
  await choose(capture(page), TEAM)
  await expect(capture(page).getByRole('radio')).toHaveText(['Task', 'Pinned link'])
  await expect(capture(page).getByRole('button', { name: 'Person: No person' })).toBeVisible()
  expect(await undersized(page)).toEqual([])
  await lands(page).click()
  const to = page.getByRole('dialog', { name: 'Goes to' })
  await expect(to.getByRole('option')).toHaveText([/Inbox/, /Art and sound/])
  await to.getByRole('option', { name: /Art and sound/ }).click()
  await expect(lands(page)).toHaveText(/Art and sound/)
  await capture(page).getByRole('button', { name: 'Add', exact: true }).click()
  await expect(capture(page).getByRole('link', { name: TEAM })).toBeVisible()
  await expect(savedIn(page)).toHaveText('Private')
  expect((await tasksOf(ask, team)).find((t) => t.title === 'Bell')?.projectId).toBe(art)
})
