import { expect, test, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, WEB } from './helpers'

/**
 * The Web links block, on a project, a person, a meeting series and an organisation: added with
 * or without a scheme, said once when it is already there, pinned to a project's head, changed and
 * deleted a link at a time, and put in order by key and by drag. What is kept is read back from
 * the server.
 */

type Held = { id: string; url: string; name: string | null; pinnedRank: number | null }
const held = async (page: Page, type: string, id: string): Promise<Held[]> => {
  const res = await page.request.get(`/api/v1/resources?type=${type}&id=${id}`, { headers: WEB })
  return ((await res.json()) as { resources: Held[] }).resources
}
const hang = (page: Page, type: string, id: string, url: string, name: string | null = null) =>
  apiPost(page, '/resources', { owner: { type, id }, url, name })

const block = (page: Page) => page.getByRole('region', { name: 'Web links', exact: true })
const link = (page: Page, name: string) =>
  block(page).locator('[data-web-link]').filter({ hasText: name })

test.beforeEach(async ({ page }) => {
  // Outside addresses answer from here: the tests are about which one opens, not the web.
  await page
    .context()
    .route(/^https:\/\/(docs\.google|github|stripe)\.com\//, (r) =>
      r.fulfill({ contentType: 'text/html', body: '<title>outside</title>' }),
    )
})

