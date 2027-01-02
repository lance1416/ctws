import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Page } from '@playwright/test'
import {
  gate,
  holdFirstRead,
  makeAdmin,
  makeTeam,
  nameAccount,
  registerFreshUser,
  serverSaysNow,
  sidewaysScroll,
  test,
  WEB,
} from './helpers'
import { PHONE, undersized } from './targets'
import { aTeam, block, foot, member, moreFor, NAME, NOW, question, title } from './teamPage'

// Settings, Teams: the links into a team and to a new password, and a team deleted and got back.
test.use({ timezoneId: 'Europe/London', viewport: { width: 1440, height: 900 } })

const INVITATIONS = '**/api/v1/teams/this/invitations'
const ADDRESS = /^http:\/\/localhost:\d+\/(join|reset)\/[\w-]{20,}$/

const links = (page: Page) => block(page, 'Invitation links')
const row = (page: Page, words: string) =>
  links(page).locator('[data-invitation]', { hasText: words })
const makeLink = (page: Page) => links(page).getByRole('button', { name: 'Make a link' })
const shownLink = (page: Page, name: string) => page.getByRole('dialog', { name })
const deleteTeam = (page: Page) => page.getByRole('button', { name: 'Delete team…' })
const nameBox = (page: Page) => question(page).getByLabel('Type the name of the team')
const gone = (page: Page) => page.locator('[data-deletion]', { hasText: NAME })

/** The links as they are made and end in the days of the test, not of the server. */
async function inJanuary(page: Page) {
  const dated = (link: { usedBy?: string | null }) => ({
    ...link,
    madeAt: link.usedBy ? '2027-01-08T20:00:00Z' : NOW,
    expiresAt: '2027-01-19T14:20:10Z',
  })
  await page.route(INVITATIONS, async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    await route.fulfill({ response, json: Array.isArray(json) ? json.map(dated) : dated(json) })
  })
}

async function invite(page: Page, team: string): Promise<string> {
  const res = await page.request.post('/api/v1/teams/this/invitations', {
    headers: { ...WEB, [WORKSPACE_HEADER]: team },
  })
  expect(res.status()).toBe(201)
  return ((await res.json()) as { token: string }).token
}

/** Nowhere on the page, nor in what the browser keeps of it. */
async function expectNotHeld(page: Page, token: string) {
  const held = await page.evaluate(() =>
    [
      document.documentElement.outerHTML,
      ...[...document.querySelectorAll('input')].map((i) => i.value),
      JSON.stringify(localStorage),
      JSON.stringify(sessionStorage),
      JSON.stringify(history.state),
    ].join(' '),
  )
  expect(held).not.toContain(token)
}

/** An owner alone in the team, who runs the server too, as the one who makes teams does. */
async function ownerOf(page: Page) {
  const email = await registerFreshUser(page, '/')
  const team = await makeTeam(page, NAME)
  makeAdmin(email)
  await serverSaysNow(page, NOW)
  return team
}

test('an invitation link shows once, and is copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const team = await ownerOf(page)
  await inJanuary(page)
  await page.goto(`/settings/teams/${team}`)
  await expect(links(page)).toContainText('None yet')
  await makeLink(page).press('Enter')
  const link = shownLink(page, `Invitation to ${NAME}`)
  await expect(link).toContainText(
    'Send it to your friend. It works once, until Jan 19 at 14:20. First add their email address in Cloudflare Access.',
  )
  await expect(link).toContainText('The link shows only now.')
  const box = link.getByRole('textbox', { name: 'Link' })
  await expect(box).toHaveValue(ADDRESS)
  await expect(box).not.toBeEditable()
  const address = await box.inputValue()
  expect(address).toContain('/join/')

  const copy = link.getByRole('button', { name: 'Copy link' })
  await expect(copy).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(foot(page)).toContainText('Link copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address)
  // The keys stay in the window.
  await page.keyboard.press('Tab')
  await expect(box).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(link).toHaveCount(0)
  await expect(makeLink(page)).toBeFocused()

  await expect(links(page).locator('[data-count]')).toHaveText('1')
  await expect(row(page, 'Open')).toContainText('Made today')
  await expect(row(page, 'Open')).toContainText('Until Jan 19')
  const token = address.split('/').at(-1)!
  await expectNotHeld(page, token)
  await page.reload()
  await expect(row(page, 'Open')).toBeVisible()
  await expectNotHeld(page, token)

  await makeLink(page).click()
  await expect(link).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(link).toHaveCount(0)
  await expect(makeLink(page)).toBeFocused()
  await expect(links(page).locator('[data-count]')).toHaveText('2')
})

