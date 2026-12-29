import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser } from './helpers'
import { undersized } from './targets'

const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Organisations' })

async function put(page: Page, path: string, data: object) {
  const res = await page.request.put(`/api/v1${path}`, {
    headers: { 'x-ctws-client': 'web' },
    data,
  })
  expect(res.ok(), `${path}: ${res.status()}`).toBe(true)
  return res.json()
}

/** Harbour & Lane, a law firm in London, with two people now, shortlisted in Find a lawyer. */
async function harbour(page: Page) {
  await registerFreshUser(page, '/organisations')
  const firm = await apiPost(page, '/organisations', {
    name: 'Harbour & Lane LLP',
    type: 'Law firm',
    city: 'London',
    website: 'https://harbour-lane.example',
  })
  await apiPost(page, '/organisations', { name: 'Morrow Legal', type: 'Law firm' })
  await apiPost(page, '/organisations', { name: 'Stripe', type: 'Company' })
  await apiPost(page, '/organisations', { name: 'Somewhere' })
  const sarah = await apiPost(page, '/people', { givenName: 'Sarah', familyName: 'Whitfield' })
  const james = await apiPost(page, '/people', { givenName: 'James', familyName: 'Okoro' })
  await put(page, `/people/${sarah.id}/roles`, {
    roles: [{ organisationId: firm.id, title: 'Partner' }],
  })
  await put(page, `/people/${james.id}/roles`, {
    roles: [{ organisationId: firm.id, title: 'Associate' }],
  })
  const lawyer = await makeProject(page, 'Find a lawyer')
  const stages = await put(page, `/projects/${lawyer}/stages`, {
    stages: [{ name: 'Contacted' }, { name: 'Shortlisted' }],
  })
  const shortlisted = (stages.stages as { id: string; name: string }[]).find(
    (s) => s.name === 'Shortlisted',
  )!
  const node = await makeTask(page, lawyer, 'Harbour & Lane', { stageId: shortlisted.id })
  await apiPost(page, '/relations', {
    from: { type: 'task', id: node },
    to: { type: 'organisation', id: firm.id },
  })
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    parties: [{ type: 'person', id: sarah.id, role: 'to' }],
    subject: 'Enquiry: review of our employment contracts',
  })
  return { firm, sarah, lawyer }
}

const listed = (page: Page) => page.getByRole('main').locator('[data-organisation]')
const touchChip = (page: Page) =>
  page.getByRole('main').getByRole('button', { name: /^In touch, last 30 days/ })
const block = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Organisations' })

test('the overview lists every organisation, A to Z as the sidebar has them', async ({ page }) => {
  await harbour(page)
  for (const name of ['腾讯', 'acorn', '3M', '阿里巴巴', 'Zed'])
    await apiPost(page, '/organisations', { name })
  await page.goto('/organisations')
  await expect(page.getByRole('main').locator('[data-total]:visible')).toHaveText('9')
  await expect(listed(page)).toHaveCount(9)
  const named = listed(page).locator('a[href^="/organisations/"] span[title]')
  // Chinese names by their pinyin among the rest: Ālǐ, Téngxùn.
  expect(await named.allInnerTexts()).toEqual([
    '阿里巴巴',
    'acorn',
    'Harbour & Lane LLP',
    'Morrow Legal',
    'Somewhere',
    'Stripe',
    '腾讯',
    'Zed',
    '3M',
  ])
  const letters = sidebar(page).getByRole('heading', { level: 3 })
  await expect(letters).toHaveText(['A', 'H', 'M', 'S', 'T', 'Z', '#'])
  const ids = (at: Locator, name: string) =>
    at.evaluateAll((all, name) => all.map((el) => el.getAttribute(name)), name)
  expect(await ids(listed(page), 'data-organisation')).toEqual(
    await ids(sidebar(page).locator('[data-organisation-row]'), 'data-organisation-row'),
  )

  // Sarah works there now: the message to her is an exchange with the firm.
  const firm = listed(page).filter({ hasText: 'Harbour & Lane LLP' })
  await expect(firm).toContainText('Find a lawyer')
  await expect(firm).toContainText('Shortlisted')
  await expect(firm).toContainText('Today')
  await expect(firm).toContainText('2 people')
  // No contact and nobody there: nothing said of either.
  await expect(listed(page).filter({ hasText: 'Morrow Legal' })).not.toContainText(
    /Today|Sent|Received|person|people/,
  )
})

