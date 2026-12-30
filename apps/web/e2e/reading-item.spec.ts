import { expect, test, type Page } from '@playwright/test'
import { apiPost, makeProject, makeReading, registerFreshUser, WEB } from './helpers'

const main = (page: Page) => page.getByRole('main')
const details = (page: Page) => main(page).getByRole('region', { name: 'Details' })
const row = (page: Page, name: string) => details(page).getByRole('group', { name, exact: true })
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' })
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024
const read = async (page: Page, id: string) =>
  (await page.request.get(`/api/v1/reading/${id}`)).json()

async function add(page: Page, label: string) {
  if (!isPhone(page))
    return details(page)
      .getByRole('button', { name: `Add ${label.toLowerCase()}`, exact: true })
      .click()
  await details(page)
    .getByRole('button', { name: /^Add a detail/ })
    .click()
  await page.getByRole('dialog').getByRole('button', { name: label, exact: true }).click()
}

/** Something in the page's "…", a sheet on a phone. */
async function fromMore(page: Page, name: string | RegExp) {
  await page.getByRole('button', { name: 'More', exact: true }).last().click()
  await page
    .getByRole('menuitem', { name })
    .or(page.getByRole('dialog').getByRole('button', { name }))
    .click()
}

for (const width of [1440, 1100, 390]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('each value of a book is written where it is read, and taken back', async ({ page }) => {
      await registerFreshUser(page)
      const project = await makeProject(page, 'Job hunt')
      const id = await makeReading(page, { kind: 'book', title: 'Staff Engineer' })
      await page.goto(`/reading/${id}`)
      await expect(row(page, 'Added')).toBeVisible()
      await expect(row(page, 'Added').getByRole('button')).toHaveCount(0)
      // One way back, in the page's own bar.
      if (isPhone(page))
        await expect(page.getByRole('link', { name: 'Reading', exact: true })).toHaveCount(1)

      await add(page, 'Author')
      await page.getByRole('textbox', { name: 'Author' }).fill('Will Larson')
      await page.keyboard.press('Enter')
      const author = row(page, 'Author').getByRole('button')
      await expect(author).toHaveText('Will Larson')
      await expect(author).toBeFocused()

      await add(page, 'Project')
      await page.getByRole('menuitemradio', { name: 'Job hunt' }).click()
      await expect(row(page, 'Project').getByRole('link', { name: 'Job hunt' })).toHaveAttribute(
        'href',
        `/projects/${project}`,
      )

      await add(page, 'Finish by')
      await page.locator('[data-day-menu]').getByRole('button', { name: 'Tomorrow' }).click()
      await expect(row(page, 'Finish by')).toContainText('Tomorrow')
      await undo(page).click()
      await expect(row(page, 'Finish by')).toHaveCount(0)

      await main(page).getByRole('button', { name: 'Staff Engineer', exact: true }).click()
      await page.getByRole('textbox', { name: 'Name' }).fill('Staff Engineer, 2nd edition')
      await page.keyboard.press('Enter')
      await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(
        'Staff Engineer, 2nd edition',
      )
      await expect
        .poll(async () => {
          const b = await read(page, id)
          return [b.title, b.author, b.projectId, b.planOn]
        })
        .toEqual(['Staff Engineer, 2nd edition', 'Will Larson', project, null])
    })

    test('who recommended it is found by name, changed and taken away', async ({ page }) => {
      await registerFreshUser(page)
      const mira = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
      await apiPost(page, '/people', { givenName: 'Tom', familyName: 'Okafor' })
      const id = await makeReading(page, { kind: 'book', title: 'Dune' })
      await page.goto(`/reading/${id}`)
      await add(page, 'Recommended by')
      await page.getByRole('dialog').getByRole('combobox').fill('Mira')
      await page.getByRole('option', { name: /Mira Chen/ }).click()
      const by = row(page, 'Recommended by')
      await expect(by.getByRole('link', { name: 'Mira Chen' })).toHaveAttribute(
        'href',
        `/people/${mira.id}`,
      )
      const change = by.getByRole('button', { name: 'Change recommended by' })
      await change.click()
      await page.getByRole('menuitemradio', { name: 'Someone else…' }).click()
      await page.getByRole('dialog').getByRole('combobox').fill('Tom')
      await page.getByRole('option', { name: /Tom Okafor/ }).click()
      await expect(by.getByRole('link', { name: 'Tom Okafor' })).toBeVisible()
      await change.click()
      await page.getByRole('menuitemradio', { name: 'Nobody' }).click()
      await expect(by).toHaveCount(0)
      await expect.poll(async () => (await read(page, id)).recommendedBy).toBeNull()
    })

    test('a web page opens from the head, and its address is changed beside it', async ({
      page,
    }) => {
      await registerFreshUser(page)
      const { id } = await apiPost(page, '/reading', {
        kind: 'link',
        url: 'https://example.com/a',
      })
      await page.goto(`/reading/${id}`)
      await expect(
        main(page).getByRole('link', { name: 'Open website', exact: true }),
      ).toHaveAttribute('href', 'https://example.com/a')
      const link = row(page, 'Link')
      await expect(link.getByRole('link', { name: 'example.com/a' })).toHaveAttribute(
        'target',
        '_blank',
      )
      const change = link.getByRole('button', { name: 'Change link' })
      await change.click()
      await page.getByRole('textbox', { name: 'Link' }).fill('not an address')
      await page.keyboard.press('Enter')
      await expect(link.getByRole('alert')).toContainText(
        'Use a web address, like github.com/acme.',
      )
      await change.click()
      await page.getByRole('textbox', { name: 'Link' }).fill('example.com/b')
      await page.keyboard.press('Enter')
      await expect(link.getByRole('link', { name: 'example.com/b' })).toBeVisible()
      await expect(link.getByRole('alert')).toHaveCount(0)
      await expect.poll(async () => (await read(page, id)).url).toBe('https://example.com/b')

      // Named here, and then by its page again.
      await main(page).getByRole('button', { name: 'example.com/b', exact: true }).click()
      await page.getByRole('textbox', { name: 'Name' }).fill('An essay')
      await page.keyboard.press('Enter')
      await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('An essay')
      await fromMore(page, 'Remove the title')
      await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('example.com/b')
    })

    test('nothing connected is one line, and what is connected is a list', async ({ page }) => {
      await registerFreshUser(page)
      const mira = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
      const id = await makeReading(page, { kind: 'book', title: 'Dune' })
      await page.goto(`/reading/${id}`)
      const list = main(page).getByRole('region', { name: 'Connections' })
      await expect(list).toContainText('Nothing yet. Connect a person, a task or a meeting.')
      await apiPost(page, '/relations', {
        from: { type: 'person', id: mira.id },
        to: { type: 'reading', id },
        note: 'lent me hers',
      })
      await page.reload()
      await expect(list.getByRole('link', { name: 'Mira Chen', exact: true })).toBeVisible()
      await expect(list).toContainText('lent me hers')
    })
  })
}