test('a link is copied where the browser has no clipboard to write to', async ({ page }) => {
  const team = await ownerOf(page)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
    document.addEventListener('copy', () => {
      const from = document.activeElement
      document.title = from instanceof HTMLTextAreaElement ? from.value : 'nothing'
    })
  })
  await page.goto(`/settings/teams/${team}`)
  await makeLink(page).click()
  const link = shownLink(page, `Invitation to ${NAME}`)
  await link.getByRole('button', { name: 'Copy link' }).click()
  await expect(foot(page)).toContainText('Link copied')
  expect(await page.title()).toBe(await link.getByRole('textbox').inputValue())
  await expect(link.getByRole('button', { name: 'Copy link' })).toBeFocused()
})

test('a link that cannot be copied says so, and can be chosen by hand', async ({ page }) => {
  const team = await ownerOf(page)
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('refused'))
    document.execCommand = () => false
  })
  await page.goto(`/settings/teams/${team}`)
  await makeLink(page).click()
  const link = shownLink(page, `Invitation to ${NAME}`)
  await link.getByRole('button', { name: 'Copy link' }).click()
  await expect(foot(page)).toContainText('Couldn’t copy the link')
  const box = link.getByRole('textbox')
  await box.focus()
  expect(
    await box.evaluate((i: HTMLInputElement) => [i.selectionStart, i.selectionEnd, i.value.length]),
  ).toEqual([0, (await box.inputValue()).length, (await box.inputValue()).length])
})

test('pressed twice at once, one link is made', async ({ page }) => {
  const team = await ownerOf(page)
  await page.goto(`/settings/teams/${team}`)
  await expect(links(page)).toContainText('None yet')
  await makeLink(page).evaluate((button: HTMLButtonElement) => {
    button.click()
    button.click()
  })
  await expect(shownLink(page, `Invitation to ${NAME}`)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(links(page).locator('[data-count]')).toHaveText('1')
  await page.reload()
  await expect(links(page).locator('[data-count]')).toHaveText('1')
})

test('a new link shows before the list with it is read', async ({ page }) => {
  const team = await ownerOf(page)
  await page.goto(`/settings/teams/${team}`)
  await expect(links(page)).toContainText('None yet')
  const read = gate()
  await page.route(INVITATIONS, async (route) => {
    if (route.request().method() === 'GET') await read.wait
    await route.continue()
  })
  await makeLink(page).click()
  await expect(shownLink(page, `Invitation to ${NAME}`)).toBeVisible()
  await expect(page.locator('[data-invitation]')).toHaveCount(0)
  read.open()
  await page.keyboard.press('Escape')
  await expect(row(page, 'Open')).toHaveCount(1)
})

test('a link whose answer was lost is in the list, to be withdrawn', async ({ page }) => {
  const team = await ownerOf(page)
  await page.goto(`/settings/teams/${team}`)
  await expect(links(page)).toContainText('None yet')
  await page.route(INVITATIONS, async (route) => {
    if (route.request().method() === 'GET') return route.continue()
    expect((await route.fetch()).status()).toBe(201)
    await route.abort()
  })
  await makeLink(page).click()
  await expect(foot(page)).toContainText('Couldn’t make a link.')
  await row(page, 'Open')
    .getByRole('button', { name: /^Withdraw/ })
    .click()
  await expect(foot(page)).toContainText('Link withdrawn')
  await expect(row(page, 'Open')).toHaveCount(0)
})

test('a link is made again only from its own page', async ({ page }) => {
  const team = await ownerOf(page)
  const write = gate()
  let isHeld = false
  await page.route(INVITATIONS, async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    if (isHeld) await write.wait
    await route.fulfill({ status: 500, body: '' })
  })
  await page.goto(`/settings/teams/${team}`)
  const back = page.getByRole('main').getByRole('link', { name: 'Teams' })
  const again = foot(page).getByRole('button', { name: 'Try again' })
  await makeLink(page).click()
  await expect(again).toBeVisible()
  await back.click()
  await expect(page.locator('[data-team]')).toBeVisible()
  await expect(foot(page)).toHaveCount(0)

  // Left before the answer.
  await page.locator('[data-team]').getByRole('link').click()
  isHeld = true
  const asked = page.waitForRequest((r) => r.method() === 'POST')
  await makeLink(page).click()
  await asked
  await back.click()
  write.open()
  await expect(foot(page)).toContainText('Couldn’t make a link.')
  await expect(again).toHaveCount(0)
})

