import { expect, test, type Page, type Route } from '@playwright/test'
import { apiPost, captureBox, openCapture, PASSWORD, registerFreshUser, WEB } from './helpers'

/**
 * What is typed in a form outlives what goes wrong with it: a save that fails, a page left before
 * the answer, a reload, a session that ends. Nothing is made twice, and an edit writes over
 * nothing it did not mean to.
 */
type Form = {
  what: string
  /** The kind's part of the API's paths. */
  path: string
  /** Its new page, and the box that names the thing there. */
  at: string
  box: string
  create: RegExp
  lost: string
}
const FORMS: Form[] = [
  {
    what: 'project',
    path: 'projects',
    at: '/projects/new',
    box: 'Name',
    create: /^Create project/,
    lost: 'Couldn’t save the new project',
  },
  {
    what: 'organisation',
    path: 'organisations',
    at: '/organisations/new',
    box: 'Name',
    create: /^Create organisation/,
    lost: 'Couldn’t save the new organisation',
  },
  {
    what: 'person',
    path: 'people',
    at: '/people/new',
    box: 'Given name',
    create: /^Create person/,
    lost: 'Couldn’t save the new person',
  },
]

const box = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true })
const foot = (page: Page) => page.locator('[data-toast]')
const named = async (page: Page, { path }: Form, name: string) => {
  const res = await page.request.get(`/api/v1/${path}`, { headers: WEB })
  const all = ((await res.json()) as Record<string, { name?: string; title?: string }[]>)[path]!
  return all.filter((x) => (x.name ?? x.title) === name).length
}
/** Holds the next write of `method` to `path` until told how it ends. */
async function hold(page: Page, path: string, method: 'POST' | 'PATCH') {
  let end: ((how: (route: Route) => Promise<void>) => void) | null = null
  const told = new Promise<(route: Route) => Promise<void>>((r) => (end = r))
  let reached: () => void
  const asked = new Promise<void>((r) => (reached = r))
  let held = false
  await page.route(new RegExp(`/api/v1/${path}(/[^/]+)?$`), async (route) => {
    if (held || route.request().method() !== method) return route.fallback()
    held = true
    reached()
    await (
      await told
    )(route)
  })
  return {
    asked,
    fail: () => end!((route) => route.fulfill({ status: 500, body: '' })),
    answer: () => end!((route) => route.continue()),
    /** The server does it, and its answer never arrives. */
    lose: () =>
      end!(async (route) => {
        await route.fetch()
        await route.abort()
      }),
  }
}

/**
 * The session ends as the next POST to `path` is sent, not before: a read of the page's own,
 * answered first, would bring the sign-in page with nothing sent.
 */
async function endSessionAt(page: Page, path: string) {
  let ended = false
  await page.route(`**/api/v1/${path}`, async (route) => {
    if (ended || route.request().method() !== 'POST') return route.fallback()
    ended = true
    await page.context().clearCookies()
    const { cookie: _, ...headers } = await route.request().allHeaders()
    await route.fulfill({ response: await route.fetch({ headers }) })
  })
}

