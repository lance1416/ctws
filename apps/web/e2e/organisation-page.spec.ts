import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, registerFreshUser } from './helpers'

const main = (page: Page) => page.getByRole('main')
const details = (page: Page) => main(page).getByRole('region', { name: 'Details' })
const field = (page: Page, name: string) => details(page).getByRole('textbox', { name })

const onOrganisation = async (page: Page, id: string) =>
  (await (await page.request.get('/api/v1/organisations')).json()).organisations.find(
    (o: { id: string }) => o.id === id,
  )

/** Monzo, a company, with nothing else said of it, on its page. */
async function monzo(page: Page, more: object = {}) {
  await registerFreshUser(page, '/organisations')
  const org = await apiPost(page, '/organisations', { name: 'Monzo', type: 'Company', ...more })
  await page.goto(`/organisations/${org.id as string}`)
  await expect(main(page).getByRole('heading', { level: 1, name: 'Monzo' })).toBeVisible()
  return org.id as string
}

/** Adds what is missing: a button of its own on a desk, a row of one sheet on a phone. */
async function add(page: Page, label: string) {
  if ((page.viewportSize()?.width ?? 1280) >= 1024)
    return details(page)
      .getByRole('button', { name: `Add ${label.toLowerCase()}` })
      .click()
  await details(page)
    .getByRole('button', { name: /^Add a detail/ })
    .click()
  await page.getByRole('dialog').getByRole('button', { name: label }).click()
}

const undo = (page: Page) => page.getByRole('button', { name: 'Undo' })