test('the list says who used a link, and an open one is withdrawn', async ({
  page,
  newContext,
}) => {
  const team = await ownerOf(page)
  const used = await invite(page, team)
  const friend = await (await newContext()).newPage()
  await registerFreshUser(friend, '/')
  await nameAccount(friend, '苏晴')
  const join = (token: string) =>
    friend.request.post('/api/v1/invitations/join', { headers: WEB, data: { token } })
  expect((await join(used)).status()).toBe(200)
  const withdrawn = await invite(page, team)
  await inJanuary(page)

  await page.goto(`/settings/teams/${team}`)
  await expect(links(page).locator('[data-count]')).toHaveText('2')
  await expect(links(page).locator('[data-invitation]')).toContainText(['Open', 'Used by 苏晴'])
  await expect(row(page, 'Used by 苏晴')).toContainText('Made Jan 8')
  await expect(row(page, 'Used by 苏晴')).not.toContainText('Until')
  await expect(row(page, 'Used by 苏晴').getByRole('button')).toHaveCount(0)

  const withdraw = row(page, 'Open').getByRole('button', { name: /^Withdraw/ })
  const one = `${INVITATIONS}/*`
  await page.route(one, (route) => route.fulfill({ status: 500, body: '' }))
  await withdraw.click()
  await expect(foot(page)).toContainText('Couldn’t withdraw the link.')
  await page.unroute(one)
  await expect(withdraw).toBeEnabled()
  await withdraw.press('Enter')
  await expect(row(page, 'Open')).toHaveCount(0)
  await expect(foot(page)).toContainText('Link withdrawn')
  await expect(links(page).getByRole('heading')).toBeFocused()
  const late = await (await newContext()).newPage()
  await registerFreshUser(late, '/')
  const res = await late.request.post('/api/v1/invitations/look', {
    headers: WEB,
    data: { token: withdrawn },
  })
  expect(res.status()).toBe(404)
})

test('a link used before it could be withdrawn', async ({ page, newContext }) => {
  const team = await ownerOf(page)
  const token = await invite(page, team)
  await page.goto(`/settings/teams/${team}`)
  await expect(row(page, 'Open')).toBeVisible()
  const friend = await (await newContext()).newPage()
  await registerFreshUser(friend, '/')
  await nameAccount(friend, '苏晴')
  await friend.request.post('/api/v1/invitations/join', { headers: WEB, data: { token } })
  await row(page, 'Open').getByRole('button').click()
  await expect(foot(page)).toContainText('The link was not open any more.')
  await expect(row(page, 'Used by 苏晴')).toBeVisible()
  await expect(member(page, '苏晴')).toBeVisible()
})

test('a link that could not be made, and a list that could not be read', async ({ page }) => {
  const team = await ownerOf(page)
  await page.route(INVITATIONS, (route) => route.fulfill({ status: 500, body: '' }))
  await page.goto(`/settings/teams/${team}`)
  await expect(links(page).getByRole('alert')).toHaveText('Couldn’t load the invitation links.')
  await makeLink(page).click()
  await expect(foot(page)).toContainText('Couldn’t make a link.')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.unroute(INVITATIONS)
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await expect(shownLink(page, `Invitation to ${NAME}`)).toBeVisible()
})

