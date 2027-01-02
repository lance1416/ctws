import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Page } from '@playwright/test'
import {
  comeBackAndRead,
  gate,
  holdFirstRead,
  makeAdmin,
  makeTeam,
  nameAccount,
  registerFreshUser,
  sidewaysScroll,
  test,
  WEB,
} from './helpers'
import { PHONE, undersized } from './targets'
import { aTeam, block, foot, member, moreFor, NAME, type People, question, title } from './teamPage'

// Settings, Teams: a team, who is in it, and the ends of a membership.
test.use({ timezoneId: 'Europe/London', viewport: { width: 1440, height: 900 } })

const SECTIONS = ['Profile', 'Account', 'Preferences', 'Shortcuts', 'Data', 'Recently deleted']

const pathOf = (page: Page) => new URL(page.url()).pathname
const sections = (page: Page) =>
  page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link')
const newTeam = (page: Page) => page.getByRole('dialog', { name: 'New team' })

async function removeBySomeoneElse({ robin, owen, team }: People) {
  const me = (await (await owen.request.get('/api/v1/auth/me', { headers: WEB })).json()) as {
    id: string
  }
  const res = await robin.request.delete(`/api/v1/teams/this/members/${me.id}`, {
    headers: { ...WEB, [WORKSPACE_HEADER]: team },
  })
  expect(res.status()).toBe(200)
}

async function invite(page: Page, team: string) {
  const res = await page.request.post('/api/v1/teams/this/invitations', {
    headers: { ...WEB, [WORKSPACE_HEADER]: team },
  })
  expect(res.status()).toBe(201)
}

test('without a team, and not the admin, the settings are as they were', async ({ page }) => {
  await registerFreshUser(page, '/settings/teams')
  await expect(page).toHaveURL(/\/settings\/profile$/)
  await expect(sections(page)).toHaveText(SECTIONS)
})

test('an admin without a name gives one with the first team, and is in it', async ({ page }) => {
  makeAdmin(await registerFreshUser(page, '/'))
  await page.goto('/settings')
  await expect(sections(page)).toHaveText([
    'Profile',
    'Account',
    'Teams',
    'Sign-ins',
    'Preferences',
    'Shortcuts',
    'Data',
    'Recently deleted',
  ])
  await sections(page).filter({ hasText: 'Teams' }).click()
  await expect(title(page)).toHaveText('Teams')
  await expect(page.getByText('No teams yet.')).toBeVisible()
  await expect(page.locator('[data-total]')).toHaveCount(0)

  await page.getByRole('button', { name: 'New team' }).click()
  const dialog = newTeam(page)
  const name = dialog.getByLabel('Name', { exact: true })
  const yours = dialog.getByLabel('Your name')
  await expect(name).toBeFocused()
  await expect(dialog).toContainText('The team sees your name and your time zone, London.')
  const create = dialog.getByRole('button', { name: 'Create' })
  await create.click()
  await expect(name).toBeFocused()
  await expect(name).toHaveAccessibleDescription('Give the team a name.')
  await name.fill(NAME)
  await create.click()
  await expect(yours).toBeFocused()
  await expect(yours).toHaveAccessibleDescription(/Give your name\./)
  await yours.fill('Robin Hale')
  await dialog.getByTitle('Green').click()
  await create.click()

  await expect(page).toHaveURL(/\/settings\/teams\/[0-9a-f-]{36}$/)
  await expect(title(page)).toHaveText(NAME)
  await expect(block(page, 'Team').getByRole('radio', { name: 'Green' })).toBeChecked()
  await expect(block(page, 'Members').locator('[data-count]')).toHaveText('1')
  await expect(member(page, 'Robin Hale')).toContainText('You')
  await expect(member(page, 'Robin Hale')).toContainText('Owner')

  await page.getByRole('main').getByRole('link', { name: 'Teams' }).click()
  await expect(page.locator('[data-total]')).toHaveText('1')
  await page.getByRole('button', { name: 'New team' }).click()
  await expect(name).toBeVisible()
  await expect(yours).toHaveCount(0)
})

test('a team that could not be made keeps what was typed', async ({ page }) => {
  makeAdmin(await registerFreshUser(page, '/'))
  await nameAccount(page, 'Robin Hale')
  await page.goto('/settings/teams')
  await page.route('**/api/v1/teams', (route) => route.fulfill({ status: 500, body: '' }))
  await page.getByRole('button', { name: 'New team' }).click()
  const dialog = newTeam(page)
  await dialog.getByLabel('Name', { exact: true }).fill('Board game night')
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('alert')).toHaveText('Couldn’t save. Try again.')
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Board game night')
  await page.unroute('**/api/v1/teams')
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(title(page)).toHaveText('Board game night')
})

