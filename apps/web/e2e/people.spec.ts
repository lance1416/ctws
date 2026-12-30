import { expect, test, type Page } from '@playwright/test'
import {
  apiPost,
  editCircles,
  lunarYear,
  makeProject,
  pickLunarDay,
  pickOne,
  registerFreshUser,
  renameThing,
  WEB,
} from './helpers'

/**
 * A person's page reads them and changes them; New person writes one down. Each way to reach them is a link,
 * phones are grouped as their country writes them and stored as E.164, and a city is picked from
 * the server's list.
 */
const add = (page: Page, data: Record<string, unknown>) => apiPost(page, '/people', data)
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'People' })
const contact = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Details' })

/** New person, with a name typed. */
async function write(page: Page, name = '陈颖') {
  await page.goto('/people/new')
  await page.getByRole('textbox', { name: 'Given name', exact: true }).fill(name)
}
const create = (page: Page) => page.getByRole('button', { name: /^Create person/ })
const created = (page: Page) =>
  page.waitForRequest(
    (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/people',
  )

test('a person keeps several addresses, and each one is a link', async ({ page }) => {
  await registerFreshUser(page, '/people')
  const made = await add(page, {
    name: '陈颖',
    channels: [
      { kind: 'email', value: 'ying@acme.test', label: '工作' },
      { kind: 'phone', value: '+86 138 0000 0000' },
      { kind: 'url', value: 'github.com/ying' },
    ],
  })
  await page.goto(`/people/${made.id}`)
  await expect(contact(page).getByRole('link', { name: 'ying@acme.test' })).toHaveAttribute(
    'href',
    'mailto:ying@acme.test',
  )
  // The spacing a person writes a number with is not what a dialler takes.
  await expect(contact(page).getByRole('link', { name: '+86 138 0000 0000' })).toHaveAttribute(
    'href',
    'tel:+8613800000000',
  )
  // A bare host would otherwise link inside the app and go nowhere.
  await expect(contact(page).getByRole('link', { name: 'github.com/ying' })).toHaveAttribute(
    'href',
    'https://github.com/ying',
  )
  await expect(contact(page)).toContainText('工作')
})

test('a name the server refuses is said with why, and is not lost', async ({ page }) => {
  await registerFreshUser(page, '/people')
  const made = await add(page, { name: 'Refused' })
  await page.goto(`/people/${made.id}`)
  await page.route(`**/api/v1/people/${made.id}`, (r) =>
    r.request().method() === 'PATCH'
      ? r.fulfill({
          status: 400,
          contentType: 'application/problem+json',
          body: JSON.stringify({
            type: 'about:blank',
            title: 'Bad Request',
            status: 400,
            detail: 'That name is too long',
          }),
        })
      : r.continue(),
  )
  await renameThing(page, 'Refused again')
  const said = page.getByRole('alert').filter({ hasText: 'That name is too long' })
  await expect(said).toContainText('Refused again')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Refused')
})

test('the sidebar lists everyone under the letter they are filed under, in pinyin order', async ({
  page,
}) => {
  await registerFreshUser(page, '/people')
  for (const name of ['王五', '李四', '张三', 'Lena Fischer', 'Ada Lovelace'])
    await add(page, { name })
  await page.reload()

  // Li is l, Wang is w, Zhang is z; Fischer is filed under F, Lovelace under L.
  await expect(sidebar(page).getByRole('heading', { level: 3 })).toHaveText(['F', 'L', 'W', 'Z'])
  await expect(
    sidebar(page).getByRole('region', { name: 'L' }).locator('[data-person-row]'),
  ).toHaveText([/李四/, /Ada Lovelace/])
  // A row is the way to the person, and says so while they are open.
  const li = sidebar(page).getByRole('link', { name: /李四/ })
  await li.click()
  await expect(page.getByRole('heading', { level: 1, name: '李四' })).toBeVisible()
  await expect(li).toHaveAttribute('aria-current', 'page')
})

test('Disconnect takes off someone on a project and connected to it too, and Undo brings both back', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'Job hunt')
  const priya = await add(page, { name: 'Priya Nair' })
  const id = priya.id as string
  await page.request.patch(`/api/v1/people/${id}`, { headers: WEB, data: { projectIds: [pid] } })
  await apiPost(page, '/relations', {
    from: { type: 'project', id: pid },
    to: { type: 'person', id },
    note: 'my recruiter',
  })
  /** What the server holds: on the project, and each line of why of a link to it. */
  const held = async () => {
    const person = await (await page.request.get(`/api/v1/people/${id}`)).json()
    const links = await (await page.request.get(`/api/v1/relations?type=person&id=${id}`)).json()
    return {
      on: (person as { projects: { id: string }[] }).projects.map((p) => p.id),
      why: (links as { groups: { items: { note: string | null }[] }[] }).groups.flatMap((g) =>
        g.items.map((i) => i.note),
      ),
    }
  }

  await page.goto(`/projects/${pid}`)
  const people = page
    .getByRole('region', { name: 'Connections' })
    .getByRole('group', { name: 'People' })
  await people.getByRole('button', { name: 'More for Priya Nair' }).click()
  await page.getByRole('menuitem', { name: 'Disconnect' }).click()
  await expect.poll(held).toEqual({ on: [], why: [] })
  await expect(people).toHaveCount(0)

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(held).toEqual({ on: [pid], why: ['my recruiter'] })
  await expect(people.getByText('Priya Nair')).toHaveCount(1)
})

