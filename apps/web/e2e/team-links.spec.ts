import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Page } from '@playwright/test'
import {
  apiPost,
  comeBack,
  makeProject,
  makeTeam,
  navLink,
  pickOne,
  registerFreshUser,
  test,
  WEB,
} from './helpers'

// The pinned links of a team: what hangs on its Inbox is for everybody in it, and comes first.

const links = (page: Page) => page.getByRole('region', { name: 'Pinned links', exact: true })
const cells = (page: Page) => links(page).locator('[data-pinned-link]')
const names = (page: Page) => cells(page).locator('[data-link-name]')
const ofInbox = (page: Page) => page.getByRole('region', { name: 'Web links', exact: true })
const inboxLinks = (page: Page) => ofInbox(page).locator('[data-web-link]')
const form = (page: Page) => page.getByRole('dialog', { name: 'Pin a link' })

const TWELVE = Array.from({ length: 12 }, (_, i) => `Link ${i + 1}`)

test.beforeEach(async ({ page }) => {
  // Outside addresses answer from here: the tests are about which one opens, not the web.
  await page
    .context()
    .route(/^https:\/\/files\.example\.com\//, (r) =>
      r.fulfill({ contentType: 'text/html', body: '<title>outside</title>' }),
    )
})

/** A team, what asks the API in it, its Inbox, and a way to hang a link on a project of it. */
async function aTeam(page: Page) {
  await registerFreshUser(page)
  const team = await makeTeam(page)
  const ask = async <T = { id: string }>(method: string, path: string, data?: object) => {
    const res = await page.request.fetch(`/api/v1${path}`, {
      method,
      headers: { ...WEB, [WORKSPACE_HEADER]: team },
      ...(data ? { data } : {}),
    })
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true)
    return (await res.json()) as T
  }
  const { projects } = await ask<{ projects: { id: string; isInbox: boolean }[] }>(
    'GET',
    '/projects',
  )
  const inbox = projects.find((p) => p.isInbox)!.id
  const hang = async (project: string, name: string, pinnedRank?: number) => {
    const { id } = await ask('POST', '/resources', {
      owner: { type: 'project', id: project },
      url: `https://files.example.com/${name.toLowerCase().replaceAll(' ', '-')}`,
      name,
    })
    if (pinnedRank) await ask('PATCH', `/resources/${id}`, { pinnedRank })
  }
  return { home: `/t/${team}/`, inboxPage: `/t/${team}/projects/${inbox}`, inbox, ask, hang }
}

test('twelve links: nine with a digit, the rest under “All”, the same on the page of the Inbox', async ({
  page,
}) => {
  const { home, inboxPage, inbox, hang } = await aTeam(page)
  for (const name of TWELVE) await hang(inbox, name)
  await page.goto(home)
  await expect(names(page)).toHaveText(TWELVE.slice(0, 9))
  const digits = cells(page).locator('[aria-hidden="true"]').filter({ hasText: /^\d+$/ })
  await expect(digits).toHaveText(['1', '2', '3', '4', '5', '6', '7', '8', '9'])
  await expect(cells(page).first()).toContainText('Team')

  for (const digit of ['9', '1']) {
    const opened = page.waitForEvent('popup')
    await page.keyboard.press(digit)
    const tab = await opened
    expect(tab.url()).toBe(`https://files.example.com/link-${digit}`)
    await tab.close()
  }

  await links(page).getByRole('button', { name: 'All 12' }).click()
  await expect(names(page)).toHaveText(TWELVE)
  await expect(digits).toHaveCount(9)

  await page.goto(inboxPage)
  await expect(inboxLinks(page)).toHaveCount(12)
  await expect(inboxLinks(page)).toContainText(TWELVE)
  // They are all among the pinned links as they are, and the Inbox has no head to pin in.
  await expect(ofInbox(page).getByRole('button', { name: /to the header/ })).toHaveCount(0)
})

