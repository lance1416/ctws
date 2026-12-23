import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  editorText,
  gate,
  makeProject,
  makeTask,
  openRow,
  registerFreshUser,
  WEB,
} from './helpers'

/**
 * A text open here and changed in another tab or on another device: a note's page, a meeting's
 * notes, a task's in full screen. What was changed there is taken as this tab is come back to; what
 * is written here and not yet saved is never lost.
 */

type Open = {
  id: string
  field: Locator
  /** What is read again on coming back. */
  list: RegExp
}

const PLACES = {
  'a note’s page': async (page: Page, body: string): Promise<Open> => {
    const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body })
    await page.goto(`/notes/${id}`)
    return {
      id,
      field: page.getByRole('textbox', { name: 'Note', exact: true }),
      list: /\/api\/v1\/notes(\?limit=\d+)?$/,
    }
  },
  'a meeting’s notes': async (page: Page, body: string): Promise<Open> => {
    const startsLocal = '2026-09-11T10:30'
    const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
      title: 'Weekly sync',
      startsLocal,
      timeZone: await accountZone(page),
      durationMinutes: 30,
    })
    const { id } = await apiPost<{ id: string }>(page, '/notes', {
      title: null,
      body,
      anchor: { type: 'meeting', id: meetingId, occurrenceId: startsLocal },
    })
    await page.goto(`/meetings/${meetingId}?at=${startsLocal}`)
    await page.getByRole('button', { name: 'Edit the notes' }).click()
    return {
      id,
      field: page.getByRole('textbox', { name: 'Notes for this meeting' }),
      list: /\/api\/v1\/notes\?anchor=/,
    }
  },
}

/** Opens it with the caret at the end of its text. */
async function openAt(page: Page, place: keyof typeof PLACES, body: string): Promise<Open> {
  const open = await PLACES[place](page, body)
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  await expect.poll(() => editorText(open.field)).toBe(body)
  await open.field.click()
  await page.keyboard.press('ControlOrMeta+End')
  return open
}

