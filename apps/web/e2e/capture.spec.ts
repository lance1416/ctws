import { expect, test } from '@playwright/test'
import {
  makeProject,
  newProject,
  registerFreshUser,
  serverTasks,
  slowReads,
  submitCreate,
  captureBox,
  openCapture,
  headMore,
} from './helpers'

test('capture from any page lands in the inbox', async ({ page }) => {
  await registerFreshUser(page)

  // Captured from the today page, with no project chosen: that is the whole point.
  await submitCreate(page, 'Capture…', '问问房东空调')
  // The box cleared for the next line before it closed (`submitCreate` waits for that).

  // `page.request` shares the page's cookies, so this is the logged-in user's own inbox.
  const projects = await (await page.request.get('/api/v1/projects')).json()
  const inbox = projects.projects.find((p: { isInbox: boolean }) => p.isInbox)
  const tasks = await serverTasks(page, inbox.id)
  expect(tasks.map((t: { title: string }) => t.title)).toContain('问问房东空调')
})

test('the inbox is the overview’s last card, and the one project with no delete', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { projects } = await (await page.request.get('/api/v1/projects')).json()
  const inbox = projects.find((p: { isInbox: boolean }) => p.isInbox).id as string
  const aaa = await makeProject(page, 'aaa')
  await page.goto('/projects')

  // A card of its own after the projects; the sidebar still lists it first.
  const cards = page.getByRole('list', { name: 'Projects' }).getByRole('listitem')
  await expect(cards).toHaveCount(2)
  await expect(cards.last()).toHaveText(/Inbox is empty/)
  await expect(
    page.getByRole('navigation', { name: 'Projects' }).getByRole('link').first(),
  ).toHaveText(/Inbox/)
  await expect(cards.getByRole('button', { name: /^Delete/ })).toHaveCount(0)

  // An ordinary project's "…" has it last. The inbox's has none, because capture has to land
  // somewhere; the server refuses it too.
  const more = page.getByRole('button', { name: 'More', exact: true })
  await page.goto(`/projects/${aaa}`)
  await more.click()
  await expect(page.getByRole('menuitem').last()).toHaveText('Delete aaa…')
  await page.goto(`/projects/${inbox}`)
  await more.click()
  await expect(page.getByRole('menuitem', { name: 'Copy link' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /^Delete/ })).toHaveCount(0)
})

