import { expect, test, type Page, type Route } from '@playwright/test'
import { dayOffset, MONTHS } from './days'
import { apiPost, gate, makeProject, registerFreshUser, WEB } from './helpers'

/**
 * Two quick changes to one thing: the second waits for the first, so both are kept, or the last
 * where they are one value. The first is held on its way to the server till the second is made.
 */

/** Holds the first `method` to an address, then sends it, or answers it as `first` says. */
async function holdFirst(
  page: Page,
  method: string,
  url: RegExp,
  first = (route: Route) => route.continue(),
) {
  const made = gate()
  let sent = 0
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback()
    if (++sent > 1) return route.continue()
    await made.wait
    await first(route)
  })
  return {
    /** Lets it go: one that does not wait for the first is with the server by now. */
    letGo: async () => {
      await page.evaluate(() => fetch('/api/v1/people'))
      made.open()
      await expect.poll(() => sent).toBe(2)
    },
  }
}
const read = async <T>(page: Page, path: string): Promise<T> =>
  (await (await page.request.get(`/api/v1${path}`, { headers: WEB })).json()) as T
const monthDay = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}`

test('two quick changes to the circles are both kept, a move and two names', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await apiPost(page, '/people', { name: 'Lena Fischer' })
  await page.request.put('/api/v1/people/circles', {
    headers: WEB,
    data: { circles: [{ name: 'Family' }, { name: 'Climbing' }, { name: 'Work' }] },
  })
  await page.reload()
  await page.getByRole('region', { name: 'Circles' }).getByRole('button', { name: 'Edit' }).click()
  const pane = page
    .getByRole('complementary', { name: 'Circles' })
    .or(page.getByRole('dialog', { name: 'Circles' }))
  const names = async () =>
    (await read<{ circles: { name: string }[] }>(page, '/people/circles')).circles.map(
      (c) => c.name,
    )
  const rename = async (from: string, to: string) => {
    await pane.getByRole('button', { name: `Rename ${from}` }).click()
    await pane.getByRole('textbox', { name: `Name of ${from}` }).fill(to)
    await page.keyboard.press('Enter')
  }
  const held = await holdFirst(page, 'PUT', /\/people\/circles$/)
  await rename('Family', 'Home')
  await rename('Work', 'Office')
  await held.letGo()
  await expect(pane.getByRole('button', { name: 'Rename Office' })).toBeVisible()
  await expect(pane.getByRole('button', { name: 'Rename Home' })).toBeVisible()
  await expect.poll(names).toEqual(['Home', 'Climbing', 'Office'])

  // Two places down: each press counts from where the one before put it.
  await page.unrouteAll({ behavior: 'wait' })
  const again = await holdFirst(page, 'PUT', /\/people\/circles$/)
  await pane.getByRole('button', { name: 'Move Home' }).focus()
  await page.keyboard.press('Alt+ArrowDown')
  await page.keyboard.press('Alt+ArrowDown')
  await again.letGo()
  await expect.poll(names).toEqual(['Climbing', 'Office', 'Home'])
})

test('two quick changes to the stages are both kept', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Job hunt')
  const put = await page.request.put(`/api/v1/projects/${pid}/stages`, {
    headers: WEB,
    data: { stages: ['Applied', 'Onsite', 'Offer'].map((name) => ({ name })) },
  })
  const { stages } = (await put.json()) as { stages: { id: string }[] }
  await apiPost(page, '/tasks', { projectId: pid, title: 'Stripe', stageId: stages[1]!.id })
  await page.goto(`/projects/${pid}?view=board`)
  await page.getByRole('tab', { name: 'Stage' }).click()
  await page.getByRole('button', { name: 'Edit stages' }).click()
  const sheet = page.getByRole('dialog', { name: 'Stages in Job hunt' })
  const rows = sheet.locator('[data-stage-row]')
  const held = await holdFirst(page, 'PUT', /\/stages$/)
  for (const [from, to] of [
    ['Applied', 'Sent'],
    ['Offer', 'Offered'],
  ]) {
    await sheet.getByRole('button', { name: `Rename ${from}` }).click()
    await sheet.getByRole('textbox', { name: `Name of ${from}` }).fill(to!)
    await page.keyboard.press('Enter')
  }
  await held.letGo()
  await expect(rows.last()).toContainText('Offered')
  await expect(rows.first()).toContainText('Sent')
  await page.reload()
  await page.getByRole('button', { name: 'Edit stages' }).click()
  await expect(rows).toContainText(['Sent', 'Onsite', 'Offered'])
})

/** A person reminded of today, their page open, and the day changed from its head. */
async function reminded(page: Page) {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/people', { name: 'Lena Fischer' })
  await page.request.put(`/api/v1/reminders/person/${id}`, {
    headers: WEB,
    data: { onDay: dayOffset(5), why: null },
  })
  await page.goto(`/people/${id}`)
  const chip = page.locator('[data-reminder-chip]').filter({ visible: true })
  const dialog = page.getByRole('dialog', { name: 'Remind me about Lena Fischer' })
  return {
    chip,
    change: async (quick: string, day: string) => {
      await chip.click()
      await page.getByRole('menuitem', { name: 'Change…' }).click()
      await dialog.getByRole('button', { name: quick }).click()
      await dialog.getByRole('button', { name: 'Remind me' }).click()
      await expect(chip).toContainText(monthDay(day))
    },
    day: async () =>
      (await read<{ reminder: { onDay: string } }>(page, `/reminders/person/${id}`)).reminder.onDay,
  }
}

test('of two quick days for a reminder the last is kept', async ({ page }) => {
  const { chip, change, day } = await reminded(page)
  const held = await holdFirst(page, 'PUT', /\/reminders\/person\//)
  await change('Tomorrow', dayOffset(1))
  await change('In 3 days', dayOffset(3))
  await held.letGo()
  await expect.poll(day).toBe(dayOffset(3))
  await page.waitForLoadState('networkidle')
  expect(await day()).toBe(dayOffset(3))
  await expect(chip).toContainText(monthDay(dayOffset(3)))
})

test('a day that never reached the server does not hold up the next, nor come back', async ({
  page,
}) => {
  const { chip, change, day } = await reminded(page)
  const held = await holdFirst(page, 'PUT', /\/reminders\/person\//, (route) =>
    route.abort('internetdisconnected'),
  )
  await change('Tomorrow', dayOffset(1))
  await change('In 3 days', dayOffset(3))
  await held.letGo()
  await expect.poll(day).toBe(dayOffset(3))
  await expect(chip).toContainText(monthDay(dayOffset(3)))
  await expect(page.locator('[data-toast]').getByRole('button', { name: 'Retry' })).toHaveCount(0)
})

type Held = { name: string | null; pinnedRank: number | null }
async function resources(page: Page, type: 'project' | 'organisation', id: string) {
  for (const name of ['Careers', 'Contract', 'Pricing'])
    await apiPost(page, '/resources', {
      owner: { type, id },
      url: `https://stripe.com/${name.toLowerCase()}`,
      name,
    })
  return async () =>
    (await read<{ resources: Held[] }>(page, `/resources?type=${type}&id=${id}`)).resources
}

test('a link moved twice quickly ends two places down', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/organisations', { name: 'Stripe' })
  const kept = await resources(page, 'organisation', id)
  await page.goto(`/organisations/${id}`)
  const careers = page.locator('[data-resource-link]').filter({ hasText: 'Careers' })
  const all = page.locator('[data-resource-link]')
  const held = await holdFirst(page, 'PATCH', /\/resources\/[^/]+$/)
  await careers.focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(all).toHaveText([/^Contract/, /^Careers/, /^Pricing/])
  await page.keyboard.press('Alt+ArrowDown')
  await expect(all).toHaveText([/^Contract/, /^Pricing/, /^Careers/])
  await held.letGo()
  await expect
    .poll(async () => (await kept()).map((r) => r.name))
    .toEqual(['Contract', 'Pricing', 'Careers'])
  await page.waitForLoadState('networkidle')
  await expect(all).toHaveText([/^Contract/, /^Pricing/, /^Careers/])
})
