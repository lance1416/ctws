import { expect, type Locator, type Page, test } from '@playwright/test'
import { apiPost, registerFreshUser } from './helpers'

/** Where a menu is in the window, and how much of it has to be scrolled to. */
const place = (menu: Locator) =>
  menu.evaluate((el) => {
    const { top, bottom, left, right } = el.getBoundingClientRect()
    return {
      isInside:
        top >= 0 &&
        left >= 0 &&
        bottom <= window.innerHeight &&
        right <= document.documentElement.clientWidth,
      hidden: el.scrollHeight - el.clientHeight,
    }
  })

const WHOLE = { isInside: true, hidden: 0 }

async function aThread(page: Page): Promise<string> {
  const org = await apiPost(page, '/organisations', { name: 'Northwind' })
  const { threadId } = await apiPost<{ threadId: string }>(page, '/communication', {
    direction: 'received',
    channel: 'email',
    subject: 'The offer',
    body: Array.from({ length: 6 }, (_, i) => `Line ${i + 1}.`).join('\n\n'),
    parties: [{ type: 'organisation', id: org.id, role: 'from' }],
  })
  return threadId
}

for (const [width, height] of [
  [1440, 900],
  [1366, 768],
  [390, 844],
] as const) {
  test.describe(`at ${width} x ${height}`, () => {
    test.use({ viewport: { width, height } })

    test('a message’s menu is whole', async ({ page }) => {
      await registerFreshUser(page)
      await page.goto(`/communication/threads/${await aThread(page)}`)
      await page
        .getByRole('main')
        .getByRole('button', { name: /^More for/ })
        .first()
        .click()
      const menu = page.getByRole('menu')
      await expect(menu.getByRole('menuitem', { name: 'Delete message…' })).toBeVisible()
      await expect.poll(() => place(menu)).toEqual(WHOLE)
    })
  })
}

for (const [width, height] of [
  [1440, 900],
  [1366, 768],
] as const)
  test(`a note’s menu and its 14 folders are whole at ${width} x ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await registerFreshUser(page)
    for (let i = 1; i <= 14; i++) await apiPost(page, '/notes/folders', { name: `Folder ${i}` })
    const note = await apiPost(page, '/notes', { title: 'Tyres', body: 'x' })
    await page.goto(`/notes/${note.id}`)
    await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
    await expect.poll(() => place(page.getByRole('menu'))).toEqual(WHOLE)
    await page.getByRole('menuitem', { name: 'Move to…' }).press('ArrowRight')
    const last = page.getByRole('menuitemradio', { name: 'Folder 14' })
    await expect(last).toBeInViewport({ ratio: 1 })
    await expect.poll(() => place(page.getByRole('menu').last())).toEqual(WHOLE)
  })

test('a menu too tall for above and below its button is beside it, and scrolls only in a window lower than it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const note = await apiPost(page, '/notes', { title: 'Tyres', body: 'x' })
  await page.setViewportSize({ width: 1280, height: 280 })
  await page.goto(`/notes/${note.id}`)
  const more = page.getByRole('main').getByRole('button', { name: 'More', exact: true })
  const menu = page.getByRole('menu')
  await more.click()
  await expect.poll(() => place(menu)).toEqual(WHOLE)
  const [button, box] = [(await more.boundingBox())!, (await menu.boundingBox())!]
  expect(box.x + box.width).toBeLessThanOrEqual(button.x)

  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1280, height: 200 })
  await more.click()
  await expect.poll(async () => (await place(menu)).isInside).toBe(true)
  expect((await place(menu)).hidden).toBeGreaterThan(0)
  await page.keyboard.press('End')
  await expect(page.getByRole('menuitem', { name: 'Delete Tyres…' })).toBeInViewport({ ratio: 1 })
})

for (const by of ['a press', 'the keyboard'])
  test(`a list too long for its menu opens at the item it is on, by ${by}`, async ({ page }) => {
    await registerFreshUser(page)
    let last = ''
    for (let i = 10; i <= 39; i++)
      last = (await apiPost(page, '/notes/folders', { name: `Folder ${i}` })).id
    const note = await apiPost(page, '/notes', { title: 'Tyres', body: 'x', folderId: last })
    await page.setViewportSize({ width: 1280, height: 500 })
    await page.goto(`/notes/${note.id}`)
    const more = page.getByRole('main').getByRole('button', { name: 'More', exact: true })
    if (by === 'a press') await more.click()
    else await more.press('Enter')
    const move = page.getByRole('menuitem', { name: 'Move to…' })
    if (by === 'a press') await move.click()
    else await move.press('ArrowRight')
    const now = page.getByRole('menuitemradio', { name: 'Folder 39' })
    await expect(now).toBeChecked()
    await expect(now).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('menuitem', { name: 'New folder…' })).toBeInViewport({ ratio: 1 })
    if (by === 'the keyboard') await expect(now).toBeFocused()
  })

test('the time of the reminder is in sight when its menu opens', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/settings/preferences')
  await page.getByRole('button', { name: /^Remind me at/ }).click()
  const now = page.getByRole('menuitemradio', { checked: true })
  await expect(now).toBeFocused()
  await expect(now).toBeInViewport({ ratio: 1 })
})

test('a list under a field takes the height there is, without covering the field', async ({
  page,
}) => {
  await registerFreshUser(page)
  const person = await apiPost(page, '/people', { givenName: 'Mira' })
  await page.goto(`/people/${person.id}`)
  await page.getByRole('button', { name: 'Add time zone', exact: true }).click()
  const field = page.getByRole('combobox', { name: 'Time zone' })
  await field.fill('a')
  const list = page.getByRole('listbox')
  for (const height of [900, 600, 360]) {
    await page.setViewportSize({ width: 1440, height })
    await field.scrollIntoViewIfNeeded()
    await expect
      .poll(async () => {
        const [at, box] = [(await field.boundingBox())!, (await list.boundingBox())!]
        const [over, under] = [at.y, height - at.y - at.height]
        return {
          isClear: box.y >= at.y + at.height || box.y + box.height <= at.y,
          isInside: (await place(list)).isInside,
          // Whole, or in all of the room there is but what is kept free around it.
          isTall:
            (await list.evaluate((el) => el.scrollHeight <= el.clientHeight)) ||
            (under >= 260 ? under : Math.max(over, under)) - box.height <= 60,
        }
      })
      .toEqual({ isClear: true, isInside: true, isTall: true })
  }
})