for (const form of FORMS) {
  test(`a new ${form.what} whose answer was lost is made once`, async ({ page }) => {
    await registerFreshUser(page)
    await page.goto(form.at)
    await box(page, form.box).fill('Harbour')
    const write = await hold(page, form.path, 'POST')
    write.lose()
    await page.getByRole('button', { name: form.create }).click()
    await expect(page.getByRole('main').getByRole('alert')).toBeVisible()
    await page.reload()
    await expect(box(page, form.box)).toHaveValue('Harbour')
    await box(page, form.box).fill('Harbour North')
    await page.getByRole('button', { name: form.create }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Harbour North')
    expect(await named(page, form, 'Harbour')).toBe(0)
    expect(await named(page, form, 'Harbour North')).toBe(1)
    // Saved, nothing is left of it.
    await page.goto(form.at)
    await expect(box(page, form.box)).toHaveValue('')
  })

  test(`a new ${form.what} that failed once its page was left says so and gives the words back`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    await page.goto(form.at)
    await box(page, form.box).fill('Harbour')
    const write = await hold(page, form.path, 'POST')
    await page.getByRole('button', { name: form.create }).click()
    await write.asked
    await page.getByRole('link', { name: 'Today' }).first().click()
    await expect(page).toHaveURL(/\/today$/)
    write.fail()
    await expect(foot(page)).toContainText(form.lost)
    await foot(page).getByRole('button', { name: 'Open' }).click()
    await expect(box(page, form.box)).toHaveValue('Harbour')
    await expect(foot(page)).toHaveCount(0)
    await page.getByRole('button', { name: form.create }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Harbour')
    expect(await named(page, form, 'Harbour')).toBe(1)
  })

  test(`a new ${form.what} saved once its page was left moves nobody`, async ({ page }) => {
    await registerFreshUser(page)
    await page.goto(form.at)
    await box(page, form.box).fill('Harbour')
    const write = await hold(page, form.path, 'POST')
    await page.getByRole('button', { name: form.create }).click()
    await write.asked
    await page.getByRole('link', { name: 'Today' }).first().click()
    await expect(page).toHaveURL(/\/today$/)
    const made = page.waitForResponse((r) => r.request().method() === 'POST')
    write.answer()
    await made
    await expect.poll(() => named(page, form, 'Harbour')).toBe(1)
    await expect(page).toHaveURL(/\/today$/)
    await expect(foot(page)).toHaveCount(0)
    await page.goto(form.at)
    await expect(box(page, form.box)).toHaveValue('')
  })

  test(`a new ${form.what} sent after the session ended is there after signing in`, async ({
    page,
  }) => {
    const email = await registerFreshUser(page)
    await page.goto(form.at)
    await box(page, form.box).fill('Harbour')
    await endSessionAt(page, form.path)
    await page.getByRole('button', { name: form.create }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('status')).toHaveText('Your session ended. Sign in to continue.')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page).toHaveURL(new RegExp(`${form.at}$`))
    await expect(box(page, form.box)).toHaveValue('Harbour')
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
    await page.getByRole('button', { name: form.create }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Harbour')
  })

  test(`leaving a new ${form.what} written on asks, and Discard lets it go`, async ({ page }) => {
    await registerFreshUser(page)
    await page.goto(form.at)
    await box(page, form.box).fill('Harbour')
    await page.getByRole('link', { name: 'Today' }).first().click()
    await expect(page.getByRole('alert')).toContainText('You have unsaved changes')
    await page.getByRole('button', { name: 'Discard changes' }).click()
    await expect(page).toHaveURL(/\/today$/)
    await page.goto(form.at)
    await expect(box(page, form.box)).toHaveValue('')
  })
}

const change = (page: Page, path: string, data: object) =>
  page.request.patch(`/api/v1${path}`, { headers: WEB, data })

test('an edit leaves alone what was changed elsewhere, and asks about what both changed', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/projects', { name: 'Harbour', color: 'blue' })
  await page.goto(`/projects/${id}/edit`)
  await box(page, 'Name').fill('Harbour North')
  await change(page, `/projects/${id}`, { color: 'red', name: 'Harbour South' })
  const save = page.getByRole('button', { name: /^Save/ })
  await save.click()
  const both = page.locator('[data-changed-elsewhere]')
  await expect(both).toContainText('This was also changed somewhere else.')
  await expect(both).toContainText('Harbour South')
  await expect(both).not.toContainText('Colour')
  await expect(page).toHaveURL(/\/edit$/)
  await save.click()
  await expect(page).toHaveURL(new RegExp(`/projects/${id}$`))
  const saved = await (await page.request.get(`/api/v1/projects/${id}`, { headers: WEB })).json()
  expect(saved).toMatchObject({ name: 'Harbour North', color: 'red' })
})

test('Use this takes the other value, and saves nothing by itself', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/projects', { name: 'Harbour', color: 'blue' })
  await page.goto(`/projects/${id}/edit`)
  await box(page, 'Name').fill('Harbour North')
  await box(page, 'Initials').fill('HN')
  await change(page, `/projects/${id}`, { name: 'Harbour South', initials: 'HS' })
  const save = page.getByRole('button', { name: /^Save/ })
  await save.click()
  const both = page.locator('[data-changed-elsewhere]')
  await expect(both).toContainText('These were also changed somewhere else.')
  await both.getByRole('button', { name: 'Use this for Name' }).click()
  await expect(both).toContainText('This was also changed somewhere else.')
  await both.getByRole('button', { name: 'Use this for Initials' }).click()
  await expect(both).toHaveCount(0)
  await expect(box(page, 'Name')).toHaveValue('Harbour South')
  await expect(box(page, 'Initials')).toBeFocused()
  await save.click()
  await expect(page).toHaveURL(new RegExp(`/projects/${id}$`))
  const saved = await (await page.request.get(`/api/v1/projects/${id}`, { headers: WEB })).json()
  expect(saved).toMatchObject({ name: 'Harbour South', initials: 'HS' })
})