test('a new team that failed once closed says so, and Open gives the words back', async ({
  page,
}) => {
  makeAdmin(await registerFreshUser(page, '/'))
  await nameAccount(page, 'Robin Hale')
  await page.goto('/settings/teams')
  const write = gate()
  await page.route('**/api/v1/teams', async (route) => {
    await write.wait
    await route.fulfill({ status: 500, body: '' })
  })
  await page.getByRole('button', { name: 'New team' }).click()
  await newTeam(page).getByLabel('Name', { exact: true }).fill('Board game night')
  await page.keyboard.press('Enter')
  await expect(newTeam(page).getByRole('button', { name: 'Create' })).toBeDisabled()
  await newTeam(page).getByRole('button', { name: 'Cancel' }).click()
  await sections(page).filter({ hasText: 'Data' }).click()
  write.open()
  await expect(foot(page)).toContainText('Couldn’t save the new team')
  expect(pathOf(page)).toBe('/settings/data')
  await page.unroute('**/api/v1/teams')
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(newTeam(page).getByLabel('Name', { exact: true })).toHaveValue('Board game night')
  await newTeam(page).getByRole('button', { name: 'Create' }).click()
  await expect(title(page)).toHaveText('Board game night')
  await expect(newTeam(page)).toHaveCount(0)
})

test('a new team whose answer was lost is made once, as it was last written', async ({ page }) => {
  makeAdmin(await registerFreshUser(page, '/'))
  await nameAccount(page, 'Robin Hale')
  await page.goto('/settings/teams')
  let sent = 0
  await page.route('**/api/v1/teams', async (route) => {
    sent++
    if (sent > 1) return route.continue()
    expect((await route.fetch()).status()).toBe(201)
    await route.abort()
  })
  await page.getByRole('button', { name: 'New team' }).click()
  const name = newTeam(page).getByLabel('Name', { exact: true })
  await name.fill('Board game')
  const create = newTeam(page).getByRole('button', { name: 'Create' })
  // Twice at once is once too.
  await create.evaluate((button: HTMLButtonElement) => {
    button.click()
    button.click()
  })
  await expect(newTeam(page).getByRole('alert')).toBeVisible()
  expect(sent).toBe(1)
  await name.fill('Board game night')
  await create.click()
  await expect(title(page)).toHaveText('Board game night')
  // The first of the colours, as it was when the window opened.
  await expect(block(page, 'Team').getByRole('radio', { name: 'Blue' })).toBeChecked()
  await page.getByRole('main').getByRole('link', { name: 'Teams' }).click()
  await expect(page.locator('[data-team]')).toHaveCount(1)
  await page.reload()
  await expect(page.locator('[data-team]')).toHaveCount(1)
  await expect(page.locator('[data-team]')).toContainText('Board game night')
})

test('a team made once its window is closed takes nobody to it', async ({ page }) => {
  makeAdmin(await registerFreshUser(page, '/'))
  await nameAccount(page, 'Robin Hale')
  await page.goto('/settings/teams')
  const write = gate()
  await page.route('**/api/v1/teams', async (route) => {
    await write.wait
    await route.continue()
  })
  await page.getByRole('button', { name: 'New team' }).click()
  await newTeam(page).getByLabel('Name', { exact: true }).fill('Board game night')
  await page.keyboard.press('Enter')
  await expect(newTeam(page).getByRole('button', { name: 'Create' })).toBeDisabled()
  await page.keyboard.press('Escape')
  write.open()
  await expect(page.locator('[data-team]')).toContainText('Board game night')
  expect(pathOf(page)).toBe('/settings/teams')
})

test('a new team opens though the account could not be read after it', async ({ page }) => {
  makeAdmin(await registerFreshUser(page, '/'))
  await nameAccount(page, 'Robin Hale')
  await page.goto('/settings/teams')
  await page.getByRole('button', { name: 'New team' }).click()
  await newTeam(page).getByLabel('Name', { exact: true }).fill('Board game night')
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ status: 500, body: '' }))
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('Board game night')
  await expect(member(page, 'Robin Hale')).toBeVisible()
})

test('the list says how many are in each team, and a row opens it', async ({
  page,
  newContext,
}) => {
  await aTeam(page, async () => (await newContext()).newPage())
  await makeTeam(page, 'Northside')
  await page.goto('/settings/teams')
  const rows = page.locator('[data-team]')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText(NAME)
  await expect(rows.nth(0)).toContainText('4 people')
  await expect(rows.nth(0)).toContainText('Owner')
  await expect(rows.nth(1)).toContainText('1 person')
  // Not the admin: no new ones.
  await expect(page.getByRole('button', { name: 'New team' })).toHaveCount(0)
  await rows.nth(0).getByText('4 people').click()
  await expect(title(page)).toHaveText(NAME)
  await expect(sections(page).filter({ hasText: 'Teams' })).toHaveAttribute('aria-current', 'page')
  await expect(page).toHaveTitle('Teams, Settings, CTWS')
})

