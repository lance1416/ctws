import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Locator, type Page } from '@playwright/test'
import {
  textContrast,
  openNewTask,
  openRow,
  registerFreshUser,
  makeProject,
  makeTask,
  test,
  WEB,
} from './helpers'
import { PHONE } from './targets'
import { aTeam, foot } from './teamPage'

// Whose a task is and who is at a meeting, on the pages of a team; a private workspace has neither.
test.use({ timezoneId: 'Europe/London', viewport: { width: 1440, height: 900 } })

type Who = { id: string; name: string } | null
type Asks = <T = { id: string }>(method: string, path: string, data?: object) => Promise<T>
const asking =
  (page: Page, team: string): Asks =>
  async <T>(method: string, path: string, data?: object) => {
    const res = await page.request.fetch(`/api/v1${path}`, {
      method,
      headers: { ...WEB, [WORKSPACE_HEADER]: team },
      ...(data ? { data } : {}),
    })
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true)
    return (res.status() === 204 ? undefined : await res.json()) as T
  }

/** Robin's team with a project, the members' ids by their first names, and two who ask the API. */
async function harbour(page: Page, newPage: () => Promise<Page>) {
  const { team, owen } = await aTeam(page, newPage)
  const robin = asking(page, team)
  const members = await robin<{ id: string; name: string }[]>('GET', '/teams/this/members')
  const idOf = (name: string) => members.find((m) => m.name.startsWith(name))!.id
  const { id: projectId } = await robin('POST', '/projects', { name: 'The drowned city' })
  const task = async (title: string, more: object = {}) =>
    (await robin('POST', '/tasks', { projectId, title, ...more })).id
  const personOf = async (id: string) =>
    (await robin<{ assignee: Who }>('GET', `/tasks/${id}`)).assignee?.name ?? null
  return { team, projectId, owen, robin, asOwen: asking(owen, team), idOf, task, personOf }
}
type Harbour = Awaited<ReturnType<typeof harbour>>

const row = (page: Page, title: string) =>
  page.locator('[data-task-tree] li, [data-found-tasks] li').filter({ hasText: title })
const personIn = (row: Locator) => row.getByRole('button', { name: /^Person of / })
const openTeamTree = async (page: Page, h: Harbour, title: string) => {
  await page.goto(`/t/${h.team}/projects/${h.projectId}`)
  await expect(row(page, title)).toBeVisible()
}
const pane = (page: Page) => page.getByRole('dialog', { name: 'Task details' })
const field = (page: Page) => pane(page).getByRole('button', { name: /^Person: / })
const choose = (page: Page, name: string | RegExp) =>
  page.getByRole('menuitemradio', { name }).click()
const moreOf = (page: Page, title: string) =>
  page.getByRole('button', { name: `More for “${title}”`, exact: true })

