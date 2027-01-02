import { expect, type Page, test } from '@playwright/test'
import { registerFreshUser, sidewaysScroll } from './helpers'
import { fakeTrash, type Gone, PROBLEM, refuse } from './trash'

// Settings, Recently deleted: what each row says, and bringing back or deleting for ever.

const PATH = '/settings/deleted'
const PHONE = { width: 390, height: 844 }
const LONG =
  'Measure every window in the flat and send the sizes to the shop before next Friday!!'.slice(
    0,
    80,
  )

const GONE: readonly Gone[] = [
  { type: 'reading', title: 'Thinking in Systems' },
  { type: 'project', title: 'Old flat', tasks: 9, daysLeft: 29 },
  { type: 'person', title: 'Theo Knight', daysLeft: 25 },
  { type: 'task', title: LONG, in: { type: 'project', title: 'Move to Hackney' }, daysLeft: 3 },
  { type: 'folder', title: 'Talks', daysLeft: 0 },
]

const row = (page: Page, title: string) => page.locator('[data-deletion]', { hasText: title })
const restoreOf = (page: Page, title: string) =>
  page.getByRole('button', { name: `Restore ${title}`, exact: true })
const moreOf = (page: Page, title: string) =>
  page.getByRole('button', { name: `More for ${title}`, exact: true })
const foot = (page: Page) => page.locator('[data-toast]')
const heading = (page: Page) => page.getByRole('heading', { name: 'Recently deleted', level: 1 })

async function open(page: Page, gone: readonly Gone[] = GONE) {
  const trash = await fakeTrash(page, gone)
  await registerFreshUser(page, PATH)
  await heading(page).waitFor()
  return trash
}

async function askForEver(page: Page, title: string) {
  await moreOf(page, title).click()
  await page.getByRole('menuitem', { name: 'Delete for ever…' }).click()
  return page.getByRole('alertdialog')
}

test('the settings list it last, and each row says what it was and how long is left', async ({
  page,
}) => {
  await open(page)
  await expect(
    page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link'),
  ).toHaveText(['Profile', 'Account', 'Preferences', 'Shortcuts', 'Data', 'Recently deleted'])
  await expect(
    page.getByText('Things stay here for 30 days. After that they are gone for ever.'),
  ).toBeVisible()
  await expect(page.locator('[data-total]:visible')).toHaveText('5')
  await expect(row(page, 'Thinking in Systems').getByRole('cell')).toHaveText(
    ['Reading', 'Today', '30 days', 'Restore'],
    { useInnerText: true },
  )
  await expect(row(page, 'Old flat')).toContainText('Project, with 9 tasks')
  await expect(row(page, 'Old flat')).toContainText('Yesterday')
  await expect(row(page, LONG)).toContainText('Task in Move to Hackney')
  await expect(row(page, LONG).getByText('3 days')).toHaveClass(/text-warn-t/)
  await expect(row(page, 'Theo Knight').getByText('25 days')).toHaveClass(/text-muted/)
  await expect(row(page, 'Talks')).toContainText('Last day')
  // A long name takes one line, and moves no column.
  const [a, b] = await Promise.all([
    row(page, LONG).boundingBox(),
    row(page, 'Talks').boundingBox(),
  ])
  expect(a!.height).toBe(b!.height)
})

test('beside the settings at 1024, with and without the names of the bar, each name can be read', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 800 })
  await open(page)
  const bar = page.getByRole('navigation', { name: 'Modules' })
  const reading = row(page, 'Thinking in Systems')
  for (const press of [null, 'Show names'] as const) {
    if (press) await bar.getByRole('button', { name: press }).click()
    await expect(
      bar.getByRole('button', { name: press ? 'Icons only' : 'Show names' }),
    ).toBeVisible()
    await expect(page.getByRole('columnheader')).toHaveText([
      'Name',
      'What',
      'Deleted',
      'Left',
      'Actions',
    ])
    await expect(reading.getByRole('cell')).toHaveText([
      'Reading',
      'Today',
      '30 days left',
      'Restore',
    ])
    for (const cell of await reading.getByRole('cell').all()) await expect(cell).toBeVisible()
    const room = await reading.getByRole('rowheader').evaluate((head) => {
      const mark = head.firstElementChild!.getBoundingClientRect()
      return head.getBoundingClientRect().right - mark.right - 10
    })
    expect(room, press ?? 'icons only').toBeGreaterThanOrEqual(200)
  }
})

test('Restore says where it went, opens it, and gives the focus to the next row', async ({
  page,
}) => {
  const trash = await open(page)
  await restoreOf(page, 'Theo Knight').focus()
  await page.keyboard.press('Enter')
  await expect(row(page, 'Theo Knight')).toHaveCount(0)
  await expect(foot(page)).toContainText('Restored Theo Knight')
  await expect(restoreOf(page, LONG)).toBeFocused()
  await expect(page.locator('[data-total]:visible')).toHaveText('4')

  // The last row: the one before it.
  await restoreOf(page, 'Talks').focus()
  await page.keyboard.press('Enter')
  await expect(restoreOf(page, LONG)).toBeFocused()

  const person = trash.rows.find((r) => r.type === 'reading')!
  await restoreOf(page, 'Thinking in Systems').click()
  await expect(foot(page)).toContainText('Restored Thinking in Systems')
  await foot(page).getByRole('button', { name: 'Open' }).click()
  await expect(page).toHaveURL(new RegExp(`/reading/${person.objectId}$`))
})

