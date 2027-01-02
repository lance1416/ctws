import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Locator, type Page } from '@playwright/test'
import {
  textContrast,
  openNewTask,
  openRow,
  registerFreshUser,
  makeProject,
  meetingValue,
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
    await page.getByRole('menu').getByRole('menuitem', { name: 'Try again' }).click()
    await expect(page.getByRole('menuitemradio')).toHaveCount(5)
  })

  test('the members that cannot be read are read again with the keyboard alone', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const id = await h.task('Draw the boss room')
    await page.route('**/api/v1/teams/this/members', (route) => route.abort())
    await openTeamTree(page, h, 'Draw the boss room')
    await openRow(page, 'Draw the boss room')
    await field(page).focus()
    await page.keyboard.press('Enter')
    const list = page.getByRole('menu')
    await expect(list.getByRole('alert')).toHaveText('Couldn’t load the members.')
    const again = list.getByRole('menuitem', { name: 'Try again' })
    await arrowTo(page, again)
    // It fails once more, and the list stays open for the next.
    await page.keyboard.press('Enter')
    await expect(again).toHaveCount(0)
    await expect(again).toBeVisible({ timeout: 15_000 })
    await page.unroute('**/api/v1/teams/this/members')
    await arrowTo(page, again)
    await page.keyboard.press('Enter')
    await expect(list.getByRole('menuitemradio')).toHaveCount(5)
    await arrowTo(page, list.getByRole('menuitemradio', { name: /Maya/ }))
    await page.keyboard.press('Enter')
    await expect.poll(() => h.personOf(id)).toBe('Maya Lindqvist')
  })

  test('two with one given name go by the whole of it', async ({ page, newContext }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    await h.asOwen('PATCH', '/auth/me', { givenName: 'Maya', familyName: 'Okafor' })
    for (const [title, name] of [
      ['Draw the boss room', 'Maya Okafor'],
      ['Write the script', '苏晴'],
    ] as const)
      await h.task(title, { assigneeId: h.idOf(name === '苏晴' ? name : 'Owen') })
    await h.task('Record the bell', { assigneeId: h.idOf('Maya') })
    await openTeamTree(page, h, 'Draw the boss room')
    await expect(personIn(row(page, 'Draw the boss room'))).toHaveText(/Maya Okafor$/)
    await expect(personIn(row(page, 'Record the bell'))).toHaveText(/Maya Lindqvist$/)
    await page.goto(`/t/${h.team}/projects/${h.projectId}?view=board`)
    const tag = page
      .locator('[data-board-card]')
      .filter({ hasText: 'Draw the boss room' })
      .locator('[data-task-person]')
    await expect(tag.getByText('Maya Okafor', { exact: true })).toBeVisible()
  })

  test('a name that is cut to one still says all of it', async ({ page, newContext }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    await h.task('Draw the boss room', { assigneeId: h.idOf('Maya') })
    await page.goto(`/t/${h.team}/projects/${h.projectId}?view=board`)
    const card = page.locator('[data-board-card]').filter({ hasText: 'Draw the boss room' })
    const tag = card.locator('[data-task-person]')
    await expect(tag.getByText('Maya', { exact: true })).toBeVisible()
    await expect(tag).toHaveAttribute('title', 'Maya Lindqvist')
    await expect(tag).toMatchAriaSnapshot('- text: "Person: Maya Lindqvist"')
  })

  test('the Undo of one leaves what another made of it, and says who', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const id = await h.task('Draw the boss room')
    await openTeamTree(page, h, 'Draw the boss room')
    const own = personIn(row(page, 'Draw the boss room'))
    await own.click()
    await choose(page, /Maya Lindqvist/)
    await expect(foot(page)).toContainText('Assigned to Maya Lindqvist')
    await h.asOwen('PATCH', `/tasks/${id}`, { assigneeId: h.idOf('苏晴') })
    await foot(page).getByRole('button', { name: 'Undo' }).click()
    await expect(foot(page)).toContainText('Owen Park changed this after you. Nothing was undone.')
    await expect(own).toHaveText(/苏晴$/)
    expect(await h.personOf(id)).toBe('苏晴')
  })

  test('the Undo of one gives it to who had it, though the page did not show that', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const id = await h.task('Draw the boss room')
    await openTeamTree(page, h, 'Draw the boss room')
    await h.asOwen('PATCH', `/tasks/${id}`, { assigneeId: h.idOf('Owen') })
    const own = personIn(row(page, 'Draw the boss room'))
    await own.click()
    await choose(page, /Maya Lindqvist/)
    await expect(foot(page)).toContainText('Assigned to Maya Lindqvist')
    await foot(page).getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => h.personOf(id)).toBe('Owen Park')
    await expect(own).toHaveText(/Owen$/)
  })

  test('the Undo of one says which task stays when the person before has left', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const id = await h.task('Footsteps on stone', { assigneeId: h.idOf('Owen') })
    await openTeamTree(page, h, 'Footsteps on stone')
    await personIn(row(page, 'Footsteps on stone')).click()
    await choose(page, /Maya Lindqvist/)
    await expect(foot(page)).toContainText('Assigned to Maya Lindqvist')
    await expect.poll(() => h.personOf(id)).toBe('Maya Lindqvist')
    await h.asOwen('POST', '/teams/this/leave')
    await foot(page).getByRole('button', { name: 'Undo' }).click()
    await expect(foot(page)).toContainText(
      '“Footsteps on stone” stays as it is. That person is not in this team.',
    )
    await expect(foot(page).getByRole('button', { name: 'Try again' })).toHaveCount(0)
    expect(await h.personOf(id)).toBe('Maya Lindqvist')
    await foot(page).getByRole('button', { name: 'Open' }).click()
    const opened = page.getByRole('complementary', { name: 'Inspector' })
    await expect(opened).toContainText('Footsteps on stone')
  })

  test('who has left is not asked for by a new one that was put away', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    await h.task('Draw the boss room')
    await openTeamTree(page, h, 'Draw the boss room')
    await openNewTask(page)
    const form = page.getByRole('dialog', { name: 'New task' })
    const person = form.getByRole('button', { name: /^Person: / })
    await form.getByLabel('Title').fill('Record the bell')
    await person.click()
    await choose(page, /Owen Park/)
    await expect(person).toHaveAccessibleName('Person: Owen Park')
    await h.asOwen('POST', '/teams/this/leave')
    await page.reload()
    await expect(row(page, 'Draw the boss room')).toBeVisible()
    if (!(await form.isVisible())) await openNewTask(page)
    await expect(form.getByLabel('Title')).toHaveValue('Record the bell')
    await expect(person).toHaveAccessibleName('Person: No person')
    await form.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(personIn(row(page, 'Record the bell'))).toHaveText('No person')
  })

  test('an address with who has left finds nothing, and can be cleared', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    await h.task('Draw the boss room', { assigneeId: h.idOf('Owen') })
    await h.asOwen('POST', '/teams/this/leave')
    await page.goto(`/t/${h.team}/tasks?person=${h.idOf('Owen')}`)
    const main = page.getByRole('main')
    await expect(main.getByRole('button', { name: 'Person A member' })).toBeVisible()
    const titles = main.locator('[data-found-tasks] [data-row-title]')
    await expect(titles).toHaveCount(0)
    await main.getByRole('button', { name: 'Remove the Person filter' }).click()
    await expect(page).not.toHaveURL(/person/)
    await expect(main).toContainText('Draw the boss room')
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

const meetingsOf = async (page: Page, h: Harbour) => {
  await page.goto(`/t/${h.team}/meetings`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}
const attends = (page: Page) => meetingValue(page.getByRole('main'), 'Attending')
const window_ = (page: Page) => page.getByRole('form', { name: 'Attending' })

test.describe('who is at a meeting', () => {
  type Meeting = {
    meetingId: string
    recurrenceId: string
    members: { wholeTeam: boolean; people: { name: string }[] }
  }
  const meet = (h: Harbour, more: object = {}) =>
    h.robin<Meeting>('POST', '/meetings', {
      title: 'Font review',
      startsLocal: '2027-01-15T15:00',
      timeZone: 'Europe/London',
      durationMinutes: 60,
      ...more,
    })
  const open = (page: Page, h: Harbour, m: Meeting) =>
    page.goto(`/t/${h.team}/meetings/${m.meetingId}?at=${m.recurrenceId}`)
  const whoIs = async (h: Harbour, m: Meeting) => {
    const { members } = await h.robin<Meeting>(
      'GET',
      `/meetings/${m.meetingId}/occurrences/${m.recurrenceId}`,
    )
    return members.wholeTeam ? 'team' : members.people.map((p) => p.name.split(' ')[0]).sort()
  }

  test('a new one is for the whole team, or for those selected', async ({ page, newContext }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const sent: object[] = []
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/api/v1/meetings')) sent.push(r.postDataJSON())
    })
    await meetingsOf(page, h)
    await page.getByRole('button', { name: 'New meeting' }).first().click()
    const form = page.getByRole('dialog', { name: 'New meeting' })
    await form.getByLabel('Title').fill('Font review')
    const field = form.getByRole('button', { name: /^Attending: / })
    await expect(field).toHaveText('Whole team')
    await field.click()
    await expect(window_(page).getByRole('radio', { name: 'Whole team' })).toBeChecked()
    await expect(window_(page).getByRole('listitem')).toHaveCount(4)
    await expect(window_(page)).toContainText('Anyone who joins the team later attends too.')
    await window_(page).getByRole('radio', { name: 'Selected members' }).click()
    const boxes = window_(page).getByRole('checkbox')
    await expect(boxes).toHaveCount(4)
    // It starts with the reader, and nobody at all cannot be set.
    await expect(boxes.first()).toBeChecked()
    const set = window_(page).getByRole('button', { name: 'Set' })
    await boxes.first().uncheck()
    await expect(set).toBeDisabled()
    await boxes.first().check()
    await window_(page).getByRole('checkbox', { name: '苏晴' }).check()
    await set.click()
    await expect(field).toHaveAccessibleName('Attending: You, 苏晴')
    await expect(field).toBeFocused()
    await form.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(attends(page)).toContainText('You')
    await expect(attends(page)).toContainText('苏晴')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ members: [h.idOf('Robin'), h.idOf('苏晴')] })
    expect(sent[0]).not.toHaveProperty('attendeeIds')
  })

  test('its page says who, and changes it, with Undo', async ({ page, newContext }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const m = await meet(h)
    const refused: string[] = []
    page.on('response', (r) => {
      if (r.status() >= 400) refused.push(`${r.status()} ${r.url()}`)
    })
    await open(page, h, m)
    await expect(attends(page)).toContainText('Whole team')
    await expect(attends(page)).toContainText('4 people now, and anyone who joins later')
    // Everybody who can come is in it or can be picked: no one else is offered.
    await expect(page.getByRole('button', { name: 'Add person' })).toHaveCount(0)
    await expect(page.getByText('Nothing yet. Connect a task or a meeting.')).toBeVisible()

    await attends(page).getByRole('button').click()
    await window_(page).getByRole('radio', { name: 'Selected members' }).click()
    await window_(page).getByRole('checkbox', { name: 'Owen Park' }).check()
    await window_(page).getByRole('button', { name: 'Set' }).click()
    await expect(attends(page)).toContainText('Owen Park')
    await expect(attends(page)).not.toContainText('Whole team')
    await expect.poll(() => whoIs(h, m)).toEqual(['Owen', 'Robin'])
    await expect(page.getByText('Who attends changed to 2 people')).toBeVisible()
    await foot(page).getByRole('button', { name: 'Undo' }).click()
    await expect(attends(page)).toContainText('Whole team')
    await expect.poll(() => whoIs(h, m)).toBe('team')
    // Taken back, it did not happen.
    await expect(page.getByText(/^Who attends changed/)).toHaveCount(0)
    expect(refused).toEqual([])
  })

  test('who has left is not asked back, by a change or by its Undo', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const m = await meet(h, { members: [h.idOf('Robin'), h.idOf('Maya'), h.idOf('Owen')] })
    await open(page, h, m)
    await expect(attends(page)).toContainText('Owen Park')
    await attends(page).getByRole('button').click()
    await window_(page).getByRole('checkbox', { name: 'Maya Lindqvist' }).uncheck()
    await window_(page).getByRole('button', { name: 'Set' }).click()
    await expect.poll(() => whoIs(h, m)).toEqual(['Owen', 'Robin'])
    await h.asOwen('POST', '/teams/this/leave')
    await foot(page).getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => whoIs(h, m)).toEqual(['Maya', 'Robin'])
    await expect(attends(page)).toContainText('Maya Lindqvist')
    await expect(attends(page)).not.toContainText('Owen Park')
  })

  test('a new one that was put away does not ask for who has left since', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const form = page.getByRole('dialog', { name: 'New meeting' })
    const field = form.getByRole('button', { name: /^Attending: / })
    await meetingsOf(page, h)
    await page.getByRole('button', { name: 'New meeting' }).first().click()
    await form.getByLabel('Title').fill('Font review')
    await field.click()
    await window_(page).getByRole('radio', { name: 'Selected members' }).click()
    await window_(page).getByRole('checkbox', { name: 'Owen Park' }).check()
    await window_(page).getByRole('button', { name: 'Set' }).click()
    await expect(field).toHaveAccessibleName('Attending: You, Owen Park')
    await h.asOwen('POST', '/teams/this/leave')
    await page.reload()
    if (!(await form.isVisible()))
      await page.getByRole('button', { name: 'New meeting' }).first().click()
    await expect(form.getByLabel('Title')).toHaveValue('Font review')
    await expect(field).toHaveAccessibleName('Attending: You')
    await form.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(attends(page)).toContainText('You')
  })

  test('a new one whose members have all left is not made for nobody', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const sent: string[] = []
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/api/v1/meetings')) sent.push(r.url())
    })
    const form = page.getByRole('dialog', { name: 'New meeting' })
    const field = form.getByRole('button', { name: /^Attending: / })
    await meetingsOf(page, h)
    await page.getByRole('button', { name: 'New meeting' }).first().click()
    await form.getByLabel('Title').fill('Font review')
    await field.click()
    await window_(page).getByRole('radio', { name: 'Selected members' }).click()
    await window_(page).getByRole('checkbox', { name: 'Owen Park' }).check()
    await window_(page)
      .getByRole('checkbox', { name: /^Robin/ })
      .uncheck()
    await window_(page).getByRole('button', { name: 'Set' }).click()
    await expect(field).toHaveAccessibleName('Attending: Owen Park')
    await h.asOwen('POST', '/teams/this/leave')
    await page.reload()
    if (!(await form.isVisible()))
      await page.getByRole('button', { name: 'New meeting' }).first().click()
    await expect(field).toHaveAccessibleName('Attending: nobody')
    const create = form.getByRole('button', { name: 'Create', exact: true })
    await create.click()
    await expect(field).toBeFocused()
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(form.getByRole('alert').getByRole('button', { name: 'Attending' })).toBeVisible()
    expect(sent).toEqual([])

    await page.keyboard.press('Enter')
    await window_(page).getByRole('checkbox', { name: 'Maya Lindqvist' }).check()
    await window_(page).getByRole('button', { name: 'Set' }).click()
    await expect(field).not.toHaveAttribute('aria-invalid', 'true')
    await create.click()
    await expect(attends(page)).toContainText('Maya Lindqvist')
    expect(sent).toHaveLength(1)
  })

  test('selected members who cannot be read are not said to be nobody', async ({
    page,
    newContext,
  }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const form = page.getByRole('dialog', { name: 'New meeting' })
    const field = form.getByRole('button', { name: /^Attending: / })
    await meetingsOf(page, h)
    await page.getByRole('button', { name: 'New meeting' }).first().click()
    await form.getByLabel('Title').fill('Font review')
    await field.click()
    await window_(page).getByRole('radio', { name: 'Selected members' }).click()
    await window_(page).getByRole('button', { name: 'Set' }).click()
    await expect(field).toHaveAccessibleName('Attending: You')
    await page.route('**/api/v1/teams/this/members', (route) => route.abort())
    await page.reload()
    if (!(await form.isVisible()))
      await page.getByRole('button', { name: 'New meeting' }).first().click()
    await expect(field).toHaveAccessibleName('Attending: Selected members')
    await expect(field).toHaveText('Selected members')
  })

  test('with the keyboard alone', async ({ page, newContext }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const m = await meet(h)
    await open(page, h, m)
    await attends(page).getByRole('button').focus()
    await page.keyboard.press('Enter')
    await expect(window_(page).getByRole('radio', { name: 'Whole team' })).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(window_(page).getByRole('radio', { name: 'Selected members' })).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(window_(page).getByRole('checkbox', { name: 'Maya Lindqvist' })).toBeFocused()
    await page.keyboard.press('Space')
    await page.keyboard.press('Enter')
    await expect(window_(page)).toHaveCount(0)
    await expect.poll(() => whoIs(h, m)).toEqual(['Maya', 'Robin'])
  })

  test('no page of a team offers a person of one’s own', async ({ page, newContext }) => {
    const h = await harbour(page, async () => (await newContext()).newPage())
    const m = await meet(h)
    await h.task('Draw the boss room')
    await openTeamTree(page, h, 'Draw the boss room')
    await openRow(page, 'Draw the boss room')
    await expect(pane(page)).toContainText(
      'Write, or type @ to mention a member, a task or a meeting',
    )
    await pane(page)
      .getByRole('button', { name: /^Connect/ })
      .click()
    const connect = page.getByRole('dialog', { name: /^Connect/ })
    await expect(connect).toBeVisible()
    for (const kind of ['person', 'organisation', 'People', 'Organisations'])
      await expect(connect.getByText(new RegExp(`(^|\\s)${kind}\\b`))).toHaveCount(0)
    await page.goto(`/t/${h.team}/meetings`)
    await expect(page.getByText('Font review').first()).toBeVisible()
    await expect(page.getByRole('main').getByRole('button', { name: /^With/ })).toHaveCount(0)
    await expect(page.getByRole('main')).toContainText('Whole team')
    await open(page, h, m)
    await expect(attends(page)).toBeVisible()
  })

  test.describe('on a phone', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    test('selected members, by touch', async ({ page, newContext }) => {
      const h = await harbour(page, async () => (await newContext()).newPage())
      const m = await meet(h)
      await open(page, h, m)
      await attends(page).getByRole('button').tap()
      await window_(page).getByRole('radio', { name: 'Selected members' }).tap()
      const row = window_(page).locator('label', { hasText: 'Maya Lindqvist' })
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await row.tap()
      await window_(page).getByRole('button', { name: 'Set' }).tap()
      await expect.poll(() => whoIs(h, m)).toEqual(['Maya', 'Robin'])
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
