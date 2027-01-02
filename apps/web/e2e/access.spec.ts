import { expect as sooner, type Page } from '@playwright/test'
import { type Edge, startEdge } from '../../../tools/access-edge/edge.mjs'
import {
  apiPost,
  editorText,
  joinTeam,
  makeProject,
  makeTeam,
  nameAccount,
  navLink,
  PASSWORD,
  photoFile,
  registerFreshUser,
  test,
  WEB,
} from './helpers'

// The sign-in in front of the server ends while a page is open: the page and what is typed stay,
// and go on once the person has signed in there, in another tab.

const ENDED = 'Cloudflare Access ended your session. Nothing can be saved until you sign in again.'
const SIZES = [
  ['a desk', { width: 1440, height: 900 }],
  ['a phone', { width: 390, height: 844 }],
] as const

/** The page looks for the return every 5 s, which is as long as is waited for anything else. */
const expect = sooner.configure({ timeout: 15_000 })

const edges: Edge[] = []
test.afterEach(() => edges.splice(0).forEach((edge) => edge.close()))

/** A page that came through the edge, signed in there and to CTWS. */
async function behind(page: Page, baseURL: string | undefined) {
  const edge = await startEdge(baseURL!)
  edges.push(edge)
  const email = await registerFreshUser(page)
  await page.goto(edge.url)
  await page.getByRole('button', { name: 'Send me a code' }).click()
  await page.getByRole('main').waitFor()
  return { edge, email }
}

const line = (page: Page) => page.locator('[data-access-ended]:visible')
/** To be asked for before the sign-in: it is gone after some seconds. */
const saidAgain = (page: Page) => expect(page.getByText('Signed in again')).toBeVisible()
const note = (page: Page) => page.getByRole('textbox', { name: 'Note', exact: true })

/** Signs in where the line says, in the tab that it opens, and comes back. */
async function signInAgain(page: Page) {
  const opens = page.waitForEvent('popup')
  await line(page)
    .getByRole('link', { name: /^Sign in/ })
    .click()
  const tab = await opens
  await tab.getByRole('button', { name: 'Send me a code' }).click()
  await tab.waitForURL((url) => url.hostname === 'localhost')
  await tab.close()
}

async function openNote(page: Page, edge: Edge) {
  const { id } = await apiPost(page, '/notes', { title: 'The keeper', body: 'The sea' })
  await page.goto(`${edge.url}/notes/${id}`)
  await expect(note(page)).toContainText('The sea')
  return {
    saved: async () =>
      ((await (await page.request.get(`/api/v1/notes/${id}`)).json()) as { body: string }).body,
    writes: () => edge.passed.filter((r) => r.method === 'PATCH' && r.path.endsWith(id!)).length,
  }
}

for (const answers of [401, 302] as const)
  for (const [where, viewport] of SIZES)
    test(`what is written as it ends is saved once after the sign-in, on ${where} (${answers})`, async ({
      page,
      baseURL,
    }) => {
      await page.setViewportSize(viewport)
      const { edge } = await behind(page, baseURL)
      edge.answers = answers
      const { saved, writes } = await openNote(page, edge)
      await expect(line(page)).toHaveCount(0)
      edge.end()
      await note(page).click()
      await page.keyboard.press('ControlOrMeta+End')
      await page.keyboard.type(' took the city')
      await expect(line(page)).toBeInViewport({ ratio: 1 })
      await expect(line(page)).toContainText(ENDED)
      await expect(page.getByText('Not saved', { exact: true })).toBeVisible()
      await page.keyboard.type(' in one night')
      // Nothing else is said of it, and the page is not left.
      await expect(page.getByText(/Couldn’t save|Offline|Your session ended/)).toHaveCount(0)
      expect(await editorText(note(page))).toBe('The sea took the city in one night')
      expect([await saved(), writes()]).toEqual(['The sea', 0])

      await Promise.all([saidAgain(page), signInAgain(page)])
      await expect(line(page)).toHaveCount(0)
      await expect.poll(saved).toBe('The sea took the city in one night')
      await expect(page.getByText('Saved', { exact: true })).toBeVisible()
      expect(writes()).toBe(1)
      expect(await editorText(note(page))).toBe('The sea took the city in one night')
      await expect(page.getByText('Signed in again')).toHaveCount(0)
    })

for (const [where, viewport] of SIZES)
  test(`a page not opened before says so, and opens after the sign-in, on ${where}`, async ({
    page,
    baseURL,
    refused,
  }) => {
    await page.setViewportSize(viewport)
    const { edge } = await behind(page, baseURL)
    edge.end()
    const phone = viewport.width < 1024
    if (phone) await navLink(page, 'More').click()
    await page.getByRole('link', { name: 'People', exact: true }).first().click()
    const said = page.getByRole('main').getByRole('alert')
    await expect(said).toContainText('This page has not been loaded yet')
    await expect(said).toContainText('It opens by itself after you sign in.')
    await expect(said.getByRole('button')).toHaveText(['Go back'])
    await expect(line(page)).toContainText(ENDED)
    // A part is asked for without the mark, and sent on to a host that the page may not read.
    expect(refused.splice(0).every((r) => r.startsWith('script-src-elem'))).toBe(true)
    await signInAgain(page)
    await expect(page.getByRole('heading', { name: 'People', level: 1 })).toBeVisible()
    await expect(page).toHaveURL(/\/people$/)
  })