test('a reading item is deleted from its “…”, after one question', async ({ page }) => {
  await registerFreshUser(page)
  const id = await makeReading(page, { kind: 'book', title: '设计心理学' })
  await page.goto(`/reading/${id}`)
  await fromMore(page, /^Delete /)
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText(
    'Delete 设计心理学? It goes from your reading. Notes about it, and the people, tasks and projects it is connected to, stay. This cannot be undone.',
  )
  await ask.getByRole('button', { name: /^Delete/ }).click()
  await expect(page).toHaveURL(/\/reading$/)
  await expect(page.getByRole('main').getByText('设计心理学')).toHaveCount(0)
})

test('its delete question counts what goes with it', async ({ page }) => {
  await registerFreshUser(page)
  const id = await makeReading(page, { kind: 'book', title: 'Dune' })
  const of = { type: 'reading', id }
  for (const n of [1, 2])
    await apiPost(page, '/resources', { owner: of, url: `https://example.com/${n}` })
  for (const [name, note] of [
    ['Mira Chen', 'lent me hers'],
    ['Ying Chen', null],
  ] as const) {
    const person = await apiPost(page, '/people', { name })
    await apiPost(page, '/relations', {
      from: { type: 'person', id: person.id },
      to: of,
      ...(note ? { note } : {}),
    })
  }
  const set = await page.request.put(`/api/v1/reminders/reading/${id}`, {
    headers: WEB,
    data: { onDay: '2099-01-05' },
  })
  expect(set.ok(), await set.text()).toBe(true)
  await page.goto(`/reading/${id}`)
  await fromMore(page, /^Delete /)
  await expect(page.getByRole('alertdialog')).toContainText(
    'Delete Dune? It goes from your reading. Its 2 web links, 1 reminder and 2 connections you added (1 with a reason) go. Notes about it,',
  )
})

test('the panel has the whole of an item, and changes it there', async ({ page }) => {
  await registerFreshUser(page)
  const id = await makeReading(page, { kind: 'book', title: 'Dune' }, { author: 'Frank Herbert' })
  await page.goto(`/today?inspect=reading:${id}`)
  const panel = page.getByRole('complementary', { name: 'Inspector' })
  await panel.getByRole('button', { name: 'Author: Frank Herbert' }).click()
  await page.getByRole('textbox', { name: 'Author' }).fill('F. Herbert')
  await page.keyboard.press('Enter')
  await expect(panel.getByRole('button', { name: 'Author: F. Herbert' })).toBeVisible()
  await panel.getByRole('button', { name: /^Status: / }).click()
  await page.getByRole('menuitemradio', { name: 'Reading' }).click()
  await expect(panel.getByRole('group', { name: 'Reading since' })).toBeVisible()
  await expect(panel.getByRole('region', { name: 'Connections' })).toBeVisible()
  await expect(panel.getByRole('region', { name: 'Timeline' })).toBeVisible()
})
