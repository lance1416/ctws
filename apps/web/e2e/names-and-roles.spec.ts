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
  await expect(page.getByRole('alert')).toHaveText('An organisation needs a name.')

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
  await registerFreshUser(page)
  const collapse = page.getByRole('button', { name: 'Collapse', exact: true })
  await expect(collapse).toBeVisible()
  await expect(collapse).toContainText('Collapse')
})

test('an icon’s tip stays under the pointer, and Esc puts it away', async ({ page }) => {
  await registerFreshUser(page)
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
