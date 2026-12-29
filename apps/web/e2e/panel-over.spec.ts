import { expect, test, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, openDetail, registerFreshUser } from './helpers'

/** A side panel lies over the page: what is on the page stays where it was. */

/** Every block of the page, where and how large it is, and where the page is scrolled. */
const layout = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main')!
    const boxes = [...main.querySelectorAll('section, [data-place], h1')]
      .filter((el) => !el.closest('[role="dialog"]'))
      .map((el) => {
        const r = el.getBoundingClientRect()
        const rows = el.querySelectorAll('li').length
        return [r.x, r.y, r.width, r.height].map(Math.round).concat(rows).join(' ')
      })
    return { scrolled: main.scrollTop, boxes }
  })

/** The layout once two looks a moment apart agree. */
async function settled(page: Page) {
  let last = ''
  await expect
    .poll(async () => {
      const now = JSON.stringify(await layout(page))
      const same = now === last
      last = now
      return same
    })
    .toBe(true)
  return last
}

const openBeside = (page: Page, thing: string) =>
  page.evaluate((thing) => {
    history.pushState(null, '', `${location.pathname}?inspect=${thing}`)
    dispatchEvent(new PopStateEvent('popstate'))
  }, thing)

async function world(page: Page) {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Garden')
  for (let i = 0; i < 12; i++) await makeTask(page, project, `Task ${i + 1}`)
  const organisation = await apiPost(page, '/organisations', { name: 'Harbour & Lane' })
  const person = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  // Only to have meetings coming; nothing expected comes from the date.
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  for (let i = 0; i < 6; i++)
    await apiPost(page, '/meetings', {
      title: `Meeting ${i + 1}`,
      startsLocal: `${tomorrow}T${10 + i}:00`,
      timeZone: 'Europe/London',
      durationMinutes: 30,
      attendeeIds: [person.id],
    })
  return { project, organisation: organisation.id, person: person.id }
}

for (const [width, height] of [
  [1024, 768],
  [1280, 800],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
] as const)
  test(`opening and closing a panel moves nothing on any page, ${width} by ${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    const ids = await world(page)
    for (const path of [
      '/',
      '/today',
      `/projects/${ids.project}`,
      `/people/${ids.person}`,
      `/organisations/${ids.organisation}`,
      '/meetings',
      '/communication',
    ]) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      // Every block has what it reads, before a block is measured.
      await page.waitForLoadState('networkidle')
      const before = await settled(page)
      await openBeside(page, `person:${ids.person}`)
      const panel = page.getByRole('complementary', { name: 'Inspector' })
      await expect(panel).toBeVisible()
      expect(await settled(page), `${path}, open`).toBe(before)
      await openBeside(page, `organisation:${ids.organisation}`)
      expect(await settled(page), `${path}, another`).toBe(before)
      // From the page too: it is still in use beside the panel.
      await page.locator('main').click({ position: { x: 4, y: 4 } })
      await page.keyboard.press('Escape')
      await expect(panel).toHaveCount(0)
      expect(await settled(page), `${path}, closed`).toBe(before)
    }
  })

test('the Workbench is laid out the same after the window has been narrow', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 })
  await world(page)
  await page.goto('/')
  await expect(page.locator('[data-next-meeting-card]')).toBeVisible()
  const before = await settled(page)
  for (const width of [1440, 1100, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1440 })
    await settled(page)
  }
  expect(await settled(page)).toBe(before)
  await page.reload()
  await expect(page.locator('[data-next-meeting-card]')).toBeVisible()
  expect(await settled(page)).toBe(before)
})

test('Tab to a control the panel covers closes it, and the control has the focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const ids = await world(page)
  await page.goto(`/projects/${ids.project}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await openBeside(page, `person:${ids.person}`)
  const panel = page.getByRole('complementary', { name: 'Inspector' })
  await expect(panel).toBeVisible()
  await page.getByRole('main').getByRole('button', { name: 'Task: Task 1', exact: true }).focus()
  /** Whether the focused control's middle is under the panel. */
  const covered = () =>
    page.evaluate(() => {
      const panel = document.querySelector('aside[aria-label="Inspector"]')
      const at = document.activeElement!
      if (!panel || panel.contains(at)) return false
      const [a, p] = [at.getBoundingClientRect(), panel.getBoundingClientRect()]
      return a.x + a.width / 2 > p.x && at.closest('main') !== null
    })
  for (let i = 0; i < 40 && (await panel.count()); i++) {
    await page.keyboard.press('Tab')
    await expect.poll(covered).toBe(false)
  }
  await expect(panel).toHaveCount(0)
  await expect(page.getByRole('main').locator(':focus')).toHaveCount(1)
})