test('search reaches a person by their address, from the shell box', async ({ page }) => {
  await registerFreshUser(page, '/')
  await add(page, { name: '陈颖', channels: [{ kind: 'email', value: 'ying@acme.test' }] })

  await page.getByRole('button', { name: /^Search everything/ }).click()
  await page.getByRole('combobox', { name: 'Search' }).fill('acme.test')
  await expect(
    page.getByRole('dialog', { name: 'Search' }).getByRole('option').filter({ hasText: '陈颖' }),
  ).toHaveCount(1)
})

test('Cancel drops what was typed and writes nothing', async ({ page }) => {
  await registerFreshUser(page, '/people')
  // What the form could write: the person. An account that has not kept a theme yet writes the
  // browser's on a page load, which is not this form's.
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/api/v1/people'))
      writes.push(`${r.method()} ${r.url()}`)
  })
  await write(page)
  await page.getByRole('link', { name: 'Cancel' }).click()
  // Unsaved, so leaving asks first.
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(page).toHaveURL(/\/people$/)
  expect(writes, 'Cancel 不该写任何东西').toEqual([])
})

test('leaving New person for another person asks first, and then shows them', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await add(page, { name: 'Bea Beta' })
  await write(page)
  await sidebar(page)
    .getByRole('link', { name: /Bea Beta/ })
    .click()
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Bea Beta' })).toBeVisible()
  await expect(page.getByRole('form')).toHaveCount(0)
})

test('a new person the server refuses says why, with the form still filled in', async ({
  page,
}) => {
  await registerFreshUser(page, '/people')
  await page.route('**/api/v1/people', (r) =>
    r.request().method() === 'POST'
      ? r.fulfill({
          status: 400,
          contentType: 'application/problem+json',
          body: JSON.stringify({
            type: 'about:blank',
            title: 'Bad Request',
            status: 400,
            detail: 'That name is too long',
          }),
        })
      : r.continue(),
  )
  await page
    .getByRole('main')
    .getByRole('button', { name: /^New person/ })
    .click()
  await expect(page).toHaveURL(/\/people\/new$/)
  await page.getByRole('textbox', { name: 'Given name', exact: true }).fill('Refused person')
  await page.getByRole('button', { name: /^Create person/ }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'That name is too long' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Given name', exact: true })).toHaveValue(
    'Refused person',
  )
})

