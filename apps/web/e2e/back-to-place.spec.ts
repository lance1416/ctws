import { expect, test, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  makeProject,
  makeTask,
  meetingToday,
  navLink,
  registerFreshUser,
} from './helpers'

/** Back returns to the page as it was left: as far down, and with the focus on what was opened. */
const main = (page: Page) => page.getByRole('main')
const scrolled = (page: Page) => main(page).evaluate((el) => el.scrollTop)

/** So much connected to it that its page is longer than the window. */
async function crowd(page: Page, to: { type: string; id: string }) {
  for (let i = 0; i < 24; i++) {
    const id = await makeProject(page, `Plan ${String(i).padStart(2, '0')}`)
    await apiPost(page, '/relations', { from: { type: 'project', id }, to })
  }
}

const THINGS = {
  organisation: async (page: Page) => {
    const { id } = await apiPost(page, '/organisations', { name: 'Monzo' })
    return { id, at: `/organisations/${id}` }
  },
  person: async (page: Page) => {
    const { id } = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
    return { id, at: `/people/${id}` }
  },
  project: async (page: Page) => {
    const id = await makeProject(page, 'Job hunt')
    return { id, at: `/projects/${id}` }
  },
  reading: async (page: Page) => {
    const { id } = await apiPost(page, '/reading', { kind: 'book', title: 'Dune' })
    return { id, at: `/reading/${id}` }
  },
} satisfies Record<string, (page: Page) => Promise<{ id: string; at: string }>>

for (const width of [1440, 1100, 390])
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 700 } })

    for (const [type, make] of Object.entries(THINGS))
      test(`Back to a ${type}’s page is where it was left`, async ({ page }) => {
        await registerFreshUser(page)
        const { id, at } = await make(page)
        await crowd(page, { type, id })
        const whole = `${at}?connections=project`
        await page.goto(whole)
        // By its place in the list: the menu of a row opens the same page.
        const plans = main(page)
          .locator('[data-connection]')
          .getByRole('link', { name: /^Plan \d\d$/ })
        await expect(plans).toHaveCount(24)
        const last = plans.last()
        await last.scrollIntoViewIfNeeded()
        const was = await scrolled(page)
        expect(was).toBeGreaterThan(100)
        await last.click()
        await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/)
        await expect(main(page).getByRole('heading', { level: 1, name: 'Plan 23' })).toBeVisible()
        await expect.poll(() => scrolled(page)).toBe(0)

        await page.goBack()
        await expect(page).toHaveURL(whole)
        await expect.poll(async () => Math.abs((await scrolled(page)) - was)).toBeLessThan(2)
        await expect(last).toBeInViewport()
        await expect(last).toBeFocused()
        // It is not held there: the page goes where it is sent.
        await main(page).hover()
        await page.mouse.wheel(0, -4000)
        await expect.poll(() => scrolled(page)).toBe(0)
      })
  })

test('on a phone, More opens at its top from the end of a long page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 500 })
  await registerFreshUser(page)
  const id = await makeProject(page, 'Job hunt')
  await crowd(page, { type: 'project', id })
  await page.goto(`/projects/${id}?connections=project`)
  await expect(main(page).locator('[data-connection]')).toHaveCount(24)
  await main(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
  const was = await scrolled(page)
  expect(was).toBeGreaterThan(300)
  await page.locator('[data-bottom-bar]').getByRole('link', { name: 'More' }).click()
  await expect(page).toHaveURL(/\/more$/)
  // The page left has a link to Projects too: this one is told by its name.
  await expect(main(page).getByRole('heading', { level: 1, name: 'More' })).toBeInViewport()
  expect(await scrolled(page)).toBe(0)
  await page.goBack()
  await expect.poll(async () => Math.abs((await scrolled(page)) - was)).toBeLessThan(2)
})

test.describe('beside a page', () => {
  test.use({ viewport: { width: 1440, height: 700 } })

  test('Back from what the panel’s pencil opens is the panel again, and then the page', async ({
    page,
  }) => {
    await registerFreshUser(page)
    const monzo = await apiPost(page, '/organisations', { name: 'Monzo' })
    const message = await apiPost(page, '/communication', {
      direction: 'received',
      channel: 'email',
      parties: [{ type: 'organisation', id: monzo.id, role: 'from' }],
      subject: 'Onsite dates',
    })
    const at = `/organisations/${monzo.id}`
    await page.goto(at)
    await page.goto(`${at}?inspect=communication:${message.id}`)
    const panel = page.getByRole('complementary', { name: 'Inspector' })
    for (const name of ['Edit', 'Open full page']) {
      await panel.getByRole('button', { name, exact: true }).click()
      await expect(page).toHaveURL(/\/communication\//)
      await expect(panel).toHaveCount(0)
      await page.goBack()
      await expect(page).toHaveURL(new RegExp(`${at}\\?inspect=`))
      await expect(panel).toBeVisible()
    }
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`${at}$`))
    await expect(panel).toHaveCount(0)
  })
})