test('capture still finds the inbox after it is renamed', async ({ page }) => {
  await registerFreshUser(page)
  const projects = await page.evaluate(() =>
    fetch('/api/v1/projects', { headers: { 'x-ctws-client': 'web' } }).then((r) => r.json()),
  )
  const inbox = projects.projects.find((p: { isInbox: boolean }) => p.isInbox)
  const patched = await page.evaluate(
    ([id]) =>
      fetch(`/api/v1/projects/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-ctws-client': 'web' },
        body: JSON.stringify({ name: 'Inbox' }),
      }).then((r) => r.status),
    [inbox.id],
  )
  // If the rename silently failed the inbox would still be called Inbox and this test would
  // degrade into the plain capture test, which a name-matching inboxOf also passes.
  expect(patched).toBe(200)
  const after = await (await page.request.get('/api/v1/projects')).json()
  expect(after.projects.find((p: { id: string }) => p.id === inbox.id).name).toBe('Inbox')
  await page.reload()
  await submitCreate(page, 'Capture…', '改名后仍然能捕获')
  const tasks = await serverTasks(page, inbox.id)
  expect(tasks.map((t: { title: string }) => t.title)).toContain('改名后仍然能捕获')
})

test('a blank line is not sent', async ({ page }) => {
  await registerFreshUser(page)
  const posts: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/tasks')) posts.push(r.url())
  })
  const box = await openCapture(page)
  await box.fill('   ')
  await box.press('Enter')
  // A real capture afterwards proves the first Enter was handled, so "no POST" is not just
  // "nothing happened yet".
  await box.fill('真正的一行')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  expect(posts).toHaveLength(1)
})

test('without an inbox the box is disabled and says what to do', async ({ page }) => {
  await registerFreshUser(page)
  await page.route('**/api/v1/projects', (route) =>
    route.fulfill({ json: { projects: [], page: { limit: 200, nextCursor: null } } }),
  )
  await page.reload()
  await openCapture(page)
  await expect(captureBox(page)).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('No inbox to capture into')
})

test('what is typed before the projects are read is kept, and # lists them once they are', async ({
  page,
}) => {
  await registerFreshUser(page)
  await makeProject(page, 'Lena')
  let read = () => {}
  const held = new Promise<void>((resolve) => (read = resolve))
  await page.route(/\/api\/v1\/projects(\?|$)/, async (route) => {
    await held
    await route.continue()
  })
  await page.reload()
  await page.getByRole('button', { name: /^Capture/ }).click()
  await page.keyboard.type('Write it up #Len')
  await expect(captureBox(page)).toHaveValue('Write it up #Len')
  await expect(page.getByRole('listbox', { name: 'Projects' })).toHaveCount(0)
  read()
  await expect(page.getByRole('option', { name: 'Lena' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(captureBox(page)).toHaveValue('Write it up #Lena ')
})

test('Enter before the projects are read adds the line once they are, one time', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Lena')
  const posts: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/tasks')) posts.push(r.url())
  })
  let read = () => {}
  const held = new Promise<void>((resolve) => (read = resolve))
  await page.route(/\/api\/v1\/projects(\?|$)/, async (route) => {
    await held
    await route.continue()
  })
  await page.reload()
  await page.getByRole('button', { name: /^Capture/ }).click()
  await page.keyboard.type('Write it up #Lena')
  await page.keyboard.press('Enter')
  await expect(captureBox(page)).toHaveValue('Write it up #Lena')
  expect(posts).toEqual([])
  read()
  await expect(captureBox(page)).toHaveValue('')
  await expect(page.getByRole('dialog', { name: 'Capture' })).toContainText('Added to Lena')
  expect((await serverTasks(page, pid)).map((t) => t.title)).toEqual(['Write it up'])
  expect(posts).toHaveLength(1)
})

for (const how of ['are read', 'cannot be read'] as const)
  test(`Enter then Escape before the projects ${how}: the foot says how the line went`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, 'Lena')
    let read = () => {}
    const held = new Promise<void>((resolve) => (read = resolve))
    await page.route(/\/api\/v1\/projects(\?|$)/, async (route) => {
      await held
      if (how === 'are read') await route.continue()
      else await route.fulfill({ status: 500, json: {} })
    })
    await page.reload()
    await page.getByRole('button', { name: /^Capture/ }).click()
    await page.keyboard.type('Write it up #Lena')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await expect(captureBox(page)).toHaveCount(0)
    read()
    const foot = page.locator('[data-toast]')
    if (how === 'are read') {
      await expect(foot).toContainText('Added to Lena')
      expect((await serverTasks(page, pid)).map((t) => t.title)).toEqual(['Write it up'])
      await foot.getByRole('button', { name: 'Open' }).click()
      await expect(page).toHaveURL(new RegExp(`/projects/${pid}`))
    } else {
      await expect(foot).toContainText('Couldn’t add that. It is still in Capture.')
      expect(await serverTasks(page, pid)).toEqual([])
      await foot.getByRole('button', { name: 'Open' }).click()
      await expect(captureBox(page)).toHaveValue('Write it up #Lena')
      await expect(page.getByRole('status')).toContainText('Inbox unavailable')
    }
  })

test('a line refused after Escape is said at the foot, and is in the box again', async ({
  page,
}) => {
  await registerFreshUser(page)
  let refuse = () => {}
  const held = new Promise<void>((resolve) => (refuse = resolve))
  await page.route('**/api/v1/tasks', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await held
    await route.fulfill({ status: 500, json: {} })
  })
  const box = await openCapture(page)
  await box.fill('Write it up')
  await box.press('Enter')
  await box.press('Escape')
  await expect(captureBox(page)).toHaveCount(0)
  refuse()
  await page.locator('[data-toast]').getByRole('button', { name: 'Open' }).click()
  await expect(captureBox(page)).toHaveValue('Write it up')
  await expect(page.getByRole('dialog', { name: 'Capture' })).toContainText('Couldn’t save')
})

test('a line of only # adds nothing; one not finished is words', async ({ page }) => {
  await registerFreshUser(page)
  await makeProject(page, 'Heritage')
  const posts: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/tasks')) posts.push(r.url())
  })
  let read = () => {}
  const held = new Promise<void>((resolve) => (read = resolve))
  await page.route(/\/api\/v1\/projects(\?|$)/, async (route) => {
    await held
    await route.continue()
  })
  await page.reload()
  await page.getByRole('button', { name: /^Capture/ }).click()
  await page.keyboard.type('#')
  await page.keyboard.press('Enter')
  read()
  // Its projects are offered, and nothing was added.
  await expect(page.getByRole('option', { name: 'Heritage' })).toBeVisible()
  await expect(captureBox(page)).toHaveValue('#')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Enter')
  const box = page.getByRole('dialog', { name: 'Capture' })
  await expect(box.getByRole('button', { name: /^Add/ })).toBeDisabled()
  expect(posts).toEqual([])

  // The list stays put away for this "#".
  await captureBox(page).fill('#Heri')
  await page.keyboard.press('Enter')
  await expect(box).toContainText('Added to Inbox')
  expect(posts).toHaveLength(1)
})

test('a failed project fetch tells the capture box user why it is disabled', async ({ page }) => {
  await registerFreshUser(page)
  await page.route('**/api/v1/projects', (route) => route.fulfill({ status: 500, json: {} }))
  await page.reload()
  await openCapture(page)
  await expect(captureBox(page)).toBeDisabled()
  await expect(page.getByRole('status')).toContainText('Inbox unavailable')
})

test('a project is deleted from its page, and the overview loses it', async ({ page }) => {
  await registerFreshUser(page)
  await newProject(page, '待删除')
  await headMore(page, /^Delete /)
  // The first press only asks; the confirmation is the step that actually deletes.
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Delete/ })
    .click()

  // The page it was on is gone, so it ends on the overview, which no longer has it.
  await expect(page).toHaveURL(/\/projects$/)
  await expect(page.getByRole('list', { name: 'Projects' })).not.toContainText('待删除')
  // Gone on the server too, not just hidden by the client cache.
  const list = await (await page.request.get('/api/v1/projects')).json()
  expect(list.projects.map((p: { name: string }) => p.name)).not.toContain('待删除')
})

test('the capture box is empty for the next line once the server has the last', async ({
  page,
}) => {
  await registerFreshUser(page)
  // On the inbox's own page, whose list is read again after every capture.
  const { projects } = await (await page.request.get('/api/v1/projects')).json()
  await page.goto(`/projects/${projects.find((p: { isInbox: boolean }) => p.isInbox).id}`)
  const box = await openCapture(page)
  await expect(box).toBeEnabled()
  // The inbox read after the save is slow; the box must not wait for it.
  await slowReads(page, '**/api/v1/tasks?projectId=*')
  const posted = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/tasks',
  )
  await box.fill('first line')
  await box.press('Enter')
  await posted
  await box.pressSequentially('second', { delay: 20 })
  await expect(box).toHaveValue('second')
})

test('a place picked for one line does not hold the next to it', async ({ page }) => {
  await registerFreshUser(page)
  await makeProject(page, 'Atlas')
  const beta = await makeProject(page, 'Beta')
  await page.reload()
  const box = await openCapture(page)
  await box.fill('One')
  await page.getByRole('button', { name: 'Lands in' }).click()
  await page
    .getByRole('menuitemradio', { name: 'Atlas' })
    .or(page.getByRole('menuitem', { name: 'Atlas' }))
    .first()
    .click()
  await box.press('Enter')
  await expect(box).toHaveValue('')
  await box.fill('Two #Beta')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  expect((await serverTasks(page, beta)).map((t) => t.title)).toEqual(['Two'])
})

test('a line that is too long says so, and offers no second try that cannot work', async ({
  page,
}) => {
  await registerFreshUser(page)
  const box = await openCapture(page)
  await box.fill('x'.repeat(501))
  await box.press('Enter')
  const said = page.getByRole('dialog', { name: 'Capture' }).getByRole('alert')
  await expect(said).toContainText('Too long: the title can have 500 characters at most.')
  await expect(said.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await expect(box).toHaveValue('x'.repeat(501))
})

test('two links pasted are one line in the inbox, whole', async ({ page }) => {
  await registerFreshUser(page)
  const made = page.waitForResponse((r) => r.request().method() === 'POST' && r.ok())
  const box = await openCapture(page)
  await box.fill('https://a.com/2026-12-30/one\nhttps://b.com/two')
  await box.press('Enter')
  const task = (await (await made).json()) as { title: string }
  expect(task.title).toBe('https://a.com/2026-12-30/one https://b.com/two')
})

test('opened by a key, capture says which and leads to where such keys are turned off', async ({
  page,
}) => {
  await registerFreshUser(page)
  const window = page.getByRole('dialog', { name: 'Capture' })
  const by = window.locator('[data-opened-by]')
  await openCapture(page)
  await expect(by).toHaveCount(0)
  await captureBox(page).press('Escape')
  await expect(window).toHaveCount(0)

  await page.locator('body').press('c')
  await expect(by).toContainText('Opened with C')
  await by.getByRole('link', { name: 'Shortcut settings' }).click()
  await expect(page).toHaveURL(/\/settings\/shortcuts$/)
  await expect(window).toHaveCount(0)
  await page
    .getByRole('radiogroup', { name: 'Single-key shortcuts' })
    .getByRole('radio', { name: 'Off' })
    .click()
  await expect(
    page.getByRole('region', { name: 'Single-key shortcuts' }).getByRole('status'),
  ).toHaveText('Saved')
  await page.locator('body').press('c')
  await expect(window).toHaveCount(0)
})
