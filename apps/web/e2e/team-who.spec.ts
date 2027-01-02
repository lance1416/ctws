import { randomUUID } from 'node:crypto'
import { type UserId, WORKSPACE_HEADER } from '@ctws/contracts'
import { type Browser, expect, type Locator, type Page } from '@playwright/test'
import {
  joinTeam,
  makeTeam,
  nameAccount,
  registerFreshUser,
  serverSaysNow,
  test,
  WEB,
  writtenAt,
} from './helpers'
import { fakeTrash } from './trash'

// Who made a team's things, who changed and who deleted them. In a private workspace: nothing.

const NOW = '2027-01-12T14:20:10Z'
const MADE = '2027-01-09T09:30:00Z'
const TODAY = '2027-01-12T09:12:00Z'
const PHONE = { width: 390, height: 844 }

const asking =
  (page: Page, team: string | null) =>
  async <T = { id: string }>(method: string, path: string, data?: object): Promise<T> => {
    const res = await page.request.fetch(`/api/v1${path}`, {
      method,
      headers: { ...WEB, ...(team ? { [WORKSPACE_HEADER]: team } : {}) },
      ...(data ? { data } : {}),
    })
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true)
    return (res.status() === 204 ? null : await res.json()) as T
  }
type Asks = ReturnType<typeof asking>

test.use({ timezoneId: 'UTC' })

/** Robin Hale's page, a team of his with Maya in it, and what each of them asks the API. */
async function twoOf(page: Page, browser: Browser) {
  await registerFreshUser(page)
  const team = await makeTeam(page)
  const hers = await (await browser.newContext({ timezoneId: 'UTC' })).newPage()
  await hers.goto('/')
  await registerFreshUser(hers)
  await nameAccount(hers, 'Maya Lindqvist')
  await joinTeam(hers, team, '2026-12-04T10:00:00Z')
  await serverSaysNow(page, NOW)
  await serverSaysNow(hers, NOW)
  return { team, robin: asking(page, team), maya: asking(hers, team), hers }
}

const TABLE = { task: 'tasks', note: 'notes', meeting: 'meetings' } as const
const make = {
  task: async (ask: Asks) => {
    const { projects } = await ask<{ projects: { id: string }[] }>('GET', '/projects')
    return (await ask('POST', '/tasks', { projectId: projects[0]!.id, title: 'Book the van' })).id
  },
  note: async (ask: Asks) =>
    (await ask('POST', '/notes', { title: 'Keys', body: 'Bring the keys.' })).id,
  meeting: async (ask: Asks) =>
    (
      await ask<{ meetingId: string }>('POST', '/meetings', {
        title: 'Viewing',
        startsLocal: '2027-01-14T11:00',
        timeZone: 'UTC',
        durationMinutes: 45,
      })
    ).meetingId,
}
const madeBy = (page: Page) => page.locator('[data-made-by]')
const entry = (page: Page, text: string) =>
  page.getByRole('main').getByRole('listitem').filter({ hasText: text })

for (const kind of ['task', 'note', 'meeting'] as const) {
  test(`the page of a ${kind} says who made it and who changed it last`, async ({
    page,
    browser,
  }) => {
    const { team, robin, maya } = await twoOf(page, browser)
    const id = await make[kind](maya)
    writtenAt(TABLE[kind], id, { made: MADE, changed: MADE, unsigned: true })
    await page.goto(`/t/${team}/${TABLE[kind]}/${id}`)
    await expect(madeBy(page).locator('span')).toHaveText(['Created by Maya Lindqvist on Jan 9'])

    await robin('PATCH', `/${TABLE[kind]}/${id}`, { title: 'Another name' })
    writtenAt(TABLE[kind], id, { made: MADE, changed: TODAY })
    await page.reload()
    await expect(madeBy(page).locator('span')).toHaveText([
      'Created by Maya Lindqvist on Jan 9',
      // Only a note has no history under it that says the time.
      kind === 'note' ? 'Last changed by you today, 09:12' : 'Last changed by you today',
    ])

    // A version before changed it: it says nothing of who, so the page does not either.
    writtenAt(TABLE[kind], id, { made: MADE, changed: '2027-01-12T10:00:00Z', unsigned: true })
    await page.reload()
    await expect(madeBy(page).locator('span')).toHaveText(['Created by Maya Lindqvist on Jan 9'])
  })
}