test('a project web link without its scheme is kept as https; Pin puts it in the head', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  await page.goto(`/projects/${pid}`)
  await expect(block(page)).toContainText('None yet')
  await block(page).getByRole('button', { name: 'Add a web link' }).click()
  const form = page.getByRole('form', { name: 'Add a web link' })
  await form.getByLabel('Address').fill('github.com/acme/atlas')
  await form.getByRole('button', { name: 'Add' }).click()
  await expect(form).toHaveCount(0)

  // In the block, not in the head or the pinned links.
  await expect(link(page, 'github.com/acme/atlas')).toHaveAttribute(
    'href',
    'https://github.com/acme/atlas',
  )
  expect((await held(page, 'project', pid)).map((r) => [r.url, r.pinnedRank])).toEqual([
    ['https://github.com/acme/atlas', null],
  ])
  const head = page.locator('[data-pinned-web-links]')
  await expect(head.locator('[data-pinned]')).toHaveCount(0)

  await link(page, 'github.com/acme/atlas').hover()
  await block(page).getByRole('button', { name: 'Pin github.com/acme/atlas to the header' }).click()
  await expect(head.locator('[data-pinned="1"]')).toBeVisible()
  await expect(block(page).getByRole('img', { name: 'Pinned to the header, key 1' })).toBeVisible()

  // Its digit opens it in a new tab; this page stays where it is.
  await page.locator('body').click({ position: { x: 1, y: 1 } })
  const opened = page.waitForEvent('popup')
  await page.keyboard.press('1')
  expect((await opened).url()).toBe('https://github.com/acme/atlas')
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}$`))

  // P on the focused row unpins it.
  await link(page, 'github.com/acme/atlas').focus()
  await page.keyboard.press('p')
  await expect(head.locator('[data-pinned]')).toHaveCount(0)
  await expect.poll(async () => (await held(page, 'project', pid))[0]!.pinnedRank).toBeNull()
})

test('a link that cannot be added offline says so, and is added once back', async ({
  page,
  context,
}) => {
  await registerFreshUser(page)
  const project = await apiPost<{ id: string }>(page, '/projects', { name: 'Atlas' })
  await page.goto(`/projects/${project.id}`)
  await block(page).getByRole('button', { name: 'Add a web link' }).click()
  const form = page.getByRole('form', { name: 'Add a web link' })
  await form.getByRole('textbox', { name: 'Address' }).fill('github.com/acme')
  await context.setOffline(true)
  await form.getByRole('button', { name: 'Add' }).click()
  await expect(form.getByRole('alert')).toHaveText(
    'Offline. Nothing can be saved until the connection is back.',
  )
  await context.setOffline(false)
  await page.route(/\/resources$/, (route) =>
    route.request().method() === 'POST' ? route.abort() : route.fallback(),
  )
  await form.getByRole('button', { name: 'Add' }).click()
  await expect(form.getByRole('alert')).toHaveText('Couldn’t add it. What you typed is still here.')
  await page.unrouteAll()
  await form.getByRole('button', { name: 'Add' }).click()
  await expect(form).toHaveCount(0)
  await expect(block(page).getByRole('listitem')).toHaveCount(1)
})

test('a link already there is said, and its row is tinted until something is typed', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  await hang(page, 'project', pid, 'https://github.com/acme/atlas', 'Repository')
  await hang(page, 'project', pid, 'https://www.figma.com/design/Atlas-demo', 'Artboards')
  await page.goto(`/projects/${pid}`)
  await block(page).getByRole('button', { name: 'Add a web link' }).click()
  const form = page.getByRole('form', { name: 'Add a web link' })
  await form.getByLabel('Address').fill('github.com/acme/atlas')
  await form.getByRole('button', { name: 'Add' }).click()

  await expect(form.getByRole('status')).toHaveText('Already in Web links as "Repository".')
  const tinted = block(page).locator('[data-hit]')
  await expect(tinted).toHaveCount(1)
  await expect(tinted).toContainText('Repository')
  expect(await held(page, 'project', pid)).toHaveLength(2)

  await form.getByLabel('Name (optional)').fill('R')
  await expect(tinted).toHaveCount(0)
  await expect(form.getByRole('status')).toHaveCount(0)
})

test('on a person, a link is changed and deleted on its own', async ({ page }) => {
  await registerFreshUser(page)
  const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
  const plan = 'https://docs.google.com/document/d/plan/edit'
  await hang(page, 'person', lena.id, plan, 'Atlas launch plan')
  await hang(page, 'person', lena.id, 'https://lenafischer.dev/work', 'Portfolio')
  await page.goto(`/people/${lena.id}`)

  await block(page).getByRole('button', { name: 'More for Atlas launch plan' }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  const edit = page.getByRole('form', { name: 'Edit Atlas launch plan' })
  await expect(edit.getByLabel('Address')).toHaveValue(plan)
  await edit.getByLabel('Name (optional)').fill('Launch plan')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(link(page, 'Launch plan')).toBeVisible()
  expect((await held(page, 'person', lena.id)).map((r) => r.name)).toEqual([
    'Launch plan',
    'Portfolio',
  ])

  await block(page).getByRole('button', { name: 'More for Launch plan' }).click()
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  const ask = page.getByRole('alertdialog', { name: 'Confirm deleting this web link' })
  await expect(ask).toContainText(
    'Delete Launch plan? Only the link goes; the document itself stays. This cannot be undone.',
  )
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await ask.getByRole('button', { name: 'Delete Launch plan' }).click()
  await expect(link(page, 'Launch plan')).toHaveCount(0)
  expect((await held(page, 'person', lena.id)).map((r) => r.name)).toEqual(['Portfolio'])
})

test("a meeting series' web links are on every meeting in it", async ({ page }) => {
  await registerFreshUser(page)
  const m = await apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    title: 'Atlas weekly',
    startsLocal: '2026-10-05T10:00',
    timeZone: 'Europe/London',
    durationMinutes: 30,
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
  })
  const at = (local: string) =>
    page.goto(`/meetings/${m.meetingId}?${new URLSearchParams({ at: local })}`)
  await at('2026-10-05T10:00')
  await page.getByRole('main').getByRole('button', { name: 'Add web link', exact: true }).click()
  const form = page.getByRole('form', { name: 'Add a web link' })
  await form.getByLabel('Address').fill('https://docs.google.com/document/d/agenda/edit')
  await form.getByLabel('Name (optional)').fill('Agenda')
  await form.getByRole('button', { name: 'Add' }).click()
  await expect(link(page, 'Agenda')).toBeVisible()

  await at('2026-10-12T10:00')
  await expect(link(page, 'Agenda')).toBeVisible()
  await expect(page.getByText('Atlas weekly repeats. These show on every meeting')).toBeVisible()
})

test('on an organisation, Alt and an arrow move a link, said to a reader', async ({ page }) => {
  await registerFreshUser(page)
  const stripe = await apiPost(page, '/organisations', { name: 'Stripe' })
  for (const name of ['Careers', 'Contract', 'Pricing'])
    await hang(page, 'organisation', stripe.id, `https://stripe.com/${name.toLowerCase()}`, name)
  await page.goto(`/organisations/${stripe.id}`)

  await link(page, 'Careers').focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(page.locator('[aria-live="polite"]').filter({ hasText: 'moved' })).toHaveText(
    'Careers, moved to 2 of 3.',
  )
  await expect(block(page).locator('[data-web-link]')).toHaveText([
    /^Contract/,
    /^Careers/,
    /^Pricing/,
  ])
  await expect(link(page, 'Careers')).toBeFocused()
  await expect
    .poll(async () => (await held(page, 'organisation', stripe.id)).map((r) => r.name))
    .toEqual(['Contract', 'Careers', 'Pricing'])

  // Opened in a new tab, with nothing of this page handed to it.
  await expect(link(page, 'Pricing')).toHaveAttribute('target', '_blank')
  await expect(link(page, 'Pricing')).toHaveAttribute('rel', 'noopener noreferrer')
})