test('a new person can have a birthday and a circle, sent in one request', async ({ page }) => {
  await registerFreshUser(page, '/people')
  const res = await page.request.put('/api/v1/people/circles', {
    data: { circles: [{ name: 'Family' }] },
    headers: { 'x-ctws-client': 'web' },
  })
  const family = ((await res.json()) as { circles: { id: string }[] }).circles[0]!.id
  await page.goto('/people/new')
  await page.getByRole('textbox', { name: 'Given name', exact: true }).fill('外婆')
  // The birthday starts folded: a person is often just a name, and empty fields read as bad data.
  await lunarYear(page, '1944')
  await pickLunarDay(page, '十二月', '三十')
  await page.getByRole('button', { name: 'Family' }).click()

  const posted = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/people',
  )
  await page.getByRole('button', { name: /^Create person/ }).click()
  expect((await posted).request().postDataJSON()).toMatchObject({
    givenName: '外婆',
    circleIds: [family],
    birthday: { calendar: 'lunar', year: 1944, month: 12, day: 30 },
  })
})

/**
 * A long address goes on to the next line, never widening the values or the page: measured
 * once the page has settled (two reads the same), not on whichever frame happens to come first.
 */
test('a very long link is whole on the page, and the values do not widen at all', async ({
  page,
}) => {
  await registerFreshUser(page, '/people')
  const short = await add(page, {
    name: '短的',
    channels: [{ kind: 'email', value: 'a@b.test', label: null }],
  })
  const long = await add(page, {
    name: '长的',
    channels: [
      {
        kind: 'url',
        value: 'https://sites.google.com/site/hamzawaseem/home/publications-and-talks-2026',
        label: null,
      },
    ],
  })
  await page.setViewportSize({ width: 1280, height: 900 })
  const profile = page.getByRole('main').getByRole('region', { name: 'Details' })
  /** The profile's width once two reads 100 ms apart agree: the layout has stopped moving. */
  const settledWidth = async () => {
    let last = -1
    await expect
      .poll(async () => {
        const now = Math.round((await profile.boundingBox())!.width)
        const same = now === last
        last = now
        return same
      })
      .toBe(true)
    return last
  }
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

  await page.goto(`/people/${short.id}`)
  await expect(contact(page)).toContainText('a@b.test')
  const narrow = await settledWidth()

  await page.goto(`/people/${long.id}`)
  const link = contact(page).locator('[data-channel="url"]')
  await expect(link).toContainText('sites.google.com')
  expect(await settledWidth()).toBe(narrow)
  expect(await overflow()).toBeLessThanOrEqual(0)
  // The address itself is whole, and its right edge stays inside them.
  const cut = await link.evaluate((a) => ({
    overflows: a.scrollWidth > a.clientWidth,
    right: Math.round(a.getBoundingClientRect().right),
    edge: Math.round(a.closest('section')!.getBoundingClientRect().right),
  }))
  expect(cut.overflows).toBe(false)
  expect(cut.right).toBeLessThanOrEqual(cut.edge)

  // In a narrow window, a horizontal scrollbar is the first sign of a break.
  await page.setViewportSize({ width: 420, height: 900 })
  await expect(page.getByRole('main').locator('[data-channel="url"]')).toBeVisible()
  await expect.poll(overflow).toBeLessThanOrEqual(0)
})

test('a person has a page at their address, and Back leaves it', async ({ page }) => {
  await registerFreshUser(page, '/people')
  const made = await add(page, { name: '陈颖' })
  await page.reload()
  await sidebar(page).getByRole('link', { name: /陈颖/ }).click()
  await expect(page).toHaveURL(new RegExp(`/people/${made.id}$`))
  await expect(page.getByRole('heading', { level: 1, name: '陈颖' })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/people$/)
})

/** Addresses group as email, then phone, then link; written order holds only within a kind. */
test('addresses group by kind, not by the order they were written', async ({ page }) => {
  await registerFreshUser(page, '/people')
  const made = await add(page, {
    name: '陈颖',
    channels: [
      { kind: 'email', value: 'first@acme.test' },
      { kind: 'url', value: 'acme.test/ying' },
      { kind: 'email', value: 'second@acme.test' },
      { kind: 'phone', value: '+86 139 0000 1234' },
      { kind: 'url', value: 'github.com/ying' },
    ],
  })
  await page.goto(`/people/${made.id}`)
  await expect(contact(page).getByRole('group', { name: /^(Email|Phone|Link)$/ })).toHaveText([
    /^Email/,
    /^Email/,
    /^Phone/,
    /^Link/,
    /^Link/,
  ])
  // Within a kind, the one written first stays first; a link shows host and path.
  await expect(contact(page).locator('a[data-channel]')).toHaveText([
    'first@acme.test',
    'second@acme.test',
    '+86 139 0000 1234',
    'acme.test/ying',
    'github.com/ying',
  ])
})