test('each step of a history says who did it and when, also of one who left', async ({
  page,
  browser,
}) => {
  const { team, robin, maya, hers } = await twoOf(page, browser)
  const id = await make.task(maya)
  await robin('PATCH', `/tasks/${id}`, { title: 'Book the big van' })
  writtenAt('tasks', id, { made: MADE, changed: TODAY })
  await maya('POST', `/teams/this/leave`)
  await page.goto(`/t/${team}/tasks/${id}`)
  await expect(entry(page, 'Created')).toContainText('Maya Lindqvist')
  await expect(entry(page, 'Created')).toContainText('09:30')
  await expect(entry(page, 'Renamed')).toContainText('You')
  await expect(entry(page, 'Renamed')).toContainText('09:12')
  await hers.close()
})

test('on a phone each of the two is on its own line', async ({ page, browser }) => {
  await page.setViewportSize(PHONE)
  const { team, robin, maya } = await twoOf(page, browser)
  const id = await make.note(maya)
  await robin('PATCH', `/notes/${id}`, { title: 'Another name' })
  writtenAt('notes', id, { made: MADE, changed: TODAY })
  await page.goto(`/t/${team}/notes/${id}`)
  await expect(madeBy(page)).toBeVisible()
  const [first, last] = await Promise.all(
    [0, 1].map((i) => madeBy(page).locator('span').nth(i).boundingBox()),
  )
  expect(last!.y).toBeGreaterThan(first!.y)
})