test('words that wait are saved before a page that did not open is loaded anew', async ({
  page,
  baseURL,
  refused,
}) => {
  const { edge } = await behind(page, baseURL)
  const { saved, writes } = await openNote(page, edge)
  const asked: string[] = []
  page.on('dialog', (dialog) => {
    asked.push(dialog.type())
    void dialog.accept()
  })
  edge.end()
  await note(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' took it')
  await expect(line(page)).toBeVisible()
  await navLink(page, 'People').click()
  await expect(page.getByText('This page has not been loaded yet')).toBeVisible()
  refused.length = 0
  await signInAgain(page)
  await expect(page.getByRole('heading', { name: 'People', level: 1 })).toBeVisible()
  expect([await saved(), writes(), asked]).toEqual(['The sea took it', 1, []])
})

test('a page opened from the browser’s own store says what is over, and goes on', async ({
  page,
  baseURL,
}) => {
  const { edge } = await behind(page, baseURL)
  edge.end()
  edge.letsPagesPass = true
  await page.goto(`${edge.url}/people`)
  await expect(line(page)).toContainText(ENDED)
  await expect(page.getByText('This page has not been loaded yet')).toBeVisible()
  await expect(page.getByText('Can’t reach the server')).toHaveCount(0)
  await expect(page).toHaveURL(/\/people$/)
  edge.letsPagesPass = false
  await signInAgain(page)
  await expect(page.getByRole('heading', { name: 'People', level: 1 })).toBeVisible()
})

test('signed out of CTWS too: its own sign-in comes after the other, and the words are kept', async ({
  page,
  baseURL,
}) => {
  const { edge, email } = await behind(page, baseURL)
  const { writes } = await openNote(page, edge)
  const path = new URL(page.url()).pathname
  edge.end()
  const out = await page.request.post('/api/v1/auth/logout', { headers: WEB })
  expect(out.ok()).toBe(true)
  await note(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' took it')
  await expect(line(page)).toBeVisible()
  await expect(page).toHaveURL(edge.url + path)
  await signInAgain(page)
  await expect(page).toHaveURL(`${edge.url}/login`)
  await expect(page.getByText('Your session ended. Sign in to continue.')).toBeVisible()
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(edge.url + path)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  expect(await editorText(note(page))).toBe('The sea took it')
  expect(writes()).toBeGreaterThan(0)
})

test('offline is said as offline, and the sign-in once there is a connection', async ({
  page,
  baseURL,
}) => {
  const { edge } = await behind(page, baseURL)
  const pill = page.getByRole('status').filter({ hasText: /^Offline$/ })
  await page.context().setOffline(true)
  edge.end()
  await expect(pill).toBeVisible()
  await expect(line(page)).toHaveCount(0)
  await page.context().setOffline(false)
  await expect(line(page)).toContainText(ENDED)
  await expect(page.getByText('Lists are up to date')).toHaveCount(0)
  await page.context().setOffline(true)
  await expect(pill).toBeVisible()
  await expect(line(page)).toHaveCount(0)
  await page.context().setOffline(false)
  await Promise.all([saidAgain(page), signInAgain(page)])
})

test('two tabs: a sign-in in one lets the other go on', async ({ page, baseURL }) => {
  const { edge } = await behind(page, baseURL)
  await page.goto(`${edge.url}/projects/new`)
  const other = await page.context().newPage()
  await other.goto(`${edge.url}/people`)
  await expect(other.getByRole('heading', { name: 'People', level: 1 })).toBeVisible()
  edge.end()
  for (const tab of [page, other]) {
    await tab.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true })),
    )
    await expect(line(tab)).toContainText(ENDED)
  }
  await signInAgain(other)
  await expect(line(other)).toHaveCount(0)
  await expect(line(page)).toHaveCount(0)
})

test('a form keeps its words, and saves them once it may', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { edge } = await behind(page, baseURL)
  await page.goto(`${edge.url}/projects/new`)
  const name = page.getByRole('textbox', { name: 'Name', exact: true })
  await name.fill('The drowned city')
  edge.end()
  const send = page.locator('[data-phone-form-bar]').getByRole('button', { name: /^(Create|Save)/ })
  await send.click()
  // The form's bar lies over the line of the page: the form has its own.
  const box = page.getByRole('main').locator('[data-access-ended]')
  await expect(box).toBeInViewport({ ratio: 1 })
  await expect(line(page)).toHaveCount(1)
  await expect(name).toHaveValue('The drowned city')
  await expect(page.getByText(/Couldn’t save|Your session ended/)).toHaveCount(0)
  const opens = page.waitForEvent('popup')
  await box.getByRole('link', { name: /^Sign in/ }).click()
  const tab = await opens
  await tab.getByRole('button', { name: 'Send me a code' }).click()
  await tab.waitForURL((url) => url.hostname === 'localhost')
  await tab.close()
  await expect(box).toHaveCount(0)
  await send.click()
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}/)
  await expect(page.getByRole('main').getByText('The drowned city').first()).toBeVisible()
})