test('a way to reach someone starts empty, and every box has its name over it', async ({
  page,
}) => {
  await registerFreshUser(page, '/people')
  await write(page)
  const ways = page.getByRole('region', { name: 'Ways to reach them' })
  await expect(ways.getByRole('textbox', { name: 'Email' })).toHaveValue('')
  for (const name of ['Type', 'Email', 'Label'])
    await expect(ways.getByText(name, { exact: true }).first()).toBeVisible()
  await pickOne(ways, 'Type', 'Phone')
  await expect(ways.getByRole('textbox', { name: 'Phone number' })).toHaveValue('')
  await expect(ways.getByText('Country', { exact: true })).toBeVisible()
  // An empty row does not block Create.
  await create(page).click()
  await expect(page).toHaveURL(/\/people\/[0-9a-f-]{36}$/)
})

test('a number that is wrong for its country is said so once its box is left', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await write(page)
  const ways = page.getByRole('region', { name: 'Ways to reach them' })
  await pickOne(ways, 'Type', 'Phone')
  const box = ways.getByRole('textbox', { name: 'Phone number' })

  // Typed for real, because `fill()` moves focus away, which counts as leaving the box.
  await box.pressSequentially('+4407700900')
  await expect(box).toHaveValue('07700 900')
  await expect(ways.getByRole('button', { name: 'Country: United Kingdom +44' })).toBeVisible()
  await expect(ways.getByRole('alert')).toHaveCount(0)
  await box.blur()
  await expect(ways.getByRole('alert')).toHaveText('Too short for a number in the United Kingdom.')

  await box.fill('')
  await box.pressSequentially('to fill in')
  await expect(ways.getByRole('alert')).toHaveCount(0)
  // Create says what stands in its way, and puts the caret there.
  await create(page).click()
  const head = page.locator('[data-wrong-fields]')
  await expect(head).toContainText('Not created yet:')
  await expect(ways.getByRole('alert')).toHaveText('Use only digits, spaces, dashes and brackets.')
  await expect(box).toBeFocused()

  await box.fill('07700900123')
  await expect(head).toHaveCount(0)
  await create(page).click()
  await expect(page).toHaveURL(/\/people\/[0-9a-f-]{36}$/)
  await expect(contact(page).getByRole('link', { name: '+44 7700 900123' })).toBeVisible()
})

test.describe(() => {
  // A country is taken from the browser's region when nothing else says one; pinned, so it is the
  // same on every machine.
  test.use({ locale: 'en-US' })

  // When the phone bundle arrives it lays out a saved number in its box, but not what was typed.
  test('a late phone bundle does not rewrite what the person typed', async ({ page }) => {
    await registerFreshUser(page, '/people')
    const made = await add(page, {
      name: '陈颖',
      channels: [
        { kind: 'phone', value: '+8613900001234' },
        { kind: 'phone', value: '+8613800000000' },
      ],
    })
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/assets/phoneNumbers-*.js', async (route) => {
      await held
      await route.continue()
    })
    await page.goto(`/people/${made.id}`)
    const change = contact(page).getByRole('button', { name: 'Change phone' })
    const box = page.getByRole('dialog', { name: 'Phone' }).getByLabel('Phone number')
    const country = page.getByRole('button', { name: 'Country: China +86' })
    // Retype a saved number: once typed, it is the person's own text.
    await change.nth(1).click()
    await box.fill('139 0000 1234')
    await box.blur()

    release()
    await expect(contact(page).getByRole('link', { name: '+86 139 0000 1234' })).toBeVisible()
    await expect(box).toHaveValue('139 0000 1234')
    await page.keyboard.press('Escape')
    // A saved number is in its two boxes.
    await change.first().click()
    await expect(country).toBeVisible()
    await expect(box).toHaveValue('139 0000 1234')
  })
})

