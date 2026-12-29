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

test('notes to write says when it cannot know', async ({ page }) => {
  await registerFreshUser(page)
  const zone = await accountZone(page)
  const at = new Date(Date.now() - 2 * 86_400_000).toLocaleDateString('en-CA', { timeZone: zone })
  await apiPost(page, '/meetings', {
    title: 'Sync',
    startsLocal: `${at}T09:00`,
    timeZone: zone,
    durationMinutes: 30,
  })
  await breaks(page, /\/api\/v1\/notes\?/)
  await page.goto('/meetings')
  const block = page.getByRole('region', { name: 'Notes to write' })
  await expect(block.getByRole('alert')).toBeVisible({ timeout: 15_000 })
  await page.unroute(/\/api\/v1\/notes\?/)
  await block.getByRole('button', { name: 'Try again' }).click()
  await expect(block.getByRole('link', { name: /^Write the notes for Sync/ })).toBeVisible()
})
