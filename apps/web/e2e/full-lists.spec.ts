import { expect, test, type Page } from '@playwright/test'
import { apiPost, gate, navLink, registerFreshUser, sidewaysScroll, WEB } from './helpers'
import { PHONE, undersized } from './targets'

/**
 * An area opens with everything in it: the total beside its title, a line of tools, then the whole
 * list. A search or a filter narrows it, says so, and is undone in one press.
 */
const main = (page: Page) => page.getByRole('main')
const search = (page: Page, name: string) => main(page).getByRole('searchbox', { name })
const total = (page: Page) => main(page).locator('[data-total]:visible')
const people = (page: Page) => main(page).locator('[data-person]')
const threads = (page: Page) => main(page).locator('[data-thread]')
const status = (page: Page) => main(page).getByRole('status')
const at = (page: Page) => new URL(page.url()).search

const WIDTHS = [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, PHONE]

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
/** `n` people, filed under every letter in turn. */
async function makePeople(page: Page, n: number) {
  for (let i = 0; i < n; i += 20)
    await Promise.all(
      Array.from({ length: Math.min(20, n - i) }, (_, k) => {
        const at = i + k
        const familyName = `${LETTERS[at % 26]}amily${String(at).padStart(3, '0')}`
        return apiPost(page, '/people', { givenName: 'Kim', familyName })
      }),
    )
}
const scrolled = (page: Page) => main(page).evaluate((el) => el.scrollTop)