test('the admin makes a reset link for a member, and nobody else can', async ({
  page,
  newContext,
}) => {
  const { robin, team } = await aTeam(page, async () => (await newContext()).newPage())
  await robin.goto(`/settings/teams/${team}`)
  await moreFor(robin, 'Owen Park').click()
  await expect(robin.getByRole('menuitem')).toHaveText(['Remove…'])

  const me = await robin.request.get('/api/v1/auth/me', { headers: WEB })
  makeAdmin(((await me.json()) as { email: string }).email)
  await robin.reload()
  await robin.route('**/api/v1/admin/users/*/reset-link', async (route) => {
    const response = await route.fetch()
    const json = { ...(await response.json()), expiresAt: '2027-01-13T14:20:10Z' }
    await route.fulfill({ response, json })
  })
  await moreFor(robin, 'Owen Park').press('Enter')
  await expect(robin.getByRole('menuitem')).toHaveText(['Make a password reset link…', 'Remove…'])
  await robin.getByRole('menuitem', { name: 'Make a password reset link…' }).press('Enter')
  const link = shownLink(robin, 'Reset link for Owen Park')
  await expect(link).toContainText('Send it to them. It works once, until tomorrow at 14:20.')
  await expect(link).toContainText('The link shows only now.')
  await expect(link.getByRole('textbox')).toHaveValue(ADDRESS)
  const address = await link.getByRole('textbox').inputValue()
  const token = address.split('/reset/')[1]!
  await expect(link.getByRole('button', { name: 'Copy link' })).toBeFocused()
  await robin.keyboard.press('Escape')
  await expect(link).toHaveCount(0)
  await expect(moreFor(robin, 'Owen Park')).toBeFocused()
  await expectNotHeld(robin, token)
  const look = await robin.request.post('/api/v1/auth/reset/look', {
    headers: WEB,
    data: { token },
  })
  expect(look.status()).toBe(204)
})

test('a member has no links and no way to delete the team', async ({ page, newContext }) => {
  const { owen, team } = await aTeam(page, async () => (await newContext()).newPage())
  await owen.goto(`/settings/teams/${team}`)
  await expect(member(owen, 'Maya Lindqvist')).toBeVisible()
  await expect(links(owen)).toHaveCount(0)
  await expect(deleteTeam(owen)).toHaveCount(0)
  await expect(owen.getByRole('button', { name: /^More for/ })).toHaveCount(0)
})

