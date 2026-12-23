import { expect, test, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  makeProject,
  makeTask,
  navLink,
  openRow,
  registerFreshUser,
  taskNotes,
  WEB,
} from './helpers'

/**
 * A text longer than a note may be, as two joined can be: it is not sent, it stays in the page, it
 * says how much is to go, and the browser asks before the page goes with it.
 */

const MOST = 100_000
/** One character short of the most. */
const LONG = `${'x'.repeat(99)}\n`.repeat(MOST / 100).slice(0, -1)

const START = '2026-09-11T10:30'

/** Each editor of the app on a text of one's own, and what the server has of it. */
const PLACES = {
  'a note’s page': async (page: Page) => {
    const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: LONG })
    await page.goto(`/notes/${id}`)
    return { name: 'Note', url: `/notes/${id}`, field: 'body' }
  },
  'a meeting’s notes': async (page: Page) => {
    const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
      title: 'Weekly sync',
      startsLocal: START,
      timeZone: await accountZone(page),
      durationMinutes: 30,
    })
    const { id } = await apiPost<{ id: string }>(page, '/notes', {
      body: LONG,
      anchor: { type: 'meeting', id: meetingId, occurrenceId: START },
    })
    await page.goto(`/meetings/${meetingId}?at=${START}`)
    await page.getByRole('button', { name: 'Edit the notes' }).click()
    return { name: 'Notes for this meeting', url: `/notes/${id}`, field: 'body' }
  },
  'a day’s note': async (page: Page) => {
    await page.goto('/today/wrap-up')
    const name = /^Notes on /
    await page.getByRole('textbox', { name }).click()
    await page.keyboard.type('x')
    let id = ''
    await expect(async () => {
      const res = await page.request.get('/api/v1/notes', { headers: WEB })
      id = ((await res.json()) as { notes: { id: string }[] }).notes[0]!.id
    }).toPass()
    const res = await page.request.patch(`/api/v1/notes/${id}`, {
      headers: WEB,
      data: { body: LONG },
    })
    expect(res.ok(), await res.text()).toBe(true)
    await page.reload()
    return { name, url: `/notes/${id}`, field: 'body' }
  },
  'a task’s notes': async (page: Page) => {
    const pid = await makeProject(page, 'P')
    const id = await makeTask(page, pid, 'Pick a mover', { notes: LONG })
    await page.goto(`/projects/${pid}`)
    await openRow(page, 'Pick a mover')
    await taskNotes(page)
    return { name: 'Notes', url: `/tasks/${id}`, field: 'notes' }
  },
}

/** The foot says it too, where it is in view whatever the text's length, and off the words. */
async function inSightBesideTheWords(page: Page) {
  const foot = page.locator('[data-toast]')
  await expect(foot).toHaveText('Too long to save. Remove 2 characters.')
  await expect(foot).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowRight')
  await expect(async () => {
    const line = (await page.locator('[data-markdown-editor] .cm-line').last().boundingBox())!
    const over = (await foot.boundingBox())!
    expect(line.y + line.height).toBeLessThanOrEqual(over.y)
  }).toPass()
}

for (const [place, open] of Object.entries(PLACES))
  test(`${place}: too long, it says by how much, stays, and is saved once it fits`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const { name, url, field } = await open(page)
    const length = async () => {
      const res = await page.request.get(`/api/v1${url}`)
      return ((await res.json()) as Record<string, string>)[field]!.length
    }
    const box = page.getByRole('textbox', { name, exact: typeof name === 'string' })
    await box.click()
    await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type('yyy')
    const said = page
      .getByRole('main')
      .getByRole('alert')
      .or(page.getByRole('dialog').getByRole('alert'))
    await expect(said).toHaveText('Too long to save. Remove 2 characters.')
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0)
    await inSightBesideTheWords(page)
    expect(await length()).toBe(MOST - 1)
    // The count is of what is there now, before any pause.
    await page.keyboard.press('Backspace')
    await expect(said).toHaveText('Too long to save. Remove 1 character.')

    // The browser asks before the page goes; stayed on, the words are there.
    const asked = page.waitForEvent('dialog')
    const going = page.reload({ timeout: 3_000 }).catch(() => null)
    const dialog = await asked
    expect(dialog.type()).toBe('beforeunload')
    await dialog.dismiss()
    await going
    await expect(said).toBeVisible()

    await page.keyboard.press('Backspace')
    await expect(said).toHaveCount(0)
    await expect.poll(length).toBe(MOST)
    // Saved, nothing is asked.
    await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    await page.reload()
  })