for (const viewport of WIDTHS)
  test(`People opens with everyone, and a search says what it leaves, at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await registerFreshUser(page)
    const acme = await apiPost(page, '/organisations', { name: 'Morrow Legal' })
    await apiPost(page, '/people', { name: 'Lena Fischer' })
    await apiPost(page, '/people', { name: 'Ada Lovelace' })
    const tom = await apiPost(page, '/people', { name: 'Tom Okafor' })
    const role = { organisationId: acme.id, title: 'Partner', from: null, to: null }
    const put = await page.request.put(`/api/v1/people/${tom.id}/roles`, {
      headers: WEB,
      data: { roles: [role] },
    })
    expect(put.ok(), await put.text()).toBe(true)
    await page.goto('/people')
    await expect(people(page)).toHaveCount(3)
    await expect(total(page)).toHaveText('3')
    for (const letter of ['F', 'L', 'O'])
      await expect(main(page).getByRole('heading', { name: letter, exact: true })).toBeVisible()
    await expect(main(page).getByRole('button', { name: 'Clear filters' })).toHaveCount(0)

    await search(page, 'Find a person').pressSequentially('morrow', { delay: 20 })
    await expect(people(page)).toHaveText([/Tom Okafor/])
    await expect(status(page)).toContainText('1 of 3 people')
    await expect(total(page)).toHaveText('3')
    // A refresh keeps it, and so does Back from the person it found.
    await page.reload()
    await expect(search(page, 'Find a person')).toHaveValue('morrow')
    await main(page)
      .getByRole('link', { name: /Tom Okafor/ })
      .click()
    await expect(page).toHaveURL(/\/people\/[0-9a-f-]+$/)
    await page.goBack()
    await expect(people(page)).toHaveCount(1)

    await search(page, 'Find a person').fill('nobody at all')
    await expect(main(page)).toContainText('No person matches “nobody at all”.')
    await main(page).getByRole('button', { name: 'Clear filters' }).first().click()
    await expect(people(page)).toHaveCount(3)
    await expect(search(page, 'Find a person')).toHaveValue('')
    expect(at(page)).toBe('')
    // Another visit starts without them.
    await search(page, 'Find a person').fill('lena')
    await expect(people(page)).toHaveCount(1)
    await navLink(page, 'Today').click()
    await navLink(page, 'People').click()
    await expect(people(page)).toHaveCount(3)
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
  })

test('a filter over the people is one press on and one off, and orders them its own way', async ({
  page,
}) => {
  await registerFreshUser(page)
  const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
  await apiPost(page, '/people', { name: 'Ada Lovelace' })
  await apiPost(page, '/communication', {
    direction: 'received',
    channel: 'call',
    parties: [{ type: 'person', id: lena.id }],
  })
  await page.goto('/people')
  const recent = main(page).getByRole('button', { name: /^In touch, last 30 days/ })
  await expect(recent).toHaveText('In touch, last 30 days1')
  await expect(recent).toHaveAttribute('aria-pressed', 'false')
  await recent.click()
  await expect(people(page)).toHaveText([/Lena Fischer/])
  await expect(status(page)).toContainText('1 of 2 people')
  await expect(recent).toHaveText('In touch, last 30 days')
  await expect(main(page).getByRole('button', { name: 'Sort Last in touch' })).toBeVisible()
  // The two ways of being in touch are one filter: the other takes its place.
  await main(page)
    .getByRole('button', { name: /^Not in touch for 90 days/ })
    .click()
  await expect(main(page)).toContainText('No person matches these filters.')
  await expect(recent).toHaveAttribute('aria-pressed', 'false')
  await main(page)
    .getByRole('button', { name: /^Not in touch for 90 days/ })
    .click()
  await expect(people(page)).toHaveCount(2)
  await main(page).getByRole('button', { name: 'Sort Name' }).click()
  await page.getByRole('menuitemradio', { name: 'Added' }).click()
  await expect(people(page)).toHaveText([/Ada Lovelace/, /Lena Fischer/])
  expect(at(page)).toBe('?sort=added')
})

test('words typed right after Clear filters do not bring the filters back', async ({ page }) => {
  await registerFreshUser(page)
  await apiPost(page, '/people', { name: 'Lena Fischer' })
  await page.goto('/people?touch=quiet')
  await expect(main(page)).toContainText('No person matches these filters.')
  // Both in one task, before the address can follow the first.
  await page.evaluate(() => {
    const clear = [...document.querySelectorAll<HTMLElement>('main button')].find(
      (b) => b.textContent === 'Clear filters',
    )!
    clear.click()
    const box = document.querySelector<HTMLInputElement>('main input[type=search]')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, 'lena')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await expect(people(page)).toHaveText([/Lena Fischer/])
  expect(at(page)).toBe('?q=lena')
})

test('a long list comes 200 at a time before its end is reached, and Back returns to the row', async ({
  page,
}) => {
  test.slow()
  await registerFreshUser(page, '/')
  await makePeople(page, 230)
  await page.goto('/people')
  await expect(people(page)).toHaveCount(200)
  await expect(main(page)).toContainText('Loading 201 to 230 of 230')
  await expect(total(page)).toHaveText('230')
  // What was not read yet is found all the same.
  await search(page, 'Find a person').fill('Zamily207')
  await expect(people(page)).toHaveText([/Zamily207/])
  await main(page).getByRole('button', { name: 'Clear filters' }).click()
  await expect(people(page)).toHaveCount(200)

  // One that does not come says so, and comes when asked again.
  let refuse = true
  await page.route('**/api/v1/people?view=list*cursor=*', (r) =>
    refuse ? r.fulfill({ status: 500, body: '' }) : r.continue(),
  )
  await main(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await expect(main(page).getByRole('alert')).toHaveText('Couldn’t load the rest. 200 of 230 shown')
  refuse = false
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(people(page)).toHaveCount(230)
  await expect(main(page)).not.toContainText('Loading')

  const row = people(page).nth(214)
  await row.scrollIntoViewIfNeeded()
  const was = await scrolled(page)
  expect(was).toBeGreaterThan(5000)
  await row.getByRole('link').first().click()
  await expect(page).toHaveURL(/\/people\/[0-9a-f-]+$/)
  // The person's page starts at its own top.
  await expect.poll(() => scrolled(page)).toBe(0)
  await page.goBack()
  await expect(row).toBeInViewport()
  await expect.poll(async () => Math.abs((await scrolled(page)) - was)).toBeLessThan(2)
  // Come to afresh, the list starts at its top.
  await navLink(page, 'Today').click()
  await navLink(page, 'People').click()
  await expect(people(page).first()).toBeInViewport()
})

test('on a phone the letter, the total and the search stay at the top', async ({ page }) => {
  await page.setViewportSize(PHONE)
  await registerFreshUser(page, '/')
  await makePeople(page, 52)
  await page.goto('/people')
  await expect(people(page)).toHaveCount(52)
  const box = (await search(page, 'Find a person').locator('..').boundingBox())!
  expect(box.height).toBe(44)
  expect(box.width).toBe(PHONE.width - 32)
  const bar = page.locator('[data-list-bar]')
  await expect(bar).toHaveCount(0)

  await main(page).evaluate((el) => el.scrollTo(0, 1500))
  await expect(bar).toContainText('People52')
  const under = (await bar.boundingBox())!
  expect(under.y).toBe(0)
  // The head of the letter being read is right under the bar.
  const heads = main(page).getByRole('heading', { level: 2 })
  const tops = await heads.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top))
  expect(tops.filter((y) => Math.abs(y - under.height) < 1).length).toBeGreaterThan(0)
  expect(tops.filter((y) => y > under.height + 1).length).toBeGreaterThan(0)
  expect(await undersized(page)).toEqual([])

  await bar.getByRole('button', { name: 'Find a person' }).click()
  await expect(search(page, 'Find a person')).toBeFocused()
  await expect(search(page, 'Find a person')).toBeInViewport()
  await expect(bar).toHaveCount(0)
})

for (const viewport of WIDTHS)
  test(`Communication opens with every thread by month, at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await registerFreshUser(page)
    const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
    const log = (subject: string, occurredAt: string, more = {}) =>
      apiPost(page, '/communication', {
        direction: 'sent',
        channel: 'email',
        subject,
        occurredAt,
        parties: [{ type: 'person', id: lena.id, role: 'to' }],
        ...more,
      })
    await log('Quote for the tiles', '2025-03-04T10:00:00.000Z')
    await log('Train tickets', '2025-03-02T10:00:00.000Z', {
      awaitingReply: true,
      followUpOn: '2025-03-20',
    })
    await log('Interview times', '2025-02-10T10:00:00.000Z', {
      awaitingReply: true,
      followUpOn: '2025-02-15',
    })
    await page.goto('/communication')
    await expect(threads(page)).toHaveText([/Quote/, /Train/, /Interview/])
    await expect(total(page)).toHaveText('3')
    const heads = main(page).getByRole('region', { name: 'Threads' }).getByRole('heading')
    await expect(heads).toHaveText(['March 20252', 'February 20251'])

    // Awaiting reply: how many, then those, the latest to follow up first.
    const awaiting = main(page).getByRole('button', { name: /^Awaiting reply/ })
    await expect(awaiting).toHaveText('Awaiting reply2')
    await awaiting.click()
    await expect(threads(page)).toHaveText([/Interview/, /Train/])
    await expect(status(page)).toContainText('2 of 3 threads')
    await expect(heads).toHaveCount(0)
    if (viewport.width >= 1280) {
      const side = page.getByRole('navigation', { name: 'Communication' })
      await expect(side.locator('[data-thread-row]')).toHaveText([
        /Interview.*Follow up was Feb 15/,
        /Train.*Follow up was Mar 20/,
      ])
      await expect(page.locator('[data-sidebar-count]')).toHaveText('3')
    }
    await search(page, 'Find a thread').fill('train')
    await expect(threads(page)).toHaveText([/Train/])
    await main(page).getByRole('button', { name: 'Clear filters' }).click()
    await expect(threads(page)).toHaveCount(3)
    expect(at(page)).toBe('')
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
  })