test('a team is deleted by its whole name, and Undo brings it back at once', async ({
  page,
  newContext,
}) => {
  const { owen, team } = await aTeam(page, async () => (await newContext()).newPage())
  await makeTeam(page, 'Northside')
  await page.goto(`/settings/teams/${team}`)
  await expect(block(page, 'Delete the team')).toContainText(
    'All its projects, notes and meetings go, for everyone.',
  )
  await deleteTeam(page).press('Enter')
  await expect(question(page)).toContainText(
    `Delete ${NAME}? All its projects, tasks, notes and meetings go, for all 4 people. You can restore it for 30 days.`,
  )
  await expect(nameBox(page)).toBeFocused()
  const confirm = question(page).getByRole('button', { name: 'Delete' })
  await expect(confirm).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(question(page)).toHaveCount(0)
  await expect(deleteTeam(page)).toBeFocused()

  await page.keyboard.press('Enter')
  await nameBox(page).fill('死亡')
  await expect(confirm).toBeDisabled()
  await nameBox(page).press('Enter')
  await expect(question(page)).toBeVisible()
  await nameBox(page).fill(NAME)
  await expect(confirm).toBeEnabled()
  await page.keyboard.press('Tab')
  await expect(question(page).getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')

  await expect(page).toHaveURL(/\/settings\/teams$/)
  await expect(page.locator('[data-team]')).toHaveCount(1)
  await expect(title(page)).toBeFocused()
  await expect(foot(page)).toContainText(`Deleted ${NAME}`)
  const teams = async () =>
    (
      (await (await owen.request.get('/api/v1/auth/me', { headers: WEB })).json()) as {
        teams: unknown[]
      }
    ).teams.length
  expect(await teams()).toBe(0)

  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(page).toHaveURL(new RegExp(`/settings/teams/${team}$`))
  await expect(title(page)).toHaveText(NAME)
  await expect(title(page)).toBeFocused()
  await expect(page.locator('[data-member]')).toHaveCount(4)
  expect(await teams()).toBe(1)
})

test('the teams are at the private address, so one deleted from its own page comes back', async ({
  page,
}) => {
  const team = await ownerOf(page)
  const addresses: string[] = []
  page.on('request', (r) => {
    if (r.isNavigationRequest()) addresses.push(new URL(r.url()).pathname)
  })
  await page.goto(`/t/${team}/settings/teams/${team}`)
  await expect(title(page)).toHaveText(NAME)
  await expect(page).toHaveURL(new RegExp(`:\\d+/settings/teams/${team}$`))
  expect(addresses).toEqual([`/t/${team}/settings/teams/${team}`, `/settings/teams/${team}`])

  await deleteTeam(page).click()
  await nameBox(page).fill(NAME)
  await question(page).getByRole('button', { name: 'Delete' }).click()
  await expect(page).toHaveURL(/:\d+\/settings\/teams$/)
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(page).toHaveURL(new RegExp(`:\\d+/settings/teams/${team}$`))
  await expect(title(page)).toHaveText(NAME)
  await expect(page.getByText('You are not in')).toHaveCount(0)
  expect(addresses).toHaveLength(2)
})

test('from the settings in a team, Teams and Data are the private pages', async ({ page }) => {
  const team = await ownerOf(page)
  await page.goto(`/t/${team}/settings/profile`)
  const settings = page.getByRole('navigation', { name: 'Settings sections' })
  await settings.getByRole('link', { name: 'Recently deleted' }).click()
  await expect(page).toHaveURL(new RegExp(`/t/${team}/settings/deleted$`))
  const teams = settings.getByRole('link', { name: 'Teams' })
  await expect(teams).toHaveAttribute('href', /(:\d+|^)\/settings\/teams$/)
  await expect(settings.getByRole('link', { name: 'Data' })).toHaveAttribute(
    'href',
    /(:\d+|^)\/settings\/data$/,
  )
  await teams.click()
  await expect(page).toHaveURL(/:\d+\/settings\/teams$/)
  await expect(page.locator('[data-team]')).toContainText(NAME)
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/t/${team}/settings/deleted$`))
})

test('a team that could not be deleted stays', async ({ page }) => {
  const team = await ownerOf(page)
  await page.goto(`/settings/teams/${team}`)
  await page.route('**/api/v1/teams/this/remove', (route) =>
    route.fulfill({ status: 500, body: '' }),
  )
  await deleteTeam(page).click()
  await expect(question(page)).toContainText('notes and meetings go. You can restore it')
  await nameBox(page).fill(` ${NAME} `)
  await question(page).getByRole('button', { name: 'Delete' }).click()
  await expect(foot(page)).toContainText(`Couldn’t delete ${NAME}.`)
  await expect(title(page)).toHaveText(NAME)
  await expect(deleteTeam(page)).toBeFocused()
  await page.unroute('**/api/v1/teams/this/remove')
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await expect(page).toHaveURL(/\/settings\/teams$/)
})

/** The team, deleted from somewhere else than the page. Answers what brings it back. */
async function deleteElsewhere(page: Page, team: string): Promise<string> {
  const res = await page.request.post('/api/v1/teams/this/remove', {
    headers: { ...WEB, [WORKSPACE_HEADER]: team },
    data: { name: NAME },
  })
  expect(res.status()).toBe(200)
  return ((await res.json()) as { undo: { deletionId: string } }).undo.deletionId
}

async function confirmDelete(page: Page) {
  await deleteTeam(page).click()
  await nameBox(page).fill(NAME)
  await question(page).getByRole('button', { name: 'Delete' }).click()
}

async function expectGoneWithUndo(page: Page, team: string) {
  await expect(page).toHaveURL(/\/settings\/teams$/)
  await expect(foot(page)).toContainText(`Deleted ${NAME}`)
  await expect(title(page)).toBeFocused()
  await expect(page.locator('[data-team]')).toHaveCount(0)
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(page).toHaveURL(new RegExp(`/settings/teams/${team}$`))
  await expect(title(page)).toHaveText(NAME)
}

const REMOVE = '**/api/v1/teams/this/remove'
for (const how of ['reset', '502'] as const)
  test(`a team whose delete got no answer is deleted all the same: ${how}`, async ({ page }) => {
    const team = await ownerOf(page)
    await page.goto(`/settings/teams/${team}`)
    await page.route(REMOVE, async (route) => {
      expect((await route.fetch()).status()).toBe(200)
      await (how === '502' ? route.fulfill({ status: 502, body: '' }) : route.abort())
    })
    await confirmDelete(page)
    await expectGoneWithUndo(page, team)
  })

test('a delete that got no answer, nor what came of it, is found by trying again', async ({
  page,
}) => {
  const team = await ownerOf(page)
  await page.goto(`/settings/teams/${team}`)
  const lists = '**/api/v1/deletions?*'
  await page.route(lists, (route) => route.abort())
  await page.route(REMOVE, async (route) => {
    await route.fetch()
    await route.abort()
  })
  await confirmDelete(page)
  await expect(foot(page)).toContainText(`Couldn’t delete ${NAME}.`)
  await expect(title(page)).toHaveText(NAME)
  await page.unroute(lists)
  await page.unroute(REMOVE)
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await expectGoneWithUndo(page, team)
})

const onTeam: [string, (page: Page) => Promise<void>][] = [
  ['Delete team…', confirmDelete],
  ['Make a link', (page) => makeLink(page).click()],
  ['Withdraw', (page) => row(page, 'Open').getByRole('button').click()],
  [
    'Remove…',
    async (page) => {
      await moreFor(page, 'Owen Park').click()
      await page.getByRole('menuitem', { name: 'Remove…' }).click()
      await question(page).getByRole('button', { name: 'Remove' }).click()
    },
  ],
  [
    'a new name',
    async (page) => {
      const details = block(page, 'Team')
      await details.locator('[data-change]').click()
      await details.getByRole('textbox').fill('Northside')
      await details.getByRole('textbox').press('Enter')
    },
  ],
  [
    'a new colour',
    (page) => block(page, 'Team').getByRole('radio', { name: 'Pink' }).click({ force: true }),
  ],
]
for (const [what, act] of onTeam)
  test(`a team deleted elsewhere sends its open page to the list: ${what}`, async ({
    page,
    newContext,
  }) => {
    const { team } = await aTeam(page, async () => (await newContext()).newPage())
    // Who has no team, and can make none, has no list of them.
    const me = await page.request.get('/api/v1/auth/me', { headers: WEB })
    makeAdmin(((await me.json()) as { email: string }).email)
    await invite(page, team)
    await page.goto(`/settings/teams/${team}`)
    await expect(row(page, 'Open')).toBeVisible()
    await expect(moreFor(page, 'Owen Park')).toBeVisible()
    await deleteElsewhere(page, team)
    await act(page)
    await expectGoneWithUndo(page, team)
  })

test('a team deleted for ever elsewhere sends its open page to the list too', async ({ page }) => {
  const team = await ownerOf(page)
  await page.goto(`/settings/teams/${team}`)
  await expect(links(page)).toContainText('None yet')
  const id = await deleteElsewhere(page, team)
  const res = await page.request.delete(`/api/v1/deletions/${id}`, { headers: WEB })
  expect(res.ok()).toBe(true)
  await makeLink(page).click()
  await expect(page).toHaveURL(/\/settings\/teams$/)
  await expect(foot(page)).toHaveText(`You are not in ${NAME} any more.`)
  await expect(title(page)).toBeFocused()
})

test('a team that is over, and whose delete could not be read, may still be there', async ({
  page,
}) => {
  const team = await ownerOf(page)
  await page.goto(`/settings/teams/${team}`)
  await expect(links(page)).toContainText('None yet')
  await deleteElsewhere(page, team)
  await page.route('**/api/v1/deletions?*', (route) => route.abort())
  await makeLink(page).click()
  await expect(page).toHaveURL(/\/settings\/teams$/)
  await expect(foot(page)).toHaveText(
    `You are not in ${NAME} any more. It may be in Recently deleted.`,
  )
})

test('a team renamed and deleted elsewhere is told by its last name', async ({ page }) => {
  const team = await ownerOf(page)
  await page.goto(`/settings/teams/${team}`)
  await expect(links(page)).toContainText('None yet')
  const headers = { ...WEB, [WORKSPACE_HEADER]: team }
  const renamed = await page.request.patch('/api/v1/teams/this', {
    headers,
    data: { name: 'Northside' },
  })
  expect(renamed.ok()).toBe(true)
  const gone = await page.request.post('/api/v1/teams/this/remove', {
    headers,
    data: { name: 'Northside' },
  })
  expect(gone.ok()).toBe(true)
  await makeLink(page).click()
  await expect(foot(page)).toContainText('Deleted Northside')
})

test('a deleted team is found in Recently deleted, and restored from there', async ({
  page,
  newContext,
}) => {
  const { team } = await aTeam(page, async () => (await newContext()).newPage())
  const projects = await page.request.post('/api/v1/projects', {
    headers: WEB,
    data: { name: 'Old flat' },
  })
  const { id } = (await projects.json()) as { id: string }
  await page.request.delete(`/api/v1/projects/${id}`, { headers: WEB })
  const removed = await page.request.post('/api/v1/teams/this/remove', {
    headers: { ...WEB, [WORKSPACE_HEADER]: team },
    data: { name: NAME },
  })
  expect(removed.status()).toBe(200)

  await page.goto('/settings/deleted')
  const settings = page.getByRole('navigation', { name: 'Settings sections' })
  await expect(settings.getByRole('link', { name: 'Teams' })).toHaveCount(0)
  await expect(page.locator('[data-deletion]')).toHaveCount(2)
  await expect(gone(page)).toContainText('Team, with 4 people')
  await expect(gone(page)).toContainText('30 days')
  await expect(gone(page).locator('.text-project-teal')).toBeVisible()
  await page.getByRole('button', { name: 'Kind', exact: true }).click()
  await page.getByRole('option', { name: /^Teams/ }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-deletion]')).toHaveCount(1)

  await page.getByRole('button', { name: `Restore ${NAME}` }).click()
  await expect(gone(page)).toHaveCount(0)
  await expect(foot(page)).toContainText(`Restored ${NAME}`)
  // The account was read again: it has a team.
  await expect(settings.getByRole('link', { name: 'Teams' })).toBeVisible()
  await page.evaluate(() => Object.assign(window, { isSamePage: true }))
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(page).toHaveURL(new RegExp(`/t/${team}/$`))
  expect(await page.evaluate(() => 'isSamePage' in window)).toBe(false)
})

test('the list of links, read slowly', async ({ page }) => {
  const team = await ownerOf(page)
  await invite(page, team)
  const release = await holdFirstRead(page, INVITATIONS)
  await page.goto(`/settings/teams/${team}`)
  await expect(links(page).locator('[aria-busy]')).toBeVisible()
  release()
  await expect(row(page, 'Open')).toBeVisible()
})

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true })

  test('the links, and a team deleted and got back', async ({ page, context, newContext }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const { team } = await aTeam(page, async () => (await newContext()).newPage())
    await makeTeam(page, 'Northside')
    await page.goto(`/settings/teams/${team}`)
    await makeLink(page).click()
    const link = shownLink(page, `Invitation to ${NAME}`)
    const copy = (await link.getByRole('button', { name: 'Copy link' }).boundingBox())!
    const close = (await link.getByRole('button', { name: 'Close' }).boundingBox())!
    expect(copy.y).toBeLessThan(close.y)
    expect(Math.min(copy.height, close.height)).toBeGreaterThanOrEqual(44)
    await link.getByRole('button', { name: 'Copy link' }).click()
    await expect(foot(page)).toContainText('Link copied')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      await link.getByRole('textbox').inputValue(),
    )
    await link.getByRole('button', { name: 'Close' }).click()
    await expect(row(page, 'Open')).toBeVisible()
    expect(await undersized(page)).toEqual([])
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })

    await deleteTeam(page).click()
    await nameBox(page).fill(NAME)
    const yes = (await question(page).getByRole('button', { name: 'Delete' }).boundingBox())!
    const no = (await question(page).getByRole('button', { name: 'Cancel' }).boundingBox())!
    expect(yes.y).toBeLessThan(no.y)
    await question(page).getByRole('button', { name: 'Delete' }).click()
    await expect(page.locator('[data-team]')).toHaveCount(1)
    await expect(foot(page)).toContainText(`Deleted ${NAME}`)
    await page.goto('/settings/deleted')
    await expect(gone(page)).toContainText('Team, with 4 people')
    await page.getByRole('button', { name: `Restore ${NAME}` }).click()
    await expect(foot(page)).toContainText(`Restored ${NAME}`)
  })
})