test('who is in a team, read slowly or not at all', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  const members = '**/api/v1/teams/this/members'
  await page.route(members, (route) => route.fulfill({ status: 500, body: '' }))
  await page.goto('/settings/teams')
  await expect(page.locator('[data-team]')).toContainText('Couldn’t count the people.')
  await page.locator('[data-team]').getByRole('link').click()
  const list = block(page, 'Members')
  await expect(list.getByRole('alert')).toHaveText('Couldn’t load the members.')
  await expect(list.locator('[data-count]')).toHaveCount(0)
  await page.unroute(members)
  await list.getByRole('button', { name: 'Try again' }).click()
  await expect(member(page, 'You')).toBeVisible()

  const release = await holdFirstRead(page, members)
  await page.goto(`/settings/teams/${team}`)
  await expect(list.locator('[aria-busy]')).toBeVisible()
  release()
  await expect(member(page, 'You')).toBeVisible()
})

test('each member has a role, the time where they are, and the day they joined', async ({
  page,
  newContext,
}) => {
  const { team } = await aTeam(page, async () => (await newContext()).newPage())
  await page.clock.install()
  await page.goto(`/settings/teams/${team}`)
  await expect(block(page, 'Members').locator('[data-count]')).toHaveText('4')
  await expect(page.locator('[data-member]')).toContainText([
    'Robin Hale',
    'Maya Lindqvist',
    'Owen Park',
    '苏晴',
  ])
  await expect(member(page, 'Maya')).toContainText('14:20 in London')
  await expect(member(page, 'Maya')).toContainText('Joined Dec 4, 2026')
  await expect(member(page, 'Owen')).toContainText('09:20 in Toronto')
  await expect(member(page, 'Owen')).toContainText('Joined Dec 6, 2026')
  await expect(member(page, '苏晴')).toContainText('06:20 in Vancouver')
  await expect(member(page, '苏晴')).toContainText(/Joined Jan 8$/)
  await page.clock.runFor(60_000)
  await expect(member(page, 'Owen')).toContainText('09:21 in Toronto')
})

test('the owner renames a team and changes its colour where they are read', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  await page.goto(`/settings/teams/${team}`)
  const about = block(page, 'Team')
  const name = about.getByRole('button', { name: `Name: ${NAME}` })
  await name.click()
  const box = about.getByRole('textbox', { name: 'Name' })
  await expect(box).toBeFocused()
  await box.fill('Elsewhere')
  await box.press('Escape')
  await expect(name).toBeFocused()

  await name.press('Enter')
  await box.fill(' ')
  await box.press('Enter')
  await expect(about.getByRole('alert')).toHaveText('Give the team a name.')
  await expect(title(page)).toHaveText(NAME)

  await name.click()
  await box.fill('Marsh Lane')
  await box.press('Enter')
  await expect(title(page)).toHaveText('Marsh Lane')
  await expect(foot(page)).toContainText('Renamed')
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(title(page)).toHaveText(NAME)

  await about.getByTitle('Violet').click()
  await expect(foot(page)).toContainText('Colour changed')
  await page.reload()
  await expect(about.getByRole('radio', { name: 'Violet' })).toBeChecked()
})

test('a colour passed over with the arrow keys is not saved', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  await page.goto(`/settings/teams/${team}`)
  const colour = (name: string) => block(page, 'Team').getByRole('radio', { name })
  await expect(colour('Teal')).toBeChecked()
  const sent: unknown[] = []
  page.on('request', (r) => {
    if (r.method() === 'PATCH') sent.push(r.postDataJSON())
  })
  await colour('Teal').focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  const last = await block(page, 'Team').getByRole('radio', { checked: true }).getAttribute('value')
  await page.keyboard.press('Tab')
  await expect(foot(page)).toContainText('Colour changed')
  expect(sent).toEqual([{ color: last }])
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(colour('Teal')).toBeChecked()
  await expect.poll(() => sent).toEqual([{ color: last }, { color: 'teal' }])
})

test('a colour picked just before the page goes is saved', async ({ page }) => {
  await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  await page.goto(`/settings/teams/${team}`)
  const violet = block(page, 'Team').getByRole('radio', { name: 'Violet' })
  await block(page, 'Team').getByTitle('Violet').click()
  await expect(violet).toBeChecked()
  await page.reload()
  await expect(violet).toBeChecked()
})