/** Down the menu that is open until `item` has the focus. */
async function arrowTo(page: Page, item: Locator) {
  for (let i = 0; i < 12; i++) {
    if (await item.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('ArrowDown')
  }
  await expect(item).toBeFocused()
}

test.describe('whose a task is', () => {
  test('one press takes it, its list gives it to another, and each can be undone', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const id = await h.task('Draw the boss room')
    await openTeamTree(page, h, 'Draw the boss room')
    await openRow(page, 'Draw the boss room')
    await expect(field(page)).toHaveAccessibleName('Person: No person')
    await pane(page).getByRole('button', { name: 'Assign to me', exact: true }).click()
    await expect(field(page)).toHaveAccessibleName('Person: You')
    await expect(pane(page).getByRole('button', { name: 'Assign to me' })).toHaveCount(0)
    await expect(foot(page)).toContainText('Assigned to you')
    await expect.poll(() => h.personOf(id)).toMatch(/^Robin/)

    await field(page).click()
    const list = page.getByRole('menu')
    await expect(list.getByRole('menuitemradio')).toHaveText([
      /^RH.*You/,
      /Maya Lindqvist$/,
      /Owen Park$/,
      /苏晴$/,
      'No person',
    ])
    await expect(list.getByRole('menuitemradio', { checked: true })).toContainText('You')
    await choose(page, /Maya Lindqvist/)
    await expect(field(page)).toHaveAccessibleName('Person: Maya Lindqvist')
    await expect(foot(page)).toContainText('Assigned to Maya Lindqvist')
    await expect(personIn(row(page, 'Draw the boss room'))).toHaveText(/Maya$/)
    await expect.poll(() => h.personOf(id)).toBe('Maya Lindqvist')
    await foot(page).getByRole('button', { name: 'Undo' }).click()
    await expect(field(page)).toHaveAccessibleName('Person: You')
    await expect.poll(() => h.personOf(id)).toMatch(/^Robin/)

    // Its history says each, the reader as "you".
    await page.reload()
    await expect(pane(page).getByText(/Person changed from no person to\s+you/)).toBeVisible()
  })

  test('from its row: in the row itself, and in its “…”', async ({ page, newContext }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const boss = await h.task('Boss fight')
    const id = await h.task('Draw the boss room', { parentId: boss })
    await openTeamTree(page, h, 'Draw the boss room')
    const own = row(page, 'Draw the boss room')
    await expect(personIn(own)).toHaveText('No person')
    await personIn(own).click()
    await choose(page, /苏晴/)
    await expect(personIn(own)).toHaveText(/苏晴$/)
    // The press was the row's person, not the row.
    await expect(pane(page)).toHaveCount(0)
    await expect.poll(() => h.personOf(id)).toBe('苏晴')

    await moreOf(page, 'Draw the boss room').click()
    await page.getByRole('menuitem', { name: 'Assign to me' }).click()
    await expect(personIn(own)).toHaveText(/You$/)
    await expect.poll(() => h.personOf(id)).toMatch(/^Robin/)
    await moreOf(page, 'Draw the boss room').click()
    await expect(page.getByRole('menuitem', { name: 'Assign to me' })).toHaveCount(0)
    await page.getByRole('menuitem', { name: 'Person…' }).click()
    await choose(page, 'No person')
    await expect(personIn(own)).toHaveText('No person')
    await expect(foot(page)).toContainText('No person now')
    await expect(moreOf(page, 'Draw the boss room')).toBeFocused()

    // A parent has a person too, and what is under it keeps its own.
    const over = row(page, 'Boss fight')
    await personIn(over).click()
    await choose(page, /Owen Park/)
    await expect(personIn(over)).toHaveText(/Owen$/)
    await expect.poll(() => h.personOf(boss)).toBe('Owen Park')
    expect(await h.personOf(id)).toBeNull()
  })

  test('with the keyboard alone', async ({ page, newContext }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const id = await h.task('Draw the boss room')
    await openTeamTree(page, h, 'Draw the boss room')
    await page.getByRole('button', { name: 'Task: Draw the boss room', exact: true }).focus()
    await page.keyboard.press('.')
    await expect(page.getByRole('menuitem', { name: 'Open', exact: true })).toBeVisible()
    await arrowTo(page, page.getByRole('menuitem', { name: 'Person…' }))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menuitemradio', { name: /Maya/ })).toBeVisible()
    await arrowTo(page, page.getByRole('menuitemradio', { name: /Maya/ }))
    await page.keyboard.press('Enter')
    await expect.poll(() => h.personOf(id)).toBe('Maya Lindqvist')
    await expect(page.getByRole('menu')).toHaveCount(0)

    await page.getByRole('button', { name: 'Task: Draw the boss room', exact: true }).focus()
    await page.keyboard.press('Enter')
    await field(page).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menuitemradio', { checked: true })).toContainText('Maya')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(field(page)).toBeFocused()
    await expect(pane(page)).toBeVisible()
  })

  test('of several at once, with one Undo that leaves what another changed', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const ids: string[] = []
    for (const title of ['Save file', 'Invite players', 'Choose the font'])
      ids.push(await h.task(title, title === 'Save file' ? { assigneeId: h.idOf('Owen') } : {}))
    const people = () => Promise.all(ids.map(h.personOf))
    await openTeamTree(page, h, 'Choose the font')
    const pickAll = async () => {
      for (const title of ['Save file', 'Invite players', 'Choose the font'])
        await row(page, title)
          .locator('[data-row-title]')
          .click({ modifiers: ['Shift'] })
    }
    await pickAll()
    const bar = page.getByRole('group', { name: 'Selected tasks' })
    await bar.getByRole('button', { name: /^Person: / }).click()
    await choose(page, /Maya Lindqvist/)
    await expect(foot(page)).toContainText('3 tasks assigned to Maya Lindqvist')
    await expect(bar).toHaveCount(0)
    expect(await people()).toEqual(['Maya Lindqvist', 'Maya Lindqvist', 'Maya Lindqvist'])
    await h.asOwen('PATCH', `/tasks/${ids[2]}`, { assigneeId: h.idOf('苏晴') })
    await foot(page).getByRole('button', { name: 'Undo' }).click()
    await expect(foot(page)).toContainText(
      '2 put back. Owen Park changed “Choose the font” after you.',
    )
    expect(await people()).toEqual(['Owen Park', null, '苏晴'])
  })

  test('of a new task: nobody’s until it is given', async ({ page, newContext }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    await h.task('Draw the boss room')
    await openTeamTree(page, h, 'Draw the boss room')
    await openNewTask(page)
    const form = page.getByRole('dialog', { name: 'New task' })
    // Only the members of the team are people here.
    await expect(form.getByRole('group', { name: 'People' })).toHaveCount(0)
    await form.getByLabel('Title').fill('Record the bell')
    const person = form.getByRole('button', { name: /^Person: / })
    await expect(person).toHaveAccessibleName('Person: No person')
    await form.getByRole('button', { name: 'Assign to me' }).click()
    await expect(person).toHaveAccessibleName('Person: You')
    await expect(form.getByRole('button', { name: 'Assign to me' })).toHaveCount(0)
    await person.click()
    await choose(page, /Maya Lindqvist/)
    await form.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(personIn(row(page, 'Record the bell'))).toHaveText(/Maya$/)
  })

  test('on the board, and on Today', async ({ page, newContext }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    await h.task('Draw the boss room', { assigneeId: h.idOf('Maya'), status: 'in_progress' })
    await h.task('Write the script', { assigneeId: h.idOf('Robin'), status: 'in_progress' })
    await page.goto(`/t/${h.team}/projects/${h.projectId}?view=board`)
    const card = page.locator('[data-board-card]')
    await expect(card.filter({ hasText: 'Draw the boss room' })).toContainText('Maya')
    await expect(card.filter({ hasText: 'Write the script' })).toContainText('You')
    await page.goto(`/t/${h.team}/today`)
    await expect(
      page.getByRole('listitem').filter({ hasText: 'Draw the boss room' }),
    ).toContainText('Maya')
  })

  test('the filters by person are in the address, and work with the others', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const boss = await h.task('Boss fight', { assigneeId: h.idOf('Maya') })
    await h.task('Draw the boss room', { parentId: boss, assigneeId: h.idOf('Robin') })
    await h.task('Attack patterns', { parentId: boss, assigneeId: h.idOf('Maya') })
    await h.task('Save file', { assigneeId: h.idOf('Robin'), status: 'in_progress' })
    await h.task('Name the lighthouse')
    await page.goto(`/t/${h.team}/tasks`)
    const main = page.getByRole('main')
    const titles = main.locator('[data-found-tasks] [data-row-title]')
    await expect(main.getByRole('button', { name: /^Mine/ })).toHaveText('Mine2')
    await main.getByRole('button', { name: /^Mine/ }).click()
    await expect(titles).toHaveText(['Draw the boss room', 'Save file'])
    await expect(main).toContainText('2 of 4 tasks')
    await expect(page).toHaveURL(/person=me/)
    await page.reload()
    await expect(titles).toHaveText(['Draw the boss room', 'Save file'])
    await main.getByRole('button', { name: 'Status', exact: true }).click()
    await page.getByRole('option', { name: /In progress/ }).click()
    await expect(titles).toHaveText(['Save file'])
    await main.getByRole('button', { name: 'Remove the Status filter' }).click()

    await main.getByRole('button', { name: 'Person', exact: true }).click()
    await expect(page.getByRole('option')).toHaveText([
      /Robin.*You2$/,
      /Maya Lindqvist1$/,
      /Owen Park0$/,
      /苏晴0$/,
      'No person1',
    ])
    await page.getByRole('option', { name: /Maya/ }).click()
    await expect(titles).toHaveText(['Attack patterns'])
    await expect(main.getByRole('button', { name: 'Person Maya Lindqvist' })).toBeVisible()
    await expect(main.getByRole('button', { name: /^Mine/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await main.getByRole('button', { name: 'Person Maya Lindqvist' }).click()
    await page.getByRole('option', { name: /No person/ }).click()
    await expect(titles).toHaveText(['Name the lighthouse'])
    await expect(page).toHaveURL(/person=none/)
    await main.getByRole('button', { name: 'Clear filters' }).first().click()
    await expect(page).not.toHaveURL(/person/)
  })

  test('“New” is for who it was given to, until it is opened', async ({ page, newContext }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const id = await h.task('Invite players')
    await h.asOwen('PATCH', `/tasks/${id}`, { assigneeId: h.idOf('Robin') })
    await openTeamTree(h.owen, h, 'Invite players')
    await expect(h.owen.locator('[data-new-to-me]')).toHaveCount(0)
    await openTeamTree(page, h, 'Invite players')
    const mark = row(page, 'Invite players').locator('[data-new-to-me]')
    await expect(mark).toHaveText('New')
    expect(await textContrast(mark)).toBeGreaterThanOrEqual(4.5)
    await openRow(page, 'Invite players')
    await expect(pane(page)).toBeVisible()
    await expect(mark).toHaveCount(0)
    await page.reload()
    await expect(row(page, 'Invite players')).toBeVisible()
    await expect(mark).toHaveCount(0)
  })

  test('the members that cannot be read say so, and are read again', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    await h.task('Draw the boss room')
    await page.route('**/api/v1/teams/this/members', (route) => route.abort())
    await openTeamTree(page, h, 'Draw the boss room')
    await personIn(row(page, 'Draw the boss room')).click()
    await expect(page.getByRole('menu').getByRole('alert')).toBeVisible()
    await page.unroute('**/api/v1/teams/this/members')
    await page.getByRole('menu').getByRole('button').click()
    await expect(page.getByRole('menuitemradio')).toHaveCount(5)
  })

  test('says it in words, and can be read and pressed', async ({ page, newContext }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    await h.task('Draw the boss room')
    await openTeamTree(page, h, 'Draw the boss room')
    const person = personIn(row(page, 'Draw the boss room'))
    await expect(person).toHaveAccessibleName('Person of “Draw the boss room”: No person')
    expect(await textContrast(person.getByText('No person'))).toBeGreaterThanOrEqual(4.5)
    // The rows of a tree are one tab stop: the row's "." leads to its person.
    await expect(person).toHaveAttribute('tabindex', '-1')
  })

  test.describe('on a phone', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    test('its row says whose it is, and its “…” gives it', async ({ page, newContext }) => {
      const h = await harbour(page, async () => (await newContext()).newPage())
      const id = await h.task('Draw the boss room')
      await openTeamTree(page, h, 'Draw the boss room')
      const own = page.locator('[data-phone-tree-row]').filter({ hasText: 'Draw the boss room' })
      await expect(own).toContainText('No person')
      await moreOf(page, 'Draw the boss room').tap()
      await page.getByRole('button', { name: 'Person…' }).tap()
      const maya = page.getByRole('menuitemradio', { name: /Maya/ })
      await expect(maya).toBeVisible()
      expect((await maya.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await maya.tap()
      await expect(own).toContainText('Maya')
      await expect.poll(() => h.personOf(id)).toBe('Maya Lindqvist')
      await moreOf(page, 'Draw the boss room').tap()
      await page.getByRole('button', { name: 'Assign to me' }).tap()
      await expect(own).toContainText('You')

      await page.goto(`/t/${h.team}/tasks`)
      await page.getByRole('button', { name: /^Mine/ }).tap()
      await expect(page.locator('[data-found-tasks] [data-row-title]')).toHaveText([
        'Draw the boss room',
      ])
    })
  })
})

test('a private workspace has no persons of tasks', async ({ page }) => {
  await registerFreshUser(page)
  const projectId = await makeProject(page, 'Flat')
  await makeTask(page, projectId, 'Paint the hall')
  const asked: string[] = []
  page.on('request', (r) => asked.push(r.url()))
  await page.goto(`/projects/${projectId}`)
  await openRow(page, 'Paint the hall')
  await expect(pane(page)).toBeVisible()
  await expect(pane(page).getByText('Person', { exact: true })).toHaveCount(0)
  await expect(page.locator('[data-tree-head]')).not.toContainText('Person')
  await expect(page.locator('[data-row-person], [data-task-person]')).toHaveCount(0)
  await page.goto('/tasks?person=me')
  await expect(page.locator('[data-task-tree]')).toContainText('Paint the hall')
  await expect(page.getByRole('button', { name: /^Mine/ })).toHaveCount(0)
  await page.getByRole('main').getByRole('button', { name: 'New task' }).first().click()
  const form = page.getByRole('dialog', { name: 'New task' })
  await expect(form.getByRole('group', { name: 'People' })).toBeVisible()
  await expect(form.getByText('Person', { exact: true })).toHaveCount(0)
  expect(asked.filter((url) => url.includes('/members') || url.endsWith('/seen'))).toEqual([])
})
