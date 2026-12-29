import { expect, test, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  comeBack,
  dayInZone,
  editorText,
  makeProject,
  makeTask,
  registerFreshUser,
  WEB,
} from './helpers'

/**
 * A read that fails says nothing of the thing it asks for: what is open stays as it was, and is
 * written on. Only the server's word that it is not there says so.
 */

/** From now on every read of a thing or a list of them fails, until `mend`. */
async function failReads(page: Page) {
  let failed = 0
  const reads = /\/api\/v1\/(tasks|communication|meetings)/
  await page.route(reads, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    failed++
    await route.fulfill({ status: 503, body: '' })
  })
  return {
    /** Reads have failed, and are not tried again any more: the page has been told. */
    told: () =>
      expect(async () => {
        const were = failed
        await page.waitForTimeout(1_500)
        expect([were > 1, failed]).toEqual([true, were])
      }).toPass(),
    mend: () => page.unroute(reads),
  }
}

const PANES = {
  tree: (pid: string, id: string) => `/projects/${pid}?task=${id}`,
  board: (pid: string, id: string) => `/projects/${pid}?view=board&task=${id}`,
  Today: (_: string, id: string) => `/today?task=${id}`,
  inspector: (pid: string, id: string) => `/projects/${pid}?inspect=task:${id}`,
}

for (const [place, at] of Object.entries(PANES))
  test(`the ${place}: a task written in while the reads fail stays open, with its words`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, 'P')
    const scheduledOn = dayInZone(await accountZone(page))
    const id = await makeTask(page, pid, 'Pick a mover', { notes: 'One', scheduledOn })
    const stored = async () =>
      ((await (await page.request.get(`/api/v1/tasks/${id}`)).json()) as { notes: string }).notes
    await page.goto(at(pid, id))
    const field = page.getByRole('textbox', { name: 'Notes', exact: true })
    await field.and(page.locator('.cm-content')).click()
    await page.keyboard.press('ControlOrMeta+End')
    const reads = await failReads(page)
    await page.keyboard.type(' two')
    await expect.poll(stored).toBe('One two')
    await reads.told()
    await page.keyboard.type(' three')
    await expect.poll(stored).toBe('One two three')
    expect(await editorText(field)).toBe('One two three')
    await expect(field).toBeFocused()
    await expect(page.getByText(/Couldn’t load the tasks( for today)?\./)).toHaveCount(0)
  })

type Thing = { at: string; title: string; gone: () => Promise<unknown> }
const THINGS: Record<string, (page: Page) => Promise<Thing>> = {
  task: async (page) => {
    const id = await makeTask(page, await makeProject(page, 'P'), 'Pick a mover')
    return {
      at: `task:${id}`,
      title: 'Pick a mover',
      gone: () => page.request.delete(`/api/v1/tasks/${id}`, { headers: WEB }),
    }
  },
  message: async (page) => {
    const person = await apiPost<{ id: string }>(page, '/people', { givenName: 'Ana' })
    const id = await apiPost<{ id: string }>(page, '/communication', {
      direction: 'sent',
      channel: 'email',
      subject: 'The lease',
      occurredAt: '2026-09-11T10:30:00Z',
      parties: [{ type: 'person', id: person.id, role: 'to' }],
    }).then((m) => m.id)
    return {
      at: `communication:${id}`,
      title: 'The lease',
      gone: () => page.request.delete(`/api/v1/communication/${id}`, { headers: WEB }),
    }
  },
  meeting: async (page) => {
    const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
      title: 'Weekly sync',
      startsLocal: '2026-09-11T10:30',
      timeZone: await accountZone(page),
      durationMinutes: 30,
    })
    return {
      at: `meeting:${meetingId}@2026-09-11T10:30`,
      title: 'Weekly sync',
      gone: () => page.request.delete(`/api/v1/meetings/${meetingId}`, { headers: WEB }),
    }
  },
}

for (const [kind, make] of Object.entries(THINGS))
  test(`a ${kind} in the inspector: a failed read is not taken for its being gone`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const { at, title, gone } = await make(page)
    await page.goto(`/people?inspect=${at}`)
    const inspector = page.getByRole('complementary', { name: 'Inspector' })
    await expect(inspector).toContainText(title)

    let reads = await failReads(page)
    await comeBack(page)
    await reads.told()
    await page.waitForTimeout(500)
    await expect(inspector).toContainText(title)
    await reads.mend()

    // Never read, it cannot be shown: that is what is said, with a way to ask again.
    reads = await failReads(page)
    await page.reload()
    await expect(inspector.getByRole('alert')).toHaveText(`Couldn’t load the ${kind}.`)
    await reads.mend()
    await inspector.getByRole('button', { name: 'Try again' }).click()
    await expect(inspector).toContainText(title)

    await gone()
    await expect(async () => {
      await comeBack(page)
      await expect(inspector).toContainText(`This ${kind} is not here any more.`, { timeout: 1000 })
    }).toPass()
  })

const PHONE = { width: 390, height: 844 }
/** Each part of a page, what it asks for, and what it says when that cannot be read. */
const PARTS: Record<
  string,
  { at: string; read: RegExp; phone?: boolean; in?: string; says: string; not?: string }