test.describe('by the keyboard', () => {
  test.use({ viewport: { width: 1440, height: 800 } })

  const go = async (page: Page, key: string, path: RegExp) => {
    await page.keyboard.press('g')
    await page.keyboard.press(key)
    await expect(page).toHaveURL(path)
  }
  const link = (page: Page, name: string | RegExp) => main(page).getByRole('link', { name })

  test('after G and a letter, J goes into the list, and Enter opens', async ({ page }) => {
    await registerFreshUser(page)
    await makeProject(page, 'Job hunt')
    await apiPost(page, '/organisations', { name: 'Monzo' })
    await apiPost(page, '/reading', { kind: 'book', title: 'Dune' })
    await apiPost(page, '/notes', { title: 'A note', body: 'words' })
    await apiPost(page, '/communication', {
      direction: 'received',
      channel: 'email',
      parties: [{ type: 'address', address: 'sarah@example.com', role: 'from' }],
      subject: 'Onsite dates',
    })
    await meetingToday(page, 'Standup', '09:00', await accountZone(page))
    await page.goto('/')
    await navLink(page, 'Today').waitFor()
    for (const [key, area, name] of [
      ['p', 'projects', /Job hunt/],
      ['o', 'organisations', /Monzo/],
      ['r', 'reading', /Dune/],
      ['n', 'notes', /A note/],
      ['x', 'communication', /Onsite dates/],
      ['m', 'meetings', /Standup/],
    ] as const)
      await test.step(area, async () => {
        await go(page, key, new RegExp(`/${area}$`))
        await expect(link(page, name).first()).toBeVisible()
        await page.keyboard.press('j')
        await expect(link(page, name).first()).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(page).toHaveURL(new RegExp(`/${area}/.`))
      })
  })

  test('J, K and the arrows go along People, and on from the row that was opened', async ({
    page,
  }) => {
    await registerFreshUser(page)
    await apiPost(page, '/people', { givenName: 'Ada', familyName: 'Adams' })
    await apiPost(page, '/people', { givenName: 'Bo', familyName: 'Brown' })
    await go(page, 'e', /\/people$/)
    const [ada, bo] = [link(page, /Adams/), link(page, /Brown/)]
    await expect(bo).toBeVisible()
    await page.keyboard.press('j')
    await expect(ada).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(bo).toBeFocused()
    // It stops at the end.
    await page.keyboard.press('j')
    await expect(bo).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/people\/./)
    await page.goBack()
    await expect(bo).toBeFocused()
    await page.keyboard.press('k')
    await expect(ada).toBeFocused()
  })

  test('J goes through every project’s tasks, and into Today', async ({ page }) => {
    await registerFreshUser(page)
    const job = await makeProject(page, 'Job hunt')
    const flat = await makeProject(page, 'Move flat')
    await makeTask(page, job, 'Send the references', { dueAt: new Date().toISOString() })
    await makeTask(page, job, 'Book a train')
    await makeTask(page, flat, 'Pack the books')
    await page.goto('/today')
    await main(page).locator('[data-today-row]').waitFor()
    await go(page, 'k', /\/tasks$/)
    const row = main(page).locator('[data-handle-id]')
    await expect(row).toHaveCount(3)
    await page.keyboard.press('j')
    await expect(row.nth(0)).toBeFocused()
    await page.keyboard.press('j')
    await page.keyboard.press('j')
    await expect(row.nth(2)).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(row.nth(1)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(row.nth(1)).toBeFocused()

    await go(page, 't', /\/today$/)
    const due = main(page).locator('[data-today-row]')
    await expect(due).toBeVisible()
    await page.keyboard.press('j')
    await expect(due).toBeFocused()
  })

  test('a project’s name over its tasks shows the focus', async ({ page }) => {
    await registerFreshUser(page)
    const job = await makeProject(page, 'Job hunt')
    await makeTask(page, job, 'Send the references')
    await navLink(page, 'Tasks').click()
    const name = main(page)
      .locator('[data-task-group]')
      .getByRole('link', { name: 'Job hunt', exact: true })
    await main(page).getByRole('button', { name: 'Collapse Job hunt' }).focus()
    await page.keyboard.press('Tab')
    await expect(name).toBeFocused()
    // What cuts a long name does not cut the ring.
    const ring = await name.evaluate((el) => {
      const s = getComputedStyle(el)
      return [s.outlineStyle, parseFloat(s.outlineWidth), parseFloat(s.outlineOffset)]
    })
    expect(ring).toEqual(['solid', 2, -2])
  })
})
