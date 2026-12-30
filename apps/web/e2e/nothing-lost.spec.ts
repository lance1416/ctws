import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, registerFreshUser, WEB } from './helpers'

const main = (page: Page) => page.getByRole('main')
const details = (page: Page) => main(page).getByRole('region', { name: 'Details' })
const connections = (page: Page) => main(page).getByRole('region', { name: 'Connections' })
const kind = (page: Page, name: string) => connections(page).getByRole('group', { name })

/** Monzo, with one book connected to it, on its page. */
async function monzo(page: Page, more: object = {}) {
  await registerFreshUser(page, '/organisations')
  const { id } = await apiPost(page, '/organisations', { name: 'Monzo', ...more })
  const book = await apiPost(page, '/reading', { kind: 'book', title: 'Staff Engineer' })
  await apiPost(page, '/relations', {
    from: { type: 'reading', id: book.id },
    to: { type: 'organisation', id },
  })
  await page.goto(`/organisations/${id as string}`)
  await expect(kind(page, 'Reading').getByRole('listitem')).toHaveCount(1)
  return { id: id as string, book: book.id as string }
}

async function openConnect(page: Page): Promise<Locator> {
  await connections(page)
    .getByRole('button', { name: /^Connect/ })
    .click()
  return page.getByRole('dialog', { name: 'Connect to Monzo' })
}

/** Holds each answer to these writes until it is let go. */
async function hold(page: Page, path: string, method: string) {
  let letGo = () => {}
  const held = new Promise<void>((done) => (letGo = done))
  await page.route(`**/api/v1/${path}`, async (route) => {
    if (route.request().method() !== method) return route.fallback()
    await held
    await route.fallback()
  })
  return letGo
}

test('notes emptied stay open under the cursor', async ({ page }) => {
  await monzo(page, { note: 'Old words' })
  const box = details(page).getByRole('textbox', { name: 'Notes' })
  await box.click()
  await page.keyboard.press('ControlOrMeta+a')
  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.ok())
  await page.keyboard.press('Delete')
  await saved
  await expect(box).toBeFocused()
  await page.keyboard.type('New words')
  await expect(box).toContainText('New words')
  // Left empty, they are offered again with what there is no value for.
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await main(page).getByRole('heading', { name: 'Connections' }).click()
  await expect(details(page).getByRole('button', { name: 'Add notes' })).toBeVisible()
})

test('a box left as it was opened writes nothing over what is there by then', async ({ page }) => {
  const { id } = await monzo(page, { website: 'https://monzo.com' })
  const sent: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'PATCH') sent.push(r.postData() ?? '')
  })
  let answer = () => {}
  const waits = new Promise<void>((done) => (answer = done))
  await page.route(`**/api/v1/organisations/${id}`, async (route) => {
    await waits
    await route.abort()
  })
  await details(page).getByRole('button', { name: 'Change website' }).click()
  const box = details(page).getByRole('textbox', { name: 'Website' })
  await box.fill('elsewhere.example')
  await box.press('Enter')
  // Opened again on the one on its way, which then does not get there.
  await details(page).getByRole('button', { name: 'Change website' }).click()
  await expect(box).toHaveValue('elsewhere.example')
  answer()
  await expect(details(page).getByText('Not saved: elsewhere.example')).toBeVisible()
  await box.press('Enter')
  await expect(details(page).getByRole('link', { name: 'monzo.com' })).toBeVisible()
  expect(sent).toHaveLength(1)
})

test('Undo of a disconnect is offered though the page was left', async ({ page }) => {
  await monzo(page)
  const letGo = await hold(page, 'connections/disconnect', 'POST')
  await connections(page).getByRole('button', { name: 'More for Staff Engineer' }).click()
  await page.getByRole('menuitem', { name: 'Disconnect' }).click()
  await page.getByRole('link', { name: 'People', exact: true }).first().click()
  await expect(page).toHaveURL(/\/people$/)
  await main(page)
    .getByRole('button', { name: /^New person/ })
    .first()
    .click()
  const box = page.getByRole('textbox', { name: /First name|Given name/ }).first()
  await box.click()
  letGo()
  await expect(page.getByText('Disconnected from “Staff Engineer”')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible()
  await expect(box).toBeFocused()
})

test('a disconnect that failed says so though the page was left', async ({ page }) => {
  await monzo(page)
  let answer = () => {}
  const waits = new Promise<void>((done) => (answer = done))
  await page.route('**/api/v1/connections/disconnect', async (route) => {
    await waits
    await route.abort()
  })
  await connections(page).getByRole('button', { name: 'More for Staff Engineer' }).click()
  await page.getByRole('menuitem', { name: 'Disconnect' }).click()
  await page.getByRole('link', { name: 'People', exact: true }).first().click()
  await expect(page).toHaveURL(/\/people$/)
  answer()
  await expect(page.getByText('Couldn’t disconnect Staff Engineer.')).toBeVisible()
})

test('a connection on its way closes only its own window', async ({ page }) => {
  await monzo(page)
  await apiPost(page, '/organisations', { name: 'Wise' })
  const letGo = await hold(page, 'connections', 'POST')
  const window = await openConnect(page)
  await window.getByRole('searchbox').fill('Wise')
  await window.getByRole('button', { name: /Wise$/ }).click()
  await window.getByRole('button', { name: /^Connect/ }).click()
  await window.getByRole('button', { name: 'Close' }).click()
  await openConnect(page)
  await window.getByRole('searchbox').fill('Something else')
  letGo()
  await expect(page.getByText('Connected to “Wise”')).toBeVisible()
  await expect(window.getByRole('searchbox')).toHaveValue('Something else')
})

test('a connection that failed once its window is closed says so', async ({ page }) => {
  await monzo(page)
  await apiPost(page, '/organisations', { name: 'Wise' })
  let answer = () => {}
  const waits = new Promise<void>((done) => (answer = done))
  await page.route('**/api/v1/connections', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await waits
    await route.abort()
  })
  const window = await openConnect(page)
  await window.getByRole('searchbox').fill('Wise')
  await window.getByRole('button', { name: /Wise$/ }).click()
  await window.getByRole('textbox', { name: /^Reason/ }).fill('Rival')
  await window.getByRole('button', { name: /^Connect/ }).click()
  await window.getByRole('button', { name: 'Close' }).click()
  answer()
  await expect(page.getByText(/Couldn’t connect Wise/)).toBeVisible()
  await page.unrouteAll()
  await page.getByRole('button', { name: /^(Try again)$/ }).click()
  await expect(kind(page, 'Organisations').getByRole('listitem')).toContainText('Rival')
})

