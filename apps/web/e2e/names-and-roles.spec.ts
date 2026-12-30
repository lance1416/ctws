import { expect, test } from '@playwright/test'
import { apiPost, makeProject, makeTask, openTree, registerFreshUser } from './helpers'

/** What a page says of itself to one who hears it, and to one who uses it without a mouse. */
test.use({ viewport: { width: 1440, height: 900 } })

test('a subtask’s row says its level', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving flat')
  const pack = await makeTask(page, pid, 'Pack the books')
  await makeTask(page, pid, 'Buy boxes', {}, pack)
  await openTree(page, pid)
  for (const [title, level] of [
    ['Pack the books', '1'],
    ['Buy boxes', '2'],
  ] as const)
    await expect(
      page
        .getByRole('listitem')
        .filter({ has: page.getByRole('button', { name: `Task: ${title}`, exact: true }) }),
    ).toHaveAttribute('aria-level', level)
})

test('a field in error is described by what is wrong with it', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/organisations/new')
  await page
    .getByRole('button', { name: /^(Save|Create)/ })
    .first()
    .click()
  const name = page.getByRole('textbox', { name: 'Name', exact: true })
  await expect(name).toHaveAccessibleDescription('An organisation needs a name.')
  await expect(
    page.getByRole('alert').filter({ hasText: 'An organisation needs a name.' }),
  ).toBeVisible()

  await page.goto('/people/new')
  await page
    .getByRole('button', { name: /^(Save|Create)/ })
    .first()
    .click()
  await expect(page.getByRole('textbox', { name: 'Family name' })).toHaveAccessibleDescription(
    'Give them a name.',
  )

  await page.goto('/today')
  await page.locator('body').press('n')
  await page.keyboard.press('t')
  const planned = page.getByRole('dialog').getByRole('combobox', { name: 'Planned' })
  if (await planned.count()) {
    await planned.fill('someday soon')
    await planned.press('Enter')
    await expect(planned).toHaveAccessibleDescription(/\S/)
  }
})

test('each page has its own title', async ({ page }) => {
  await page.goto('/login')
  await expect(page).toHaveTitle('Sign in, CTWS')
  await page.goto('/signup')
  await expect(page).toHaveTitle('Create an account, CTWS')
  await registerFreshUser(page)
  const mira = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  const pid = await makeProject(page, 'Atlas')
  for (const [at, title] of [
    ['/today', 'Today, CTWS'],
    ['/people', 'People, CTWS'],
    ['/people/new', 'New person, People, CTWS'],
    [`/people/${mira.id}`, 'Mira Chen, People, CTWS'],
    [`/projects/${pid}`, /^Atlas, .*CTWS$/],
    ['/settings/preferences', /^Preferences, Settings, CTWS$/],
  ] as const) {
    await page.goto(at)
    await expect(page).toHaveTitle(title)
  }
})

test('after a form is saved, the focus is on the new page’s name', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/organisations/new')
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Harbour Lettings')
  await page
    .getByRole('button', { name: /^(Save|Create)/ })
    .first()
    .click()
  await expect(page).toHaveURL(/\/organisations\/[0-9a-f-]{36}$/)
  const name = page.getByRole('main').getByRole('heading', { level: 1 })
  await expect(name).toHaveText('Harbour Lettings')
  await expect(name).toBeFocused()
})

test('a control’s name has the words it shows', async ({ page }) => {
  // Narrow enough for a bar of icons alone.
  await page.setViewportSize({ width: 1200, height: 900 })
  await registerFreshUser(page)
  // This wide, the names are there from the start.
  const collapse = page.getByRole('button', { name: 'Collapse the icon bar' })
  await expect(collapse).toBeVisible()
  await expect(collapse).toContainText('Collapse')
})

test('an icon’s tip stays under the pointer, and Esc puts it away', async ({ page }) => {
  // Narrow enough for a bar of icons alone.
  await page.setViewportSize({ width: 1200, height: 900 })
  await registerFreshUser(page)
  // Closed by hand, so that each place has a tip.
  await page.getByRole('button', { name: 'Collapse the icon bar' }).click()
  await page.mouse.move(800, 400)
  const people = page
    .getByRole('navigation', { name: 'Modules' })
    .getByRole('link', { name: 'People' })
  const tip = people.locator('[data-icon-tip]')
  await people.hover()
  await expect(tip).toBeVisible()
  const [cell, box] = [(await people.boundingBox())!, (await tip.boundingBox())!]
  await page.mouse.move(cell.x + cell.width - 2, cell.y + cell.height / 2)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 })
  await page.waitForTimeout(300)
  await expect(tip).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tip).toBeHidden()

  await page.mouse.move(800, 400)
  await people.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(tip).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tip).toBeHidden()
  await expect(people).toBeFocused()
})