test('a project’s come after the team’s; one moved on the Inbox moves here, one deleted comes back to its place', async ({
  page,
}) => {
  const { home, inboxPage, inbox, ask, hang } = await aTeam(page)
  const { id: project } = await ask('POST', '/projects', { name: 'The drowned city' })
  await hang(project, 'Repository', 1)
  for (const name of ['Cloud folder', 'Voice chat room', 'Test build']) await hang(inbox, name)
  await page.goto(home)
  await expect(names(page)).toHaveText([
    'Cloud folder',
    'Voice chat room',
    'Test build',
    'Repository',
  ])
  await expect(cells(page).filter({ hasText: 'Team' })).toHaveCount(3)

  await page.goto(inboxPage)
  await inboxLinks(page).filter({ hasText: 'Test build' }).focus()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(inboxLinks(page)).toContainText(['Cloud folder', 'Test build', 'Voice chat room'])
  await ofInbox(page).getByRole('button', { name: 'More for Test build' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(inboxLinks(page)).toHaveCount(2)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(inboxLinks(page)).toContainText(['Cloud folder', 'Test build', 'Voice chat room'])

  await page.goto(home)
  await expect(names(page)).toHaveText([
    'Cloud folder',
    'Test build',
    'Voice chat room',
    'Repository',
  ])
})

test('a link is pinned for the whole team, or on a project that is picked', async ({ page }) => {
  const { home, inboxPage, inbox, ask } = await aTeam(page)
  await ask('POST', '/projects', { name: 'The drowned city' })
  const pin = async (path: string, name: string, project?: string) => {
    await form(page)
      .getByRole('textbox', { name: 'Address' })
      .fill(`https://files.example.com/${path}`)
    await form(page).getByRole('textbox', { name: 'Name (optional)' }).fill(name)
    if (project) await pickOne(form(page), 'Projects', project)
    await form(page).getByRole('button', { name: 'Pin', exact: true }).click()
  }
  await page.goto(home)
  await links(page).getByRole('button', { name: 'Pin a link' }).click()
  await expect(form(page).locator('[data-pin-where]')).toHaveText('Pins for Whole team')
  await pin('cloud', 'Cloud folder')
  await expect(form(page)).toHaveCount(0)
  await expect(names(page)).toHaveText(['Cloud folder'])

  // The same address again is that link, and the window says so.
  await links(page).getByRole('button', { name: 'Pin a link' }).click()
  await pin('cloud', 'Again')
  await expect(form(page).getByRole('status')).toHaveText('Already in Pinned links.')
  await pin('repository', 'Repository', 'The drowned city')
  await expect(form(page)).toHaveCount(0)
  await expect(names(page)).toHaveText(['Cloud folder', 'Repository'])
  await expect(cells(page).filter({ hasText: 'Team' })).toHaveCount(1)

  // On the page of the Inbox N L is for the whole team too.
  await page.goto(inboxPage)
  await expect(inboxLinks(page)).toHaveCount(1)
  await page.keyboard.press('n')
  await page.keyboard.press('l')
  await expect(form(page).locator('[data-pin-where]')).toHaveText('Pins for Whole team')
  await pin('chat', 'Voice chat room')
  await expect(inboxLinks(page)).toContainText(['Cloud folder', 'Voice chat room'])
  const { resources } = await ask<{ resources: { pinnedRank: number | null }[] }>(
    'GET',
    `/resources?type=project&id=${inbox}`,
  )
  expect(resources.map((r) => r.pinnedRank)).toEqual([null, null])
})

const where = (page: Page) => form(page).locator('[data-pin-where]')
const pressNL = async (page: Page) => {
  await page.keyboard.press('n')
  await page.keyboard.press('l')
}

test('N L on a project’s page pins on that project, and asks with it chosen beside a note', async ({
  page,
}) => {
  const { home, ask } = await aTeam(page)
  const { id: project } = await ask('POST', '/projects', { name: 'The drowned city' })
  const { id: note } = await ask('POST', '/notes', { title: 'Story', body: 'The harbour.' })
  const pinned = async () =>
    (
      await ask<{ resources: { name: string; pinnedRank: number | null }[] }>(
        'GET',
        `/resources?type=project&id=${project}`,
      )
    ).resources.map((r) => [r.name, r.pinnedRank])
  const pin = async (name: string) => {
    await form(page)
      .getByRole('textbox', { name: 'Address' })
      .fill(`https://files.example.com/${name}`)
    await form(page).getByRole('textbox', { name: 'Name (optional)' }).fill(name)
    await form(page).getByRole('button', { name: 'Pin', exact: true }).click()
    await expect(form(page)).toHaveCount(0)
  }
  await page.goto(`${home}projects/${project}`)
  await expect(page.getByRole('heading', { name: 'The drowned city', level: 1 })).toBeVisible()
  await pressNL(page)
  await expect(where(page)).toContainText('Pins on')
  await expect(where(page)).toContainText('The drowned city')
  await expect(where(page).getByRole('button')).toHaveCount(0)
  await pin('Repository')
  expect(await pinned()).toEqual([['Repository', 1]])

  await page.goto(`${home}projects/${project}?inspect=note:${note}`)
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeVisible()
  await pressNL(page)
  await expect(
    where(page).getByRole('button', { name: 'Projects: The drowned city' }),
  ).toBeVisible()
  await pin('Build')
  expect(await pinned()).toEqual([
    ['Repository', 1],
    ['Build', 2],
  ])

  // The team is still there to pick.
  await pressNL(page)
  await pickOne(form(page), 'Projects', 'Whole team')
  await pin('Chat')
  expect(await pinned()).toHaveLength(2)
})

test('the digits follow the list as it changes on an open page', async ({ page }) => {
  const { home, inbox, ask, hang } = await aTeam(page)
  const { id: project } = await ask('POST', '/projects', { name: 'The drowned city' })
  await hang(project, 'Repository', 1)
  await hang(inbox, 'Cloud folder')
  const opens = async (digit: string, path: string) => {
    const opened = page.waitForEvent('popup')
    await page.keyboard.press(digit)
    const tab = await opened
    expect(tab.url()).toBe(`https://files.example.com/${path}`)
    await tab.close()
  }
  await page.goto(home)
  await expect(names(page)).toHaveText(['Cloud folder', 'Repository'])
  await opens('2', 'repository')

  await links(page).getByRole('button', { name: 'Pin a link' }).click()
  await form(page).getByRole('textbox', { name: 'Address' }).fill('https://files.example.com/chat')
  await form(page).getByRole('textbox', { name: 'Name (optional)' }).fill('Voice chat room')
  await form(page).getByRole('button', { name: 'Pin', exact: true }).click()
  await expect(names(page)).toHaveText(['Cloud folder', 'Voice chat room', 'Repository'])
  await opens('2', 'chat')
  await opens('3', 'repository')

  // To the Inbox and back in the same page load.
  await navLink(page, 'Projects').click()
  await page
    .getByRole('link', { name: /^Inbox/ })
    .first()
    .click()
  await ofInbox(page).getByRole('button', { name: 'More for Cloud folder' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(inboxLinks(page)).toHaveCount(1)
  await navLink(page, 'Workbench').click()
  await expect(names(page)).toHaveText(['Voice chat room', 'Repository'])
  await opens('1', 'chat')
  await opens('2', 'repository')
})

test('coming back from a link of the whole team names the team, from either page', async ({
  page,
}) => {
  const { home, inboxPage, inbox, hang } = await aTeam(page)
  await hang(inbox, 'Cloud folder')
  const note = page.locator('[data-back-from-note]')
  for (const [path, link] of [
    [home, cells(page)],
    [inboxPage, inboxLinks(page)],
  ] as const) {
    await page.goto(path)
    const opened = page.waitForEvent('popup')
    await link.first().click()
    await (await opened).close()
    await comeBack(page)
    await expect(note).toContainText('Cloud folder')
    await expect(note).toContainText('for')
    await expect(note).toContainText('Marsh Lane')
    await expect(note).not.toContainText('Inbox')
  }
})

test('on a phone all twelve are there, and none goes past the edge', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { home, inbox, hang } = await aTeam(page)
  for (const name of TWELVE) await hang(inbox, name)
  await page.goto(home)
  await expect(cells(page)).toHaveCount(9)
  await links(page).getByRole('button', { name: 'All 12' }).click()
  await expect(cells(page)).toHaveCount(12)
  const edges = await cells(page).evaluateAll((all) =>
    all.map((a) => a.scrollWidth <= a.clientWidth && a.getBoundingClientRect().right <= innerWidth),
  )
  expect(edges).toEqual(TWELVE.map(() => true))
})

test('every cell of nine and of twelve can be reached at 1024, 1440 and 2560', async ({ page }) => {
  const { home, inbox, hang } = await aTeam(page)
  for (const name of TWELVE) await hang(inbox, name)
  for (const [width, height] of [
    [1024, 768],
    [1440, 900],
    [2560, 1310],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.goto(home)
    await expect(cells(page)).toHaveCount(9)
    const last = links(page).getByRole('button', { name: 'Pin a link' })
    const [cell, block] = [(await last.boundingBox())!, (await links(page).boundingBox())!]
    expect(cell.y + cell.height, `${width}`).toBeLessThanOrEqual(block.y + block.height)
    await links(page).getByRole('button', { name: 'All 12' }).click()
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport({ ratio: 1 })
  }
})

test('a private workspace keeps its seven, and a link of its Inbox needs a digit', async ({
  page,
}) => {
  await registerFreshUser(page)
  await makeTeam(page)
  const project = await makeProject(page, 'Atlas')
  const pin = async (id: string, name: string, pinnedRank: number | null) => {
    const made = await apiPost(page, '/resources', {
      owner: { type: 'project', id },
      url: `https://files.example.com/${name.replaceAll(' ', '-')}`,
      name,
    })
    if (pinnedRank)
      await page.request.patch(`/api/v1/resources/${made.id}`, {
        headers: WEB,
        data: { pinnedRank },
      })
  }
  const { projects } = (await (
    await page.request.get('/api/v1/projects', { headers: WEB })
  ).json()) as { projects: { id: string; isInbox: boolean }[] }
  await pin(projects.find((p) => p.isInbox)!.id, 'Loose', null)
  for (let n = 1; n <= 8; n++) await pin(project, `Link ${n}`, n)
  await page.goto('/')
  await expect(names(page)).toHaveText(TWELVE.slice(0, 7))
  await expect(links(page)).toContainText('Pinned on active projects')
  await expect(links(page).getByRole('button', { name: 'All 8' })).toBeVisible()
  await links(page).getByRole('button', { name: 'Pin a link' }).click()
  await expect(form(page).locator('[data-pin-where]')).toHaveText('Pins on Choose a project')
})