for (const width of [1440, 1100, 390]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 844 } })

    test('a value is changed where it is read, and Undo puts it back', async ({ page }) => {
      const id = await monzo(page)
      await add(page, 'Website')
      const box = field(page, 'Website')
      await expect(box).toBeFocused()
      await box.fill('monzo.com')
      await box.press('Enter')
      const link = details(page).getByRole('link', { name: 'monzo.com' })
      await expect(link).toHaveAttribute('href', 'https://monzo.com/')
      await expect(page.getByText('Website added')).toBeVisible()
      // The keyboard goes on from the value, not from the top of the page.
      await expect(details(page).getByRole('button', { name: /website/i })).toBeFocused()

      await details(page)
        .getByRole('button', { name: /website/i })
        .click()
      await field(page, 'Website').fill('elsewhere.example')
      await page.keyboard.press('Escape')
      await expect(link).toBeVisible()
      expect((await onOrganisation(page, id)).website).toBe('https://monzo.com')

      await undo(page).click()
      await expect(link).toHaveCount(0)
      await expect.poll(async () => (await onOrganisation(page, id)).website).toBeNull()
    })

    test('the name is changed in the head', async ({ page }) => {
      const id = await monzo(page)
      await main(page).getByRole('button', { name: /Monzo/ }).first().click()
      const box = main(page).getByRole('textbox', { name: 'Name' })
      await box.fill('Monzo Bank')
      await box.press('Enter')
      await expect(main(page).getByRole('heading', { level: 1, name: 'Monzo Bank' })).toBeVisible()
      await expect.poll(async () => (await onOrganisation(page, id)).name).toBe('Monzo Bank')
      await undo(page).click()
      await expect(main(page).getByRole('heading', { level: 1, name: 'Monzo' })).toBeVisible()
    })

    test('notes are written on the page and kept as they are written', async ({ page }) => {
      const id = await monzo(page)
      await add(page, 'Notes')
      await details(page).locator('[data-markdown-editor] .cm-content').waitFor()
      const notes = details(page).getByRole('textbox', { name: 'Notes' })
      await expect(notes).toBeFocused()
      await page.keyboard.type('Ask for Chloe')
      await expect.poll(async () => (await onOrganisation(page, id)).note).toBe('Ask for Chloe')
      await page.reload()
      await expect(details(page).getByText('Ask for Chloe')).toBeVisible()
    })

    test('a value the server does not take goes back, and its words stay to try again', async ({
      page,
    }) => {
      const id = await monzo(page)
      let fails = true
      await page.route(`**/api/v1/organisations/${id}`, (r) =>
        fails && r.request().method() === 'PATCH'
          ? r.fulfill({ status: 500, json: {} })
          : r.fallback(),
      )
      await add(page, 'Website')
      await field(page, 'Website').fill('monzo.com')
      await page.keyboard.press('Enter')
      const line = details(page).getByText('Not saved: monzo.com')
      await expect(line).toBeVisible()
      fails = false
      await details(page)
        .getByRole('button', { name: /^Try again/ })
        .click()
      await expect(line).toHaveCount(0)
      await expect(details(page).getByRole('link', { name: 'monzo.com' })).toBeVisible()
    })

    test('offline a value is not lost, and is sent when asked to', async ({ page, context }) => {
      await monzo(page)
      await context.setOffline(true)
      await add(page, 'Website')
      await field(page, 'Website').fill('monzo.com')
      await page.keyboard.press('Enter')
      await expect(details(page).getByText('Not saved, you’re offline: monzo.com')).toBeVisible()
      await context.setOffline(false)
      await details(page)
        .getByRole('button', { name: /^Try again/ })
        .click()
      await expect(details(page).getByRole('link', { name: 'monzo.com' })).toBeVisible()
    })

    test('the head stays as the page is scrolled, and moves nothing', async ({ page }) => {
      const id = await monzo(page)
      for (let i = 0; i < 12; i++)
        await apiPost(page, '/communication', {
          direction: 'received',
          channel: 'email',
          parties: [{ type: 'organisation', id, role: 'from' }],
          subject: `Message ${i}`,
        })
      await page.reload()
      const last = main(page).getByRole('link', { name: 'Message 0' }).last()
      await last.waitFor()
      const log = main(page).getByRole('button', { name: 'Log a message' })
      const at = async (of: Locator) => (await of.boundingBox())!
      const before = await at(log)
      const top = (await main(page).evaluate((el) => el.getBoundingClientRect().top)) as number
      const height = await main(page).evaluate((el) => el.scrollHeight)
      await main(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
      await expect(main(page).locator('[data-thing-bar]')).toHaveCSS('border-bottom-width', '1px')
      const after = await at(log)
      expect(after.x).toBe(before.x)
      expect(after.y).toBeGreaterThanOrEqual(top)
      expect(after.y).toBeLessThan(top + 56)
      expect(await main(page).evaluate((el) => el.scrollHeight)).toBe(height)
      // What the keyboard comes to is not under it.
      await last.focus()
      for (let i = 0; i < 20; i++) {
        await page.keyboard.press('Shift+Tab')
        const clear = await page.evaluate(() => {
          const on = document.activeElement
          const bar = document.querySelector('main [data-thing-bar]')
          if (!on || !bar || bar.contains(on) || !on.closest('main')) return true
          return on.getBoundingClientRect().bottom > bar.getBoundingClientRect().bottom
        })
        expect(clear).toBe(true)
      }
    })

    test('a note is written on it from its page', async ({ page }) => {
      const id = await monzo(page)
      const connections = main(page).getByRole('region', { name: 'Connections' })
      await connections.getByRole('button', { name: /^Connect/ }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'New note' }).click()
      await expect(main(page).getByRole('link', { name: 'Monzo' }).last()).toBeVisible()
      await page.getByRole('textbox', { name: 'Title' }).fill('What they asked')
      await expect(page).toHaveURL(/\/notes\/[0-9a-f-]{36}$/)
      await page.goBack()
      await expect(page).toHaveURL(`/organisations/${id}`)
      await expect(
        connections.getByRole('group', { name: 'Notes' }).getByRole('link', {
          name: 'What they asked',
        }),
      ).toBeVisible()
    })

    test('its menu ends with Delete, which asks and says what goes', async ({ page }) => {
      await monzo(page)
      await main(page).getByRole('button', { name: 'More', exact: true }).click()
      const items =
        width === 390
          ? page.getByRole('dialog').getByRole('button')
          : page.getByRole('menu').getByRole('menuitem')
      await expect(items.last()).toHaveText('Delete Monzo…')
      await expect(items.first()).toHaveText(/^Remind me…/)
      await items.last().click()
      const ask = page.getByRole(width === 390 ? 'dialog' : 'dialog', { name: /Delete/ })
      await expect(ask).toContainText('Its details and profile notes go.')
      await expect(ask).toContainText('You can get it back for 30 days.')
      await ask.getByRole('button', { name: /^Delete/ }).click()
      await expect(page).toHaveURL(/\/organisations$/)
    })
  })
}

test('the old address of its form opens its page', async ({ page }) => {
  const id = await monzo(page)
  await page.goto(`/organisations/${id}/edit?type=Company`)
  await expect(page).toHaveURL(`/organisations/${id}?type=Company`)
})