test('a person’s form keeps its rows over a reload, and shows what else was changed', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/people', { givenName: 'Ying', city: 'Paris' })
  await page.goto(`/people/${id}/edit?circle=none`)
  await page.getByRole('button', { name: 'Another way' }).click()
  await box(page, 'Email').fill('ying@example.com')
  await page.getByRole('button', { name: 'Another role' }).click()
  await page.getByRole('combobox', { name: 'Organisation of role 1' }).fill('Harbour Ltd')
  await box(page, 'Notes').fill('Met in spring')
  await page.reload()
  await expect(box(page, 'Email')).toHaveValue('ying@example.com')
  await expect(page.getByRole('combobox', { name: 'Organisation of role 1' })).toHaveValue(
    'Harbour Ltd',
  )
  await change(page, `/people/${id}`, {
    note: 'Met in autumn',
    channels: [{ kind: 'phone', value: '+33142685300', label: null }],
    familyName: 'Chen',
  })
  const save = page.getByRole('button', { name: /^Save/ })
  await save.click()
  const both = page.locator('[data-changed-elsewhere]')
  await expect(both).toContainText('These were also changed somewhere else.')
  await expect(both).toContainText('Met in autumn')
  await expect(both).not.toContainText('Chen')
  await both.getByRole('button', { name: 'Use this for Ways to reach them' }).click()
  await expect(box(page, 'Phone number')).toHaveValue('01 42 68 53 00')
  await save.click()
  await expect(page).toHaveURL(new RegExp(`/people/${id}\\?circle=none$`))
  const saved = await (await page.request.get(`/api/v1/people/${id}`, { headers: WEB })).json()
  expect(saved).toMatchObject({
    name: 'Ying Chen',
    note: 'Met in spring',
    channels: [{ value: '+33142685300' }],
    roles: [{ organisationName: 'Harbour Ltd' }],
  })
})

/** A one-off meeting on a fixed day, and what the form of its page says of it. */
const aMeeting = async (page: Page) => {
  const m = await apiPost(page, '/meetings', {
    title: 'Harbour',
    startsLocal: '2027-03-10T09:00',
    timeZone: 'UTC',
    durationMinutes: 30,
  })
  const at = new URLSearchParams({ at: m.recurrenceId as string })
  return { id: m.meetingId as string, at }
}
const read = async (page: Page, path: string) =>
  (await page.request.get(`/api/v1${path}`, { headers: WEB })).json()

test('a meeting’s edit keeps its words over a reload, and leaves alone what was changed elsewhere', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id, at } = await aMeeting(page)
  await page.goto(`/meetings/${id}/edit?${at}`)
  await box(page, 'Title').fill('Harbour North')
  await box(page, 'Location').fill('Pier 4')
  await page.reload()
  await expect(box(page, 'Title')).toHaveValue('Harbour North')
  await change(page, `/meetings/${id}`, {
    title: 'Harbour South',
    location: 'Pier 9',
    note: 'Bring the plans',
  })
  const save = page.getByRole('button', { name: /^Save/ })
  await save.click()
  const both = page.locator('[data-changed-elsewhere]')
  await expect(both).toContainText('These were also changed somewhere else.')
  await expect(both).toContainText('Harbour South')
  await expect(both).not.toContainText('Bring the plans')
  await both.getByRole('button', { name: 'Use this for Location' }).click()
  await expect(box(page, 'Location')).toHaveValue('Pier 9')
  await save.click()
  await expect(page).toHaveURL(new RegExp(`/meetings/${id}\\?`))
  expect(await read(page, `/meetings/${id}/occurrences/${at.get('at')}`)).toMatchObject({
    title: 'Harbour North',
    location: 'Pier 9',
    note: 'Bring the plans',
  })
})