test('nothing not saved is said of a thing that is deleted', async ({ page }) => {
  const { id } = await monzo(page)
  await page.route(`**/api/v1/organisations/${id}`, (route) =>
    route.request().method() === 'PATCH' ? route.abort() : route.fallback(),
  )
  await details(page).getByRole('button', { name: 'Add website' }).click()
  await details(page).getByRole('textbox', { name: 'Website' }).fill('monzo.com')
  await page.keyboard.press('Enter')
  await expect(details(page).getByText('Not saved: monzo.com')).toBeVisible()
  await main(page).getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: /^Delete/ }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Delete/ })
    .click()
  await expect(page).toHaveURL(/\/organisations$/)
  await expect(page.getByText('Deleted Monzo')).toBeVisible()
  await expect(page.getByText(/Couldn’t save/)).toHaveCount(0)
  expect(
    await page.evaluate((id) => Object.keys(sessionStorage).filter((k) => k.includes(id)), id),
  ).toEqual([])
})

test('what a form makes is connected to the thing Connect was opened for', async ({ page }) => {
  const { book } = await monzo(page)
  await page.goto(`/reading/${book}`)
  await expect(main(page).getByRole('heading', { name: 'Staff Engineer' }).first()).toBeVisible()
  await page.locator('body').press('l')
  const window = page.getByRole('dialog', { name: 'Connect to Staff Engineer' })
  await window.getByRole('searchbox').fill('What she said')
  await window.getByRole('button', { name: 'New meeting “What she said”' }).click()
  const form = page.getByRole('dialog', { name: 'New meeting' })
  await expect(form.getByRole('textbox', { name: 'Title' })).toHaveValue('What she said')
  await form.getByRole('button', { name: /^Create/ }).click()
  await expect(form).toHaveCount(0)
  const joined = async () => {
    const res = await page.request.get(`/api/v1/connections?type=reading&id=${book}`)
    return ((await res.json()) as { groups: { items: { title: string }[] }[] }).groups
      .flatMap((g) => g.items)
      .map((x) => x.title)
  }
  await expect.poll(joined).toContain('What she said')

  await page.locator('body').press('l')
  await window.getByRole('searchbox').fill('Ask for a copy')
  await window.getByRole('button', { name: 'New task “Ask for a copy”' }).click()
  const task = page.getByRole('dialog', { name: 'New task' })
  await expect(task.getByRole('textbox', { name: 'Title' })).toHaveValue('Ask for a copy')
  await task.getByRole('button', { name: /^Create/ }).click()
  await expect.poll(joined).toContain('Ask for a copy')
})

test('a reason and a choice stay when the window is looked at again', async ({ page }) => {
  await registerFreshUser(page)
  const flat = await apiPost(page, '/projects', { name: 'Moving flat' })
  const hunt = await apiPost(page, '/projects', { name: 'Job hunt' })
  await apiPost(page, '/meetings', {
    title: 'Call the bank',
    startsLocal: '2026-10-22T14:00',
    timeZone: 'UTC',
    durationMinutes: 30,
    projectId: flat.id,
  })
  await page.goto(`/projects/${hunt.id as string}`)
  await expect(main(page).getByRole('heading', { name: 'Job hunt' }).first()).toBeVisible()
  await page.locator('body').press('l')
  const window = page.getByRole('dialog', { name: 'Connect to Job hunt' })
  await window.getByRole('searchbox').fill('Call the bank')
  await window
    .getByRole('button', { name: /Call the bank/ })
    .filter({ hasNotText: 'New ' })
    .click()
  const move = window.getByRole('radio', { name: 'Move it to Job hunt' })
  await move.check()
  const why = window.getByRole('textbox', { name: /^Reason/ })
  await why.fill('It is for the new job')
  let asked = 0
  await page.route('**/api/v1/connections/pair**', (route) => {
    asked++
    return route.fulfill({ status: 404, json: { title: 'Not found', status: 404 } })
  })
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true })),
  )
  await page.waitForLoadState('networkidle')
  expect(asked).toBe(0)
  await expect(why).toHaveValue('It is for the new job')
  await expect(why).toBeFocused()
  await expect(move).toBeChecked()
})