test('left for another page, a text too long is said at the foot and is there on coming back', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { url } = await PLACES['a note’s page'](page)
  await page.getByRole('textbox', { name: 'Note', exact: true }).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('yyy')
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible()
  await navLink(page, 'Today').click()
  const foot = page.locator('[data-toast]')
  await expect(foot).toContainText('Too long to save. Remove 2 characters.')
  await expect(foot.getByRole('button', { name: 'Retry' })).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`${url}$`))
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'Too long to save. Remove 2 characters.',
  )
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true })

  test('a text too long says so over the row, and closing that keeps it under the text', async ({
    page,
  }) => {
    await registerFreshUser(page)
    await PLACES['a note’s page'](page)
    await page.getByRole('textbox', { name: 'Note', exact: true }).click()
    await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type('yyy')
    await inSightBesideTheWords(page)
    const foot = page.locator('[data-toast]')
    const row = page.getByRole('toolbar', { name: 'Formatting' })
    const [over, under] = [(await foot.boundingBox())!, (await row.boundingBox())!]
    expect(over.y + over.height).toBeLessThanOrEqual(under.y)
    await foot.getByRole('button', { name: 'Close' }).click()
    await expect(foot).toHaveCount(0)
    await expect(page.getByRole('main').getByRole('alert')).toHaveText(
      'Too long to save. Remove 2 characters.',
    )
  })
})

/** Whether the browser asks before the page goes; it stays. */
async function asksBeforeGoing(page: Page) {
  const asked = page.waitForEvent('dialog', { timeout: 5_000 })
  const going = page.reload({ timeout: 3_000 }).catch(() => null)
  const dialog = await asked
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  await going
}

for (const why of ['its save failed', 'there is no connection'] as const)
  test(`a page whose words are not saved because ${why} asks before it goes`, async ({ page }) => {
    await registerFreshUser(page)
    const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: 'One' })
    const field = page.getByRole('textbox', { name: 'Note', exact: true })
    await page.goto(`/notes/${id}`)
    await field.click()
    await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+End')
    const save = `**/api/v1/notes/${id}`
    if (why === 'its save failed')
      await page.route(save, (r) =>
        r.request().method() === 'PATCH' ? r.fulfill({ status: 503, body: '' }) : r.fallback(),
      )
    else await page.context().setOffline(true)
    await page.keyboard.type(' two')
    // Offline, not even the pause before a save is waited for.
    if (why === 'its save failed') await expect(page.getByRole('alert')).toBeVisible()
    await asksBeforeGoing(page)
    await expect(field).toHaveText('One two')
    // Saved, nothing is asked.
    if (why === 'its save failed') {
      await page.unroute(save)
      await page.getByRole('button', { name: 'Retry' }).click()
    } else await page.context().setOffline(false)
    await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    await page.reload()
    await expect(field).toHaveText('One two')
  })

test('a page with a usual save waiting or on its way goes without a question', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: 'One' })
  const field = page.getByRole('textbox', { name: 'Note', exact: true })
  let dialogs = 0
  page.on('dialog', (d) => {
    dialogs++
    void d.dismiss()
  })
  await page.goto(`/notes/${id}`)
  await field.click()
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' two')
  await page.reload()
  await expect(field).toHaveText('One two')
  // The first save's answer never comes.
  let sent = false
  await page.route(`**/api/v1/notes/${id}`, (r) =>
    r.request().method() === 'PATCH' && !sent ? void (sent = true) : r.fallback(),
  )
  await field.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' three')
  await expect.poll(() => sent).toBe(true)
  await page.reload()
  expect(dialogs).toBe(0)
})