/** An exchange with this organisation long ago. */
const longAgo = (page: Page, id: string) =>
  apiPost(page, '/communication', {
    direction: 'received',
    channel: 'email',
    parties: [{ type: 'organisation', id, role: 'from' }],
    subject: 'An old one',
    occurredAt: '2024-10-05T10:00:00.000Z',
  })

/** Someone new, with these roles there now. */
async function joins(page: Page, id: string, name: string, titles = ['Partner']) {
  const person = await apiPost(page, '/people', { givenName: name })
  const roles = titles.map((title) => ({ organisationId: id, title }))
  await put(page, `/people/${person.id}/roles`, { roles })
}

test('the last contact shows at any age, and being in touch lately hides an old one', async ({
  page,
}) => {
  await harbour(page)
  const old = await apiPost(page, '/organisations', { name: 'Old Friends', type: 'Law firm' })
  await longAgo(page, old.id)
  await page.goto('/organisations')
  const row = listed(page).filter({ hasText: 'Old Friends' })
  await expect(row).toContainText('Received')
  await expect(row).toContainText('Oct 5, 2024')
  // The chip counts those of late, and keeps them.
  await expect(touchChip(page)).toHaveText(/30 days\s*1$/)
  await touchChip(page).click()
  await expect(listed(page)).toHaveCount(1)
  await expect(listed(page)).toContainText('Harbour & Lane LLP')
})