for (const width of [1440, 1100, 390]) {
  test(`at ${width}, the panel of an organisation is changed where it is read, as its page is`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    const id = await monzo(page)
    await apiPost(page, '/organisations', { name: 'Wise' })
    await page.goto(`/today?inspect=organisation:${id}`)
    const panel = page.getByRole('complementary', { name: 'Inspector' })
    await expect(panel.getByRole('heading', { level: 2, name: 'Monzo' })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)

    const type = panel.getByRole('button', { name: 'Type: Company' })
    await type.click()
    // Esc leaves the box, not the panel.
    await page.keyboard.press('Escape')
    await expect(type).toBeFocused()
    await type.click()
    await panel.getByRole('region', { name: 'Details' }).getByLabel('Type').last().fill('Bank')
    await page.keyboard.press('Enter')
    await expect(panel.getByRole('button', { name: 'Type: Bank' })).toBeFocused()
    await expect.poll(async () => (await onOrganisation(page, id)).type).toBe('Bank')
    await undo(page).click()
    await expect(type).toBeVisible()

    await panel.getByRole('button', { name: /^Connect/ }).click()
    const window = page.getByRole('dialog', { name: 'Connect to Monzo' })
    await window.getByRole('searchbox').fill('Wise')
    await window.getByRole('button', { name: /^Wise/ }).click()
    await window.getByRole('textbox', { name: /^Reason/ }).press('Enter')
    await expect(window).toHaveCount(0)
    await expect(panel.getByRole('region', { name: 'Connections' })).toContainText('Wise')

    await panel.getByRole('button', { name: 'More', exact: true }).click()
    await (
      width === 390
        ? page.getByRole('dialog').getByRole('button', { name: 'Delete Monzo…' })
        : page.getByRole('menuitem', { name: 'Delete Monzo…' })
    ).click()
    await page
      .getByRole('alertdialog')
      .or(page.getByRole('dialog', { name: 'Delete Monzo' }))
      .getByRole('button', { name: 'Delete Monzo' })
      .click()
    await expect(page).not.toHaveURL(/inspect=/)
    await expect(panel).toHaveCount(0)
    expect(await onOrganisation(page, id)).toBeUndefined()
  })
}

test('a phone’s sheet has Log in its bar, and the full page first in its menu', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const id = await monzo(page)
  await page.goto(`/today?inspect=organisation:${id}`)
  const panel = page.getByRole('complementary', { name: 'Inspector' })
  await expect(panel.getByRole('button', { name: 'Log a message' })).toHaveCount(1)
  await panel.getByRole('button', { name: 'More', exact: true }).click()
  const first = page.getByRole('dialog').getByRole('button').first()
  await expect(first).toHaveText('Open full page')
  await first.click()
  await expect(page).toHaveURL(`/organisations/${id}`)
  await expect(panel).toHaveCount(0)
})

test('organisations merged in the report bring over what they say of themselves', async ({
  page,
}) => {
  await registerFreshUser(page)
  const made = async (name: string, more: object = {}) =>
    (await apiPost<{ id: string }>(page, '/organisations', { name, ...more })).id
  const kept = await made('Stripe', { website: 'https://stripe.example.com' })
  const first = await made('Stripe Inc.', { note: 'Door code is with Ana.' })
  const second = await made('Stripe UK', { website: 'https://uk.example.com' })
  // The report is made once, by the move itself, so a new account has none.
  const group = [kept, first, second].map((id, i) => ({ id, name: `Stripe ${i}`, people: 0 }))
  const report = (checked: boolean) => ({
    ranAt: '2026-10-29T05:11:27.215Z',
    backupRef: { name: 'before.dump', bytes: 1 },
    counts: { before: {}, after: {}, moved: {} },
    items: [
      {
        key: 'merge',
        section: 'organisationsToMerge',
        type: 'organisation',
        id: kept,
        title: 'Stripe / Stripe Inc.',
        was: null,
        now: 'Stripe',
        why: null,
        attention: true,
        checked,
        group,
      },
    ],
    pending: checked ? 0 : 1,
    doneAt: null,
  })
  await page.route('**/api/v1/migration', (r) => r.fulfill({ json: report(false) }))
  await page.route('**/api/v1/migration/items/*', (r) => r.fulfill({ json: report(true) }))
  // The second is refused once: what was merged before it is not asked for again.
  let isRefused = true
  await page.route(`**/api/v1/organisations/${second}/merge`, (r) => {
    if (!isRefused) return r.fallback()
    isRefused = false
    return r.fulfill({ status: 500, json: { title: 'no', status: 500 } })
  })

  await page.goto('/migration')
  const merges = page.getByRole('region', { name: 'Organisations to merge' })
  await expect(merges).toContainText(
    'a different type, website, city or reminder is added to its note',
  )
  const merge = merges.getByRole('button', { name: 'Merge as Stripe' })
  await merge.click()
  await expect(merges.getByRole('alert')).toContainText('Merge again for the rest.')
  await merge.click()
  await expect(merges).toContainText('Checked')

  await page.goto(`/organisations/${kept}`)
  const main = page.getByRole('main')
  await expect(main).toContainText('Door code is with Ana.')
  await expect(main).toContainText('Also: https://uk.example.com')
})
