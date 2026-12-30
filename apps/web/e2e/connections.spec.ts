import { expect, test, type Page } from '@playwright/test'
import { apiPost, registerFreshUser, WEB } from './helpers'

const main = (page: Page) => page.getByRole('main')
const connections = (page: Page) => main(page).getByRole('region', { name: 'Connections' })
const kind = (page: Page, name: string) => connections(page).getByRole('group', { name })
const count = (page: Page) => connections(page).locator('[data-count]')

/** Monzo, with Priya who works there and a book linked for a reason. */
async function monzo(page: Page) {
  await registerFreshUser(page, '/organisations')
  const { id } = await apiPost(page, '/organisations', { name: 'Monzo', type: 'Company' })
  await apiPost(page, '/organisations', { name: 'Wise' })
  const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
  await page.request.put(`/api/v1/people/${priya.id as string}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: id, title: 'Engineer' }] },
  })
  const book = await apiPost(page, '/reading', { kind: 'book', title: 'Staff Engineer' })
  await apiPost(page, '/relations', {
    from: { type: 'reading', id: book.id },
    to: { type: 'organisation', id },
    note: 'Her team reads it',
  })
  await page.goto(`/organisations/${id as string}`)
  await expect(count(page)).toHaveText('2')
  return { id: id as string, priya: priya.id as string }
}

for (const width of [1440, 1100, 390]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 844 } })
    const item = (page: Page, name: string | RegExp) =>
      width === 390
        ? page.getByRole('dialog').getByRole('button', { name })
        : page.getByRole('menuitem', { name })

    test('each says why it is there and opens', async ({ page }) => {
      const { priya } = await monzo(page)
      const row = kind(page, 'People').getByRole('listitem')
      await expect(row).toContainText('Engineer')
      const name = row.getByRole('link', { name: 'Priya Nair' })
      await expect(name).toHaveAttribute('href', `/people/${priya}`)
      await expect(kind(page, 'Reading').getByRole('listitem')).toContainText('Her team reads it')
    })

    test('one is taken off and put back, and the keyboard keeps its place', async ({ page }) => {
      await monzo(page)
      await connections(page).getByRole('button', { name: 'More for Staff Engineer' }).click()
      await item(page, 'Disconnect').click()
      await expect(count(page)).toHaveText('1')
      await expect(kind(page, 'Reading')).toHaveCount(0)
      expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
      await page.getByRole('button', { name: 'Undo' }).click()
      await expect(kind(page, 'Reading').getByRole('listitem')).toContainText('Her team reads it')
    })

    test('Connect finds a thing, asks why, and can be undone', async ({ page }) => {
      await monzo(page)
      await connections(page)
        .getByRole('button', { name: /^Connect/ })
        .click()
      const window = page.getByRole('dialog', { name: 'Connect to Monzo' })
      const box = window.getByRole('searchbox')
      await expect(box).toBeFocused()
      await box.fill('Wise')
      await window.getByRole('button', { name: /^Wise/ }).click()
      await window.getByRole('textbox', { name: /^Reason/ }).fill('Rival')
      await page.keyboard.press('Enter')
      await expect(window).toHaveCount(0)
      await expect(kind(page, 'Organisations').getByRole('listitem')).toContainText('Rival')
      await page.getByRole('button', { name: 'Undo' }).click()
      await expect(kind(page, 'Organisations')).toHaveCount(0)
    })

    test('what is connected already says so, and its reason is changed', async ({ page }) => {
      await monzo(page)
      await connections(page)
        .getByRole('button', { name: /^Connect/ })
        .click()
      const window = page.getByRole('dialog', { name: 'Connect to Monzo' })
      await window.getByRole('searchbox').fill('Staff')
      await window.getByRole('button', { name: /^Staff Engineer/ }).click()
      await expect(window).toContainText(/already/i)
      const why = window.getByRole('textbox', { name: /^Reason/ })
      await expect(why).toHaveValue('Her team reads it')
      await why.fill('Ask her about it')
      await page.keyboard.press('Enter')
      await expect(kind(page, 'Reading').getByRole('listitem')).toContainText('Ask her about it')
      await expect(count(page)).toHaveText('2')
    })

    test('a reason is added from the menu, and then changed there', async ({ page }) => {
      const { id } = await monzo(page)
      const book = await apiPost(page, '/reading', { kind: 'book', title: 'Banking' })
      await apiPost(page, '/relations', {
        from: { type: 'reading', id: book.id },
        to: { type: 'organisation', id },
      })
      await page.reload()
      const more = connections(page).getByRole('button', { name: 'More for Banking' })
      await more.click()
      await item(page, 'Add a reason…').click()
      const reason = page.getByRole('dialog').getByRole('textbox', { name: /^Reason/ })
      await reason.fill('Priya lent it')
      await page.keyboard.press('Enter')
      const row = kind(page, 'Reading').getByRole('listitem').filter({ hasText: 'Banking' })
      await expect(row).toContainText('Priya lent it')
      await more.click()
      await item(page, 'Change the reason…').click()
      await expect(reason).toHaveValue('Priya lent it')
    })

    test('all of a kind are shown here, found by name, and kept by a reload', async ({ page }) => {
      const { id } = await monzo(page)
      for (let i = 1; i <= 7; i++)
        await apiPost(page, '/communication', {
          direction: 'received',
          channel: 'email',
          subject: `Message ${i}`,
          parties: [{ type: 'organisation', id, role: 'from' }],
        })
      await page.reload()
      const messages = kind(page, 'Messages')
      await expect(messages.getByRole('listitem')).toHaveCount(5)
      await messages.getByRole('button', { name: /^All 7/ }).click()
      await expect(messages.getByRole('listitem')).toHaveCount(7)
      await page.reload()
      await expect(messages.getByRole('listitem')).toHaveCount(7)
      await messages.getByRole('searchbox').fill('Message 3')
      await expect(messages.getByRole('listitem')).toHaveCount(1)
      await messages.getByRole('button', { name: 'Show fewer' }).click()
      await expect(messages.getByRole('listitem')).toHaveCount(5)
    })
  })
}

test('Enter takes the first thing found, never a new one before the search has answered', async ({
  page,
}) => {
  await monzo(page)
  await connections(page)
    .getByRole('button', { name: /^Connect/ })
    .click()
  const window = page.getByRole('dialog', { name: 'Connect to Monzo' })
  await window.getByRole('searchbox').fill('Wise')
  await page.keyboard.press('Enter')
  await expect(window.getByRole('textbox', { name: /^Reason/ })).toBeVisible()
  await expect(window.getByText('New task')).toHaveCount(0)
  await expect(window).toContainText('Wise')
})

test('Connect names the key L only while it would open the window', async ({ page }) => {
  await monzo(page)
  const connect = connections(page).getByRole('button', { name: /^Connect/ })
  await expect(connect).toHaveText('ConnectL')
  await main(page).getByRole('button', { name: 'Add notes' }).click()
  await main(page).locator('[data-markdown-editor] .cm-content').waitFor()
  const notes = main(page).getByRole('textbox', { name: 'Notes' })
  await expect(notes).toBeFocused()
  await expect(connect).toHaveText('Connect')
  await page.keyboard.type('Call Lill')
  await expect(notes).toHaveText('Call Lill')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await notes.blur()
  await expect(connect).toHaveText('ConnectL')
  await page.keyboard.press('l')
  await expect(page.getByRole('dialog', { name: 'Connect to Monzo' })).toBeVisible()
})

test('L opens Connect, and a new person made in it is connected', async ({ page }) => {
  await monzo(page)
  await page.locator('body').press('l')
  const window = page.getByRole('dialog', { name: 'Connect to Monzo' })
  await window.getByRole('searchbox').fill('Chloe Byrne')
  await window.getByRole('button', { name: 'New person “Chloe Byrne”' }).click()
  await window.getByRole('radio', { name: 'Works at Monzo' }).check()
  await window
    .getByRole('button', { name: /^(Make and connect|Connect|Create)/ })
    .last()
    .click()
  await expect(kind(page, 'People').getByRole('link', { name: 'Chloe Byrne' })).toBeVisible()
})

test('beside the page, previous and next go along its connections', async ({ page }) => {
  await monzo(page)
  await kind(page, 'People').getByRole('link', { name: 'Priya Nair' }).click()
  const panel = page.getByRole('complementary', { name: 'Inspector' })
  const [previous, next] = ['Previous', 'Next'].map((name) => panel.getByRole('button', { name }))
  await expect(panel.getByRole('heading', { name: 'Priya Nair' })).toBeVisible()
  await expect(previous!).toHaveAttribute('aria-disabled', 'true')
  await next!.click()
  await expect(panel).toContainText('Staff Engineer')
  await expect(kind(page, 'Reading').locator('[data-open]')).toHaveCount(1)
  await expect(next!).toHaveAttribute('aria-disabled', 'true')
  await previous!.click()
  await expect(panel.getByRole('heading', { name: 'Priya Nair' })).toBeVisible()
  // By its address alone it is in no list.
  await page.reload()
  await expect(panel.getByRole('heading', { name: 'Priya Nair' })).toBeVisible()
  await expect(next!).toHaveCount(0)
})
