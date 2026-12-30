import { expect, test, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, WEB } from './helpers'

/**
 * A web link's card. The server fetches cards only from public addresses, so here its answers are
 * given the cards it would have; nothing outside is asked for.
 */

const ICON = '0190a000-0000-7000-8000-00000000000a'
const PICTURE = '0190a000-0000-7000-8000-00000000000b'
const LONG =
  'The Atlas demo app and its deploy scripts, with everything a new machine needs to run it from nothing and a few notes on what went wrong the last time somebody tried to do so in a hurry'

type Preview = {
  title: string | null
  siteName: string | null
  iconId: string | null
  imageId: string | null
}
type State = { previewState: 'pending' | 'done' | 'none'; preview: Preview | null }
const done = (preview: Partial<Preview> = {}): State => ({
  previewState: 'done',
  preview: {
    title: 'Atlas design notes',
    siteName: 'Example Blog',
    iconId: ICON,
    imageId: PICTURE,
    ...preview,
  },
})
const pending: State = { previewState: 'pending', preview: null }

/** The server's answers about web links, each with the card `cards` gives its address. */
async function withCards(page: Page, cards: Record<string, State>, on = true) {
  await page.route('**/api/v1/auth/me', async (route) => {
    const res = await route.fetch()
    if (!res.ok()) return route.fulfill({ response: res })
    await route.fulfill({ response: res, json: { ...(await res.json()), linkCards: on } })
  })
  const asked = { refresh: 0, outside: [] as string[] }
  page.on('request', (r) => {
    const { hostname, protocol } = new URL(r.url())
    if (protocol.startsWith('http') && hostname !== 'localhost') asked.outside.push(r.url())
  })
  const given = <R extends { url: string }>(r: R) => ({ ...r, ...cards[r.url] })
  await page.route(/\/api\/v1\/resources(\?|\/|$)/, async (route) => {
    if (route.request().url().endsWith('/refresh-preview')) asked.refresh++
    const res = await route.fetch()
    if (res.status() === 204) return route.fulfill({ response: res })
    const json = (await res.json()) as { resources?: { url: string }[]; url?: string }
    const answer = json.resources
      ? { resources: json.resources.map(given) }
      : json.url
        ? given(json as { url: string })
        : json
    await route.fulfill({ response: res, json: answer })
  })
  const square = (fill: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 64" width="112" height="64"><rect width="112" height="64" fill="${fill}"/></svg>`
  await page.route(`**/api/v1/files/${ICON}`, (r) =>
    r.fulfill({ contentType: 'image/svg+xml', body: square('#24292f') }),
  )
  await page.route(`**/api/v1/files/${PICTURE}`, (r) =>
    r.fulfill({ contentType: 'image/svg+xml', body: square('#a259ff') }),
  )
  return asked
}

// A list can be read once more as a test ends; its answer has nowhere to go.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }))

const hang = (page: Page, type: string, id: string, url: string, name: string | null = null) =>
  apiPost<{ id: string }>(page, '/resources', { owner: { type, id }, url, name })
const block = (page: Page) => page.getByRole('region', { name: 'Web links', exact: true })
const row = (page: Page, text: string) =>
  block(page).locator('[data-web-link-row]').filter({ hasText: text })
const NOTES = 'https://example.test/notes'
const heightOf = async (page: Page, text: string) => (await row(page, text).boundingBox())!.height

test('a link is a plain row at once, and a card in its place when one comes', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const cards: Record<string, State> = { [NOTES]: pending }
  const asked = await withCards(page, cards)
  await page.goto(`/projects/${pid}`)
  await block(page).getByRole('button', { name: 'Add a web link' }).click()
  const form = page.getByRole('form', { name: 'Add a web link' })
  await form.getByLabel('Address').fill('example.test/notes')
  await form.getByRole('button', { name: 'Add' }).click()
  await expect(form).toHaveCount(0)
  const plain = row(page, 'example.test/notes')
  await expect(plain).toBeVisible()
  await expect(plain.locator('[data-card]')).toHaveCount(0)
  await expect(block(page).getByRole('alert')).toHaveCount(0)
  await expect(block(page).locator('[aria-busy]')).toHaveCount(0)

  // Nobody asks: it turns by itself.
  cards[NOTES] = done()
  const card = row(page, 'Atlas design notes')
  await expect(card).toContainText('Example Blog')
  await expect(card.locator('img')).toHaveCount(2)
  await expect(card.getByRole('link')).toHaveAttribute('href', NOTES)
  const picture = async () => {
    const box = await card.locator('img').last().boundingBox()
    return box && [box.width, box.height]
  }
  // Small beside the connections, where the block is narrow; whole on a page of one column.
  await expect.poll(picture).toEqual([64, 40])
  await page.setViewportSize({ width: 700, height: 900 })
  await expect.poll(picture).toEqual([112, 64])
  const icon = (await card.locator('img').first().boundingBox())!
  expect([icon.width, icon.height]).toEqual([16, 16])
  // Every picture is from here, none from the page itself.
  expect(asked.outside).toEqual([])
})

