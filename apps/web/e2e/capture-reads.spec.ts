import { expect, test, type Page } from '@playwright/test'
import { dayOffset } from './days'
import { makeProject, openCapture, registerFreshUser, serverTask, WEB } from './helpers'

/**
 * The capture box reads a task's days and a project out of the line: tinted where they stand,
 * shown beside Lands in, and gone from the title once added. A tint clicked is words again; a
 * place picked by hand wins over one read. What was made is read back from the server.
 */

const inboxOf = async (page: Page): Promise<string> => {
  const res = await page.request.get('/api/v1/projects', { headers: WEB })
  const { projects } = (await res.json()) as { projects: { id: string; isInbox: boolean }[] }
  return projects.find((p) => p.isInbox)!.id
}
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Capture' })
const read = (page: Page, kind: string) => dialog(page).locator(`mark[data-read="${kind}"]`)
const landsIn = (page: Page) => dialog(page).getByRole('button', { name: 'Lands in' })

test('a day and a #project are read, shown and left out of the title', async ({ page }) => {
  await registerFreshUser(page)
  const atlas = await makeProject(page, 'Atlas')
  await page.reload()
  const box = await openCapture(page)

  await box.fill('Call Anna tomorrow #Atlas')
  await expect(read(page, 'plan')).toHaveText('tomorrow')
  await expect(read(page, 'project')).toHaveText('#Atlas')
  await expect(landsIn(page)).toHaveText('ATAtlas')
  await expect(dialog(page).getByRole('button', { name: /^Planned / })).toBeVisible()
  await box.press('Enter')
  await expect(box).toHaveValue('')

  const made = await serverTask(page, atlas, 'Call Anna')
  expect(made).toMatchObject({ scheduledOn: dayOffset(1), dueAt: null, repeat: null })
})

test('a deadline keeps its time and plans nothing; a repeat with no day starts on its first', async ({
  page,
}) => {
  await registerFreshUser(page)
  const inbox = await inboxOf(page)
  const box = await openCapture(page)

  await box.fill('Send invoice due tomorrow at 4pm')
  await expect(read(page, 'due')).toHaveText('due tomorrow at 4pm')
  await expect(dialog(page).getByRole('button', { name: /^Due / })).toContainText(', 16:00')
  await expect(dialog(page).getByRole('button', { name: 'Planned', exact: true })).toBeVisible()
  await box.press('Enter')
  await expect(box).toHaveValue('')
  const invoice = await serverTask(page, inbox, 'Send invoice')
  expect(invoice.scheduledOn).toBeNull()
  expect(invoice.dueAt).not.toBeNull()

  await box.fill('Water the plants every day')
  await expect(dialog(page).locator('[data-read-out="repeat"]')).toHaveText('Daily')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  expect(await serverTask(page, inbox, 'Water the plants')).toMatchObject({
    scheduledOn: dayOffset(0),
    repeat: { kind: 'rule', rule: 'FREQ=DAILY' },
  })
})

test('a tint clicked is words again, and a place picked by hand wins', async ({ page }) => {
  await registerFreshUser(page)
  await makeProject(page, 'Atlas')
  await page.reload()
  const inbox = await inboxOf(page)
  const box = await openCapture(page)

  await box.fill('Read about Monday.com')
  await read(page, 'plan').hover()
  await expect(page.getByRole('tooltip')).toHaveText('Keep as text')
  await read(page, 'plan').click()
  await expect(read(page, 'plan')).toHaveCount(0)
  await expect(dialog(page).getByRole('button', { name: 'Planned', exact: true })).toBeVisible()
  await box.press('Enter')
  await expect(box).toHaveValue('')
  expect(await serverTask(page, inbox, 'Read about Monday.com')).toMatchObject({
    scheduledOn: null,
  })

  await box.fill('Sort the boxes #Atlas')
  await expect(landsIn(page)).toHaveText('ATAtlas')
  await landsIn(page).click()
  await page.getByRole('menuitem', { name: 'Inbox' }).click()
  await expect(read(page, 'project')).toHaveCount(0)
  await box.press('Enter')
  await expect(box).toHaveValue('')
  await serverTask(page, inbox, 'Sort the boxes #Atlas')
})