const change = async (page: Page, id: string, data: object) => {
  const res = await page.request.patch(`/api/v1/notes/${id}`, { headers: WEB, data })
  expect(res.ok()).toBe(true)
}
const stored = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/v1/notes/${id}`)).json()) as { body: string }).body

/** This tab is come back to: what it shows is read again. */
const comeBack = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
async function comeBackAndRead(page: Page, list: RegExp) {
  const read = page.waitForResponse((r) => r.request().method() === 'GET' && list.test(r.url()))
  await comeBack(page)
  await read
}
/** Until the page has drawn what it was last told. */
const drawn = (page: Page) =>
  page.evaluate(
    () =>
      new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)))),
  )

/** The saves of a note wait: `sent` once the first has reached the server, its answer held. */
async function heldSave(page: Page, id: string) {
  const [sent, answer] = [gate(), gate()]
  await page.route(`**/api/v1/notes/${id}`, async (r) => {
    if (r.request().method() !== 'PATCH') return r.continue()
    const response = await r.fetch()
    sent.open()
    await answer.wait
    await r.fulfill({ response })
  })
  return { sent: sent.wait, answer: answer.open }
}

for (const place of Object.keys(PLACES) as (keyof typeof PLACES)[]) {
  test.describe(place, () => {
    test.beforeEach(async ({ page }) => {
      await registerFreshUser(page)
    })

    test('text changed elsewhere comes in, and what is typed next goes on from it', async ({
      page,
    }) => {
      const { id, field, list } = await openAt(page, place, 'Ask Sakura\nPack the piano')
      // Past the moment in which what comes may be this editor’s own late words.
      await page.waitForTimeout(600)
      await page.keyboard.press('ControlOrMeta+Home')
      for (let i = 0; i < 'Ask'.length; i++) await page.keyboard.press('ArrowRight')
      const theirs = 'Call the office\nAsk Sakura\nPack the piano, twice'
      await change(page, id, { body: theirs })
      await comeBackAndRead(page, list)
      await expect.poll(() => editorText(field)).toBe(theirs)
      // The caret is in its word still, in the line it was in.
      await page.keyboard.type('ed')
      await expect.poll(() => stored(page, id)).toBe(theirs.replace('Ask', 'Asked'))
      await expect(page.getByText('Saved', { exact: true })).toBeVisible()
      // Undo takes back what was typed here, and never what came in.
      for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+z')
      await expect.poll(() => stored(page, id)).toBe(theirs)
      expect(await editorText(field)).toBe(theirs)
    })

    test('words not yet saved here stay, and are saved', async ({ page }) => {
      const { id, field, list } = await openAt(page, place, 'One')
      await page.route(`**/api/v1/notes/${id}`, (r) =>
        r.request().method() === 'PATCH' ? r.fulfill({ status: 503, body: '' }) : r.continue(),
      )
      await page.keyboard.type(' two')
      await expect(page.getByRole('alert')).toBeVisible()
      await change(page, id, { body: 'Theirs' })
      await comeBackAndRead(page, list)
      await drawn(page)
      expect(await editorText(field)).toBe('One two')
      await page.unroute(`**/api/v1/notes/${id}`)
      await page.getByRole('button', { name: 'Retry' }).click()
      await expect.poll(() => stored(page, id)).toBe('One two')
      await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    })

    test('typed and taken back before it was saved, what came meanwhile is taken', async ({
      page,
    }) => {
      const { id, field, list } = await openAt(page, place, 'One')
      await change(page, id, { body: 'Theirs' })
      // Kept from resting, so nothing is saved: the pause is the page's clock.
      await page.clock.install()
      await page.clock.pauseAt(Date.now() + 60_000)
      await page.keyboard.type('!')
      await comeBackAndRead(page, list)
      await page.clock.runFor(100)
      expect(await editorText(field)).toBe('One!')
      await page.keyboard.press('Backspace')
      await page.clock.runFor(2_000)
      await expect.poll(() => editorText(field)).toBe('Theirs')
      expect(await stored(page, id)).toBe('Theirs')
    })

    test('read while a save is on its way: theirs, later, is taken; an older one is not', async ({
      page,
    }) => {
      const { id, field, list } = await openAt(page, place, 'One')
      const save = await heldSave(page, id)
      await page.keyboard.type(' two')
      await save.sent
      await change(page, id, { body: 'Theirs' })
      await comeBackAndRead(page, list)
      await drawn(page)
      expect(await editorText(field)).toBe('One two')
      save.answer()
      await expect.poll(() => editorText(field)).toBe('Theirs')
      await page.unroute(`**/api/v1/notes/${id}`)

      // Asked for before the next save, and heard only once that has been answered.
      const [asked, heard] = [gate(), gate()]
      let old = true
      await page.route(list, async (r) => {
        if (!old) return r.continue()
        old = false
        const response = await r.fetch()
        asked.open()
        await heard.wait
        await r.fulfill({ response }).catch(() => {})
      })
      // Not while the read after the save is under way: coming back asks for no second one.
      await expect(async () => {
        await comeBack(page)
        expect(old).toBe(false)
      }).toPass()
      await asked.wait
      await page.keyboard.press('ControlOrMeta+End')
      await page.keyboard.type(' and mine')
      await expect.poll(() => stored(page, id)).toBe('Theirs and mine')
      await expect(page.getByText('Saved', { exact: true })).toBeVisible()
      heard.open()
      await drawn(page)
      expect(await editorText(field)).toBe('Theirs and mine')
      await comeBackAndRead(page, list)
      await drawn(page)
      expect(await editorText(field)).toBe('Theirs and mine')
    })

    test('while an IME composes nothing comes in; then it does', async ({
      page,
      context,
      browserName,
    }) => {
      test.skip(browserName !== 'chromium', 'composition is typed through Chromium’s own protocol')
      const { id, field, list } = await openAt(page, place, 'One')
      const ime = await context.newCDPSession(page)
      await ime.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })
      // Long enough at rest that the letters so far are saved.
      await expect.poll(() => stored(page, id)).toBe('Oneni')
      await expect(page.getByText('Saved', { exact: true })).toBeVisible()
      await change(page, id, { body: 'First\nOneni' })
      await comeBackAndRead(page, list)
      await drawn(page)
      expect(await editorText(field)).toBe('Oneni')
      // Given up: what came is taken, and nothing is written over it.
      await ime.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
      await expect.poll(() => editorText(field)).toBe('One')
      await expect.poll(() => stored(page, id)).toBe('One')

      await ime.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })
      await expect.poll(() => stored(page, id)).toBe('Oneni')
      await expect(page.getByText('Saved', { exact: true })).toBeVisible()
      await change(page, id, { body: 'First\nOneni' })
      await comeBackAndRead(page, list)
      // The same letters chosen: nothing new here, so what came is taken.
      await ime.send('Input.insertText', { text: 'ni' })
      await expect.poll(() => editorText(field)).toBe('First\nOneni')
      expect(await stored(page, id)).toBe('First\nOneni')
    })
  })
}

test('a name being written stays as the text comes in from elsewhere', async ({ page }) => {
  await registerFreshUser(page)
  const { id, field, list } = await openAt(page, 'a note’s page', 'One')
  await page.route(`**/api/v1/notes/${id}`, (r) =>
    r.request().method() === 'PATCH' ? r.fulfill({ status: 503, body: '' }) : r.continue(),
  )
  const title = page.getByRole('textbox', { name: 'Title' })
  await title.fill('My name')
  await expect(page.getByRole('alert')).toBeVisible()
  await change(page, id, { body: 'Theirs' })
  await comeBackAndRead(page, list)
  await expect.poll(() => editorText(field)).toBe('Theirs')
  await expect(title).toHaveValue('My name')
  await page.unroute(`**/api/v1/notes/${id}`)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  const res = await page.request.get(`/api/v1/notes/${id}`)
  expect(await res.json()).toMatchObject({ title: 'My name', body: 'Theirs' })
})

test('in the source, text changed elsewhere comes in with its marks', async ({ page }) => {
  await registerFreshUser(page)
  const { id, field, list } = await openAt(page, 'a note’s page', '## Plan\none')
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await field.click()
  await page.keyboard.press('ControlOrMeta+End')
  await change(page, id, { body: '## The plan\n**first**\none' })
  await comeBackAndRead(page, list)
  await expect.poll(() => editorText(field)).toBe('## The plan\n**first**\none')
  await page.keyboard.type('!')
  await expect.poll(() => stored(page, id)).toBe('## The plan\n**first**\none!')
})

test('with vim’s keys it stays in NORMAL, and u never takes back what came in', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.request.patch('/api/v1/auth/me', { headers: WEB, data: { vimKeys: true } })
  const { id, field, list } = await openAt(page, 'a note’s page', 'One')
  const mode = page.locator('footer[aria-label="Status"] [data-vim-mode]')
  await expect(mode).toHaveText(/normal/i)
  await page.keyboard.type('A two')
  await page.keyboard.press('Escape')
  await expect.poll(() => stored(page, id)).toBe('One two')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await change(page, id, { body: 'First\nOne two' })
  await comeBackAndRead(page, list)
  await expect.poll(() => editorText(field)).toBe('First\nOne two')
  await expect(mode).toHaveText(/normal/i)
  await page.keyboard.type('u')
  await expect.poll(() => stored(page, id)).toBe('First\nOne')
  await page.keyboard.type('u')
  await drawn(page)
  expect(await editorText(field)).toBe('First\nOne')
  // Still where it was, on the second line.
  await page.keyboard.type('A!')
  await expect.poll(() => stored(page, id)).toBe('First\nOne!')
})

test('in full screen a task’s notes take what was changed elsewhere', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover', { notes: 'One' })
  await page.goto(`/projects/${pid}`)
  await openRow(page, 'Pick a mover')
  await page.getByRole('button', { name: 'Full screen' }).click()
  const writing = page.getByRole('textbox', { name: 'Writing' })
  await expect.poll(() => editorText(writing)).toBe('One')
  await writing.click()
  await page.keyboard.press('ControlOrMeta+End')
  const taskNotes = async () =>
    ((await (await page.request.get(`/api/v1/tasks/${id}`)).json()) as { notes: string }).notes
  await page.keyboard.type(' two')
  await expect.poll(taskNotes).toBe('One two')
  const res = await page.request.patch(`/api/v1/tasks/${id}`, {
    headers: WEB,
    data: { notes: 'First\nOne two' },
  })
  expect(res.ok()).toBe(true)
  await comeBackAndRead(page, /\/api\/v1\/tasks\?projectId=/)
  await expect.poll(() => editorText(writing)).toBe('First\nOne two')
  await page.keyboard.type('!')
  await expect.poll(taskNotes).toBe('First\nOne two!')
})

test('a meeting’s notes deleted elsewhere stay as they are, and say so when written in', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id, field, list } = await openAt(page, 'a meeting’s notes', 'One')
  expect((await page.request.delete(`/api/v1/notes/${id}`, { headers: WEB })).ok()).toBe(true)
  await comeBackAndRead(page, list)
  await drawn(page)
  expect(await editorText(field)).toBe('One')
  await page.keyboard.type(' two')
  await expect(page.getByRole('alert')).toContainText('Note not found')
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0)
  expect(await editorText(field)).toBe('One two')
})

test('a meeting’s notes begun elsewhere come into the empty box here, and stay one note', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id, list } = await openAt(page, 'a meeting’s notes', 'One')
  const { anchor } = (await (await page.request.get(`/api/v1/notes/${id}`)).json()) as {
    anchor: { type: string; id: string; occurrenceId: string }
  }
  await page.request.delete(`/api/v1/notes/${id}`, { headers: WEB })
  await page.reload()
  await page.getByRole('button', { name: 'Write the notes' }).click()
  const field = page.getByRole('textbox', { name: 'Notes for this meeting' })
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
  const { type, id: meeting, occurrenceId } = anchor
  const made = await apiPost<{ id: string }>(page, '/notes', {
    body: 'Theirs',
    anchor: { type, id: meeting, occurrenceId },
  })
  await comeBackAndRead(page, list)
  await expect.poll(() => editorText(field)).toBe('Theirs')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(', and mine')
  await expect.poll(() => stored(page, made.id)).toBe('Theirs, and mine')
  const all = await page.request.get(`/api/v1/notes?anchor=meeting:${meeting}`)
  expect(((await all.json()) as { notes: unknown[] }).notes).toHaveLength(1)
})

/** The next save that `method` makes lands, and its answer, once let go, is a gateway's. */
async function loseAnswer(page: Page, method: string) {
  const [landed, lost] = [gate(), gate()]
  let first = true
  await page.route(/\/api\/v1\/notes(\/[^/]+)?$/, async (r) => {
    if (r.request().method() !== method || !first) return r.fallback()
    first = false
    await r.fetch()
    landed.open()
    await lost.wait
    await r.fulfill({ status: 504, body: '' })
  })
  return { landed: landed.wait, lose: lost.open }
}
const clear = async (page: Page, field: Locator) => {
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.press('Backspace')
  await expect.poll(() => editorText(field)).toBe('')
}

/** A meeting with no notes yet, the box open. */
async function newMeetingNotes(page: Page) {
  const startsLocal = '2026-09-11T10:30'
  const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Weekly sync',
    startsLocal,
    timeZone: await accountZone(page),
    durationMinutes: 30,
  })
  await page.goto(`/meetings/${meetingId}?at=${startsLocal}`)
  await page.getByRole('button', { name: 'Write the notes' }).click()
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
  return {
    field: page.getByRole('textbox', { name: 'Notes for this meeting' }),
    all: async () => {
      const res = await page.request.get(`/api/v1/notes?anchor=meeting:${meetingId}`)
      return ((await res.json()) as { notes: { body: string }[] }).notes.map((n) => n.body)
    },
  }
}

for (const when of ['before', 'after'] as const)
  test(`a meeting’s first words deleted ${when} their save’s answer is lost are deleted for good`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const { field, all } = await newMeetingNotes(page)
    const save = await loseAnswer(page, 'POST')
    await page.keyboard.type('Hello')
    await save.landed
    if (when === 'before') await clear(page, field)
    save.lose()
    if (when === 'after') {
      // Found on the server, it is saved after all.
      await expect(page.getByText('Saved', { exact: true })).toBeVisible()
      await clear(page, field)
    }
    await expect.poll(all).toEqual([''])
    await drawn(page)
    expect(await editorText(field)).toBe('')
    await page.keyboard.type('Again')
    await expect.poll(all).toEqual(['Again'])
  })

test('a note put back to its old words after a save’s answer is lost has them on the server', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id, field } = await openAt(page, 'a note’s page', 'One')
  const save = await loseAnswer(page, 'PATCH')
  await page.keyboard.type('!')
  await save.landed
  expect(await stored(page, id)).toBe('One!')
  save.lose()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.keyboard.press('Backspace')
  await expect.poll(() => stored(page, id)).toBe('One')
  expect(await editorText(field)).toBe('One')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
})

// The page names a note as its editor opens, so a create sent again is the same note.
for (const how of ['more is written', 'Retry is pressed'] as const)
  test(`a new note whose answer is lost is one note when ${how}`, async ({ page }) => {
    await registerFreshUser(page)
    await page.goto('/notes/new')
    await page.getByRole('textbox', { name: 'Note', exact: true }).click()
    const save = await loseAnswer(page, 'POST')
    await page.keyboard.type('Hello')
    await save.landed
    save.lose()
    await expect(page.getByRole('alert')).toBeVisible()
    if (how === 'more is written') await page.keyboard.type(' world')
    else await page.getByRole('button', { name: 'Retry' }).click()
    await expect(page).toHaveURL(/\/notes\/[0-9a-f-]{36}$/)
    await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    const res = await page.request.get('/api/v1/notes')
    const { notes } = (await res.json()) as { notes: { body: string }[] }
    expect(notes.map((n) => n.body)).toEqual([how === 'more is written' ? 'Hello world' : 'Hello'])
  })

test('a meeting’s words written on before the note is found go into the one note', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { field, all } = await newMeetingNotes(page)
  // What would find it never comes back.
  await page.route(/\/api\/v1\/notes\?anchor=/, () => {})
  const save = await loseAnswer(page, 'POST')
  await page.keyboard.type('Hello')
  await save.landed
  save.lose()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.keyboard.type(' and more')
  await expect.poll(all).toEqual(['Hello and more'])
  expect(await editorText(field)).toBe('Hello and more')
})