test('a meeting moved by its edit opens where it went, once', async ({ page }) => {
  await registerFreshUser(page)
  const { id, at } = await aMeeting(page)
  await page.goto(`/meetings/${id}/edit?${at}`)
  await page.getByLabel('Start time').fill('11:15')
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Harbour' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/meetings/${id}\\?at=2027-03-10T11`))
  await expect(foot(page)).toHaveCount(0)
})

test('a meeting’s form in a pane, closed before its save failed, is opened again on the words', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id, at } = await aMeeting(page)
  at.set('meeting', id)
  await page.goto(`/calendar?${at}`)
  const pane = page.getByRole('dialog', { name: 'Meetings' })
  await pane.getByRole('button', { name: 'Edit' }).click()
  await box(page, 'Title').fill('Harbour North')
  const write = await hold(page, 'meetings', 'PATCH')
  await page.keyboard.press('ControlOrMeta+Enter')
  await write.asked
  await page.keyboard.press('Escape')
  await expect(pane).toHaveCount(0)
  write.fail()
  await expect(foot(page)).toContainText('Couldn’t save Harbour')
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(box(page, 'Title')).toHaveValue('Harbour North')
  await pane.getByRole('button', { name: /^Save/ }).click()
  await expect(pane.getByRole('heading', { name: 'Harbour North' })).toBeVisible()
  await expect(foot(page)).toHaveCount(0)
})

test('a reading’s edit keeps its words over a reload, and sends only what was changed', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/reading', { kind: 'book', title: 'Harbour' })
  await page.goto(`/reading/${id}/edit`)
  await box(page, 'Title').fill('Harbour North')
  await page.reload()
  await expect(box(page, 'Title')).toHaveValue('Harbour North')
  await change(page, `/reading/${id}`, { author: 'Ying Chen' })
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect(page).toHaveURL(new RegExp(`/reading/${id}$`))
  expect(await read(page, `/reading/${id}`)).toMatchObject({
    title: 'Harbour North',
    author: 'Ying Chen',
  })
})

test('signing out lets go of what was typed; another account never sees it', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/people/new')
  await box(page, 'Given name').fill('Mira')
  await page.reload()
  await expect(box(page, 'Given name')).toHaveValue('Mira')
  // The session ends, and someone else signs in on the page it leaves.
  await page.context().clearCookies()
  await registerFreshUser(page, '/people/new')
  await expect(box(page, 'Given name')).toHaveValue('')
  // Signed out by hand, with a line still in Capture: gone for the same account too.
  await openCapture(page)
  await captureBox(page).fill('Only mine')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^Account/ }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).not.toContain(
    'Only mine',
  )
})