> = {
  'birthdays on People': {
    at: '/people',
    read: /\/people\?view=birthdays/,
    in: 'Birthdays in the next 30 days',
    says: 'Couldn’t load the birthdays.',
    not: 'None',
  },
  'who you were in touch with': {
    at: '/people',
    read: /\/people\?view=touch/,
    in: 'Recently in touch',
    says: 'Couldn’t load the people.',
    not: 'None',
  },
  'who you were not in touch with': {
    at: '/people',
    read: /\/people\?view=touch/,
    in: 'Not in touch for a while',
    says: 'Couldn’t load the people.',
    not: 'None',
  },
  circles: {
    at: '/people',
    read: /\/circles/,
    in: 'Circles',
    says: 'Couldn’t load the circles.',
    not: 'None yet',
  },
  'reminders on a phone': {
    at: '/today',
    read: /\/reminders\?view=due/,
    phone: true,
    says: 'Couldn’t load the reminders.',
  },
  'the calendar on a phone': {
    at: '/calendar',
    read: /\/(tasks|people|meetings|communication|reading|reminders)\?.*view=calendar/,
    phone: true,
    says: 'Some entries failed to load',
    not: 'Nothing on this day.',
  },
  'this week on Today': {
    at: '/today',
    read: /\/tasks\?view=movement/,
    in: 'This week',
    says: 'Couldn’t load this week.',
    not: 'No projects yet',
  },
  'this week’s projects on Today': {
    at: '/today',
    read: /\/api\/v1\/projects(\?|$)/,
    in: 'This week',
    says: 'Couldn’t load this week.',
    not: 'No projects yet',
  },
  'the review': { at: '/review', read: /view=review&/, says: 'Couldn’t load the review.' },
  'the weeks of the review': {
    at: '/review',
    read: /view=review-weeks/,
    says: 'Couldn’t load the weeks.',
  },
}

for (const [name, part] of Object.entries(PARTS))
  test(`${name}: a failed read is said, with a way to try again`, async ({ page }) => {
    if (part.phone) await page.setViewportSize(PHONE)
    await registerFreshUser(page)
    await apiPost(page, '/people', { givenName: 'Ana' })
    let failed = 0
    await page.route(part.read, (r) => {
      failed++
      return r.fulfill({ status: 500, body: '' })
    })
    await page.goto(part.at)
    const where = part.in ? page.getByRole('region', { name: part.in, exact: true }) : page
    const said = where.getByRole('alert').filter({ hasText: part.says })
    await expect(said).toBeVisible({ timeout: 15_000 })
    expect(failed).toBeGreaterThan(0)
    if (part.not) await expect(where.getByText(part.not, { exact: true })).toHaveCount(0)
    await page.unroute(part.read)
    await where.getByRole('button', { name: 'Try again' }).first().click()
    await expect(said).toHaveCount(0)
    if (part.not) await expect(where.getByText(part.not, { exact: true })).toBeVisible()
  })

test('a project’s page says that the project could not be read', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Harbour')
  const read = /\/api\/v1\/projects(\?|$)/
  await page.route(read, (r) => r.fulfill({ status: 500, body: '' }))
  await page.goto(`/projects/${pid}`)
  const main = page.getByRole('main')
  await expect(main.getByText('Couldn’t load the project.')).toBeVisible({ timeout: 15_000 })
  await page.unroute(read)
  await main.getByRole('button', { name: 'Try again' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Harbour' })).toBeVisible()
})

test('a week’s lines that could not be read are not offered to be written over', async ({
  page,
}) => {
  await registerFreshUser(page)
  await makeProject(page, 'Harbour')
  const read = /\/projects\/lines/
  await page.route(read, (r) => r.fulfill({ status: 500, body: '' }))
  await page.goto('/review')
  await expect(page.getByText('Couldn’t load the lines on your projects.')).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.getByRole('button', { name: 'Add a line on Harbour' })).toHaveCount(0)
  await page.unroute(read)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: 'Add a line on Harbour' })).toHaveCount(1)
})

/** Every read of `path` fails until it is unrouted. */
const breaks = (page: Page, path: string | RegExp) =>
  page.route(path, (r) =>
    r.request().method() === 'GET' ? r.fulfill({ status: 500, body: '' }) : r.continue(),
  )

test('a note’s page says its note could not be read, and reads it again', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/notes', { title: 'Prep', body: 'Words' })
  const list = /\/api\/v1\/notes(\?|$)/
  await breaks(page, list)
  await page.goto(`/notes/${id}`)
  const main = page.getByRole('main')
  await expect(main.getByText('Couldn’t load the note.')).toBeVisible({ timeout: 15_000 })
  await page.unroute(list)
  await main.getByRole('button', { name: 'Try again' }).last().click()
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Prep')
})

test('links that cannot be read are not said to be none, on a page and beside one', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/people', { givenName: 'Ana' })
  const links = /\/api\/v1\/(links|relations)/
  await breaks(page, links)
  await page.goto(`/people?inspect=person:${id}`)
  const beside = page.getByRole('complementary').filter({ hasText: 'Ana' })
  await expect(beside.getByText(/^Couldn’t load the /).first()).toBeVisible({ timeout: 15_000 })
  await expect(beside.getByText('None yet')).toHaveCount(0)
})

for (const [area, what] of [
  ['meetings', 'meetings'],
  ['reading', 'reading'],
  ['notes', 'notes'],
] as const)
  test(`the ${area} list says when it did not come, and comes when asked again`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    await apiPost(page, '/notes', { title: 'Kept', body: 'x' })
    await apiPost(page, '/reading', { kind: 'book', title: 'Kept' })
    await apiPost(page, '/meetings', {
      title: 'Kept',
      startsLocal: '2026-10-20T10:00',
      timeZone: 'UTC',
      durationMinutes: 30,
    })
    const read = new RegExp(`/api/v1/${area}\\?`)
    await breaks(page, read)
    await page.goto(`/${area}`)
    const main = page.getByRole('main')
    await expect(main.getByRole('alert')).toContainText(`Couldn’t load the ${what}.`, {
      timeout: 15_000,
    })
    await page.unroute(read)
    await main.getByRole('button', { name: 'Try again' }).click()
    await expect(main.getByRole('link', { name: 'Kept', exact: true })).toBeVisible()
  })