test.describe('recently deleted in a team', () => {
  const row = (page: Page, title: string) => page.locator('[data-deletion]', { hasText: title })
  const HEADS = ['Name', 'What', 'By', 'Deleted', 'Left', 'Actions']
  const empty = (page: Page) => page.getByRole('button', { name: 'Empty…' })

  async function withDeleted(page: Page, browser: Browser) {
    const two = await twoOf(page, browser)
    for (const [ask, title] of [
      [two.robin, 'Old list'],
      [two.maya, 'Van prices'],
      [two.maya, 'Paint'],
    ] as const) {
      const { id } = await ask('POST', '/notes', { title, body: title })
      await ask('DELETE', `/notes/${id}`)
    }
    return two
  }

  test('says who deleted each, and is narrowed to one person', async ({ page, browser }) => {
    const { team } = await withDeleted(page, browser)
    await page.goto(`/t/${team}/settings/deleted`)
    await expect(row(page, 'Old list').getByRole('cell').nth(1)).toHaveText('RHYou')
    await expect(row(page, 'Paint').getByRole('cell').nth(1)).toHaveText('MLMaya Lindqvist')
    await expect(page.getByRole('main').getByText('Marsh Lane', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Person', exact: true }).click()
    const choices = page.getByRole('dialog', { name: 'Filter by person' })
    await expect(choices.getByText('You', { exact: true })).toBeVisible()
    await choices.getByText('Maya Lindqvist').click()
    await expect(page.locator('[data-deletion]')).toHaveCount(2)
    await expect(row(page, 'Old list')).toHaveCount(0)
    await page.getByRole('button', { name: 'Remove the Person filter' }).click()
    await expect(page.locator('[data-deletion]')).toHaveCount(3)
  })

  test('on a narrow page each name can be read, and every fact is there', async ({
    page,
    browser,
  }) => {
    const { team, hers } = await withDeleted(page, browser)
    for (const [who, by] of [
      [page, 'Maya Lindqvist'],
      [hers, 'You'],
    ] as const)
      for (const [width, names] of [
        [1024, 'Icons only'],
        [1024, 'Show names'],
        [1280, 'Icons only'],
        [1280, 'Show names'],
      ] as const) {
        await who.setViewportSize({ width, height: 800 })
        await who.goto(`/t/${team}/settings/deleted`)
        // The button says what a press does: “Icons only” while the names are shown.
        const bar = who.getByRole('navigation', { name: 'Modules' })
        const button = bar.getByRole('button', { name: /^(Icons only|Show names)$/ })
        if ((await button.textContent())?.includes(names) === false) await button.click()
        await expect(bar.getByRole('button', { name: names })).toBeVisible()
        const paint = row(who, 'Paint')
        for (const fact of [/^Note$/, by, /^30 days/])
          await expect(paint.getByText(fact).first()).toBeVisible()
        await expect(paint.getByRole('cell')).toHaveCount(5)
        await expect(who.getByRole('columnheader')).toHaveText(HEADS)
        await expect(paint.getByRole('button', { name: 'Restore Paint' })).toBeVisible()
        const room = await paint.getByRole('rowheader').evaluate((head) => {
          const mark = head.firstElementChild!.getBoundingClientRect()
          return head.getBoundingClientRect().right - mark.right - 10
        })
        expect(room, `${by} at ${width}, ${names}`).toBeGreaterThanOrEqual(200)
      }
  })

  test('the day of something deleted last year is on one line', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await registerFreshUser(page)
    const team = await makeTeam(page)
    await serverSaysNow(page, NOW)
    const me = { id: randomUUID() as UserId, name: 'Maya Lindqvist', avatarId: null }
    const gone = { type: 'note', by: me, daysLeft: 15 } as const
    await fakeTrash(page, [
      { ...gone, title: 'Paint', deletedAt: '2027-01-09T10:00:00.000Z' },
      { ...gone, title: 'Old list', deletedAt: '2026-12-28T10:00:00.000Z' },
    ])
    await page.goto(`/t/${team}/settings/deleted`)
    const day = row(page, 'Old list').getByText('Dec 28, 2026')
    await expect(day).toBeVisible()
    const high = async (of: Locator) => (await of.boundingBox())!.height
    expect(await high(day)).toBe(await high(row(page, 'Paint').getByText('Jan 9')))
  })

  test('only the owner deletes for ever', async ({ page, browser }) => {
    const { team, hers } = await withDeleted(page, browser)
    await page.goto(`/t/${team}/settings/deleted`)
    await expect(empty(page)).toBeVisible()
    await expect(page.getByRole('button', { name: 'More for Paint' })).toBeVisible()
    for (const size of [{ width: 1280, height: 800 }, PHONE]) {
      await hers.setViewportSize(size)
      await hers.goto(`/t/${team}/settings/deleted`)
      await expect(hers.getByRole('button', { name: 'Restore Paint' })).toBeVisible()
      await expect(row(hers, 'Paint')).toContainText('You')
      await expect(empty(hers)).toHaveCount(0)
      await expect(hers.getByRole('main').getByRole('button', { name: /^More/ })).toHaveCount(0)
    }
  })
})

test('a private workspace says nothing of who', async ({ page }) => {
  await registerFreshUser(page)
  const ask = asking(page, null)
  for (const kind of ['task', 'note', 'meeting'] as const) {
    const id = await make[kind](ask)
    await ask('PATCH', `/${TABLE[kind]}/${id}`, { title: 'Another name' })
    await page.goto(`/${TABLE[kind]}/${id}`)
    const said =
      kind === 'note'
        ? page.getByText('Saved', { exact: true })
        : page
            .getByRole('main')
            .getByText(/^Renamed from/)
            .first()
    await expect(said).toBeVisible()
    await expect(madeBy(page)).toHaveCount(0)
    await expect(page.getByRole('main').getByText('You', { exact: true })).toHaveCount(0)
  }
  const { id } = await ask('POST', '/notes', { title: 'Paint', body: 'x' })
  await ask('DELETE', `/notes/${id}`)
  await page.goto('/settings/deleted')
  await expect(page.getByRole('columnheader')).toHaveText([
    'Name',
    'What',
    'Deleted',
    'Left',
    'Actions',
  ])
  await expect(page.getByRole('button', { name: 'Person', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Empty…' })).toBeVisible()
})