test('links that are read again in vain stay as they were', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const cards: Record<string, State> = { [NOTES]: pending }
  await withCards(page, cards)
  await hang(page, 'project', pid, NOTES)
  const read = page.waitForResponse(/\/api\/v1\/resources\?/)
  await page.goto(`/projects/${pid}`)
  await read
  await page.route(/\/api\/v1\/resources\?/, (r) => r.fulfill({ status: 400, json: {} }))
  await page.waitForResponse((r) => /\/resources\?/.test(r.url()) && r.status() === 400)
  await page.waitForResponse((r) => /\/resources\?/.test(r.url()) && r.status() === 400)
  await expect(row(page, 'example.test/notes')).toBeVisible()
  await expect(block(page).getByRole('alert')).toHaveCount(0)
})

test('a link that gets no card stays a plain row, whole, and says nothing is wrong', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  // As the server answers for a private address, or a page that failed.
  await withCards(page, {})
  await hang(page, 'project', pid, 'https://handbook.example.test/start', 'Team handbook')
  await hang(page, 'project', pid, NOTES)
  await page.goto(`/projects/${pid}`)
  await expect(row(page, 'Team handbook')).toContainText('handbook.example.test/start')
  await expect(block(page).locator('[data-card]')).toHaveCount(0)
  await expect(block(page).getByRole('alert')).toHaveCount(0)
})

test('a card without pictures keeps its site and title; one that fails to load is as if none', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const broken = 'https://example.test/broken'
  const bare = 'https://www.example.test/bare'
  // Without file storage no picture is kept; the words are.
  await withCards(page, {
    [NOTES]: done({ iconId: null, imageId: null }),
    [broken]: done({ title: 'Broken pictures' }),
    [bare]: done({ title: null, siteName: null, iconId: null, imageId: null }),
  })
  await page.route(/\/api\/v1\/files\//, (r) => r.fulfill({ status: 404, body: '' }))
  for (const url of [NOTES, broken, bare]) await hang(page, 'project', pid, url)
  await page.goto(`/projects/${pid}`)
  for (const title of ['Atlas design notes', 'Broken pictures']) {
    await expect(row(page, title)).toContainText('Example Blog')
    await expect(row(page, title).locator('img')).toHaveCount(0)
  }
  await expect(row(page, 'example.test/bare').locator('[data-card]')).toHaveText(
    /example\.test\s*example\.test\/bare/,
  )
})