test('from an organisation’s page, All keeps the filter it was opened with', async ({ page }) => {
  await harbour(page)
  await page.goto('/organisations?touch=30')
  await listed(page).getByRole('link', { name: 'Harbour & Lane LLP' }).click()
  await expect(page).toHaveURL(/\/organisations\/[^/?]+/)
  // On to another from the sidebar, and back to them all.
  await sidebar(page).getByRole('link', { name: 'Stripe' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Stripe' })).toBeVisible()
  await sidebar(page).getByRole('link', { name: 'All', exact: true }).click()
  await expect(page).toHaveURL(/\/organisations\?touch=30$/)
  await expect(listed(page)).toHaveCount(1)
})

test('editing an organisation keeps the filter it was opened with, saved or cancelled', async ({
  page,
}) => {
  await harbour(page)
  await page.goto('/organisations?touch=30')
  await listed(page).getByRole('link', { name: 'Harbour & Lane LLP' }).click()
  const main = page.getByRole('main')
  for (const leave of ['Cancel', 'Save']) {
    await main.getByRole('link', { name: 'Edit', exact: true }).click()
    await expect(page).toHaveURL(/\/organisations\/[^/?]+\/edit\?touch=30$/)
    if (leave === 'Cancel') await main.getByRole('link', { name: leave }).click()
    else {
      await main.getByRole('textbox', { name: 'Name' }).fill('Harbour Lane')
      await main.getByRole('button', { name: leave }).click()
    }
    await expect(page).toHaveURL(/\/organisations\/[^/?]+\?touch=30$/)
  }
  await sidebar(page).getByRole('link', { name: 'All', exact: true }).click()
  await expect(page).toHaveURL(/\/organisations\?touch=30$/)
  await expect(listed(page)).toHaveCount(1)
})

for (const [where, width] of [
  ['side panel', 1440],
  ['phone sheet', 390],
] as const)
  test(`Edit in the ${where} keeps the filter it was opened with`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const { firm } = await harbour(page)
    await page.goto(`/organisations?type=Law+firm&touch=30&inspect=organisation:${firm.id}`)
    const panel = page.getByRole('complementary', { name: 'Inspector' })
    await panel.getByRole('button', { name: 'Edit', exact: true }).click()
    await expect(page).toHaveURL(
      new RegExp(`/organisations/${firm.id as string}/edit\\?type=Law\\+firm&touch=30$`),
    )
    await page.getByRole('main').getByRole('link', { name: 'Cancel' }).click()
    await expect(page).toHaveURL(
      new RegExp(`/organisations/${firm.id as string}\\?type=Law\\+firm&touch=30$`),
    )
  })

test('Open full page in the side panel keeps the filter it was opened with', async ({ page }) => {
  const { firm, sarah } = await harbour(page)
  const full = page
    .getByRole('complementary', { name: 'Inspector' })
    .getByRole('button', { name: 'Open full page' })
  await page.goto(`/organisations?type=Law+firm&touch=30&inspect=organisation:${firm.id}`)
  await full.click()
  await expect(page).toHaveURL(
    new RegExp(`/organisations/${firm.id as string}\\?type=Law\\+firm&touch=30$`),
  )
  // Another kind's page has no such filter to go on with.
  await page.goto(`/organisations?type=Law+firm&touch=30&inspect=person:${sarah.id}`)
  await full.click()
  await expect(page).toHaveURL(`/people/${sarah.id}`)
})

for (const [where, width] of [
  ['side panel', 1440],
  ['phone sheet', 390],
] as const)
  test(`the ${where}’s links to the whole page keep the filter`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const { firm } = await harbour(page)
    for (const givenName of ['Ada', 'Ben', 'Cleo', 'Dev']) {
      const person = await apiPost(page, '/people', { givenName, familyName: 'Marsh' })
      await put(page, `/people/${person.id}/roles`, { roles: [{ organisationId: firm.id }] })
    }
    const panel = page.getByRole('complementary', { name: 'Inspector' })
    for (const name of ['All 6', 'Everything with Harbour & Lane LLP']) {
      await page.goto(`/organisations?type=Law+firm&touch=30&inspect=organisation:${firm.id}`)
      await panel.getByRole('link', { name }).click()
      await expect(page).toHaveURL(
        new RegExp(`/organisations/${firm.id as string}\\?type=Law\\+firm&touch=30$`),
      )
    }
  })

test('a row of the list keeps the type and the filter', async ({ page }) => {
  const { firm } = await harbour(page)
  await page.goto('/organisations?type=Law+firm&touch=30')
  await listed(page).getByRole('link', { name: 'Harbour & Lane LLP' }).click()
  await expect(page).toHaveURL(
    new RegExp(`/organisations/${firm.id as string}\\?type=Law\\+firm&touch=30$`),
  )
  await expect(sidebar(page).locator('[data-organisation-row]')).toHaveCount(2)
})

test('on a phone the way back to the list keeps the type and the filter', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { firm } = await harbour(page)
  const book = await apiPost(page, '/reading', { kind: 'book', title: 'The C book' })
  const back = (name: string) =>
    page.getByRole('main').getByRole('link', { name, exact: true }).first()
  // Another kind's list has no such filter.
  await page.goto(`/reading/${book.id}?type=Law+firm&touch=30`)
  await expect(back('Reading')).toHaveAttribute('href', '/reading')
  await page.goto(`/organisations/${firm.id}?type=Law+firm&touch=30`)
  await back('Organisations').click()
  await expect(page).toHaveURL(/\/organisations\?type=Law\+firm&touch=30$/)
  await expect(listed(page)).toHaveCount(1)
})

test('who is there now is counted without any contact, each person once', async ({ page }) => {
  await harbour(page)
  const quiet = await apiPost(page, '/organisations', { name: 'Quiet Partners' })
  await joins(page, quiet.id, 'Lena', ['Partner', 'Trustee'])
  await page.goto('/organisations')
  const row = listed(page).filter({ hasText: 'Quiet Partners' })
  await expect(row).toContainText('1 person')
  await expect(row).not.toContainText(/Sent|Received/)
})

