import { expect, test, type Page } from '@playwright/test'
import { apiPost, captureBox, registerFreshUser } from './helpers'

/** On a phone, what is done on a page moves nothing under the finger, and covers nothing. */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

const main = (page: Page) => page.getByRole('main')

test('Capture stays as it is as a line is added', async ({ page }) => {
  await registerFreshUser(page)
  await page.getByRole('button', { name: 'Capture' }).tap()
  const sheet = page.getByRole('dialog', { name: 'Capture' })
  const add = sheet.getByRole('button', { name: 'Add', exact: true })
  await captureBox(page).fill('Buy milk')
  const was = [await sheet.boundingBox(), await add.boundingBox()]
  await add.tap()
  await expect(sheet.getByRole('status')).toHaveText('Added to Inbox')
  expect([await sheet.boundingBox(), await add.boundingBox()]).toEqual(was)
  await sheet.getByRole('link', { name: 'Inbox' }).tap()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/\/projects\//)
})

/** An organisation with sixteen people, all shown, and one book, which Disconnect then takes off. */
async function disconnected(page: Page) {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/organisations', { name: 'Monzo', type: 'Company' })
  const connect = (type: string, other: string) =>
    apiPost(page, '/relations', { from: { type, id: other }, to: { type: 'organisation', id } })
  for (let i = 10; i < 26; i++)
    await connect('person', (await apiPost(page, '/people', { givenName: `Person ${i}` })).id)
  await connect('reading', (await apiPost(page, '/reading', { kind: 'book', title: 'Dune' })).id)
  await page.goto(`/organisations/${id}`)
  const block = main(page).getByRole('region', { name: 'Connections' })
  const people = block.getByRole('group', { name: 'People' })
  await people.getByRole('button', { name: /^(All|Show)/ }).tap()
  await expect(people.getByRole('listitem')).toHaveCount(16)
  const more = block.getByRole('button', { name: 'More for Dune' })
  await more.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const last = people.getByRole('listitem').last()
  const was = (await last.boundingBox())!.y
  await more.tap()
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).tap()
  await expect(block.getByRole('group', { name: 'Reading' })).toHaveCount(0)
  await expect(page.getByText('Disconnected from Dune')).toBeVisible()
  return { last, was }
}

test('Disconnect leaves the page where it is', async ({ page }) => {
  const { last, was } = await disconnected(page)
  // The last of its kind: the focus goes to the block's name, out of sight above.
  await expect(main(page).getByRole('heading', { name: 'Connections' })).toBeFocused()
  expect(Math.abs((await last.boundingBox())!.y - was)).toBeLessThan(2)
})

test('the page’s last rows come out from under Undo', async ({ page }) => {
  await disconnected(page)
  const under = await main(page).evaluate((el) => {
    el.scrollTo(0, el.scrollHeight)
    const rows = [...el.querySelectorAll('li, button')].map((r) => r.getBoundingClientRect())
    return Math.max(...rows.filter((r) => r.height > 0).map((r) => r.bottom))
  })
  expect((await page.locator('[data-toast]').boundingBox())!.y).toBeGreaterThanOrEqual(under)
})