test('Organisations finds in the page, says what comes next, and opens the last message', async ({
  page,
}) => {
  await registerFreshUser(page)
  const morrow = await apiPost(page, '/organisations', { name: 'Morrow Legal', type: 'Law firm' })
  await apiPost(page, '/organisations', { name: 'Acme' })
  const sent = await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Terms',
    awaitingReply: true,
    followUpOn: '2025-02-15',
    parties: [{ type: 'organisation', id: morrow.id, role: 'to' }],
  })
  await page.goto('/organisations')
  const rows = main(page).locator('[data-organisation]')
  await expect(rows).toHaveText([/Acme/, /Morrow Legal.*Follow up late/])
  await expect(total(page)).toHaveText('2')
  await main(page).getByRole('button', { name: 'Sort Name' }).click()
  await page.getByRole('menuitemradio', { name: 'Last contact' }).click()
  await expect(rows).toHaveText([/Morrow Legal/, /Acme/])
  // A type is found by its name too.
  await search(page, 'Find an organisation').fill('law')
  await expect(rows).toHaveText([/Morrow Legal/])
  await expect(status(page)).toContainText('1 of 2 organisations')
  await rows.first().getByRole('link', { name: /Sent/ }).click()
  await expect(page).toHaveURL(new RegExp(`/communication/threads/${sent.threadId}`))
})

