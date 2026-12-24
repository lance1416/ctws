import { expect, test, type Page } from '@playwright/test'
import {
  allSeen,
  apiPost,
  comeBackAndRead,
  freshEmail,
  gate,
  makeProject,
  makeTask,
  openCapture,
  OTHER_ACCOUNT,
  PASSWORD,
  registerFreshUser,
  signInElsewhere,
  WEB,
} from './helpers'

/**
 * Another tab signs out and in as someone else, and this one has not read it: what is written here
 * is still the first account's, so it is refused, said, kept, and never the second's.
 */
const REFUSED = OTHER_ACCOUNT
const WORDS = 'Only mine'
const foot = (page: Page) => page.locator('[data-toast]')

const has = async (page: Page, path: string) => {
  const res = await page.request.get(`/api/v1${path}`, { headers: WEB })
  expect(res.ok(), path).toBe(true)
  return (await res.text()).includes(WORDS)
}

/** The page reads who is signed in: it is the other's, with nothing of what was written. */
async function becomesTheirs(page: Page) {
  await comeBackAndRead(page, /\/auth\/me$/)
  await expect(page.getByText(REFUSED)).toHaveCount(0)
  const left = () =>
    page.evaluate((words) => {
      const boxes = [...document.querySelectorAll<HTMLInputElement>('input, textarea')]
      const kept = JSON.stringify({ ...sessionStorage })
      return (document.body.innerText + boxes.map((b) => b.value).join() + kept).includes(words)
    }, WORDS)
  await expect.poll(left).toBe(false)
}

test('a form: it says so and keeps what was typed', async ({ page }) => {
  await page.clock.install()
  await registerFreshUser(page, '/people/new')
  const name = page.getByRole('main').getByRole('textbox').first()
  await name.fill(WORDS)
  const answers = await signInElsewhere(page)
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(REFUSED)
  await expect(name).toHaveValue(WORDS)
  await page.clock.fastForward('01:00')
  expect(await answers()).toEqual([409])
  expect(await has(page, '/people')).toBe(false)
  await becomesTheirs(page)
})

test('Capture, open or closed: it says so and keeps the line', async ({ page }) => {
  await registerFreshUser(page, '/people')
  const box = await openCapture(page)
  await box.fill(WORDS)
  const answers = await signInElsewhere(page)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert').filter({ hasText: REFUSED })).toBeVisible()
  await expect(box).toHaveValue(WORDS)
  // Closed before the answer is in: the foot of the window says it.
  const closed = gate()
  await page.route('**/api/v1/tasks', async (r) => {
    await closed.wait
    await r.continue()
  })
  await box.press('Enter')
  await page.keyboard.press('Escape')
  await expect(box).toHaveCount(0)
  await expect(foot(page)).toHaveCount(0)
  closed.open()
  await expect(foot(page)).toContainText(REFUSED)
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(box).toHaveValue(WORDS)
  expect(await answers()).toEqual([409, 409])
  await becomesTheirs(page)
})

test('Capture, closed as the refusal comes and before it is drawn: the foot says it', async ({
  page,
}) => {
  await page.clock.install()
  await registerFreshUser(page, '/people')
  const box = await openCapture(page)
  await box.fill(WORDS)
  await signInElsewhere(page)
  // What the answer changes is drawn from a timer: held, the box closes between the two.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
  const refused = page.waitForResponse((r) => r.status() === 409)
  await page.keyboard.press('Enter')
  await (await refused).finished()
  await allSeen(page)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(box).toHaveCount(0)
  await page.clock.resume()
  await expect(foot(page)).toContainText(REFUSED)
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(box).toHaveValue(WORDS)
})