test('its own name is the title, a long one is cut at two lines, and pins keep their digit', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const long = 'https://example.test/long'
  await withCards(page, { [NOTES]: done(), [long]: done({ title: LONG, siteName: LONG }) })
  const named = await hang(page, 'project', pid, NOTES, 'Spec')
  await hang(page, 'project', pid, long)
  await page.request.patch(`/api/v1/resources/${named.id}`, {
    headers: WEB,
    data: { pinnedRank: 1 },
  })
  await page.goto(`/projects/${pid}`)
  await expect(row(page, 'Spec')).toContainText('Example Blog')
  await expect(row(page, 'Spec')).not.toContainText('Atlas design notes')
  await expect(
    row(page, 'Spec').getByRole('img', { name: 'Pinned to the header, key 1' }),
  ).toBeVisible()
  // The head keeps the icon and the name, no card.
  const head = page.locator('[data-pinned-web-links]')
  await expect(head.locator('[data-pinned="1"]')).toContainText('Spec')
  await expect(head.locator('img')).toHaveCount(0)

  const title = row(page, 'The Atlas demo app').locator('.line-clamp-2')
  expect((await title.boundingBox())!.height).toBe(40)
  expect(await title.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  expect(await heightOf(page, 'The Atlas demo app')).toBeLessThan(90)
  expect(await block(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('Refresh preview keeps the card until the new one is there', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const cards: Record<string, State> = { [NOTES]: done() }
  const asked = await withCards(page, cards)
  await hang(page, 'project', pid, NOTES)
  await page.goto(`/projects/${pid}`)
  const card = row(page, 'Atlas design notes')
  await card.hover()
  await card.getByRole('button', { name: 'More for Atlas design notes' }).click()
  const items = page.getByRole('menuitem')
  await expect(items).toHaveText([
    /^Open/,
    /^Pin to the header/,
    'Edit',
    /^Move up/,
    /^Move down/,
    'Refresh preview',
    'Delete…',
  ])
  cards[NOTES] = { ...done(), previewState: 'pending' }
  const looked = page.waitForResponse(/\/api\/v1\/resources\?type=project/)
  await items.filter({ hasText: 'Refresh preview' }).click()
  await looked
  expect(asked.refresh).toBe(1)
  await expect(card.locator('[data-card] img')).toHaveCount(2)
  cards[NOTES] = done({ title: 'Atlas design notes, revised' })
  await expect(row(page, 'Atlas design notes, revised')).toBeVisible()
})

test('where the server fetches no cards every link is plain, and there is nothing to refresh', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  // One read before the server was told to stop.
  await withCards(page, { [NOTES]: done() }, false)
  await hang(page, 'project', pid, NOTES)
  await page.goto(`/projects/${pid}`)
  const plain = row(page, 'example.test/notes')
  await expect(plain).toBeVisible()
  await expect(block(page).locator('[data-card]')).toHaveCount(0)
  await plain.hover()
  await plain.getByRole('button', { name: /^More for/ }).click()
  await expect(page.getByRole('menuitem')).toHaveText([
    /^Open/,
    /^Pin to the header/,
    'Edit',
    /^Move up/,
    /^Move down/,
    'Delete…',
  ])
})

test('a task’s links stay plain rows', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const id = await makeTask(page, pid, 'Ship the page list')
  await withCards(page, { [NOTES]: done() })
  await hang(page, 'task', id, NOTES)
  await page.goto(`/projects/${pid}?task=${id}`)
  await expect(row(page, 'example.test/notes')).toBeVisible()
  await expect(block(page).locator('[data-card]')).toHaveCount(0)
})

test('offline, the menu greys what saves and says why', async ({ page, context }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  await withCards(page, { [NOTES]: done() })
  await hang(page, 'project', pid, NOTES)
  await page.goto(`/projects/${pid}`)
  const card = row(page, 'Atlas design notes')
  await expect(card).toBeVisible()
  await context.setOffline(true)
  await card.hover()
  await card.getByRole('button', { name: /^More for/ }).click()
  const item = (name: RegExp) => page.getByRole('menuitem', { name })
  await expect(item(/^Open/)).not.toHaveAttribute('aria-disabled', 'true')
  for (const name of [/^Pin to/, /^Edit/, /^Refresh preview/, /^Delete/]) {
    await expect(item(name)).toHaveAttribute('aria-disabled', 'true')
    await expect(item(name)).toHaveAttribute('title', /^Offline\./)
  }
  await context.setOffline(false)
})

test('a block under 360 wide has its picture small, beside the title; on a phone too', async ({
  page,
}) => {
  await registerFreshUser(page)
  const lena = await apiPost<{ id: string }>(page, '/people', {
    givenName: 'Lena',
    familyName: 'Fischer',
  })
  await withCards(page, { [NOTES]: done({ title: LONG }) })
  await hang(page, 'person', lena.id, NOTES)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/people/${lena.id}`)
  const card = row(page, 'The Atlas demo app')
  await card.scrollIntoViewIfNeeded()
  const wide = (await block(page).boundingBox())!.width
  expect(wide).toBeLessThan(362)
  await expect(card.locator('img').first()).toBeVisible()
  const picture = (await card.locator('img').last().boundingBox())!
  expect([picture.width, picture.height]).toEqual([64, 40])
  // What is left beside the picture and the "…".
  const title = (await card.locator('.line-clamp-2').boundingBox())!
  expect(title.width).toBeGreaterThan(wide - 180)
  expect(title.x + title.width).toBeLessThanOrEqual(picture.x)
  // A finger has the menu, always there.
  await card.getByRole('button', { name: /^More for/ }).click()
  await expect(page.getByRole('menuitem', { name: 'Refresh preview' })).toBeVisible()
})