test('the last one restored leaves the focus on the title', async ({ page }) => {
  await open(page, [GONE[1]!])
  await restoreOf(page, 'Old flat').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Nothing deleted in the last 30 days.')).toBeVisible()
  await expect(heading(page)).toBeFocused()
  await expect(page.getByRole('searchbox', { name: 'Find a deleted thing' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^(Kind|Empty…)$/ })).toHaveCount(0)
  await expect(page.locator('[data-total]:visible')).toHaveText('0')
})

test('a row stays, not active, until the server answers, and others can be used', async ({
  page,
}) => {
  const trash = await open(page)
  let answer = () => {}
  const held = new Promise<void>((go) => (answer = go))
  trash.next = async (route) => {
    await held
    await refuse(route, 500, 'about:blank')
  }
  await restoreOf(page, 'Old flat').click()
  await expect(restoreOf(page, 'Old flat')).toHaveAttribute('aria-disabled', 'true')
  await expect(restoreOf(page, 'Theo Knight')).toHaveAttribute('aria-disabled', 'false')
  await restoreOf(page, 'Old flat').click({ force: true })
  answer()
  await expect(foot(page)).toContainText('Couldn’t restore Old flat.')
  await expect(row(page, 'Old flat')).toBeVisible()
  expect(trash.writes).toHaveLength(1)
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await expect(foot(page)).toContainText('Restored Old flat')
  await expect(row(page, 'Old flat')).toHaveCount(0)
})

test('a refusal says why, with nothing to press', async ({ page }) => {
  const trash = await open(page, [
    { type: 'resource', title: 'Survey report', in: { type: 'project', title: 'Move to Hackney' } },
    { type: 'project', title: 'Old flat' },
  ])
  trash.next = (route) => refuse(route, 409, `${PROBLEM}restore-owner-deleted`)
  await restoreOf(page, 'Survey report').click()
  await expect(foot(page)).toHaveText(
    'Couldn’t restore Survey report. Restore Move to Hackney first.',
  )
  await expect(foot(page).getByRole('button')).toHaveCount(0)
  await expect(row(page, 'Survey report')).toBeVisible()

  // Its days ended while the page was open.
  trash.next = async (route) => {
    trash.rows = trash.rows.filter((r) => r.title !== 'Old flat')
    await refuse(route, 409, `${PROBLEM}restore-expired`)
  }
  await restoreOf(page, 'Old flat').click()
  await expect(foot(page)).toHaveText('The 30 days of Old flat are over.')
  await expect(row(page, 'Old flat')).toHaveCount(0)
})

test('with one sentence more, long names are cut on the page and whole to a reader', async ({
  page,
}) => {
  await page.setViewportSize(PHONE)
  const trash = await open(page)
  trash.back = {
    elsewhere: { why: 'gone', lost: 'project' },
    in: { type: 'project', id: trash.rows[0]!.objectId, title: 'Inbox' },
  }
  await restoreOf(page, LONG).click()
  const said = foot(page).getByRole('status').or(foot(page))
  await expect(said.first()).toContainText(`Restored ${LONG} to Inbox. Its project is gone.`)
  const seen = foot(page).locator('[aria-hidden]').first()
  await expect(seen).toHaveText(
    `Restored ${LONG.slice(0, 40).trimEnd()}… to Inbox. Its project is gone.`,
  )
  // Two lines are enough for it.
  const cut = await seen.evaluate(
    (el) => el.parentElement!.scrollHeight - el.parentElement!.clientHeight,
  )
  expect(cut).toBeLessThanOrEqual(1)
})