/** What is made in a dialog over the page: opened by its two keys, named in one box. */
const DIALOGS: Form[] = [
  {
    what: 'task',
    path: 'tasks',
    at: 't',
    box: 'Title',
    create: /^Create$/,
    lost: 'Couldn’t save the new task',
  },
  {
    what: 'meeting',
    path: 'meetings',
    at: 'm',
    box: 'Title',
    create: /^Create$/,
    lost: 'Couldn’t save the new meeting',
  },
]
const opens = async (page: Page, form: Form) => {
  await expect(page.getByRole('button', { name: /^Capture/ })).toBeVisible()
  await page.keyboard.press('n')
  await page.keyboard.press(form.at)
  return page.getByRole('dialog', { name: `New ${form.what}` })
}
/** How many of this name there are, wherever they landed. */
async function found(page: Page, name: string) {
  const res = await page.request.get(`/api/v1/search?q=${encodeURIComponent(name)}`, {
    headers: WEB,
  })
  const { groups } = (await res.json()) as { groups: { items: { title: string }[] }[] }
  return groups.flatMap((g) => g.items).filter((h) => h.title === name).length
}
const signIn = async (page: Page, email: string) => {
  await expect(page.getByRole('status')).toHaveText('Your session ended. Sign in to continue.')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

for (const form of DIALOGS) {
  test(`a new ${form.what} whose answer was lost is made once, over a reload too`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const dialog = await opens(page, form)
    await box(page, form.box).fill('Harbour')
    const write = await hold(page, form.path, 'POST')
    write.lose()
    await dialog.getByRole('button', { name: form.create }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await page.reload()
    await opens(page, form)
    await expect(box(page, form.box)).toHaveValue('Harbour')
    await box(page, form.box).fill('Harbour North')
    await dialog.getByRole('button', { name: form.create }).click()
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => found(page, 'Harbour North')).toBe(1)
    expect(await found(page, 'Harbour')).toBe(0)
  })

  test(`a new ${form.what} that failed once closed says so, and Open gives the words back`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const dialog = await opens(page, form)
    await box(page, form.box).fill('Harbour')
    const write = await hold(page, form.path, 'POST')
    await dialog.getByRole('button', { name: form.create }).click()
    await write.asked
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await page.getByRole('link', { name: 'Projects' }).first().click()
    write.fail()
    await expect(foot(page)).toContainText(form.lost)
    await foot(page).getByRole('button', { name: 'Open' }).click()
    await expect(box(page, form.box)).toHaveValue('Harbour')
    await expect(page).toHaveURL(/\/projects$/)
    await dialog.getByRole('button', { name: form.create }).click()
    await expect(dialog).toHaveCount(0)
    await expect(foot(page)).toHaveCount(0)
    await expect(page).toHaveURL(/\/projects$/)
    await expect.poll(() => found(page, 'Harbour')).toBe(1)
  })

  test(`a new ${form.what} sent after the session ended is a press away after signing in`, async ({
    page,
  }) => {
    const email = await registerFreshUser(page)
    const dialog = await opens(page, form)
    await box(page, form.box).fill('Harbour')
    await endSessionAt(page, form.path)
    await dialog.getByRole('button', { name: form.create }).click()
    await expect(page).toHaveURL(/\/login$/)
    await signIn(page, email)
    await expect(foot(page)).toContainText(form.lost)
    await foot(page).getByRole('button', { name: 'Open' }).click()
    await expect(box(page, form.box)).toHaveValue('Harbour')
    await dialog.getByRole('button', { name: form.create }).click()
    await expect.poll(() => found(page, 'Harbour')).toBe(1)
  })
}

test('a line in Capture whose answer was lost is made once, over a reload too', async ({
  page,
}) => {
  await registerFreshUser(page)
  await openCapture(page)
  await captureBox(page).fill('Harbour')
  const write = await hold(page, 'tasks', 'POST')
  write.lose()
  await captureBox(page).press('Enter')
  const capture = page.getByRole('dialog', { name: 'Capture' })
  await expect(capture.getByRole('alert')).toBeVisible()
  await page.reload()
  await openCapture(page)
  await expect(captureBox(page)).toHaveValue('Harbour')
  await captureBox(page).fill('Harbour North')
  await captureBox(page).press('Enter')
  await expect(captureBox(page)).toHaveValue('')
  await expect.poll(() => found(page, 'Harbour North')).toBe(1)
  expect(await found(page, 'Harbour')).toBe(0)
  await page.reload()
  await openCapture(page)
  await expect(captureBox(page)).toHaveValue('')
})

test('a line sent from Capture after the session ended is in it after signing in', async ({
  page,
}) => {
  const email = await registerFreshUser(page)
  await openCapture(page)
  await captureBox(page).fill('Harbour')
  await endSessionAt(page, 'tasks')
  await captureBox(page).press('Enter')
  await expect(page).toHaveURL(/\/login$/)
  await signIn(page, email)
  await expect(foot(page)).toContainText('Couldn’t save what you captured')
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(captureBox(page)).toHaveValue('Harbour')
})

const logAMessage = async (page: Page) => {
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Log a message/ })
    .first()
    .click()
  return page.getByRole('dialog', { name: 'Log a message' })
}

test('a message that failed once closed says so, and Open gives the words back', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.goto('/communication')
  const pane = await logAMessage(page)
  await pane.getByRole('combobox', { name: 'To' }).fill('ying@example.com')
  await box(page, 'Subject').fill('Lease')
  await page.reload()
  await logAMessage(page)
  await expect(box(page, 'Subject')).toHaveValue('Lease')
  const write = await hold(page, 'communication', 'POST')
  await page.keyboard.press('ControlOrMeta+Enter')
  await write.asked
  await page.keyboard.press('Escape')
  await expect(pane).toHaveCount(0)
  await page.getByRole('link', { name: 'Projects' }).first().click()
  write.fail()
  await expect(foot(page)).toContainText('Couldn’t save the new message')
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(box(page, 'Subject')).toHaveValue('Lease')
  await pane.getByRole('button', { name: /^Log message/ }).click()
  await expect(pane).toHaveCount(0)
  await expect(foot(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/projects$/)
  const { threads } = await read(page, '/communication/threads')
  expect(threads).toHaveLength(1)
})

