import { expect, test, type Page } from '@playwright/test'
import { apiPost, gate, makeProject, makeTask, registerFreshUser } from './helpers'
import { PHONE } from './targets'

/**
 * What is still being read is neither full nor empty: a region whose layout the data decides waits
 * for all of it and comes in at once, showing one plain bar if it takes a while.
 */

test('still being read, the connections of a person are not said to be none', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await registerFreshUser(page)
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira Chen' })
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  await page.route(/\/api\/v1\/connections\?/, async (route) => {
    await held
    await route.continue()
  })
  await page.goto(`/people/${mira.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Mira Chen' })).toBeVisible()
  const list = page.getByRole('main').getByRole('region', { name: 'Connections' })
  await expect(list).toBeVisible()
  await expect(list).not.toContainText('Nothing')
  release()
  await expect(list).toContainText('Nothing')
})

test('Today: while one side block is still read, the side is one bar, no block saying 0', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await registerFreshUser(page)
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  await page.route(/\/api\/v1\/communication\?.*view=followups/, async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/today')
  const waiting = page.locator('[data-today-side-waiting]')
  await expect(waiting.locator('[aria-busy="true"]')).toHaveCount(1)
  // Neither a block nor the line of those with nothing, till all is read.
  const nothing = page.locator('[data-nothing-today]')
  for (const name of ['Follow up', 'Ready to start', 'Birthdays'])
    await expect(page.getByRole('region', { name, exact: true })).toBeHidden()
  await expect(nothing).toBeHidden()
  release()
  await expect(nothing).toContainText('Follow up')
  await expect(waiting).toHaveCount(0)
})

test('a meeting whose notes are still read says nothing of them till they are in', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await registerFreshUser(page)
  const made = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Weekly sync',
    startsLocal: '2026-10-20T14:00',
    timeZone: 'Europe/London',
    durationMinutes: 30,
  })
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  await page.route(/\/api\/v1\/notes\?.*anchor=meeting/, async (route) => {
    await held
    await route.continue()
  })
  await page.goto(`/meetings/${made.meetingId}?at=2026-10-20T14:00`)
  await expect(page.getByRole('heading', { level: 1, name: 'Weekly sync' })).toBeVisible()
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(1)
  const notes = page.getByRole('region', { name: 'Notes', exact: true })
  await expect(notes).toBeHidden()
  release()
  await expect(notes).toContainText('Write what was said')
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0)
})

test('a person still being read: past 400ms, where their head goes, and nothing under it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await registerFreshUser(page)
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira Chen' })
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  await page.route(/\/api\/v1\/people(\?|$)/, async (route) => {
    await held
    await route.continue()
  })
  await page.goto(`/people/${mira.id}`)
  const head = page.locator('main [aria-busy="true"]')
  await expect(head).toHaveCount(1)
  await expect(head.locator('.rounded-full')).toHaveCount(1)
  await expect(page.getByRole('region', { name: 'Meetings', exact: true })).toHaveCount(0)
  release()
  await expect(page.getByRole('heading', { level: 1, name: 'Mira Chen' })).toBeVisible()
  await expect(head).toHaveCount(0)
})

test('a reading item still being read: the two lines of its head, the badge where it will be', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await registerFreshUser(page)
  const book = await apiPost<{ id: string }>(page, '/reading', {
    kind: 'book',
    title: 'The C book',
  })
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  await page.route(/\/api\/v1\/reading(\?|$)/, async (route) => {
    await held
    await route.continue()
  })
  await page.goto(`/reading/${book.id}`)
  const badge = page.locator('main [aria-busy="true"] > span').first()
  await expect(badge).toBeVisible()
  const waitingAt = (await badge.boundingBox())!.y
  release()
  const title = page.getByRole('heading', { level: 1, name: 'The C book' })
  await expect(title).toBeVisible()
  const real = title.locator('xpath=ancestor::header[1]/*[1]')
  expect(Math.abs((await real.boundingBox())!.y - waitingAt)).toBeLessThanOrEqual(1)
})

/** The address of every area, and of one thing of each kind. */
async function everyPage(page: Page): Promise<string[]> {
  const project = await makeProject(page, 'Atlas')
  const task = await makeTask(page, project, 'Draft the brief')
  const { id: person } = await apiPost(page, '/people', { name: 'Mira Chen' })
  const { id: organisation } = await apiPost(page, '/organisations', { name: 'Morrow Legal' })
  const { id: book } = await apiPost(page, '/reading', { kind: 'book', title: 'Dune' })
  const { id: note } = await apiPost(page, '/notes', { title: 'Plan', body: 'Words' })
  const { meetingId } = await apiPost(page, '/meetings', {
    title: 'Weekly sync',
    startsLocal: '2026-10-20T14:00',
    timeZone: 'Europe/London',
    durationMinutes: 30,
  })
  const message = await apiPost(page, '/communication', {
    subject: 'The contract',
    direction: 'received',
    channel: 'email',
    parties: [{ type: 'person', id: person, role: 'from' }],
  })
  return [
    '/today',
    '/tasks',
    '/projects',
    '/people',
    '/organisations',
    '/meetings',
    '/communication',
    '/reading',
    '/notes',
    '/review',
    '/calendar?day=2026-10-20',
    `/projects/${project}`,
    `/tasks/${task}`,
    `/people/${person}`,
    `/organisations/${organisation}`,
    `/reading/${book}`,
    `/notes/${note}`,
    `/meetings/${meetingId}?at=2026-10-20T14:00`,
    `/communication/threads/${message.threadId}`,
    `/communication/${message.id}`,
  ]
}

for (const viewport of [{ width: 1440, height: 900 }, PHONE])
  test(`every page says that it is still being read, and not that it is empty, at ${viewport.width}`, async ({
    page,
  }) => {
    test.slow()
    await page.setViewportSize(viewport)
    await registerFreshUser(page)
    const pages = await everyPage(page)
    for (const at of pages)
      await test.step(at, async () => {
        const reads = gate()
        // Who is signed in is known; nothing else is.
        await page.route(/\/api\/v1\/(?!auth\/)/, async (r) => {
          await reads.wait
          await r.continue().catch(() => {})
        })
        await page.goto(at)
        const main = page.getByRole('main')
        const waiting = main.locator('[aria-busy="true"]').filter({ visible: true })
        await expect.soft(waiting.first(), at).toBeVisible()
        // The page's own code has come by then, and both waits, 300 and 400 ms, are over.
        await page.waitForTimeout(1000)
        await expect.soft(waiting.first(), at).toBeVisible()
        // What is drawn and not shown is not said; "No date" and "No notes yet" are filters.
        const said = /None yet|None for|Nothing|No (?!date|notes yet|project|one)/
        await expect.soft(main, at).not.toContainText(said, { useInnerText: true })
        const beside = page.locator('aside, [role=complementary]').filter({ visible: true })
        if ((await beside.count()) > 0)
          await expect.soft(beside.locator('[aria-busy="true"]').first(), at).toBeVisible()
        reads.open()
        await expect.soft(waiting, at).toHaveCount(0)
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })
  })
