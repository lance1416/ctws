import { expect, test, type Page } from '@playwright/test'
import {
  apiPost,
  comeBackAndRead,
  freshEmail,
  makeProject,
  makeTask,
  openCapture,
  PASSWORD,
  registerFreshUser,
  WEB,
} from './helpers'

/**
 * Another tab signs out and in as someone else, and this one has not read it: what is written here
 * is still the first account's, so it is refused, said, kept, and never the second's.
 */
const REFUSED = 'Not saved: another account is signed in now.'
const WORDS = 'Only mine'
const foot = (page: Page) => page.locator('[data-toast]')

/** Signs the browser in as someone else, and counts the writes this page sends from then on. */
async function signInElsewhere(page: Page) {
  await page.waitForLoadState('networkidle')
  const out = await page.request.post('/api/v1/auth/logout', { headers: WEB })
  expect(out.ok()).toBe(true)
  const other = await page.request.post('/api/v1/auth/register', {
    headers: WEB,
    data: { email: freshEmail(), password: PASSWORD, timezone: 'UTC' },
  })
  expect(other.status()).toBe(201)
  const answers: number[] = []
  page.on('response', (r) => {
    if (r.request().method() !== 'GET') answers.push(r.status())
  })
  return answers
}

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
  await registerFreshUser(page, '/people/new')
  const name = page.getByRole('main').getByRole('textbox').first()
  await name.fill(WORDS)
  const answers = await signInElsewhere(page)
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(REFUSED)
  await expect(name).toHaveValue(WORDS)
  await page.waitForTimeout(1500)
  expect(answers).toEqual([409])
  expect(await has(page, '/people')).toBe(false)
  await becomesTheirs(page)
})

test('Capture, open or closed: it says so and keeps the line', async ({ page }) => {
  await registerFreshUser(page)
  const box = await openCapture(page)
  await box.fill(WORDS)
  const answers = await signInElsewhere(page)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert').filter({ hasText: REFUSED })).toBeVisible()
  await expect(box).toHaveValue(WORDS)
  await box.press('Enter')
  await page.keyboard.press('Escape')
  await expect(foot(page)).toContainText(REFUSED)
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(box).toHaveValue(WORDS)
  expect(answers).toEqual([409, 409])
  await becomesTheirs(page)
})

test('a row’s Done and its Undo: the row is back, with nothing to try again', async ({ page }) => {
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
  await done(WORDS).click()
  await expect(done(WORDS)).toBeVisible()
  await expect(foot(page)).toHaveText(REFUSED)
  await page.waitForTimeout(1500)
  expect(answers).toEqual([409, 409])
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
  await links.first().focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(foot(page)).toHaveText(REFUSED)
  await expect(links.first()).toContainText(WORDS)
  expect(answers).toEqual([409])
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
  expect(answers).toEqual([409])
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  expect((me as { avatarId: string | null }).avatarId).toBeNull()
})

test('a choice kept with the account says so, and the other’s stays', async ({ page }) => {
  await registerFreshUser(page, '/settings/preferences')
  const answers = await signInElsewhere(page)
  await page.getByRole('radio', { name: 'Dark' }).click()
  await expect(page.getByText(REFUSED)).toBeVisible()
  expect(answers).toEqual([409])
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  expect((me as { theme: string | null }).theme).toBeNull()
})

test('a note already made: it says so, keeps the words, and is not written', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/notes/new')
  const text = page.locator('[data-markdown-editor] .cm-content')
  await text.click()
  await page.keyboard.type('First')
  await expect(page).toHaveURL(/notes\/[0-9a-f-]{36}/)
  const answers = await signInElsewhere(page)
  await page.keyboard.type(` ${WORDS}`)
  await expect(page.getByRole('main').getByText(REFUSED)).toBeVisible()
  await expect(text).toContainText(WORDS)
  await page.waitForTimeout(1500)
  expect(answers).toEqual([409])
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