test('Delete for ever asks, Esc keeps it, and the focus never lands on Restore', async ({
  page,
  browserName,
}) => {
  const trash = await open(page)
  const ask = await askForEver(page, 'Old flat')
  await expect(ask).toContainText(
    'Delete Old flat for ever? Its 9 tasks go too. You cannot get this project back.',
  )
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  await expect(moreOf(page, 'Old flat')).toBeFocused()
  expect(trash.writes).toEqual([])

  await askForEver(page, 'Old flat')
  // Tab goes to the other answer; Safari's Tab passes buttons by, its Option Tab does not.
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
  await expect(ask.getByRole('button', { name: 'Delete for ever' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(foot(page)).toHaveText('Old flat is gone for ever.')
  await expect(row(page, 'Old flat')).toHaveCount(0)
  await expect(moreOf(page, 'Theo Knight')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+z')
  expect(trash.writes).toHaveLength(1)
})

test('one that another window brought back is said to be back', async ({ page }) => {
  const trash = await open(page)
  trash.next = async (route) => {
    trash.rows = trash.rows.filter((r) => r.title !== 'Old flat')
    await refuse(route, 409, `${PROBLEM}already-restored`)
  }
  const ask = await askForEver(page, 'Old flat')
  await ask.getByRole('button', { name: 'Delete for ever' }).click()
  await expect(foot(page)).toContainText('Restored Old flat')
  await expect(foot(page).getByRole('button', { name: 'Open' })).toBeVisible()
  await expect(row(page, 'Old flat')).toHaveCount(0)
})

test('search and kind narrow the list, and Empty counts what does not show', async ({ page }) => {
  const trash = await open(page)
  const find = page.getByRole('searchbox', { name: 'Find a deleted thing' })
  await find.fill('k')
  await expect(page.getByText('3 of 5 deleted things')).toBeVisible()
  await find.fill('xyz')
  await expect(page.getByText('No deleted thing matches “xyz”.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await page.getByRole('button', { name: 'Kind', exact: true }).click()
  await expect(page.getByRole('option')).toHaveText([
    'Tasks1',
    'Projects1',
    'People1',
    'Reading1',
    'Folders1',
  ])
  await page.getByRole('option', { name: /^People/ }).click()
  await expect(page.locator('[data-deletion]')).toHaveCount(1)

  const newest = trash.rows[0]!.deletedAt
  await page.getByRole('button', { name: 'Empty…' }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText(
    'Delete all 5 things for ever, also the 4 that do not show now? You cannot get them back.',
  )
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Empty…' })).toBeFocused()
  await page.getByRole('button', { name: 'Empty…' }).click()
  await ask.getByRole('button', { name: 'Delete for ever' }).click()
  await expect(foot(page)).toHaveText('5 things are gone for ever.')
  await expect(page.getByText('Nothing deleted in the last 30 days.')).toBeVisible()
  await expect(heading(page)).toBeFocused()
  expect(trash.writes).toEqual([
    `DELETE /deletions?${new URLSearchParams({ upTo: newest, count: '5' })}`,
  ])
})

test('Empty with one thing asks about that thing', async ({ page }) => {
  await open(page, [GONE[2]!])
  await page.getByRole('button', { name: 'Empty…' }).click()
  await expect(page.getByRole('alertdialog')).toContainText(
    'Delete Theo Knight for ever? You cannot get this person back.',
  )
  await page.getByRole('button', { name: 'Delete for ever' }).click()
  await expect(foot(page)).toHaveText('Theo Knight is gone for ever.')
  await expect(heading(page)).toBeFocused()
})

test('a list that did not load says so in its place, and can be asked for again', async ({
  page,
}) => {
  await fakeTrash(page, GONE)
  let broken = true
  await page.route(/\/api\/v1\/deletions(\?|$)/, (route) =>
    broken ? refuse(route, 500, 'about:blank') : route.fallback(),
  )
  await registerFreshUser(page, PATH)
  await expect(page.getByText('Couldn’t load what you deleted.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Empty…' })).toBeDisabled()
  broken = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(row(page, 'Old flat')).toBeVisible()
})

test.describe('on a phone', () => {
  test.use({ viewport: PHONE })

  test('a tap on a row opens what else can be done; Restore stands beside it', async ({ page }) => {
    const trash = await open(page)
    await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible()
    await expect(row(page, LONG)).toContainText('3 days left')
    await expect(row(page, 'Talks')).toContainText('Last day')
    await expect(row(page, 'Talks')).not.toContainText('left')
    expect((await restoreOf(page, 'Talks').boundingBox())!.height).toBeGreaterThanOrEqual(44)
    const { doc, body } = await sidewaysScroll(page)
    expect([doc, body]).toEqual([0, 0])

    await moreOf(page, 'Old flat').click()
    const sheet = page.getByRole('dialog', { name: 'Old flat' })
    await expect(sheet).toContainText('Project, with 9 tasks')
    await page.keyboard.press('Escape')
    await expect(moreOf(page, 'Old flat')).toBeFocused()

    await moreOf(page, 'Old flat').click()
    await sheet.getByRole('button', { name: 'Delete for ever…' }).click()
    const ask = page.getByRole('alertdialog')
    await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(moreOf(page, 'Old flat')).toBeFocused()
    await moreOf(page, 'Old flat').click()
    await sheet.getByRole('button', { name: 'Delete for ever…' }).click()
    await ask.getByRole('button', { name: 'Delete for ever' }).click()
    await expect(foot(page)).toHaveText('Old flat is gone for ever.')
    await expect(moreOf(page, 'Theo Knight')).toBeFocused()
    expect(trash.writes).toHaveLength(1)
  })

  test('Empty… is in the head, and gone with the last thing', async ({ page }) => {
    await open(page)
    await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('button', { name: 'Empty…' }).click()
    await expect(page.getByRole('alertdialog')).toContainText('Delete all 5 things for ever?')
    await page.getByRole('button', { name: 'Delete for ever' }).click()
    await expect(foot(page)).toHaveText('5 things are gone for ever.')
    await expect(
      page.getByRole('main').getByRole('button', { name: 'More', exact: true }),
    ).toHaveCount(0)
    await expect(heading(page)).toBeFocused()
  })
})