test('a pasted number moves the country, and is saved in its normal form', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await write(page)
  const ways = page.getByRole('region', { name: 'Ways to reach them' })
  await pickOne(ways, 'Type', 'Phone')

  const box = ways.getByRole('textbox', { name: 'Phone number' })
  await box.fill('+8613900001234')
  await expect(box).toHaveValue('139 0000 1234')
  await expect(ways.getByRole('button', { name: 'Country: China +86' })).toBeVisible()

  const written = created(page)
  await create(page).click()
  // Saved as E.164: no spaces, and one reading anywhere in the world.
  expect((await written).postDataJSON()).toMatchObject({
    channels: [{ kind: 'phone', value: '+8613900001234' }],
  })
  // Shown grouped on their page, computed from the saved value.
  await expect(contact(page).getByRole('link', { name: '+86 139 0000 1234' })).toBeVisible()
})

/**
 * Hometown and Lives in are cities from a list on the server (places of 15,000 people or more), so
 * one place is always written the same way.
 */
test('a city box suggests after a few letters, and saves the standard name', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await write(page)
  const box = page.getByRole('combobox', { name: 'Lives in' })
  await box.fill('oxfo')
  const oxford = page.getByRole('option', { name: 'Oxford, England, United Kingdom' })
  await expect(oxford).toBeVisible()
  await oxford.click()
  // Picked, it reads as the city and the country; the whole name is what is saved.
  await expect(box).toHaveValue('Oxford, United Kingdom')

  const written = created(page)
  await create(page).click()
  expect((await written).postDataJSON()).toMatchObject({
    city: 'Oxford, England, United Kingdom',
  })
  // Their page says the city and the country.
  await expect(page.getByRole('group', { name: 'Lives in' })).toContainText(
    'Oxford, United Kingdom',
  )
})

test('the city box says its list is open only while it is', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await write(page)
  const box = page.getByRole('combobox', { name: 'Lives in' })

  await expect(box).toHaveAttribute('aria-expanded', 'false')
  await box.fill('oxfo')
  const oxford = page.getByRole('option', { name: 'Oxford, England, United Kingdom' })
  await expect(oxford).toBeVisible()
  await expect(box).toHaveAttribute('aria-expanded', 'true')
  // Leaving the box puts the list away; the box must say so too.
  await box.press('Tab')
  await expect(oxford).toHaveCount(0)
  await expect(box).toHaveAttribute('aria-expanded', 'false')
})

test('a misspelt city is flagged but can still be saved', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await write(page)
  await page.getByRole('combobox', { name: 'Hometown' }).fill('Oxforrd')
  await expect(page.getByRole('region', { name: 'Places and time' })).toContainText(
    'No city by that name',
  )
  // Not blocked: plenty of real places have fewer than 15,000 people.
  await expect(create(page)).toBeEnabled()
})

test('a new number starts in the country most used on other people', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await add(page, { name: 'Sam', channels: [{ kind: 'phone', value: '+447700900555' }] })
  await page.goto('/people/new')
  await page.getByRole('textbox', { name: 'Given name', exact: true }).fill('陈颖')
  const ways = page.getByRole('region', { name: 'Ways to reach them' })
  await pickOne(ways, 'Type', 'Phone')
  const country = ways.getByRole('button', { name: /^Country: / })
  await expect(country).toHaveText('GB +44')
  const box = ways.getByRole('textbox', { name: 'Phone number' })
  // The caret put before anything there is typed at the start of an empty box.
  await box.click()
  await page.keyboard.press('Home')
  await page.keyboard.type('07700900123')
  await expect(box).toHaveValue('07700 900123')

  // Another country, found by its name.
  await country.click()
  const list = page.getByRole('dialog', { name: 'Country' })
  await expect(list.getByRole('group', { name: 'On other people' }).getByRole('option')).toHaveText(
    /United Kingdom/,
  )
  await list.getByRole('combobox', { name: 'Find a country' }).fill('chi')
  await list.getByRole('option', { name: /^China/ }).click()
  await expect(country).toHaveText('CN +86')
  await country.click()
  await page.getByRole('combobox', { name: 'Find a country' }).fill('+44')
  await page
    .getByRole('option', { name: /^United Kingdom/ })
    .first()
    .click()

  const made = page.waitForRequest(
    (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/people',
  )
  await page.getByRole('button', { name: /^Create person/ }).click()
  expect((await made).postDataJSON()).toMatchObject({
    channels: [{ kind: 'phone', value: '+447700900123' }],
  })
})