test('the first Tab stop goes past the bars to the page’s name', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/people')
  const name = page.getByRole('main').getByRole('heading', { level: 1 }).filter({ visible: true })
  await expect(name).toBeVisible()
  const skip = page.getByRole('link', { name: 'Skip to content' })
  // Off the page until the focus comes to it.
  expect((await skip.boundingBox())!.width).toBeLessThanOrEqual(1)
  await page.keyboard.press('Tab')
  await expect(skip).toBeFocused()
  expect((await skip.boundingBox())!.width).toBeGreaterThan(80)
  // On a ground of its own, over the bar's words.
  await expect(skip).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await page.keyboard.press('Enter')
  await expect(name).toBeFocused()
  await expect(page).toHaveURL(/\/people$/)
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => !!document.activeElement?.closest('main'))).toBe(true)
})

test('a note’s boxes are named by their tasks', async ({ page }) => {
  await registerFreshUser(page)
  const note = await apiPost(page, '/notes', {
    title: 'Van',
    body: 'Before\n\n- [ ] Call **the** van\n- [x] Buy [boxes](https://example.com)',
  })
  await page.goto(`/notes/${note.id}`)
  await expect(page.getByRole('checkbox', { name: 'Call the van', exact: true })).not.toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'Buy boxes', exact: true })).toBeChecked()
})

test('what was done is worded in a box that was there first', async ({ page }) => {
  // Each change to the foot's line, in order: the box alone, then its words.
  await page.addInitScript(() => {
    const seen: boolean[] = []
    ;(window as unknown as { seen: boolean[] }).seen = seen
    new MutationObserver(() => {
      const box = document.querySelector<HTMLElement>('[data-toast][role="status"]')
      if (box) seen.push(getComputedStyle(box.querySelector('span')!).visibility === 'visible')
    }).observe(document, { childList: true, subtree: true, attributes: true })
  })
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving flat')
  await makeTask(page, pid, 'Book the van')
  await page.reload()
  await page
    .getByRole('region', { name: 'Ready to start' })
    .getByRole('button', { name: 'Plan “Book the van” for today' })
    .click()
  await expect(page.getByRole('status').filter({ hasText: 'Plan changed' })).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { seen: boolean[] }).seen.at(-1)))
    .toBe(true)
  expect(await page.evaluate(() => (window as unknown as { seen: boolean[] }).seen[0])).toBe(false)
})

test('each area’s list is a table, each cell under its head', async ({ page }) => {
  await registerFreshUser(page)
  const north = await apiPost(page, '/organisations', { name: 'Northwind', type: 'company' })
  await apiPost(page, '/people', { name: 'Lena Fischer' })
  await apiPost(page, '/notes', { title: 'Packing list', body: 'x' })
  await apiPost(page, '/reading', { kind: 'book', title: 'The Long Way' })
  await apiPost(page, '/meetings', {
    title: 'Interview',
    startsLocal: '2025-03-04T14:00',
    durationMinutes: 30,
    timeZone: 'Europe/London',
  })
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Quote for the tiles',
    occurredAt: '2025-03-04T10:00:00.000Z',
    parties: [{ type: 'organisation', id: north.id, role: 'to' }],
  })
  for (const [at, name, heads, first] of [
    ['/people', 'People', ['Name', 'Organisation', 'Last in touch', 'Birthday'], 'Lena Fischer'],
    [
      '/organisations',
      'Organisations',
      ['Organisation', 'Project', 'Stage', 'Last contact', 'Next', 'Work there'],
      'Northwind',
    ],
    ['/notes', 'Notes', ['Note', 'Where', 'Edited'], 'Packing list'],
    [
      '/reading',
      'Reading',
      ['Title', 'Author or site', 'Recommended by', 'Project', 'Finish by', 'Added'],
      'The Long Way',
    ],
    ['/meetings', 'Past', ['Date', 'Time', 'Meeting', 'Place', 'With', 'Project'], 'Interview'],
    [
      '/meetings?notes=none',
      'Past',
      ['Date', 'Time', 'Meeting', 'Place', 'With', 'Project', 'Notes'],
      'Interview',
    ],
    [
      '/communication',
      'Threads',
      ['With', 'Thread', 'Channel', 'Last', 'Msgs', 'State'],
      'Quote for the tiles',
    ],
  ] as const) {
    await page.goto(at)
    const table = page.getByRole('main').getByRole('table', { name, exact: true })
    await expect(table.getByRole('columnheader'), at).toHaveText([...heads])
    const row = table
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader').getByRole('link', { name: first }) })
    await expect(row, at).toHaveCount(1)
    // One name, and a cell under each other head, at the head's own left edge.
    await expect(row.getByRole('cell'), at).toHaveCount(heads.length - 1)
    const left = (all: Element[]) => all.map((el) => Math.round(el.getBoundingClientRect().left))
    expect(await row.locator('[role="cell"], [role="rowheader"]').evaluateAll(left), at).toEqual(
      await table.getByRole('columnheader').evaluateAll(left),
    )
  }
  // On a phone the rows are cards: a list, with no heads to be under.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/people')
  await expect(
    page.getByRole('main').getByRole('listitem').filter({ hasText: 'Lena Fischer' }),
  ).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
})