test('on a phone the page behind a sheet is inert, and takes the focus back after it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const ids = await world(page)
  await page.goto(`/people/${ids.person}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await openBeside(page, `organisation:${ids.organisation}`)
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeVisible()
  await expect(page.locator('main')).toHaveAttribute('inert', '')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.locator('[inert]')).toHaveCount(0)
})

test('a project’s task panel closes as Tab reaches what it covers', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const ids = await world(page)
  await page.goto(`/projects/${ids.project}`)
  await openDetail(page, 'Task 1')
  const panel = page.locator('[data-detail-mode]')
  await expect(panel).toBeVisible()
  const covered = () =>
    page.evaluate(() => {
      const over = document.querySelector('[data-detail-mode]')
      const at = document.activeElement!
      if (!over || over.contains(at)) return false
      const a = at.getBoundingClientRect()
      return over.contains(document.elementFromPoint(a.x + a.width / 2, a.y + a.height / 2))
    })
  await page.getByRole('heading', { level: 1 }).click()
  for (let i = 0; i < 80 && (await panel.count()); i++) {
    await page.keyboard.press('Tab')
    await expect.poll(covered).toBe(false)
  }
})

test('on a phone Tab stays out of the covered page, and Esc closes the sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const ids = await world(page)
  await page.goto(`/people/${ids.person}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await openBeside(page, `organisation:${ids.organisation}`)
  const sheet = page.getByRole('complementary', { name: 'Inspector' })
  await expect(sheet).toBeVisible()
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab')
    await expect(page.getByRole('main').locator(':focus')).toHaveCount(0)
  }
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
})

test('on a phone the tab bar hides nothing that has the focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await world(page)
  await page.goto('/')
  await expect(page.locator('[data-next-meeting-card]')).toBeVisible()
  const under = () =>
    page.evaluate(() => {
      const at = document.activeElement!
      if (!at.closest('main')) return null
      const bar = document.querySelector('[data-bottom-bar]')!.getBoundingClientRect()
      return at.getBoundingClientRect().bottom > bar.top + 1 ? at.textContent : null
    })
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab')
    expect(await under()).toBeNull()
  }
})

test('a chip low on a six column Workbench leaves every block as high after its panel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 2560, height: 1440 })
  await world(page)
  await page.goto('/')
  await expect(page.locator('[data-next-meeting-card]')).toBeVisible()
  await page.waitForLoadState('networkidle')
  const chip = page.locator('[data-week-day] a').filter({ hasText: /\d\d:\d\d/ })
  await expect(chip.first()).toBeVisible()
  const heights = () =>
    page
      .locator('[data-place]')
      .evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().height)))
  const before = JSON.parse(await settled(page)) as unknown
  const high = await heights()
  await chip.last().click()
  const panel = page.getByRole('complementary', { name: 'Inspector' })
  await expect(panel).toBeVisible()
  await settled(page)
  await panel.getByRole('button', { name: 'Close', exact: true }).first().click()
  await expect(panel).toHaveCount(0)
  expect(JSON.parse(await settled(page))).toEqual(before)
  expect(await heights()).toEqual(high)
})