for (const width of [1440, 390])
  test(`Create says every field that is wrong and goes to the first, ${width} wide`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await registerFreshUser(page)
    await page.goto('/people/new')
    const ways = page.getByRole('region', { name: 'Ways to reach them' })
    await ways.getByRole('textbox', { name: 'Email' }).fill('nobody')
    const create = page.getByRole('button', { name: /^Create/ }).filter({ visible: true })
    await expect(create).toBeEnabled()
    await create.click()
    const head = page.locator('[data-wrong-fields]')
    await expect(head).toContainText('Not created yet:')
    await expect(head.getByRole('button')).toHaveText(['Given name', 'Email'])
    const name = page.getByRole('textbox', { name: 'Given name', exact: true })
    await expect(name).toBeFocused()
    await head.getByRole('button', { name: 'Email' }).click()
    await expect(ways.getByRole('textbox', { name: 'Email' })).toBeFocused()
    await name.fill('Mira')
    await expect(head.getByRole('button')).toHaveText(['Email'])
  })

test('an old stored number gains its country code when it is changed', async ({ page }) => {
  await registerFreshUser(page, '/people')
  const made = await add(page, {
    name: '陈颖',
    channels: [{ kind: 'phone', value: '+1 (730) 197-4443' }],
  })
  await page.goto(`/people/${made.id}`)
  await contact(page).getByRole('button', { name: 'Change phone' }).click()
  await expect(page.getByRole('textbox', { name: 'Phone number' })).toHaveValue('(730) 197-4443')
  await expect(page.getByRole('button', { name: 'Country: United States +1' })).toBeVisible()
})

test('circles are edited beside the people: renamed, added, and deleted with a question', async ({
  page,
}) => {
  await registerFreshUser(page, '/people')
  const put = await page.request.put('/api/v1/people/circles', {
    headers: WEB,
    data: { circles: [{ name: 'Family' }, { name: 'Climbing' }] },
  })
  expect(put.ok()).toBe(true)
  const { circles } = (await put.json()) as { circles: { id: string; name: string }[] }
  await apiPost(page, '/people', {
    givenName: 'Prisha',
    familyName: 'Rao',
    circleIds: [circles.find((c) => c.name === 'Climbing')!.id],
  })
  await page.reload()
  await editCircles(page)
  const pane = page
    .getByRole('complementary', { name: 'Circles' })
    .or(page.getByRole('dialog', { name: 'Circles' }))
  const list = pane.getByRole('list', { name: 'Circles' })
  await expect(list.getByRole('listitem')).toHaveCount(2)

  // Renamed in place: Enter keeps it.
  await list.getByRole('button', { name: 'Rename Family' }).click()
  await pane.getByRole('textbox', { name: 'Name of Family' }).fill('Home')
  await page.keyboard.press('Enter')
  await expect(list.getByRole('button', { name: 'Rename Home' })).toBeVisible()

  // A new one, typed where it goes.
  await pane.getByRole('button', { name: 'New circle' }).click()
  await pane.getByRole('textbox', { name: 'New circle' }).fill('University')
  await page.keyboard.press('Enter')
  await expect(list.getByRole('listitem')).toHaveCount(3)

  // Deleting asks first, and says who stays.
  await list.getByRole('button', { name: 'Delete Climbing' }).click()
  await expect(pane.getByRole('alert')).toContainText(
    'Delete Climbing? The 1 person in it stays; they just leave this circle. This cannot be undone.',
  )
  await pane.getByRole('button', { name: 'Delete Climbing', exact: true }).last().click()
  await expect(list.getByRole('listitem')).toHaveCount(2)
  // Nobody in it: the question alone.
  await list.getByRole('button', { name: 'Delete University' }).click()
  await expect(pane.getByRole('alert')).toContainText('Delete University?')
  await expect(pane.getByRole('alert')).not.toContainText('stay')
  await pane.getByRole('button', { name: 'Cancel' }).click()
  const after = await page.request.get('/api/v1/people/circles', { headers: WEB })
  expect(
    ((await after.json()) as { circles: { name: string }[] }).circles.map((c) => c.name),
  ).toEqual(['Home', 'University'])
})

