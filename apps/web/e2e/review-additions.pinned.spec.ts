import { expect, test, type Page } from '@playwright/test'
import {
  asksBeforeGoing,
  comeBackAndRead,
  gate,
  goesUnasked,
  LEAVINGS,
  logOut,
  makeProject,
  makeTask,
  navLink,
  OTHER_ACCOUNT,
  PASSWORD,
  pressSignOut,
  projectActivityAt,
  registerFreshUser,
  serverSaysNow,
  signInElsewhere,
  WEB,
} from './helpers'
import { undersized } from './targets'

/**
 * What the review adds to a week: a line on how each project goes, the deadlines pushed back and
 * the backlog nobody touched. On the server pinned at Thursday, October 22, 2026, 00:30 UTC.
 */
test.use({ timezoneId: 'Europe/London', viewport: { width: 1440, height: 900 } })

const patch = async (page: Page, path: string, data: object) => {
  const res = await page.request.patch(`/api/v1${path}`, { headers: WEB, data })
  expect(res.ok(), `${path}: ${res.status()}`).toBe(true)
}
const lineOf = async (page: Page, week: string) => {
  const res = await page.request.get(`/api/v1/projects/lines?week=${week}`, { headers: WEB })
  return ((await res.json()) as { lines: { line: string }[] }).lines.map((l) => l.line)
}
const statusOf = async (page: Page, id: string) => {
  const res = await page.request.get(`/api/v1/tasks/${id}`, { headers: WEB })
  return ((await res.json()) as { status: string }).status
}
const lane = (page: Page, name: string) => page.locator(`[data-review-lane="${name}"]`)
const brief = (page: Page, name: string) =>
  page
    .getByRole('complementary', { name: /^Th(is|at) week in brief$/ })
    .getByRole('region', { name, exact: true })
const LINE = 'Waiting on the landlord; quote by Friday'

/** A project with work finished in the week of October 12 and in the one after. */
async function atlas(page: Page) {
  const pid = await makeProject(page, 'Atlas')
  await makeTask(page, pid, 'Ship the page list', { status: 'done' })
  projectActivityAt(pid, '2026-10-14T10:00:00Z')
  await makeTask(page, pid, 'Write the notes', { status: 'done' })
  return pid
}