test('a file that is turned away half-way is not said to be the server’s fault', async ({
  page,
  baseURL,
}) => {
  const { edge } = await behind(page, baseURL)
  await page.goto(`${edge.url}/settings/profile`)
  const file = await photoFile(page)
  edge.cutsUploads = true
  await page.locator('input[type=file]').setInputFiles(file)
  const crop = page.getByRole('dialog', { name: 'Crop your photo' })
  edge.end()
  await crop.getByRole('button', { name: 'Set photo' }).click()
  await expect(line(page)).toContainText(ENDED)
  await signInAgain(page)
  await expect(line(page)).toHaveCount(0)
  await page.locator('input[type=file]').setInputFiles(file)
  await crop.getByRole('button', { name: 'Set photo' }).click()
  await expect(page.getByRole('region', { name: 'Photo' }).locator('img')).toBeVisible()
})

test('the reads for what others change stop while it is over, and start again', async ({
  page,
  baseURL,
  newContext,
}) => {
  const TURN = 20_000
  const edge = await startEdge(baseURL!)
  edges.push(edge)
  await registerFreshUser(page, '/')
  const team = await makeTeam(page)
  const his = await (await newContext({ baseURL: baseURL! })).newPage()
  await registerFreshUser(his, '/')
  await nameAccount(his, 'Owen Park')
  await joinTeam(his, team, '2026-12-04T10:00:00Z')
  await page.clock.install()
  await page.goto(`${edge.url}/projects`)
  await page.getByRole('button', { name: 'Send me a code' }).click()
  await page.getByRole('heading', { name: 'Projects', level: 1 }).waitFor()
  const reads = (all: Edge['passed']) => all.filter((r) => r.path.startsWith('/api/')).length
  const turns = async (n: number) => {
    for (let i = 0; i < n * 20; i++) await page.clock.runFor(TURN / 20)
  }
  await turns(2)
  edge.end()
  await expect(async () => {
    await turns(1)
    await expect(line(page)).toBeVisible({ timeout: 500 })
  }).toPass()
  const stopped = reads(edge.stopped)
  await turns(3)
  expect(reads(edge.stopped)).toBe(stopped)
  await signInAgain(page)
  await page.clock.runFor(6_000)
  await expect(line(page)).toHaveCount(0)
  await makeProject(page, 'The lighthouse')
  await expect(async () => {
    await turns(1)
    await expect(page.getByText('The lighthouse').first()).toBeVisible({ timeout: 500 })
  }).toPass()
})

test('an invitation opens after the sign-in in front, with its token', async ({
  page,
  baseURL,
  newContext,
}) => {
  const robin = await (await newContext({ baseURL: baseURL! })).newPage()
  await registerFreshUser(robin, '/')
  await nameAccount(robin, 'Robin Hale')
  const id = await makeTeam(robin)
  const made = await robin.request.post('/api/v1/teams/this/invitations', {
    headers: { ...WEB, 'x-ctws-workspace': id },
  })
  const { token } = (await made.json()) as { token: string }
  const edge = await startEdge(baseURL!)
  edges.push(edge)
  await page.goto(`${edge.url}/join/${token}`)
  await page.getByRole('button', { name: 'Send me a code' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Robin Hale invites you to')
  // It ends with the invitation open: that says nothing of the invitation.
  edge.end()
  await page.getByLabel('Name', { exact: true }).fill('Owen Park')
  await page.getByLabel('Email', { exact: true }).fill(`owen-${Date.now()}@example.com`)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: /^(Create account|Join)/ }).click()
  await expect(line(page)).toContainText(ENDED)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Owen Park')
  await signInAgain(page)
  await expect(line(page)).toHaveCount(0)
  await page.getByRole('button', { name: /^(Create account|Join)/ }).click()
  await expect(page).toHaveURL((url) => url.pathname === `/t/${id}/`)
})

test('a sign-in in front that is not Cloudflare’s is not said to be', async ({ page, baseURL }) => {
  const { edge } = await behind(page, baseURL)
  edge.isCloudflare = false
  for (const name of ['Projects', 'People']) {
    await page.goto(`${edge.url}/${name.toLowerCase()}`)
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
  }
  edge.end()
  await navLink(page, 'Projects').click()
  await expect(line(page)).toContainText('The sign-in page in front of CTWS ended your session.')
  // What could not be read waits for it, and does not blame the server.
  await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible()
  await expect(page.getByText(/Couldn’t load/)).toHaveCount(0)
  await signInAgain(page)
  await expect(line(page)).toHaveCount(0)
  await expect(page.getByRole('main').getByText('No projects yet')).toBeVisible()
})