test('a message’s edit asks about what was changed elsewhere too', async ({ page }) => {
  await registerFreshUser(page)
  const { id, threadId } = await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'call',
    parties: [{ type: 'address', address: 'ying@example.com', role: null }],
    subject: 'Lease',
  })
  await page.goto(`/communication/threads/${threadId}`)
  await page
    .getByRole('button', { name: /^More for/ })
    .first()
    .click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  const pane = page.getByRole('dialog', { name: 'Edit message' })
  await box(page, 'Subject').fill('Lease, mine')
  await change(page, `/communication/${id}`, {
    subject: 'Lease, theirs',
    body: 'Said on the phone.',
  })
  const save = pane.getByRole('button', { name: /^Save/ })
  await save.click()
  const both = page.locator('[data-changed-elsewhere]')
  await expect(both).toContainText('Lease, theirs')
  await expect(both).not.toContainText('Said on the phone.')
  await save.click()
  await expect(pane).toHaveCount(0)
  expect(await read(page, `/communication/${id}`)).toMatchObject({
    subject: 'Lease, mine',
    body: 'Said on the phone.',
  })
})

test('a task typed in a project’s own box is made once when its answer was lost', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/projects', { name: 'Harbour' })
  await page.goto(`/projects/${id}`)
  const line = page.getByRole('main').getByPlaceholder(/task/i).last()
  await line.fill('Call Ying')
  const write = await hold(page, 'tasks', 'POST')
  write.lose()
  await line.press('Enter')
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible()
  await line.press('Enter')
  await expect(line).toHaveValue('')
  await expect.poll(() => found(page, 'Call Ying')).toBe(1)
})

test('a message kept by the page before v0.34.7 is taken up', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/communication')
  await page.evaluate(() => {
    const opened = {
      meAs: 'to',
      when: '2026-12-01T10:00',
      body: '',
      attachments: [],
      awaiting: false,
      followUpOn: null,
      thread: null,
      notNow: null,
      direction: 'sent',
      channel: 'email',
      parties: [],
      subject: '',
      projectId: null,
    }
    const kept = { draft: { ...opened, subject: 'Lease' }, opened }
    sessionStorage.setItem('ctws.draft.message:new::', JSON.stringify(kept))
  })
  await page.reload()
  await logAMessage(page)
  await expect(box(page, 'Subject')).toHaveValue('Lease')
})

test('at the end of a long form on a phone, Save shows why it was not saved', async ({ page }) => {
  await registerFreshUser(page)
  await page.setViewportSize({ width: 320, height: 640 })
  const { id } = await apiPost(page, '/people', { givenName: 'Ying', note: 'Spring' })
  await page.goto(`/people/${id}/edit`)
  await box(page, 'Notes').fill('Autumn')
  await change(page, `/people/${id}`, { note: 'Summer' })
  const save = page.getByRole('button', { name: /^Save/ })
  await save.click()
  const both = page.locator('[data-changed-elsewhere]')
  await expect(both).toBeInViewport({ ratio: 1 })
  // Beside its name, with their words below both.
  const use = (await both.getByRole('button', { name: 'Use this for Notes' }).boundingBox())!
  const theirs = (await both.getByText('Summer').boundingBox())!
  expect(use.x).toBeGreaterThan(theirs.x)
  expect(use.height).toBe(44)
  // Clear of the bar that stays at the top.
  await expect(async () => {
    const [bar, block] = [(await save.boundingBox())!, (await both.boundingBox())!]
    expect(block.y).toBeGreaterThanOrEqual(bar.y + bar.height)
  }).toPass()
  await page.route(`**/api/v1/people/${id}`, (r) =>
    r.request().method() === 'PATCH' ? r.fulfill({ status: 500, body: '' }) : r.fallback(),
  )
  await box(page, 'Notes').fill('Winter')
  await save.click()
  await expect(page.getByText('Couldn’t save. Try again.')).toBeInViewport({ ratio: 1 })
})