for (const width of [1440, 1100])
  test(`at ${width} the panel lies over the head that stays`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const { id } = await monzo(page)
    for (let i = 0; i < 12; i++)
      await apiPost(page, '/communication', {
        direction: 'received',
        channel: 'email',
        parties: [{ type: 'organisation', id, role: 'from' }],
        subject: `Message ${i}`,
      })
    await page.reload()
    const panel = page.getByRole('complementary', { name: 'Inspector' })
    for (const isScrolled of [false, true]) {
      await kind(page, 'Reading').getByRole('link', { name: 'Staff Engineer' }).click()
      if (isScrolled) await main(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
      await expect(panel).toBeVisible()
      await panel.getByRole('button', { name: /^Close/ }).click({ timeout: 5000 })
      await expect(panel).toHaveCount(0)
    }
  })

for (const width of [1440, 390]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 844 } })

    test('the job of someone new who works there is their role', async ({ page }) => {
      const { id } = await monzo(page)
      const window = await openConnect(page)
      await window.getByRole('searchbox').fill('Chloe Byrne')
      await window.getByRole('button', { name: 'New person “Chloe Byrne”' }).click()
      await window.getByRole('radio', { name: 'Works at Monzo' }).check()
      await window.getByRole('textbox', { name: /^Role/ }).fill('Recruiter')
      await window
        .getByRole('button', { name: /^Connect/ })
        .last()
        .click()
      await expect(kind(page, 'People').getByRole('listitem')).toContainText('Recruiter')
      const people = (await (await page.request.get('/api/v1/people')).json()) as {
        people: { name: string; roles: { organisationId: string; title: string | null }[] }[]
      }
      expect(people.people.find((p) => p.name === 'Chloe Byrne')?.roles).toMatchObject([
        { organisationId: id, title: 'Recruiter' },
      ])
    })

    test('every one of a kind can be come to in Connect', async ({ page }) => {
      await monzo(page)
      for (let i = 1; i <= 34; i++)
        await page.request.post('/api/v1/people', {
          headers: WEB,
          data: { givenName: 'Person', familyName: String(i).padStart(2, '0') },
        })
      await page.reload()
      const window = await openConnect(page)
      await window.getByRole('tab', { name: 'People' }).click()
      const list = window.getByRole('region', { name: 'People' })
      await expect(list).toContainText('34')
      await expect
        .poll(async () => {
          await list.getByRole('listitem').last().scrollIntoViewIfNeeded()
          return list.getByRole('listitem').count()
        })
        .toBe(34)
    })
  })
}

test('Back from a page opened out of a phone’s sheet goes to the page under the sheet', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { id } = await monzo(page)
  const mira = await apiPost(page, '/people', { givenName: 'Mira' })
  await page.request.put(`/api/v1/people/${mira.id as string}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: id }] },
  })
  await page.reload()
  await kind(page, 'People').getByRole('link', { name: 'Mira' }).click()
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  await sheet.getByRole('button', { name: /^More/ }).first().click()
  await page
    .getByRole('menuitem', { name: 'Open full page' })
    .or(page.getByRole('dialog').getByRole('button', { name: 'Open full page' }))
    .click()
  await expect(page).toHaveURL(new RegExp(`/people/${mira.id as string}$`))
  await main(page).getByRole('link', { name: 'Monzo', exact: true }).first().click()
  await expect(page).toHaveURL(`/organisations/${id}`)
})

test('the address of a thing in this app is that thing, connected; another is a link', async ({
  page,
  baseURL,
}) => {
  await monzo(page)
  const mira = await apiPost(page, '/people', { givenName: 'Mira' })
  const webLinks = main(page).getByRole('region', { name: 'Web links' })
  const add = async (url: string) => {
    await webLinks.getByRole('button', { name: 'Add a web link' }).click()
    await webLinks.getByRole('textbox', { name: 'Address' }).fill(url)
    await page.keyboard.press('Enter')
  }
  const origin = new URL(baseURL!).origin
  await add(`${origin}/people/${mira.id as string}`)
  await expect(kind(page, 'People').getByRole('link', { name: 'Mira' })).toBeVisible()
  await expect(webLinks.getByRole('textbox', { name: 'Address' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(kind(page, 'People')).toHaveCount(0)

  // Nobody has that id: it is an address like any other.
  await add(`${origin}/people/0190a7c2-6f00-7000-8000-000000000001`)
  await expect(webLinks.getByRole('listitem')).toHaveCount(1)
})