test('a long people list has a filter at its top, which says when it finds nobody', async ({
  page,
}) => {
  await registerFreshUser(page, '/people')
  for (let i = 0; i < 13; i++) await apiPost(page, '/people', { givenName: `Person${i}` })
  const wen = await apiPost(page, '/people', { name: '李雯', aliases: [{ name: 'Wendy Li' }] })
  await page.goto(`/people/${wen.id}`)
  const list = page.getByRole('navigation', { name: 'People' })
  const box = page.getByRole('searchbox', { name: 'Filter people' })
  await box.fill('wendy')
  // Add a name finds them too.
  await expect(list.locator('[data-person-row]')).toHaveCount(1)
  await expect(list).toContainText('李雯')
  await box.fill('zzqq')
  await expect(list).toContainText('Nothing matches “zzqq”.')
  await list.getByRole('button', { name: 'Clear the filter' }).click()
  await expect(list.locator('[data-person-row]')).toHaveCount(14)
})

test('a person in nine projects has all nine in their connections', async ({ page }) => {
  await registerFreshUser(page)
  const ids: string[] = []
  for (let i = 1; i <= 9; i++)
    ids.push((await apiPost<{ id: string }>(page, '/projects', { name: `Project ${i}` })).id)
  const morgan = await apiPost<{ id: string }>(page, '/people', {
    name: 'Morgan Lee',
    projectIds: ids,
  })
  await page.goto(`/people/${morgan.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Morgan Lee' })).toBeVisible()
  const projects = page
    .getByRole('main')
    .getByRole('region', { name: 'Connections' })
    .getByRole('group', { name: 'Projects' })
  await projects.getByRole('button', { name: /^All 9/ }).click()
  await expect(projects.getByRole('listitem')).toHaveCount(9)
})

test('the old address of a person’s edit is their page, its circle’s list beside it', async ({
  page,
}) => {
  await registerFreshUser(page, '/people')
  const put = await page.request.put('/api/v1/people/circles', {
    headers: WEB,
    data: { circles: [{ name: 'Climbing' }] },
  })
  const { circles } = (await put.json()) as { circles: { id: string }[] }
  const circle = circles[0]!.id
  const { id } = await apiPost(page, '/people', { givenName: 'Ann', circleIds: [circle] })
  await apiPost(page, '/people', { givenName: 'Bea' })
  await page.goto(`/people/${id}?circle=${circle}`)
  await expect(page.locator('[data-person-row]')).toHaveCount(1)
  await page.goto(`/people/${id}/edit?circle=${circle}`)
  await expect(page).toHaveURL(new RegExp(`/people/${id}\\?circle=${circle}$`))
  await expect(page.locator('[data-person-row]')).toHaveCount(1)
})

test('a circle’s name that is taken is said, in a new one and in a rename', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await page.request.put('/api/v1/people/circles', {
    headers: WEB,
    data: { circles: [{ name: 'Family' }, { name: 'Climbing' }] },
  })
  await apiPost(page, '/people', { givenName: 'Ann' })
  await page.reload()
  await editCircles(page)
  const pane = page.getByRole('dialog', { name: 'Circles' })
  const said = pane.getByRole('alert')
  await pane.getByRole('button', { name: 'New circle' }).click()
  const added = pane.getByRole('textbox', { name: 'New circle' })
  await added.fill('family')
  await added.press('Enter')
  await expect(said).toHaveText('There is a circle called family already.')
  await expect(added).toBeFocused()
  await added.press('Escape')
  await pane.getByRole('button', { name: 'Rename Climbing' }).click()
  const renamed = pane.getByRole('textbox', { name: 'Name of Climbing' })
  await renamed.fill('')
  await renamed.press('Enter')
  await expect(said).toHaveText('A circle needs a name.')
  await renamed.fill('Family')
  await renamed.press('Enter')
  await expect(said).toHaveText('There is a circle called Family already.')
  await expect(renamed).toBeFocused()
})