test('a row’s Done and its Undo: the row is back, with nothing to try again', async ({ page }) => {
  await page.clock.install()
  await registerFreshUser(page, '/')
  const project = await makeProject(page, 'Atlas')
  for (const title of [WORDS, 'Second'])
    await makeTask(page, project, title, { status: 'in_progress' })
  await page.goto('/today')
  const done = (title: string) => page.getByRole('button', { name: `Mark “${title}” done` })
  await done('Second').click()
  await expect(foot(page)).toContainText('Done')
  const answers = await signInElsewhere(page)
  await foot(page).getByRole('button', { name: 'Undo' }).click()
  await expect(foot(page)).toHaveText(REFUSED)
  const gone = gate()
  await page.route('**/api/v1/tasks/*', async (r) => {
    await gone.wait
    await r.continue()
  })
  await done(WORDS).click()
  await expect(done(WORDS)).toHaveCount(0)
  gone.open()
  await expect(done(WORDS)).toBeVisible()
  await expect(foot(page)).toHaveText(REFUSED)
  await page.clock.fastForward('01:00')
  expect(await answers()).toEqual([409, 409])
  await becomesTheirs(page)
})

test('a new order: it goes back, and says so', async ({ page }) => {
  await registerFreshUser(page, '/')
  const { id } = await apiPost(page, '/organisations', { name: 'Stripe' })
  for (const name of [WORDS, 'Second'])
    await apiPost(page, '/resources', {
      owner: { type: 'organisation', id },
      url: `https://stripe.com/${name.length}`,
      name,
    })
  await page.goto(`/organisations/${id}`)
  const links = page.locator('[data-resource-link]')
  await expect(links).toHaveCount(2)
  const answers = await signInElsewhere(page)
  const moved = gate()
  await page.route('**/api/v1/resources/**', async (r) => {
    await moved.wait
    await r.continue()
  })
  await links.first().focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(links.first()).toContainText('Second')
  moved.open()
  await expect(foot(page)).toHaveText(REFUSED)
  await expect(links.first()).toContainText(WORDS)
  expect(await answers()).toEqual([409])
  await becomesTheirs(page)
})

test('a photo: it says so by the photo, and the other account has none', async ({ page }) => {
  await registerFreshUser(page, '/settings/profile')
  const answers = await signInElsewhere(page)
  const png = await page.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 300, height: 300 })
    c.getContext('2d')!.fillRect(0, 0, 300, 300)
    return c.toDataURL('image/png').split(',')[1]!
  })
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await page.getByRole('button', { name: 'Set photo' }).click()
  await expect(page.getByText(REFUSED)).toBeVisible()
  expect(await answers()).toEqual([409])
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  expect((me as { avatarId: string | null }).avatarId).toBeNull()
})

const pressed = (label: string, name: string) => async (page: Page) =>
  page.getByRole('radiogroup', { name: label, exact: true }).getByRole('radio', { name }).click()
const picked = (label: string, name: string) => async (page: Page) =>
  expect(
    page.getByRole('radiogroup', { name: label, exact: true }).getByRole('radio', { name }),
  ).toBeChecked()
const scheme = (page: Page) => page.locator('html').getAttribute('data-theme')

/** Each choice kept with the account: where it is, what chooses it, and that it is as it was. */
const NO_THEME = {
  at: '/settings/preferences',
  press: pressed('Theme', 'Dark'),
  asBefore: async (page: Page) => {
    await picked('Theme', 'System')(page)
    // In the browser too: an account with no theme takes the one it finds there.
    expect(await scheme(page)).toBeNull()
    expect(await page.evaluate(() => localStorage.getItem('ctws:theme'))).toBeNull()
  },
}
const CHOICES: Record<
  string,
  {
    at: string
    press: (page: Page) => Promise<unknown>
    asBefore: (page: Page) => Promise<void>
    theirs?: { theme: 'light' }
    /** Said in its own row, which starts again as theirs; the rest is said by the frame. */
    inRow?: true
  }
> = {
  'the theme, theirs not chosen': NO_THEME,
  'the theme, theirs chosen': { ...NO_THEME, theirs: { theme: 'light' } },
  'the theme, from the top bar': {
    at: '/today',
    press: (page) => page.getByRole('button', { name: /^Switch to / }).click(),
    asBefore: async (page) => expect.poll(() => scheme(page)).toBeNull(),
  },
  'single keys': {
    at: '/settings/shortcuts',
    press: pressed('Single-key shortcuts', 'Off'),
    asBefore: picked('Single-key shortcuts', 'On'),
  },
  'Vim keys': {
    at: '/settings/preferences',
    press: pressed('Vim keys', 'On'),
    asBefore: picked('Vim keys', 'Off'),
  },
  'the line length': {
    at: '/settings/preferences',
    press: pressed('Line length', 'Readable'),
    asBefore: picked('Line length', 'Full'),
  },
  'the wrap-up': {
    at: '/settings/preferences',
    press: pressed('Remind me', 'Off'),
    asBefore: picked('Remind me', 'On'),
  },
  'the time zone': {
    at: '/settings/preferences',
    press: async (page) => {
      await page.locator('#time-zone').click()
      await page.keyboard.type('Tokyo')
      await page.getByRole('option', { name: /Tokyo/ }).click()
    },
    asBefore: async (page) => expect(page.locator('#time-zone')).not.toContainText('Tokyo'),
    inRow: true,
  },
}