test('a line on a project belongs to its week, and the project page has the latest', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  const pid = await atlas(page)
  await page.goto(`/projects/${pid}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Atlas' })).toBeVisible()
  await expect(page.locator('[data-latest-line]')).toHaveCount(0)

  await page.goto('/review?week=2026-10-12')
  const add = lane(page, 'Atlas').getByRole('button', { name: 'Add a line on Atlas' })
  await lane(page, 'Atlas').hover()
  await add.click()
  const field = lane(page, 'Atlas').getByRole('textbox', { name: 'A line on Atlas' })
  await expect(field).toBeFocused()

  // Esc lets go of what was typed.
  await field.fill('Not this')
  await field.press('Escape')
  await expect(field).toHaveCount(0)
  await expect(add).toBeFocused()

  await add.press('Enter')
  await field.fill(LINE)
  await field.press('Enter')
  await expect(field).toHaveCount(0)
  const line = lane(page, 'Atlas').getByRole('button', { name: LINE })
  await expect(line).toBeFocused()
  expect(await lineOf(page, '2026-10-12')).toEqual([LINE])

  // Another week has none.
  await page.getByRole('button', { name: 'Next week' }).click()
  await expect(lane(page, 'Atlas')).toBeVisible()
  await expect(lane(page, 'Atlas')).not.toContainText(LINE)

  await page.goto(`/projects/${pid}`)
  const latest = page.locator('[data-latest-line]')
  await expect(latest).toContainText(LINE)
  await latest.getByRole('link', { name: 'Week of Oct 12' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Week of October 12')
  await expect(line).toBeVisible()

  // Emptied, it is taken away.
  await line.click()
  await field.fill('')
  await field.press('Enter')
  await expect(field).toHaveCount(0)
  await expect(line).toHaveCount(0)
  expect(await lineOf(page, '2026-10-12')).toEqual([])
})

test('a line that cannot be saved stays in its field, and says so', async ({ page }) => {
  await registerFreshUser(page, '/')
  await atlas(page)
  await page.goto('/review?week=2026-10-12')
  let refused = 0
  await page.route('**/api/v1/projects/*/weeks/*', async (r) => {
    await r.fulfill({ status: 503, body: '' })
    refused++
  })
  await lane(page, 'Atlas').getByRole('button', { name: 'Add a line on Atlas' }).click()
  const field = lane(page, 'Atlas').getByRole('textbox', { name: 'A line on Atlas' })
  await field.fill(LINE)
  await field.press('Enter')
  const failed = lane(page, 'Atlas').getByRole('alert')
  await expect(failed).toHaveText(/Couldn’t save\.\s*Try again/)
  await expect(field).toHaveValue(LINE)
  // Tried again and refused again: by the count, since the words are the same.
  await failed.getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => refused).toBe(2)
  await expect(field).toBeEditable()
  await expect(failed).toBeVisible()
  await page.unroute('**/api/v1/projects/*/weeks/*')
  // Left for another place on the page, it is saved, not lost.
  await field.blur()
  await expect(lane(page, 'Atlas').getByRole('button', { name: LINE })).toBeVisible()
})

for (const why of ['its save failed', 'there is no connection'] as const)
  test(`a line not saved because ${why}: the browser asks before the page goes`, async ({
    page,
  }) => {
    await registerFreshUser(page, '/')
    await atlas(page)
    await page.goto('/review?week=2026-10-12')
    await lane(page, 'Atlas').getByRole('button', { name: 'Add a line on Atlas' }).click()
    const field = lane(page, 'Atlas').getByRole('textbox', { name: 'A line on Atlas' })
    const SAVES = '**/api/v1/projects/*/weeks/*'
    if (why === 'its save failed') await page.route(SAVES, (r) => r.abort())
    await field.fill(LINE)
    if (why === 'its save failed') {
      await field.press('Enter')
      await expect(lane(page, 'Atlas').getByRole('alert')).toBeVisible()
    } else await page.context().setOffline(true)
    await asksBeforeGoing(page)
    await expect(field).toHaveValue(LINE)

    // On another page too, where nothing shows the line.
    if (why === 'its save failed') {
      await navLink(page, 'Notes').click()
      await expect(page).toHaveURL(/\/notes/)
      await expect(page.locator('[data-toast]')).toContainText('Couldn’t save')
      await asksBeforeGoing(page)
      await page.unroute(SAVES)
      await page.locator('[data-toast]').getByRole('button', { name: 'Retry' }).click()
      await expect(page.locator('[data-toast]')).toHaveCount(0)
    } else {
      await page.context().setOffline(false)
      await field.press('Enter')
      await expect(lane(page, 'Atlas').getByRole('button', { name: LINE })).toBeVisible()
    }
    // Saved, and the page knows it, nothing is asked: a question nobody answers would hold it.
    await expect.poll(() => lineOf(page, '2026-10-12')).toEqual([LINE])
    await goesUnasked(page)
    await page.goto('/review?week=2026-10-12')
    await expect(lane(page, 'Atlas').getByRole('button', { name: LINE })).toBeVisible()
  })

/** Every save of a line waits for its answer: through to the server, or refused by the way. */
async function heldSaves(page: Page) {
  const sent: (string | null)[] = []
  const answers: { wait: Promise<void>; open: () => void; lands: boolean }[] = []
  const nth = (n: number) => (answers[n] ??= { ...gate(), lands: true })
  await page.route('**/api/v1/projects/*/weeks/*', async (r) => {
    const answer = nth(sent.length)
    sent.push((r.request().postDataJSON() as { line: string | null }).line)
    await answer.wait
    // One called back by a page that goes has nobody to answer.
    await (answer.lands ? r.continue() : r.fulfill({ status: 503, body: '' })).catch(() => {})
  })
  return {
    sent,
    /** Answers the save numbered `n`, from 0, once it has come. */
    answer: async (n: number, lands: boolean) => {
      await expect.poll(() => sent.length).toBeGreaterThan(n)
      nth(n).lands = lands
      nth(n).open()
    },
  }
}

const WEEK = '2026-10-12'
const fieldOf = (page: Page, name = 'Atlas') =>
  lane(page, name).getByRole('textbox', { name: `A line on ${name}` })
/** The review of the week, a project's field open with `words` in it. */
async function writing(page: Page, words: string) {
  await registerFreshUser(page, '/')
  const pid = await atlas(page)
  await page.goto(`/review?week=${WEEK}`)
  await lane(page, 'Atlas').getByRole('button', { name: 'Add a line on Atlas' }).click()
  await fieldOf(page).fill(words)
  return pid
}

test('a line left while it is tried again is saved, though that try fails', async ({ page }) => {
  await writing(page, LINE)
  const saves = await heldSaves(page)
  await fieldOf(page).press('Enter')
  await saves.answer(0, false)
  await lane(page, 'Atlas').getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => saves.sent.length).toBe(2)
  // On its way, it is not said to have failed.
  await expect(lane(page, 'Atlas').getByRole('alert')).toHaveCount(0)
  await fieldOf(page).blur()
  await saves.answer(1, false)
  await saves.answer(2, true)
  await expect(lane(page, 'Atlas').getByRole('button', { name: LINE })).toBeVisible()
  await expect(lane(page, 'Atlas').getByRole('alert')).toHaveCount(0)
  expect(await lineOf(page, WEEK)).toEqual([LINE])
})

test('words written while a line is being saved are saved after it', async ({ page }) => {
  await writing(page, 'One')
  const saves = await heldSaves(page)
  await fieldOf(page).press('Enter')
  await expect.poll(() => saves.sent).toEqual(['One'])
  await page.keyboard.type(' two')
  await expect(fieldOf(page)).toHaveValue('One two')
  // Still being written, it stays open once the first are saved.
  await saves.answer(0, true)
  await expect.poll(() => lineOf(page, WEEK)).toEqual(['One'])
  await page.keyboard.type(' three')
  await expect(fieldOf(page)).toBeFocused()
  await fieldOf(page).press('Enter')
  await expect.poll(() => saves.sent).toEqual(['One', 'One two three'])
  await page.keyboard.type(' four')
  await fieldOf(page).blur()
  await saves.answer(1, true)
  await saves.answer(2, true)
  await expect(
    lane(page, 'Atlas').getByRole('button', { name: 'One two three four' }),
  ).toBeVisible()
  expect(await lineOf(page, WEEK)).toEqual(['One two three four'])
})

test('Esc while a line is being saved lets go of the rest; the line is what was sent', async ({
  page,
}) => {
  await writing(page, 'One')
  const saves = await heldSaves(page)
  await fieldOf(page).press('Enter')
  await expect.poll(() => saves.sent).toEqual(['One'])
  await page.keyboard.type(' two')
  await page.keyboard.press('Escape')
  const line = lane(page, 'Atlas').getByRole('button', { name: 'One', exact: true })
  await expect(line).toBeFocused()
  // Edited again before the answer: both are kept in order.
  await line.press('Enter')
  await fieldOf(page).fill('Second')
  await fieldOf(page).press('Enter')
  expect(saves.sent).toEqual(['One'])
  await saves.answer(0, true)
  await saves.answer(1, true)
  await expect(lane(page, 'Atlas').getByRole('button', { name: 'Second' })).toBeFocused()
  expect(await lineOf(page, WEEK)).toEqual(['Second'])
})

test('a line that fails after its field is gone is said, and tried again', async ({ page }) => {
  await writing(page, LINE)
  const saves = await heldSaves(page)
  await fieldOf(page).press('Enter')
  await page.getByRole('button', { name: 'Next week' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Week of October 19')
  await saves.answer(0, false)
  await saves.answer(1, false)
  const toast = page.locator('[data-toast]')
  await expect(toast).toContainText('Couldn’t save')
  // Still there to read, where it was written.
  await page.getByRole('button', { name: 'Previous week' }).click()
  await expect(fieldOf(page)).toHaveValue(LINE)
  await page.getByRole('button', { name: 'Next week' }).click()
  await saves.answer(2, false)
  await toast.getByRole('button', { name: 'Retry' }).click()
  await saves.answer(3, true)
  await expect.poll(() => lineOf(page, WEEK)).toEqual([LINE])
  await page.getByRole('button', { name: 'Previous week' }).click()
  await expect(lane(page, 'Atlas').getByRole('button', { name: LINE })).toBeVisible()
})

test('a line still being typed is saved as the browser goes back', async ({ page }) => {
  await registerFreshUser(page, '/')
  await atlas(page)
  await page.goto('/review')
  await page.getByRole('button', { name: 'Next week' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Week of October 19')
  await lane(page, 'Atlas').getByRole('button', { name: 'Add a line on Atlas' }).click()
  await fieldOf(page).fill(LINE)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Week of October 12')
  await expect.poll(() => lineOf(page, '2026-10-19')).toEqual([LINE])
})

for (const [how, go] of Object.entries(LEAVINGS))
  test(`the last words are kept when the page is ${how} with a save on its way`, async ({
    page,
    context,
  }) => {
    await writing(page, 'One')
    // The first has landed, but its answer never comes.
    const landed = gate()
    let first = true
    await context.route('**/api/v1/projects/*/weeks/*', async (r) => {
      if (!first) return r.continue()
      first = false
      await r.fetch()
      landed.open()
    })
    await fieldOf(page).press('Enter')
    await landed.wait
    await page.keyboard.type(' two')
    await go(page)
    await expect
      .poll(async () => {
        const res = await context.request.get(`/api/v1/projects/lines?week=${WEEK}`, {
          headers: WEB,
        })
        return ((await res.json()) as { lines: { line: string }[] }).lines.map((l) => l.line)
      })
      .toEqual(['One two'])
  })

for (const [how, go] of Object.entries(LEAVINGS))
  test(`a first save that arrives after the page is ${how} does not replace the last words`, async ({
    page,
    context,
  }) => {
    await writing(page, 'One')
    // The first is held on the way, and delivered when the last words are stored.
    let held: { url: string; headers: Record<string, string>; data: string } | undefined
    await context.route('**/api/v1/projects/*/weeks/*', async (r) => {
      if (held) return r.continue()
      const asked = r.request()
      held = { url: asked.url(), headers: asked.headers(), data: asked.postData()! }
    })
    await fieldOf(page).press('Enter')
    await expect.poll(() => held?.data).toBe('{"line":"One"}')
    await page.keyboard.type(' two')
    await go(page)
    const stored = async () => {
      const res = await context.request.get(`/api/v1/projects/lines?week=${WEEK}`, { headers: WEB })
      return ((await res.json()) as { lines: { line: string }[] }).lines.map((l) => l.line)
    }
    await expect.poll(stored).toEqual(['One two'])
    const late = await context.request.put(held!.url, { headers: held!.headers, data: held!.data })
    expect(late.status()).toBe(200)
    expect(await stored()).toEqual(['One two'])
  })

test('a line saved while another is on its way shows at once', async ({ page }) => {
  await registerFreshUser(page, '/')
  await atlas(page)
  await makeProject(page, 'Thesis')
  await page.goto(`/review?week=${WEEK}`)
  const saves = await heldSaves(page)
  await lane(page, 'Atlas').getByRole('button', { name: 'Add a line on Atlas' }).click()
  await fieldOf(page).fill('First')
  const still = page.locator('[data-review-still="Thesis"]')
  await still.getByRole('button', { name: 'Add a line on Thesis' }).click()
  await still.getByRole('textbox').fill('Second')
  await still.getByRole('textbox').press('Enter')
  await saves.answer(0, true)
  await expect(lane(page, 'Atlas').getByRole('button', { name: 'First' })).toBeVisible()
  await expect(still.getByRole('textbox')).toHaveValue('Second')
  await saves.answer(1, true)
  await expect(still.getByRole('button', { name: 'Second' })).toBeVisible()
})

test('a line refused and then put right is saved', async ({ page }) => {
  await writing(page, 'One')
  const saves = await heldSaves(page)
  await fieldOf(page).press('Enter')
  await saves.answer(0, false)
  await expect(lane(page, 'Atlas').getByRole('alert')).toBeVisible()
  await fieldOf(page).fill('Two')
  await fieldOf(page).press('Enter')
  await saves.answer(1, true)
  await expect(lane(page, 'Atlas').getByRole('button', { name: 'Two' })).toBeFocused()
  await expect(lane(page, 'Atlas').getByRole('alert')).toHaveCount(0)
  expect(await lineOf(page, WEEK)).toEqual(['Two'])
})

test('a project that did not move can have a line too; offline a line is only read', async ({
  page,
  context,
}) => {
  await registerFreshUser(page, '/')
  await atlas(page)
  await makeProject(page, 'Thesis')
  await page.goto('/review?week=2026-10-12')
  const still = page.locator('[data-review-still="Thesis"]')
  await still.getByRole('button', { name: 'Add a line on Thesis' }).click()
  await still.getByRole('textbox', { name: 'A line on Thesis' }).fill(LINE)
  await page.keyboard.press('Enter')
  const line = still.getByRole('button', { name: LINE })
  await expect(line).toBeVisible()
  await expect(lane(page, 'Thesis')).toHaveCount(0)

  await context.setOffline(true)
  await expect(line).toHaveAttribute('aria-disabled', 'true')
  await expect(line).toHaveAttribute('title', /^Offline\./)
  await line.click({ force: true })
  await expect(still.getByRole('textbox')).toHaveCount(0)
  await context.setOffline(false)
})

test('each part of the panel waits and fails by itself', async ({ page }) => {
  await registerFreshUser(page, '/')
  await atlas(page)
  let down = true
  await page.route(/\/api\/v1\/tasks\?view=(pushed|untouched)/, (r) =>
    down ? r.fulfill({ status: 500, body: '' }) : r.continue(),
  )
  await page.goto('/review?week=2026-10-12')
  await expect(lane(page, 'Atlas')).toBeVisible()
  for (const name of ['Pushed back', 'Untouched'])
    await expect(brief(page, name).getByRole('alert')).toHaveText(
      /Couldn’t load them\s*Try again/,
      {
        timeout: 15_000,
      },
    )
  down = false
  await brief(page, 'Pushed back').getByRole('button', { name: 'Try again' }).click()
  await expect(brief(page, 'Pushed back').locator('[data-count]')).toHaveText('0')
  await expect(brief(page, 'Untouched').getByRole('alert')).toBeVisible()
})

test('a deadline pushed twice in a week is one line, from the first day to the last', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'Job hunt')
  const id = await makeTask(page, pid, 'Submit the application', {
    dueAt: '2026-10-23T12:00:00Z',
  })
  projectActivityAt(pid, '2026-10-01T10:00:00Z')
  await patch(page, `/tasks/${id}`, { dueAt: '2026-10-28T12:00:00Z' })
  await patch(page, `/tasks/${id}`, { dueAt: '2026-10-30T12:00:00Z' })
  // The plan rolls by itself: it is not a deadline.
  await makeTask(page, pid, 'Planned later', { scheduledOn: '2026-10-29' })

  await page.goto('/review?week=2026-10-19')
  const pushed = brief(page, 'Pushed back')
  await expect(pushed.locator('[data-count]')).toHaveText('1')
  await expect(pushed.getByRole('listitem')).toHaveText([/Submit the application.*Oct 23 → Oct 30/])
  // In order, what else the week held at the end.
  await expect(
    page.getByRole('complementary', { name: 'This week in brief' }).getByRole('heading'),
  ).toHaveText(['Stages moved', 'Pushed back', 'Untouched', 'Also this week'])
  await pushed.getByRole('link', { name: 'Submit the application' }).click()
  await expect(page).toHaveURL(/\/review/)
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector).toBeVisible()
  // The panel stays in view beside it.
  await expect(pushed).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(inspector).toHaveCount(0)
  await expect(pushed.getByRole('link', { name: 'Submit the application' })).toBeFocused()
})

test('Untouched: Keep and Drop take the row away; Drop can be undone', async ({ page }) => {
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'Thesis')
  const ids: string[] = []
  for (let n = 1; n <= 12; n++)
    ids.push(
      await makeTask(page, pid, `Old idea ${String(n).padStart(2, '0')}`, { status: 'backlog' }),
    )
  projectActivityAt(pid, '2026-08-01T10:00:00Z')
  await makeTask(page, pid, 'New idea', { status: 'backlog' })

  await page.goto('/review?week=2026-10-19')
  const old = brief(page, 'Untouched')
  const count = old.locator('[data-count]')
  const row = (title: string) => old.locator('[data-untouched]').filter({ hasText: title })
  await expect(count).toHaveText('12')
  await expect(old.locator('[data-untouched]')).toHaveCount(10)
  await expect(old).not.toContainText('New idea')

  // The rest open under it.
  await old.getByRole('button', { name: '2 more' }).click()
  await expect(old.locator('[data-untouched]')).toHaveCount(12)
  await expect(old.getByRole('button', { name: /more$/ })).toHaveCount(0)

  await row('Old idea 01').getByRole('button', { name: 'Keep Old idea 01' }).click()
  await expect(row('Old idea 01')).toHaveCount(0)
  await expect(count).toHaveText('11')
  await expect(page.locator('[data-toast]')).toHaveCount(0)
  // The next one's, so a run of them is one key.
  await expect(old.getByRole('button', { name: 'Keep Old idea 02' })).toBeFocused()
  expect(await statusOf(page, ids[0]!)).toBe('backlog')

  await row('Old idea 02').getByRole('button', { name: 'Drop Old idea 02' }).click()
  await expect(row('Old idea 02')).toHaveCount(0)
  await expect(count).toHaveText('10')
  await expect(page.locator('[data-toast]')).toContainText('Dropped Old idea 02')
  await expect.poll(() => statusOf(page, ids[1]!)).toBe('cancelled')
  await expect(lane(page, 'Thesis').locator('[data-review-cell="dropped"]')).toContainText(
    'Old idea 02',
  )
  await page.locator('[data-toast]').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => statusOf(page, ids[1]!)).toBe('backlog')

  // Offline, neither is taken.
  await page.context().setOffline(true)
  const keep = old.getByRole('button', { name: 'Keep Old idea 03' })
  await expect(keep).toHaveAttribute('aria-disabled', 'true')
  await keep.click({ force: true })
  await expect(row('Old idea 03')).toHaveCount(1)
  await page.context().setOffline(false)

  // Kept, it is not listed on the next visit.
  await page.reload()
  await expect(row('Old idea 03')).toBeVisible()
  await expect(row('Old idea 01')).toHaveCount(0)
})

test('a Keep or a Drop that fails puts the row back and says so', async ({ page }) => {
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'Thesis')
  await makeTask(page, pid, 'Old idea', { status: 'backlog' })
  projectActivityAt(pid, '2026-08-01T10:00:00Z')
  await page.goto('/review')
  const old = brief(page, 'Untouched')
  await page.route(/\/api\/v1\/tasks\/[^?]+$/, (r) =>
    r.request().method() === 'GET' ? r.continue() : r.fulfill({ status: 503, body: '' }),
  )
  for (const press of ['Keep', 'Drop']) {
    await old.getByRole('button', { name: `${press} Old idea` }).click()
    await expect(page.locator('[data-toast]')).toContainText('Couldn’t save')
    await expect(old.locator('[data-untouched]')).toHaveCount(1)
    await expect(old.locator('[data-count]')).toHaveText('1')
  }
})

const SAVES = '**/api/v1/projects/*/weeks/*'

/** Atlas's line for the week of October 12, written and not saved; and the saves sent since. */
async function unsavedLine(page: Page) {
  await page.goto('/review?week=2026-10-12')
  await page.route(SAVES, (r) => r.abort())
  await lane(page, 'Atlas').getByRole('button', { name: 'Add a line on Atlas' }).click()
  const field = lane(page, 'Atlas').getByRole('textbox', { name: 'A line on Atlas' })
  await field.fill(LINE)
  await field.press('Enter')
  await expect(lane(page, 'Atlas').getByRole('alert')).toBeVisible()
  const sent: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'PUT' && /\/weeks\//.test(r.url())) sent.push(r.url())
  })
  return { field, sent }
}

async function signIn(page: Page, email: string) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByTestId('current-user')).toBeVisible()
}

/** The session ends by itself, and the page learns it as it is come back to. */
async function sessionEnds(page: Page) {
  await page.request.post('/api/v1/auth/logout', { headers: WEB })
  await comeBackAndRead(page, /\/auth\/me$/)
  await expect(page.getByLabel('Email')).toBeVisible()
}

test('a line not written for the account signed in now says so, and is not sent again', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  await atlas(page)
  await page.clock.install()
  await page.goto('/review?week=2026-10-12')
  await lane(page, 'Atlas').getByRole('button', { name: 'Add a line on Atlas' }).click()
  const field = lane(page, 'Atlas').getByRole('textbox', { name: 'A line on Atlas' })
  await field.fill(LINE)
  const answers = await signInElsewhere(page)
  await field.press('Enter')
  await expect(lane(page, 'Atlas').getByRole('alert')).toContainText(OTHER_ACCOUNT)
  await expect(field).toHaveValue(LINE)
  await page.clock.fastForward('01:00')
  expect(await answers()).toEqual([409])
  await comeBackAndRead(page, /\/auth\/me$/)
  await expect(page.getByText(LINE)).toHaveCount(0)
  await expect(field).toHaveCount(0)
  await goesUnasked(page)
})

test('signing out with a line not saved asks first; one that can be is saved', async ({ page }) => {
  await registerFreshUser(page, '/')
  await atlas(page)
  const { field } = await unsavedLine(page)
  await pressSignOut(page)
  const ask = page.getByRole('alertdialog', { name: 'Sign out' })
  await expect(ask).toContainText('Something you wrote isn’t saved')
  await ask.getByRole('button', { name: 'Keep writing' }).click()
  await expect(field).toHaveValue(LINE)
  // Saved as it signs out, once it can be.
  await page.unroute(SAVES)
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT')
  await logOut(page)
  expect((await saved).ok()).toBe(true)
  await expect(page.getByLabel('Email')).toBeVisible()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
})

test('a line not saved does not outlive signing out', async ({ page }) => {
  const email = await registerFreshUser(page, '/')
  await atlas(page)
  const { field, sent } = await unsavedLine(page)
  await pressSignOut(page)
  await page
    .getByRole('alertdialog', { name: 'Sign out' })
    .getByRole('button', { name: 'Sign out anyway' })
    .click()
  await expect(page.getByLabel('Email')).toBeVisible()
  sent.length = 0
  await page.unroute(SAVES)
  await signIn(page, email)
  await expect(page.locator('[data-toast]')).toHaveCount(0)
  await navLink(page, 'Review').click()
  // It opens on last week, the one the line was for.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Week of October 12')
  await expect(lane(page, 'Atlas')).toBeVisible()
  await expect(
    lane(page, 'Atlas').getByRole('button', { name: 'Add a line on Atlas' }),
  ).toBeAttached()
  await expect(field).toHaveCount(0)
  await expect(lane(page, 'Atlas')).not.toContainText(LINE)
  expect(sent).toEqual([])
  // Nothing is left to lose: the page goes unasked.
  await goesUnasked(page)
})

test('a line not saved is not the next account’s after a session ends by itself', async ({
  page,
  browser,
}) => {
  await registerFreshUser(page, '/')
  await atlas(page)
  const { sent } = await unsavedLine(page)
  const elsewhere = await browser.newContext()
  const other = await registerFreshUser(await elsewhere.newPage())
  await elsewhere.close()
  await sessionEnds(page)
  await page.unroute(SAVES)
  sent.length = 0
  await signIn(page, other)
  await expect(page.locator('[data-toast]')).toHaveCount(0)
  await goesUnasked(page)
  expect(sent).toEqual([])
})

test('a line not saved is there when the same account signs in again', async ({ page }) => {
  const email = await registerFreshUser(page, '/')
  await atlas(page)
  const { field } = await unsavedLine(page)
  await sessionEnds(page)
  await page.unroute(SAVES)
  await signIn(page, email)
  await expect(page).toHaveURL(/review\?week=2026-10-12/)
  await expect(field).toHaveValue(LINE)
  await field.press('Enter')
  await expect.poll(() => lineOf(page, '2026-10-12')).toEqual([LINE])
})

test('on a phone the line, Keep and Drop are there to press', async ({ page }) => {
  await registerFreshUser(page, '/')
  const pid = await atlas(page)
  const thesis = await makeProject(page, 'Thesis')
  for (const n of [1, 2]) await makeTask(page, thesis, `Old idea ${n}`, { status: 'backlog' })
  const id = await makeTask(page, thesis, 'Submit the application', {
    dueAt: '2026-10-20T12:00:00Z',
  })
  projectActivityAt(thesis, '2026-08-01T10:00:00Z')
  await patch(page, `/tasks/${id}`, { dueAt: '2026-10-30T12:00:00Z' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/review?week=2026-10-19')
  await expect(brief(page, 'Untouched').locator('[data-untouched]')).toHaveCount(2)
  await expect(brief(page, 'Pushed back')).toContainText('Oct 20 → Oct 30')
  expect(await undersized(page)).toEqual([])
  const doc = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(doc).toBeLessThanOrEqual(390)

  // No hover on a phone: Add a line is there.
  const add = lane(page, 'Atlas').getByRole('button', { name: 'Add a line on Atlas' })
  await expect(add).toHaveCSS('opacity', '1')
  await add.click()
  const field = lane(page, 'Atlas').getByRole('textbox', { name: 'A line on Atlas' })
  await field.fill(LINE)
  await field.press('Enter')
  await expect(lane(page, 'Atlas').getByRole('button', { name: LINE })).toBeVisible()
  await page.goto(`/projects/${pid}`)
  await expect(page.locator('[data-latest-line]')).toContainText(LINE)
})

test('days of another year say it, and a past week is that week', async ({ page }) => {
  await registerFreshUser(page, '/')
  const pid = await makeProject(page, 'Job hunt')
  const id = await makeTask(page, pid, 'Renew the visa', { dueAt: '2026-10-31T12:00:00Z' })
  await patch(page, `/tasks/${id}`, { dueAt: '2027-10-31T12:00:00Z' })
  await page.goto('/review?week=2026-10-19')
  await expect(brief(page, 'Pushed back').getByRole('listitem')).toHaveText([
    /Oct 31 → Oct 31, 2027/,
  ])
  await expect(brief(page, 'Also this week')).toBeVisible()

  await serverSaysNow(page, '2027-01-06T10:00:00Z')
  await page.goto('/review?week=2026-10-19')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Week of October 19, 2026')
  await expect(brief(page, 'Also that week')).toBeVisible()
  await expect(
    page.getByRole('navigation', { name: 'Weeks' }).getByRole('heading', { name: 'October 2026' }),
  ).toBeVisible()
})

test('the review’s arrows stay on either side of a long week on a phone', async ({ page }) => {
  await registerFreshUser(page, '/')
  await serverSaysNow(page, '2027-01-06T10:00:00Z')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/review?week=2026-12-21')
    const [back, title, on] = await Promise.all(
      [
        page.getByRole('button', { name: 'Previous week' }),
        page.getByRole('heading', { level: 1 }),
        page.getByRole('button', { name: 'Next week' }),
      ].map(async (l) => (await l.boundingBox())!),
    )
    expect(on!.y).toBeCloseTo(back!.y, 0)
    expect(back!.x + back!.width).toBeLessThanOrEqual(title!.x)
    expect(title!.x + title!.width).toBeLessThanOrEqual(on!.x)
    expect(on!.x + on!.width).toBeLessThanOrEqual(width)
  }
})