test('a link is dragged into its place by its grip', async ({ page }) => {
  await registerFreshUser(page)
  const stripe = await apiPost(page, '/organisations', { name: 'Stripe' })
  for (const name of ['Careers', 'Contract', 'Pricing'])
    await hang(page, 'organisation', stripe.id, `https://stripe.com/${name.toLowerCase()}`, name)
  await page.goto(`/organisations/${stripe.id}`)

  const rows = block(page).locator('[data-web-link-row]')
  await rows.nth(2).hover()
  const grip = block(page).getByRole('button', { name: 'Move Pricing' })
  const from = (await grip.boundingBox())!
  const to = (await rows.nth(0).boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++)
    await page.mouse.move(from.x + from.width / 2, from.y + ((to.y + 4 - from.y) * i) / 10)
  // Its place is held by a dashed slot while it is in the hand.
  await expect(block(page).locator('[data-web-link-row].border-dashed')).toHaveCount(1)
  await page.mouse.up()

  await expect
    .poll(async () => (await held(page, 'organisation', stripe.id)).map((r) => r.name))
    .toEqual(['Pricing', 'Careers', 'Contract'])
})

test("a pinned link moved past another takes that one's digit; the head reads in the new order", async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  for (const [i, name] of ['Careers', 'Contract', 'Pricing'].entries()) {
    const r = await hang(page, 'project', pid, `https://stripe.com/${name.toLowerCase()}`, name)
    const pinned = await page.request.patch(`/api/v1/resources/${r.id}`, {
      headers: WEB,
      data: { pinnedRank: i + 1 },
    })
    expect(pinned.ok()).toBe(true)
  }
  await page.goto(`/projects/${pid}`)
  const head = page.locator('[data-pinned-web-links]')
  await expect(head.locator('[data-pinned="1"]')).toContainText('Careers')

  await link(page, 'Careers').focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect
    .poll(async () => (await held(page, 'project', pid)).map((r) => [r.name, r.pinnedRank]))
    .toEqual([
      ['Contract', 1],
      ['Careers', 2],
      ['Pricing', 3],
    ])
  await expect(head.locator('[data-pinned="1"]')).toContainText('Contract')
  await expect(head.locator('[data-pinned="2"]')).toContainText('Careers')
  await expect(block(page).getByRole('img', { name: 'Pinned to the header, key 1' })).toHaveCount(1)
  await expect(
    block(page)
      .locator('[data-web-link-row]')
      .filter({ hasText: 'Contract' })
      .getByRole('img', { name: 'Pinned to the header, key 1' }),
  ).toBeVisible()
})

test('N L on a task says a link it has already, and stays open', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  const task = await makeTask(page, pid, 'Draw the poster')
  await hang(page, 'task', task, 'https://example.com/poster', 'Poster')
  await page.goto(`/today?inspect=task:${task}`)
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText(
    'Draw the poster',
  )
  await page.keyboard.press('n')
  await page.keyboard.press('l')
  const box = page.getByRole('dialog', { name: 'Pin a link' })
  const address = box.getByRole('textbox', { name: 'Web address' })
  await address.fill('https://example.com/poster')
  await address.press('Enter')
  await expect(box.getByRole('status')).toHaveText('Already in Web links.')
  await address.fill('https://example.com/other')
  await expect(box.getByRole('status')).toHaveCount(0)
  await address.press('Enter')
  await expect(box).toHaveCount(0)
})