test('# lists the projects by the start of their names; Enter writes the one chosen', async ({
  page,
}) => {
  await registerFreshUser(page)
  await makeProject(page, 'Atlas')
  await makeProject(page, 'Attic clear-out')
  await makeProject(page, 'Garden')
  await page.reload()
  const box = await openCapture(page)

  await box.pressSequentially('Sort boxes #at')
  const list = page.getByRole('listbox', { name: 'Projects' })
  await expect(list.getByRole('option')).toHaveText(['ATAtlasEnter', /Attic clear-out/])
  await box.press('ArrowDown')
  await box.press('Enter')
  await expect(box).toHaveValue('Sort boxes #Attic clear-out ')
  await expect(list).toHaveCount(0)
  await expect(read(page, 'project')).toHaveText('#Attic clear-out')

  // A name typed in full is read already: Enter adds.
  await box.fill('')
  await box.pressSequentially('Plan #garden')
  await expect(list).toHaveCount(0)
  await expect(read(page, 'project')).toHaveText('#garden')

  // Nothing of that name: the list goes and the words stay words.
  await box.fill('')
  await box.pressSequentially('#Foo bar')
  await expect(list).toHaveCount(0)
  await expect(read(page, 'project')).toHaveCount(0)
})

test('letters an IME is still choosing from are not read', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'composition is driven through Chromium’s protocol')
  await registerFreshUser(page)
  const box = await openCapture(page)
  await box.fill('Ring Mira ')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'sun', selectionStart: 3, selectionEnd: 3 })
  await expect(box).toHaveValue('Ring Mira sun')
  await expect(read(page, 'plan')).toHaveCount(0)
  await expect(dialog(page).getByRole('button', { name: 'Planned', exact: true })).toBeVisible()
  await cdp.send('Input.insertText', { text: '孙' })
  await expect(box).toHaveValue('Ring Mira 孙')
  await expect(read(page, 'plan')).toHaveCount(0)
})

test('a day is picked for the plan and for the deadline, each under its own name', async ({
  page,
}) => {
  await registerFreshUser(page)
  const inbox = await inboxOf(page)
  const box = await openCapture(page)
  await box.fill('Send the lease back')
  const chip = (name: RegExp | string) => dialog(page).getByRole('button', { name, exact: true })
  await expect(chip('Planned')).toBeVisible()

  await chip('Due').click()
  const picker = page.getByRole('dialog', { name: 'Due' })
  await expect(picker).toContainText('The last day it can be done')
  const typed = picker.getByRole('textbox')
  await expect(typed).toHaveAttribute('placeholder', 'Type a day, or choose one')
  await typed.fill(dayOffset(7))
  await typed.press('Enter')
  // A day alone brings no time with it.
  await expect(chip(/^Due /)).not.toContainText(':')

  await chip('Planned').click()
  await expect(page.getByRole('dialog', { name: 'Planned' })).toContainText(
    'The day you want to do it',
  )
  await page.getByRole('button', { name: 'Planned tomorrow' }).click()
  await expect(chip(/^Planned /)).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Remove the planned day' }).click()
  await expect(chip('Planned')).toBeVisible()

  // A reading has no dates to give.
  await dialog(page).getByRole('radio', { name: 'Reading' }).click()
  await expect(chip(/^Due /)).toHaveCount(0)
  await dialog(page).getByRole('radio', { name: 'Task' }).click()
  await box.press('Enter')
  await expect(box).toHaveValue('')
  const made = await serverTask(page, inbox, 'Send the lease back')
  expect(made.scheduledOn).toBeNull()
  expect(made.dueAt).not.toBeNull()
})