test('Projects has its total and a search, and the archived ones are a filter', async ({
  page,
}) => {
  await registerFreshUser(page)
  for (const name of ['Job hunt', 'Garden']) await apiPost(page, '/projects', { name })
  const old = await apiPost(page, '/projects', { name: 'Old flat' })
  await page.request.patch(`/api/v1/projects/${old.id}`, {
    headers: WEB,
    data: { archived: true },
  })
  await page.goto('/projects')
  const cards = main(page).locator('[data-project-card]')
  // The inbox is a card, and not one of the projects counted.
  await expect(cards).toHaveCount(3)
  await expect(total(page)).toHaveText('2')
  await search(page, 'Find a project').fill('gard')
  await expect(cards).toHaveText([/Garden/])
  await expect(status(page)).toContainText('1 of 2 projects')
  await main(page).getByRole('button', { name: 'Clear filters' }).click()
  const archived = main(page).getByRole('button', { name: /^Archived/ })
  await expect(archived).toHaveText('Archived1')
  await archived.click()
  await expect(cards).toHaveText([/Old flat/])
  await expect(status(page)).toContainText('1 archived project')
  await cards.getByRole('link', { name: 'Old flat' }).click()
  await expect(page).toHaveURL(new RegExp(`/projects/${old.id}`))
})

for (const viewport of [WIDTHS[1]!, PHONE])
  test(`what loads late does not move Organisations’ rows, at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await registerFreshUser(page)
    const types = ['Law firm', 'Accountant', 'Charity', 'University', 'Agency', 'Bank']
    for (const type of types) await apiPost(page, '/organisations', { name: `A ${type}`, type })
    const first = await apiPost(page, '/organisations', { name: 'Aardvark', type: 'Company' })
    await apiPost(page, '/organisations', { name: 'Zeta', type: 'Company' })
    await apiPost(page, '/communication', {
      direction: 'sent',
      channel: 'email',
      parties: [{ type: 'organisation', id: first.id, role: 'to' }],
      subject: 'Hello',
    })
    // The names come first; the types and the last contacts after them.
    await page.route(/view=(overview|last-contacts)/, async (r) => {
      await new Promise((done) => setTimeout(done, 1500))
      await r.continue()
    })
    await page.goto('/organisations')
    const last = main(page).locator('[data-organisation]').filter({ hasText: 'Zeta' })
    await expect(last).toBeVisible()
    const was = (await last.boundingBox())!.y
    await expect(main(page).getByRole('button', { name: /^Law firms/ })).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect((await last.boundingBox())!.y).toBe(was)
  })

test('the sort of Organisations is not drawn where the types push it away, on a phone', async ({
  page,
}) => {
  await page.setViewportSize(PHONE)
  await registerFreshUser(page)
  for (const type of ['Law firm', 'Accountant', 'Charity'])
    await apiPost(page, '/organisations', { name: `A ${type}`, type })
  const types = gate()
  await page.route(/view=overview/, async (r) => {
    await types.wait
    await r.continue()
  })
  await page.goto('/organisations')
  await expect(main(page).locator('[data-total]').filter({ visible: true })).toHaveText('3')
  const sort = main(page).getByRole('button', { name: /^Sort/ })
  const places = await sort.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().x))
  types.open()
  await expect(main(page).getByRole('button', { name: /^Law firms/ })).toBeVisible()
  const stays = await sort.evaluate((el) => el.getBoundingClientRect().x)
  expect(places.filter((x) => x !== stays)).toEqual([])
})