test('a message logged and a role ended show on the overview without a reload', async ({
  page,
}) => {
  await harbour(page)
  await page.goto('/organisations')
  const row = (name: string) => listed(page).filter({ hasText: name })
  await expect(row('Harbour & Lane LLP')).toContainText('2 people')
  await expect(touchChip(page)).toHaveText(/30 days\s*1$/)
  await expect(row('Morrow Legal')).not.toContainText('Sent')

  // The form opens beside the overview, which stays.
  await page.keyboard.press('n')
  await page.keyboard.press('x')
  const form = page.getByRole('dialog', { name: 'Log a message' })
  await form.getByRole('combobox', { name: 'To' }).fill('morrow')
  await form.getByRole('option', { name: 'Morrow Legal' }).click()
  await form.getByRole('textbox', { name: 'Subject' }).fill('Fees')
  await form.getByRole('button', { name: /^Log message/ }).click()
  await expect(form).toHaveCount(0)
  await expect(row('Morrow Legal')).toContainText('Sent')
  await expect(touchChip(page)).toHaveText(/30 days\s*2$/)

  await row('Harbour & Lane LLP').getByRole('link', { name: 'Harbour & Lane LLP' }).click()
  await page
    .getByRole('region', { name: 'People' })
    .getByRole('link', { name: /James Okoro/ })
    .click()
  await page.getByRole('main').getByRole('link', { name: 'Edit', exact: true }).click()
  await page.getByRole('button', { name: 'Role 1 to: now. Set an end' }).click()
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect(page).toHaveURL(/\/people\/[^/]+$/)
  await page
    .getByRole('navigation', { name: 'Modules' })
    .getByRole('link', { name: 'Organisations' })
    .click()
  await expect(row('Harbour & Lane LLP')).toContainText('1 person')
})

test('a project and its stage show without any contact', async ({ page }) => {
  const { lawyer } = await harbour(page)
  const quiet = await apiPost(page, '/organisations', { name: 'Quiet Partners' })
  const node = await makeTask(page, lawyer, 'Quiet Partners')
  await apiPost(page, '/relations', {
    from: { type: 'task', id: node },
    to: { type: 'organisation', id: quiet.id },
  })
  await page.goto('/organisations')
  await expect(listed(page).filter({ hasText: 'Quiet Partners' })).toContainText('Find a lawyer')
})

test('a type and being in touch narrow the list together, and the address keeps both', async ({
  page,
}) => {
  await harbour(page)
  await page.goto('/organisations')
  const types = page.getByRole('main').getByRole('group', { name: 'Type' })
  const type = (name: string) => types.getByRole('button', { name, exact: true })
  await expect(type('All 4')).toBeVisible()
  await expect(type('Companies 1')).toBeVisible()
  await expect(type('Other 1')).toBeVisible()
  const chip = touchChip(page)
  await expect(chip).toHaveAttribute('aria-pressed', 'false')
  await expect(chip).toHaveText(/30 days\s*1$/)

  await type('Law firms 2').click()
  await expect(page).toHaveURL(/\/organisations\?type=Law\+firm$/)
  await expect(listed(page)).toHaveCount(2)
  await expect(sidebar(page).getByRole('link', { name: 'Morrow Legal' })).toBeVisible()
  await expect(sidebar(page).getByRole('link', { name: 'Stripe' })).toHaveCount(0)

  await chip.click()
  await expect(page).toHaveURL(/\?type=Law\+firm&touch=30$/)
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('main').getByRole('status')).toContainText('1 of 4 organisations')
  await expect(listed(page)).toHaveCount(1)
  await expect(listed(page)).toContainText('Harbour & Lane LLP')
  // The sidebar follows the type alone.
  await expect(sidebar(page).getByRole('link', { name: 'Morrow Legal' })).toBeVisible()
  // Each type counts what pressing it would show now, one with nothing too.
  await expect(type('All 1')).toBeVisible()
  await expect(type('Law firms 1')).toHaveAttribute('aria-pressed', 'true')
  await expect(type('Other 0')).toBeVisible()
  await page.reload()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expect(listed(page)).toHaveCount(1)

  await type('Companies 0').click()
  await expect(page).toHaveURL(/\?type=Company&touch=30$/)
  await expect(block(page)).toContainText('No companies in touch in the last 30 days.')
  await type('All 1').click()
  await expect(page).toHaveURL(/\/organisations\?touch=30$/)
  await expect(listed(page)).toHaveCount(1)

  await type('Companies 0').click()
  await expect(block(page)).toContainText('No companies in touch in the last 30 days.')
  await block(page).getByRole('button', { name: 'Clear filters' }).click()
  await expect(page).toHaveURL(/\/organisations$/)
  await expect(listed(page)).toHaveCount(4)
  await chip.click()
  await expect(listed(page)).toHaveCount(1)
  await chip.click()
  await expect(page).toHaveURL(/\/organisations$/)
  await expect(listed(page)).toHaveCount(4)
})