for (const [name, { at, press, asBefore, theirs, inRow }] of Object.entries(CHOICES))
  test(`${name}: it says so, is as it was, and the page stays the first account’s`, async ({
    page,
  }) => {
    await registerFreshUser(page, '/')
    await page.goto(at)
    const answers = await signInElsewhere(page, theirs)
    let reads = 0
    await page.route('**/api/v1/auth/me', (r) => {
      if (r.request().method() === 'GET') reads++
      return r.fallback()
    })
    await press(page)
    await expect(page.getByText(REFUSED)).toBeVisible()
    await asBefore(page)
    expect(await answers()).toEqual([409])
    // Who is signed in is not asked: the page would be theirs, and the words gone with it.
    expect(reads).toBe(0)
    await expect(page.getByText(REFUSED)).toBeVisible()
    // Theirs is as it was made.
    const me = await (await page.request.get('/api/v1/auth/me')).json()
    const chosen = {
      timezone: 'UTC',
      theme: null,
      singleKeyShortcuts: true,
      vimKeys: false,
      readableLines: false,
      wrapUpAt: '18:00',
      ...theirs,
    }
    expect(me).toMatchObject(chosen)
    // Read as theirs, the page puts nothing of the press in it; and still says what became of it,
    // also after a theme nobody pressed is saved.
    await comeBackAndRead(page, /\/auth\/me$/)
    const now = async () => (await page.request.get('/api/v1/auth/me')).json()
    await expect.poll(now).toMatchObject({ ...chosen, theme: theirs?.theme ?? 'system' })
    await allSeen(page)
    await expect(page.getByText(REFUSED)).toHaveCount(inRow ? 0 : 1)
  })

test('a theme refused before the account had one goes back to what the browser showed', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/me', (r) =>
    r.request().method() === 'PATCH' ? r.abort() : r.fallback(),
  )
  await registerFreshUser(page, '/settings/preferences')
  await signInElsewhere(page)
  await page.unroute('**/api/v1/auth/me')
  await NO_THEME.press(page)
  await expect(page.getByText(REFUSED)).toBeVisible()
  await NO_THEME.asBefore(page)
})

test('a note already made: it says so, keeps the words, and is not written', async ({ page }) => {
  await page.clock.install()
  await registerFreshUser(page, '/')
  const { id } = await apiPost(page, '/notes', { title: 'Plan', body: 'First' })
  await page.goto(`/notes/${id}`)
  const text = page.locator('[data-markdown-editor] .cm-content')
  await expect(text).toHaveText('First')
  await text.click()
  const answers = await signInElsewhere(page)
  await page.keyboard.type(` ${WORDS}`)
  await expect(page.getByRole('main').getByText(REFUSED)).toBeVisible()
  await expect(text).toContainText(WORDS)
  await page.clock.fastForward('01:00')
  expect(await answers()).toEqual([409])
  await becomesTheirs(page)
})

test('signing out and in as another on one page: the second’s writes are theirs', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.getByTestId('current-user').click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await page.getByLabel('Email').fill(freshEmail())
  await page.getByLabel('Password').fill(PASSWORD)
  const made = page.waitForRequest(/auth\/register/)
  await page.getByRole('button', { name: 'Create an account' }).click()
  expect((await made).headers()['x-ctws-account']).toBeUndefined()
  await page.getByTestId('current-user').waitFor()
  const box = await openCapture(page)
  await box.fill(WORDS)
  const sent = page.waitForResponse((r) => r.request().method() === 'POST')
  await page.keyboard.press('Enter')
  expect((await sent).status()).toBe(201)
})
