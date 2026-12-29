import { expect, test, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser } from './helpers'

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