test('a type picked in the sidebar leaves being in touch as it was', async ({ page }) => {
  await harbour(page)
  await page.goto('/organisations?touch=30')
  await expect(listed(page)).toHaveCount(1)
  await sidebar(page).getByRole('link', { name: 'Law firms' }).click()
  await expect(page).toHaveURL(/\?type=Law\+firm&touch=30$/)
  await expect(touchChip(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(listed(page)).toHaveCount(1)
  // Its own list follows the type alone.
  await expect(sidebar(page).locator('[data-organisation-row]')).toHaveCount(2)
  await sidebar(page).getByRole('link', { name: 'All', exact: true }).click()
  await expect(page).toHaveURL(/\/organisations\?touch=30$/)
})

test('on a phone a card is as tall as what it says, and no chip’s touch area meets another’s', async ({
  page,
}) => {
  const { lawyer } = await harbour(page)
  const node = await makeTask(page, lawyer, 'Morrow Legal')
  const morrow = (
    await (await page.request.get('/api/v1/organisations')).json()
  ).organisations.find((o: { name: string }) => o.name === 'Morrow Legal')
  await apiPost(page, '/relations', {
    from: { type: 'task', id: node },
    to: { type: 'organisation', id: morrow.id },
  })
  // Somebody there and no contact: alone, and over a project's line.
  for (const name of ['Quiet Partners', 'Ruiz Chambers']) {
    const { id } = await apiPost(page, '/organisations', { name })
    await joins(page, id, 'Lena')
    if (name === 'Quiet Partners') continue
    await apiPost(page, '/relations', {
      from: { type: 'task', id: await makeTask(page, lawyer, name) },
      to: { type: 'organisation', id },
    })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/organisations')
  const height = async (name: string) =>
    (await listed(page).filter({ hasText: name }).boundingBox())!.height
  await expect(listed(page).filter({ hasText: 'Harbour & Lane LLP' })).toContainText('Today')
  // Each with its line under it, but the last.
  expect(await height('Stripe')).toBe(44)
  expect(await height('Morrow Legal')).toBe(81)
  expect(await height('Harbour & Lane LLP')).toBe(111)
  expect(await height('Quiet Partners')).toBe(81)
  expect(await height('Ruiz Chambers')).toBe(111)
  // The count keeps its place at the right, whatever is missing beside it.
  const right = async (name: string, words: string) => {
    const box = (await listed(page)
      .filter({ hasText: name })
      .getByText(words, { exact: true })
      .boundingBox())!
    return Math.round(box.x + box.width)
  }
  expect(await right('Quiet Partners', '1 person')).toBe(
    await right('Harbour & Lane LLP', '2 people'),
  )
  // The project's touch area reaches up to the name, and stops short of its mark and its words.
  const card = listed(page).filter({ hasText: 'Morrow Legal' })
  const uncovered = await card.getByRole('link', { name: 'Morrow Legal' }).evaluate((name) =>
    [...name.children].every((part) => {
      const { left, right, bottom } = part.getBoundingClientRect()
      return [left + 2, (left + right) / 2, right - 2].every((x) =>
        name.contains(document.elementFromPoint(x, bottom - 1)),
      )
    }),
  )
  expect(uncovered).toBe(true)

  // The filters are one line that moves sideways, each a finger high.
  const chips = page.getByRole('main').getByRole('group', { name: 'Filters' }).getByRole('button')
  const rows = await chips.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().y))
  expect(new Set(rows).size).toBe(1)
  expect(await undersized(page)).toEqual([])
})

test('a last contact in another year keeps to its line and its column', async ({ page }) => {
  await harbour(page)
  // A year and more on, by the clock the server gives the page.
  await page.route('**/api/v1/auth/me', async (route) => {
    const answer = await route.fetch()
    const me = await answer.json()
    const now = new Date(Date.parse(me.now) + 400 * 86_400_000).toISOString()
    await route.fulfill({ response: answer, json: { ...me, now, clockPinned: true } })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/organisations')
  const firm = listed(page).filter({ hasText: 'Harbour & Lane LLP' })
  const day = firm.getByText(/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/)
  const box = (await day.boundingBox())!
  expect(box.height).toBeLessThan(24)
  expect(box.x + box.width).toBeLessThan((await firm.getByText('2 people').boundingBox())!.x)
})

test('on the narrowest phone the day keeps to one line beside a long stage', async ({ page }) => {
  await harbour(page)
  const visa = await makeProject(page, 'Visa')
  const { stages } = await put(page, `/projects/${visa}/stages`, {
    stages: [{ name: 'Waiting for documents' }],
  })
  const old = await apiPost(page, '/organisations', { name: 'Old Friends' })
  await longAgo(page, old.id)
  await joins(page, old.id, 'Lena')
  const node = await makeTask(page, visa, 'Old Friends', { stageId: stages[0].id })
  await apiPost(page, '/relations', {
    from: { type: 'task', id: node },
    to: { type: 'organisation', id: old.id },
  })
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/organisations')
  const row = listed(page).filter({ hasText: 'Old Friends' })
  await expect(row).toContainText('Waiting for documents')
  const day = (await row.getByText('Oct 5, 2024').boundingBox())!
  expect(day.height).toBeLessThan(24)
  // Nor does the mark before it give way.
  const mark = row.getByText('Received').locator('..')
  expect((await mark.boundingBox())!.width).toBe(24)
  expect(day.x + day.width).toBeLessThan((await row.getByText('1 person').boundingBox())!.x)
  expect((await row.boundingBox())!.height).toBe(111)
})

test('a panel over the list takes none of its columns', async ({ page }) => {
  const { sarah } = await harbour(page)
  await page.setViewportSize({ width: 1300, height: 800 })
  await page.goto(`/organisations?inspect=person:${sarah.id as string}`)
  const firm = listed(page).filter({ hasText: 'Harbour & Lane LLP' })
  await expect(firm.getByText('Today')).toBeVisible()
  await expect(firm.getByText('Shortlisted')).toBeVisible()
  const stage = (await firm.getByText('Shortlisted').boundingBox())!
  const wide = (await firm.getByRole('link', { name: 'Find a lawyer' }).boundingBox())!
  expect(wide.x + wide.width).toBeLessThan(stage.x)
})

test('without the last contacts the list still shows, and says what it lacks', async ({ page }) => {
  await harbour(page)
  let fails = true
  await page.route('**/api/v1/communication?view=last-contacts', (r) =>
    fails ? r.fulfill({ status: 500, json: {} }) : r.fallback(),
  )
  await page.goto('/organisations')
  await expect(listed(page)).toHaveCount(4)
  await expect(block(page).getByRole('alert')).toContainText('Couldn’t load the last contacts.')
  await expect(touchChip(page)).toHaveText(/30 days$/)
  // Who is there does not hang on it.
  await expect(listed(page).filter({ hasText: 'Harbour & Lane LLP' })).toContainText('2 people')
  // Pressed, it cannot say who was: not that nobody was.
  await touchChip(page).click()
  await expect(touchChip(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(block(page).getByRole('alert')).toBeVisible()
  await expect(block(page)).not.toContainText('No organisations')
  fails = false
  await block(page).getByRole('button', { name: 'Try again' }).click()
  await expect(listed(page)).toHaveCount(1)
  await expect(page.getByRole('main').getByRole('status')).toContainText('1 of 4 organisations')
})

test('an organisation’s page says what it is, who is there and where it stands', async ({
  page,
}) => {
  const { firm, lawyer } = await harbour(page)
  await sidebar(page).getByRole('link', { name: 'Harbour & Lane LLP' }).click()
  await expect(page).toHaveURL(new RegExp(`/organisations/${firm.id as string}$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Harbour & Lane LLP' })).toBeVisible()
  const main = page.getByRole('main')
  await expect(main).toContainText('Law firm')

  const about = page.getByRole('region', { name: 'About' })
  await expect(about.getByRole('link', { name: 'harbour-lane.example' })).toHaveAttribute(
    'href',
    'https://harbour-lane.example/',
  )
  await expect(about).toContainText('London')

  const people = page.getByRole('region', { name: 'People' })
  await expect(people).toContainText('2 now')
  await expect(people.getByRole('link', { name: /Sarah Whitfield\s*Partner/ })).toBeVisible()
  await expect(people.getByRole('link', { name: /James Okoro\s*Associate/ })).toBeVisible()

  const projects = page.getByRole('region', { name: 'In projects' })
  await expect(projects.getByRole('link', { name: 'Find a lawyer' })).toHaveAttribute(
    'href',
    `/projects/${lawyer}`,
  )
  await expect(projects).toContainText('Shortlisted')

  // What was said with Sarah while she works there, and where its node moved.
  const timeline = page.getByRole('region', { name: 'Timeline' })
  const message = timeline.locator('[data-timeline-entry="message"]')
  await expect(message).toContainText('Enquiry: review of our employment contracts')
  await expect(message).toContainText('To Sarah Whitfield')
  await expect(timeline).toContainText(
    /Stage set to\s*(Stage )?Shortlisted in\s*\S*\s*Find a lawyer/,
  )
  await expect(timeline).toContainText('Added')
  await timeline.getByRole('tab', { name: 'Changes' }).click()
  await expect(message).toHaveCount(0)
  await expect(timeline).toContainText(
    /Stage set to\s*(Stage )?Shortlisted in\s*\S*\s*Find a lawyer/,
  )
  await timeline.getByRole('tab', { name: 'Messages' }).click()
  await expect(message).toHaveCount(1)
  await expect(timeline).not.toContainText('Added')

  // The filters are tabs over the entries: one Tab stop, the arrows switching.
  const tabs = timeline.getByRole('tablist', { name: 'Show' }).getByRole('tab')
  await expect(tabs.and(page.locator('[tabindex="0"]'))).toHaveCount(1)
  const shown = await tabs.first().getAttribute('aria-controls')
  await expect(page.locator(`[id="${shown!}"]`)).toContainText('Enquiry')
  await timeline.getByRole('tab', { name: 'Messages' }).focus()
  await page.keyboard.press('ArrowLeft')
  await expect(timeline.getByRole('tab', { name: 'All' })).toBeFocused()
  await expect(timeline.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
  await expect(timeline).toContainText('Added')
  // Tab goes from the chosen tab to what it shows.
  await page.keyboard.press('Tab')
  await expect(page.locator(`[id="${shown!}"]`)).toBeFocused()
  await expect(page.locator(`[id="${shown!}"]`)).toHaveRole('tabpanel')
})

test('N O writes one down on a page of its own, and Edit changes it', async ({ page }) => {
  await registerFreshUser(page, '/organisations')
  await apiPost(page, '/organisations', { name: 'Morrow Legal', type: 'Law firm' })
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible()
  await page.keyboard.press('n')
  await page.keyboard.press('o')
  await expect(page).toHaveURL(/\/organisations\/new$/)
  const name = page.getByRole('textbox', { name: 'Name', exact: true })
  await expect(name).toBeFocused()

  // Only the name is needed, and saying nothing says so.
  await page.getByRole('button', { name: /^Create organisation/ }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'needs a name' })).toBeVisible()

  await name.fill('Clifford Rowe LLP')
  // A type used before is one press.
  await page
    .getByRole('group', { name: 'Types used so far' })
    .getByRole('button', { name: 'Law firm' })
    .click()
  await page.getByRole('textbox', { name: 'Website' }).fill('clifford-rowe.example')
  await page.getByRole('textbox', { name: 'Notes' }).press('Control+Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Clifford Rowe LLP' })).toBeVisible()
  await expect(page.getByRole('main')).toContainText('Law firm')
  await expect(
    page
      .getByRole('region', { name: 'About' })
      .getByRole('link', { name: 'clifford-rowe.example' }),
  ).toHaveAttribute('href', 'https://clifford-rowe.example/')

  await page.getByRole('link', { name: 'Edit' }).click()
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Clifford Rowe')
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Clifford Rowe' })).toBeVisible()
  await expect(sidebar(page).getByRole('link', { name: 'Clifford Rowe' })).toBeVisible()
})

test('deleting one says who loses a role there, and the people stay', async ({ page }) => {
  const { firm } = await harbour(page)
  await page.goto(`/organisations/${firm.id as string}/edit`)
  await page.getByRole('button', { name: 'Delete Harbour & Lane LLP' }).click()
  await expect(page.getByText('2 people lose a role there')).toBeVisible()
  await page.getByRole('button', { name: 'Delete Harbour & Lane LLP' }).last().click()
  await expect(page).toHaveURL(/\/organisations$/)
  await expect(sidebar(page).getByRole('link', { name: 'Harbour & Lane LLP' })).toHaveCount(0)
  await page.goto('/people')
  await expect(
    page.getByRole('navigation', { name: 'People' }).getByRole('link', { name: 'Sarah Whitfield' }),
  ).toBeVisible()
})

test('in the inspector, more than five projects have their number and a way to them all', async ({
  page,
}) => {
  await registerFreshUser(page, '/organisations')
  const firm = await apiPost(page, '/organisations', { name: 'Harbour & Lane LLP' })
  for (let n = 1; n <= 6; n++) {
    const task = await makeTask(page, await makeProject(page, `Project ${n}`), 'Ask the lawyer')
    await apiPost(page, '/relations', {
      from: { type: 'task', id: task },
      to: { type: 'organisation', id: firm.id },
    })
  }
  await page.goto(`/today?inspect=organisation:${firm.id}`)
  const projects = page.getByLabel('Inspector').getByRole('region', { name: 'In projects' })
  await expect(projects.getByRole('heading')).toHaveText('In projects6')
  await expect(projects.getByRole('listitem')).toHaveCount(5)
  await projects.getByRole('link', { name: 'All 6' }).click()
  await expect(page).toHaveURL(new RegExp(`/organisations/${firm.id as string}$`))
  await expect(
    page.getByRole('region', { name: 'In projects' }).getByRole('link', { name: /^Project \d$/ }),
  ).toHaveCount(6)
})

test('the address of one merged into another leads to the one that stayed', async ({ page }) => {
  await registerFreshUser(page, '/organisations')
  const gone = await apiPost(page, '/organisations', { name: 'Stripe' })
  const kept = await apiPost(page, '/organisations', { name: 'Stripe Inc.' })
  await apiPost(page, `/organisations/${gone.id}/merge`, { into: kept.id })
  await page.goto(`/organisations/${gone.id}`)
  await expect(page.getByRole('main').getByRole('heading', { name: 'Stripe Inc.' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/organisations/${kept.id}$`))

  await page.goto(`/organisations?inspect=organisation:${gone.id}`)
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('Stripe Inc.')
})