test('the owner removes a member, and the focus goes to the next one', async ({
  page,
  newContext,
}) => {
  const { owen, team } = await aTeam(page, async () => (await newContext()).newPage())
  await page.goto(`/settings/teams/${team}`)
  await expect(moreFor(page, 'Robin Hale')).toHaveCount(0)
  await moreFor(page, 'Owen Park').click()
  await page.getByRole('menuitem', { name: 'Remove…' }).click()
  await expect(question(page)).toContainText(
    `Remove Owen Park from ${NAME}? They cannot open it from now on. What they wrote stays, with their name.`,
  )
  await expect(question(page)).not.toContainText('invitation')
  await expect(question(page).getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(question(page)).toHaveCount(0)
  await expect(moreFor(page, 'Owen Park')).toBeFocused()

  await invite(page, team)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(question(page)).toContainText(
    'What they wrote stays, with their name. Open invitation links stop working.',
  )
  await page.keyboard.press('Escape')
  await expect(moreFor(page, 'Owen Park')).toBeFocused()
  // Another tab made one since this was asked: the question waits for what it says.
  const release = await holdFirstRead(page, '**/api/v1/teams/this/invitations')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(question(page).getByRole('button', { name: 'Remove' })).toBeDisabled()
  release()
  await expect(question(page).getByRole('button', { name: 'Remove' })).toBeEnabled()
  await page.keyboard.press('Tab')
  await expect(question(page).getByRole('button', { name: 'Remove' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(member(page, 'Owen Park')).toHaveCount(0)
  await expect(block(page, 'Members').locator('[data-count]')).toHaveText('3')
  await expect(moreFor(page, '苏晴')).toBeFocused()

  await owen.goto('/settings')
  await expect(sections(owen)).toHaveText(SECTIONS)
})

test('a member that could not be removed stays, and it is said', async ({ page, newContext }) => {
  const { team } = await aTeam(page, async () => (await newContext()).newPage())
  await page.goto(`/settings/teams/${team}`)
  await page.route('**/api/v1/teams/this/members/*', (route) =>
    route.fulfill({ status: 500, body: '' }),
  )
  await moreFor(page, 'Owen Park').click()
  await page.getByRole('menuitem', { name: 'Remove…' }).click()
  await question(page).getByRole('button', { name: 'Remove' }).click()
  await expect(foot(page)).toContainText('Couldn’t remove Owen Park.')
  await expect(member(page, 'Owen Park')).toBeVisible()
  await expect(moreFor(page, 'Owen Park')).toBeFocused()
  await page.unroute('**/api/v1/teams/this/members/*')
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await expect(member(page, 'Owen Park')).toHaveCount(0)
})

test('a member sees who is in the team, and can leave it', async ({ page, newContext }) => {
  const { owen, team } = await aTeam(page, async () => (await newContext()).newPage())
  await owen.goto('/settings/teams')
  await expect(owen.locator('[data-team]')).toContainText('Member')
  await owen.locator('[data-team]').getByRole('link').click()
  await expect(member(owen, 'Owen Park')).toContainText('You')
  await expect(owen.locator('[data-member]')).toHaveCount(4)
  await expect(owen.getByRole('button', { name: /^More for/ })).toHaveCount(0)
  await expect(block(owen, 'Team')).toHaveCount(0)
  await expect(owen.getByRole('main').getByRole('region')).toHaveCount(1)

  const leave = owen.getByRole('button', { name: 'Leave…' })
  await leave.press('Enter')
  await expect(question(owen)).toContainText(
    `Leave ${NAME}? You cannot open it from now on. What you wrote stays, with your name.`,
  )
  await expect(question(owen).getByRole('button', { name: 'Cancel' })).toBeFocused()
  await owen.keyboard.press('Escape')
  await expect(leave).toBeFocused()
  await leave.click()
  await question(owen).getByRole('button', { name: 'Leave' }).click()
  await expect(owen).toHaveURL(/\/$/)
  await expect(owen.getByText(`You are not in ${NAME} any more.`)).toBeVisible()
  await owen.goto('/settings')
  await expect(sections(owen)).toHaveText(SECTIONS)

  await page.goto(`/settings/teams/${team}`)
  await expect(page.locator('[data-member]')).toHaveCount(3)
})

test('who was taken out meanwhile goes back to the list', async ({ page, newContext }) => {
  const people = await aTeam(page, async () => (await newContext()).newPage())
  const { owen, team } = people
  await makeTeam(owen, 'Northside')
  await owen.goto(`/settings/teams/${team}`)
  await expect(member(owen, 'Maya Lindqvist')).toBeVisible()
  await removeBySomeoneElse(people)
  await comeBackAndRead(owen, /\/teams\/this\/members$/)
  await expect(owen).toHaveURL(/\/settings\/teams$/)
  await expect(owen.locator('[data-team]')).toHaveCount(1)
  await expect(owen.locator('[data-team]')).toContainText('Northside')
})

test('who leaves a team they are out of already is not stopped', async ({ page, newContext }) => {
  const people = await aTeam(page, async () => (await newContext()).newPage())
  const { owen, team } = people
  await owen.goto(`/settings/teams/${team}`)
  await owen.getByRole('button', { name: 'Leave…' }).click()
  await removeBySomeoneElse(people)
  await question(owen).getByRole('button', { name: 'Leave' }).click()
  await expect(owen).toHaveURL(/\/$/)
  await expect(owen.getByText(`You are not in ${NAME} any more.`)).toBeVisible()
})

test('a new team is made with the keyboard alone', async ({ page }) => {
  makeAdmin(await registerFreshUser(page, '/'))
  await nameAccount(page, 'Robin Hale')
  await page.goto('/settings/teams')
  const open = page.getByRole('button', { name: 'New team' })
  await open.press('Enter')
  await expect(newTeam(page).getByLabel('Name', { exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(newTeam(page)).toHaveCount(0)
  await expect(open).toBeFocused()

  await page.keyboard.press('Enter')
  await page.keyboard.type('Board game night')
  await page.keyboard.press('Tab')
  await expect(newTeam(page).getByRole('radio', { name: 'Blue' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(newTeam(page).getByRole('radio', { name: 'Amber' })).toBeChecked()
  await page.keyboard.press('Tab')
  await expect(newTeam(page).getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(newTeam(page).getByRole('button', { name: 'Create' })).toBeFocused()
  // It stays in the window.
  await page.keyboard.press('Tab')
  await expect(newTeam(page).getByLabel('Name', { exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('Board game night')
  await expect(title(page)).toBeFocused()
  await expect(block(page, 'Team').getByRole('radio', { name: 'Amber' })).toBeChecked()
})

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true })

  test('the list, a new team and a member’s actions', async ({ page, newContext }) => {
    const { team } = await aTeam(page, async () => (await newContext()).newPage())
    await page.goto('/settings')
    await page.getByRole('link', { name: 'Teams' }).click()
    await expect(title(page)).toHaveText('Teams')
    await expect(page.locator('[data-team]')).toContainText('4 people')
    expect(await undersized(page)).toEqual([])

    await page.locator('[data-team]').click()
    await expect(page).toHaveURL(new RegExp(`/settings/teams/${team}$`))
    await expect(member(page, 'Owen Park')).toContainText('09:20 in Toronto')
    expect(await undersized(page)).toEqual([])
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })

    await moreFor(page, 'Owen Park').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Remove…' }).click()
    const remove = (await question(page).getByRole('button', { name: 'Remove' }).boundingBox())!
    const cancel = (await question(page).getByRole('button', { name: 'Cancel' }).boundingBox())!
    // The one that acts first, and both under the thumb.
    expect(remove.y).toBeLessThan(cancel.y)
    expect(Math.min(remove.height, cancel.height)).toBeGreaterThanOrEqual(44)
    await question(page).getByRole('button', { name: 'Remove' }).click()
    await expect(member(page, 'Owen Park')).toHaveCount(0)

    await page.getByRole('main').getByRole('link', { name: 'Teams' }).click()
    expect(pathOf(page)).toBe('/settings/teams')
    await page.getByRole('main').getByRole('link', { name: 'Settings' }).click()
    expect(pathOf(page)).toBe('/settings')
  })

  test('a new team, in a sheet from the foot', async ({ page }) => {
    makeAdmin(await registerFreshUser(page, '/'))
    await page.goto('/settings/teams')
    await page.getByRole('button', { name: 'New team' }).click()
    const sheet = newTeam(page)
    const create = (await sheet.getByRole('button', { name: 'Create' }).boundingBox())!
    const cancel = (await sheet.getByRole('button', { name: 'Cancel' }).boundingBox())!
    expect(create.y).toBeLessThan(cancel.y)
    await sheet.getByLabel('Name', { exact: true }).fill('Board game night')
    await sheet.getByLabel('Your name').fill('Robin Hale')
    await sheet.getByRole('button', { name: 'Create' }).click()
    await expect(title(page)).toHaveText('Board game night')
    await expect(member(page, 'Robin Hale')).toContainText('Owner')
  })
})
