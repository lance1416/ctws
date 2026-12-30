import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  comeBack,
  comeBackAndRead,
  editorText,
  gate,
  makeProject,
  makeTask,
  openRow,
  registerFreshUser,
  taskNotes,
  WEB,
  meetingNotes,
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
    return {
      id,
      field: await meetingNotes(page),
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

    test('words not yet saved here stay, and are saved in what was changed elsewhere', async ({
      page,
    }) => {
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
      await page.getByRole('button', { name: 'Try again' }).click()
      // Only what was written here is added: the rest is as they made it.
      await expect.poll(() => stored(page, id)).toBe('Theirs two')
      await expect.poll(() => editorText(field)).toBe('Theirs two')
      await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    })

    test('saved, the answer lost: words added elsewhere since come in, and are not removed', async ({
      page,
    }) => {
      const { id, field, list } = await openAt(page, place, 'One')
      const save = await loseAnswer(page, 'PATCH')
      await page.keyboard.type(' two')
      await save.landed
      save.lose()
      // Its own words are read back: it is saved after all.
      await expect(page.getByText('Saved', { exact: true })).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
      await change(page, id, { body: 'One two three' })
      await comeBackAndRead(page, list)
      await expect.poll(() => editorText(field)).toBe('One two three')
      expect(await stored(page, id)).toBe('One two three')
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
      // Given up: what came is taken, and only these letters go from it.
      await ime.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
      await expect.poll(() => editorText(field)).toBe('First\nOne')
      await expect.poll(() => stored(page, id)).toBe('First\nOne')
      await page.keyboard.press('ControlOrMeta+Home')
      await page.keyboard.press('Shift+End')
      await page.keyboard.press('Delete')
      await page.keyboard.press('Delete')
      await expect.poll(() => stored(page, id)).toBe('One')
      await page.keyboard.press('ControlOrMeta+End')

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
  await page.getByRole('button', { name: 'Try again' }).click()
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

test('a task’s notes take what was changed elsewhere while a read from before was on its way', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover', { notes: 'One' })
  await page.goto(`/projects/${pid}`)
  await openRow(page, 'Pick a mover')
  const field = await taskNotes(page)
  await expect.poll(() => editorText(field)).toBe('One')
  // The list as it was before the change, its answer still to come.
  const [read, late] = [gate(), gate()]
  let isFirst = true
  await page.route(/\/api\/v1\/tasks\?projectId=/, async (route) => {
    if (!isFirst) return route.continue()
    isFirst = false
    const response = await route.fetch()
    read.open()
    await late.wait
    await route.fulfill({ response })
  })
  await comeBack(page)
  await read.wait
  const res = await page.request.patch(`/api/v1/tasks/${id}`, {
    headers: WEB,
    data: { notes: 'First\nOne' },
  })
  expect(res.ok()).toBe(true)
  await comeBack(page)
  late.open()
  await expect.poll(() => editorText(field)).toBe('First\nOne')
})

test('a meeting’s notes deleted elsewhere stay as they are, and say so at once', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id, field, list } = await openAt(page, 'a meeting’s notes', 'One')
  expect((await page.request.delete(`/api/v1/notes/${id}`, { headers: WEB })).ok()).toBe(true)
  await comeBackAndRead(page, list)
  await drawn(page)
  const said = page.getByRole('alert')
  await expect(said).toHaveText('This note was deleted. Your words aren’t saved.')
  await expect(page.getByText('Saved', { exact: true })).toHaveCount(0)
  expect(await editorText(field)).toBe('One')
  const asked = page.waitForResponse((r) => r.request().method() === 'PATCH')
  await page.keyboard.type(' two')
  expect((await asked).status()).toBe(404)
  await expect(said).toHaveText('This note was deleted. Your words aren’t saved.')
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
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
  const field = await meetingNotes(page)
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
const everyNote = async (page: Page) => {
  const res = await page.request.get('/api/v1/notes')
  return ((await res.json()) as { notes: { body: string }[] }).notes.map((n) => n.body)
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
  return {
    field: await meetingNotes(page),
    list: /\/api\/v1\/notes\?anchor=/,
    /** The same notes begun in another tab. */
    begin: (body: string) =>
      apiPost(page, '/notes', {
        id: crypto.randomUUID(),
        body,
        anchor: { type: 'meeting', id: meetingId, occurrenceId: startsLocal },
      }),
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

// The note is read again as the save fails, and that finds the words there or does not come back.
for (const found of [true, false])
  test(`a note put back to its old words after a save’s answer is lost, its words ${found ? 'read back' : 'not found yet'}, has them on the server`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const { id, field } = await openAt(page, 'a note’s page', 'One')
    if (!found)
      await page.route(/\/api\/v1\/notes(\/[^/]+)?(\?.*)?$/, (r) =>
        r.request().method() === 'GET' ? undefined : r.fallback(),
      )
    const save = await loseAnswer(page, 'PATCH')
    await page.keyboard.type('!')
    await save.landed
    expect(await stored(page, id)).toBe('One!')
    save.lose()
    const saved = page.getByText('Saved', { exact: true })
    await expect(found ? saved : page.getByRole('alert')).toBeVisible()
    await page.keyboard.press('Backspace')
    await expect.poll(() => stored(page, id)).toBe('One')
    expect(await editorText(field)).toBe('One')
    await expect(saved).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  })

// The page names a note as its editor opens, so a create sent again is the same note.
for (const how of ['more is written', 'Try again is pressed'] as const)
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
    else await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page).toHaveURL(/\/notes\/[0-9a-f-]{36}$/)
    await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    expect(await everyNote(page)).toEqual([how === 'more is written' ? 'Hello world' : 'Hello'])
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

test('a new note whose answer is lost is sent again by itself, and is one note', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.clock.install()
  await page.goto('/notes/new')
  await page.getByRole('textbox', { name: 'Note', exact: true }).click()
  const save = await loseAnswer(page, 'POST')
  await page.keyboard.type('Hello')
  await save.landed
  save.lose()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.clock.fastForward(16_000)
  await expect(page).toHaveURL(/\/notes\/[0-9a-f-]{36}$/)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  expect(await everyNote(page)).toEqual(['Hello'])
})

test('a new note whose answer is lost, emptied and left, keeps none of its words', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.goto('/notes/new')
  const field = page.getByRole('textbox', { name: 'Note', exact: true })
  await field.click()
  const save = await loseAnswer(page, 'POST')
  await page.keyboard.type('Hello')
  await save.landed
  save.lose()
  await expect(page.getByRole('alert')).toBeVisible()
  await clear(page, field)
  await page.getByRole('link', { name: 'Today', exact: true }).first().click()
  await expect.poll(() => everyNote(page)).toEqual([''])
})

test('a note deleted elsewhere keeps the words not yet saved here in sight', async ({ page }) => {
  await registerFreshUser(page)
  const { id, field, list } = await openAt(page, 'a note’s page', 'One')
  expect((await page.request.delete(`/api/v1/notes/${id}`, { headers: WEB })).ok()).toBe(true)
  await page.keyboard.type(' two')
  await expect(page.getByRole('alert')).toContainText(
    'This note was deleted. Your words aren’t saved.',
  )
  await comeBackAndRead(page, list)
  await drawn(page)
  expect(await editorText(field)).toBe('One two')
  await expect(field).toBeFocused()
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  // Put back as they were, there is nothing to keep.
  for (let i = 0; i < ' two'.length; i++) await page.keyboard.press('Backspace')
  await expect(page.locator('[data-deleted-notice]')).toBeVisible()
})

for (const [when, words] of [
  ['before its notes could be saved', 'Couldn’t save the note.'],
  ['as its notes are written', 'Task not found'],
] as const)
  test(`a task deleted elsewhere ${when} keeps the words in sight, and says why`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, 'P')
    const id = await makeTask(page, pid, 'Pick a mover', { notes: 'One' })
    await page.goto(`/projects/${pid}`)
    await openRow(page, 'Pick a mover')
    const field = await taskNotes(page)
    await field.click()
    await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+End')
    const remove = async () =>
      expect((await page.request.delete(`/api/v1/tasks/${id}`, { headers: WEB })).ok()).toBe(true)
    const pane = page.getByLabel('Task details', { exact: true })
    const said = pane.getByRole('alert')
    if (words === 'Task not found') await remove()
    else
      await page.route(`**/api/v1/tasks/${id}`, (r) =>
        r.request().method() === 'PATCH' ? r.fulfill({ status: 503, body: '' }) : r.fallback(),
      )
    await page.keyboard.type(' two')
    await expect(pane.getByText(words, { exact: true })).toBeVisible()
    if (words !== 'Task not found') await remove()
    await comeBackAndRead(page, /\/api\/v1\/tasks\?projectId=/)
    await expect(page.locator('[data-row-title]')).toHaveCount(0)
    await drawn(page)
    expect(await editorText(field)).toBe('One two')
    await expect(field).toBeFocused()
    if (words !== 'Task not found') {
      await page.unroute(`**/api/v1/tasks/${id}`)
      await pane.getByRole('button', { name: 'Try again' }).click()
    }
    await expect(said).toHaveText('Task not found')
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    // Closed, the foot says what became of the words.
    await pane.getByRole('button', { name: 'Close' }).click()
    await expect(pane).toHaveCount(0)
    const foot = page.locator('[data-toast]')
    await expect(foot).toContainText('Task not found')
    await expect(foot.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  })

test.describe('on a phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true })

  test('a task deleted elsewhere as its notes are written keeps the words in its sheet', async ({
    page,
  }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, 'P')
    const id = await makeTask(page, pid, 'Pick a mover', { notes: 'One' })
    await page.goto(`/projects/${pid}?inspect=task:${id}`)
    const sheet = page.getByLabel('Inspector', { exact: true })
    const field = sheet.getByRole('textbox', { name: 'Notes', exact: true })
    await field.click()
    await expect(sheet.locator('[data-markdown-editor] .cm-content')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+End')
    const gone = await page.request.delete(`/api/v1/tasks/${id}`, { headers: WEB })
    expect(gone.ok()).toBe(true)
    await page.keyboard.type(' two')
    await expect(sheet.getByText('Task not found')).toBeVisible()
    await comeBackAndRead(page, new RegExp(`/api/v1/tasks/${id}$`))
    await drawn(page)
    expect(await editorText(field)).toBe('One two')
    await expect(sheet.getByRole('alert')).toHaveText('Task not found')
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  })
})

test('a task that leaves its list with its notes on their way closes its pane', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  const id = await makeTask(page, pid, 'Pick a mover', { notes: 'One' })
  const other = await makeProject(page, 'Q')
  await page.goto(`/projects/${pid}`)
  await openRow(page, 'Pick a mover')
  await (await taskNotes(page)).click()
  await page.route(`**/api/v1/tasks/${id}`, (r) =>
    r.request().method() === 'PATCH' ? r.fulfill({ status: 503, body: '' }) : r.fallback(),
  )
  await page.keyboard.type('Two ')
  const pane = page.getByLabel('Task details', { exact: true })
  await expect(pane.getByRole('alert')).toBeVisible()
  const moved = await page.request.patch(`/api/v1/tasks/${id}`, {
    headers: WEB,
    data: { projectId: other, parentId: null },
  })
  expect(moved.ok(), await moved.text()).toBe(true)
  await comeBackAndRead(page, /\/api\/v1\/tasks\?projectId=/)
  await expect(pane).toHaveCount(0)
})

test('lines added above elsewhere leave the text here where it was on the screen', async ({
  page,
}) => {
  await registerFreshUser(page)
  const lines = Array.from({ length: 120 }, (_, i) => `Line ${i + 1}.`)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { body: lines.join('\n\n') })
  await page.goto(`/notes/${id}`)
  const field = page.getByRole('textbox', { name: 'Note', exact: true })
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  const main = page.getByRole('main')
  const line = page.locator('[data-markdown-editor] .cm-line').filter({ hasText: 'Line 70.' })
  const top = async () => (await line.boundingBox())!.y
  const addAbove = async (words: string) => {
    lines.unshift(...Array.from({ length: 5 }, () => words))
    await change(page, id, { body: lines.join('\n\n') })
    // Only the lines near the window are drawn, so the page's own height tells that they are in.
    const tall = await main.evaluate((el) => el.scrollHeight)
    await comeBackAndRead(page, /\/api\/v1\/notes(\?limit=\d+)?$/)
    await expect.poll(() => main.evaluate((el) => el.scrollHeight)).toBeGreaterThan(tall + 50)
  }
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight / 2))
  await line.click()
  let was = await top()
  await addAbove('Added.')
  await expect.poll(async () => Math.abs((await top()) - was)).toBeLessThanOrEqual(1)
  // The caret out of sight, or nowhere: the text at the top of the window stays.
  await field.blur()
  await main.evaluate((el) => el.scrollBy(0, 300))
  await drawn(page)
  was = await top()
  await addAbove('Added too.')
  await expect.poll(async () => Math.abs((await top()) - was)).toBeLessThanOrEqual(1)
})

for (const [frames, ms] of [
  ['as they come', 0],
  // On a computer that is busy: several letters are typed between two of them.
  ['late', 150],
] as const)
  test(`lines added above elsewhere come in with a save’s answer, under words still being typed, frames ${frames}`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const lines = Array.from({ length: 120 }, (_, i) => `Line ${i + 1}.`)
    const { id } = await apiPost<{ id: string }>(page, '/notes', { body: lines.join('\n\n') })
    await page.goto(`/notes/${id}`)
    const field = page.getByRole('textbox', { name: 'Note', exact: true })
    await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
    const main = page.getByRole('main')
    await main.evaluate((el) => el.scrollTo(0, el.scrollHeight / 2))
    const line = page.locator('[data-markdown-editor] .cm-line').filter({ hasText: 'Line 70.' })
    await line.click()
    await page.keyboard.press('End')
    // This tab does not read them: it hears of them by the answer to its own save.
    const above = Array.from({ length: 5 }, (_, i) => `Added ${i + 1}.`)
    await change(page, id, { body: [...above, ...lines].join('\n\n') })
    const was = (await line.boundingBox())!.y
    const tall = await main.evaluate((el) => el.scrollHeight)
    const save = await heldSave(page, id)
    await page.keyboard.type(' One')
    await save.sent
    await page.keyboard.type(' two')
    if (ms > 0)
      await page.evaluate((late) => {
        window.requestAnimationFrame = (run) =>
          window.setTimeout(() => run(performance.now()), late)
      }, ms)
    save.answer()
    // A letter at a time, before the lines are in, as they come and after.
    const typed = ' three four five six seven eight nine ten.'
    await page.keyboard.type(typed, { delay: 25 })
    await expect.poll(() => main.evaluate((el) => el.scrollHeight)).toBeGreaterThan(tall + 50)
    expect(Math.abs((await line.boundingBox())!.y - was)).toBeLessThanOrEqual(1)
    const before = [...above, ...lines].join('\n\n')
    lines[69] += ` One two${typed}`
    await expect.poll(() => stored(page, id)).toBe([...above, ...lines].join('\n\n'))
    await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    await expect(line).toHaveText(lines[69]!)
    // Undo takes back what was typed here, and never what came in.
    for (let i = 0; i < 12; i++) await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => stored(page, id)).toBe(before)
    await expect(field).toBeFocused()
  })

test('a name changed elsewhere leaves the caret in its word', async ({ page }) => {
  await registerFreshUser(page)
  const { id, list } = await openAt(page, 'a note’s page', 'One')
  const title = page.getByRole('textbox', { name: 'Title' })
  await title.click()
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await change(page, id, { title: 'Prep for Friday' })
  await comeBackAndRead(page, list)
  await expect(title).toHaveValue('Prep for Friday')
  await page.keyboard.type('re')
  await expect(title).toHaveValue('Prerep for Friday')
})

test('two tabs begin one meeting’s notes: one note, with the words of both', async ({
  page,
  context,
}) => {
  await registerFreshUser(page)
  const first = await newMeetingNotes(page)
  const other = await context.newPage()
  await other.goto(page.url())
  const theirs = await meetingNotes(other)
  // Both have the box open before either has written.
  await page.keyboard.type('From one')
  await expect.poll(first.all).toEqual(['From one'])
  await other.keyboard.type('From two')
  await expect.poll(() => editorText(theirs)).toBe('From one\n\nFrom two')
  // Undo takes back the words of this tab, never those of the other.
  await other.keyboard.type(', and on')
  await expect.poll(first.all).toEqual(['From one\n\nFrom two, and on'])
  await expect(other.getByText('Saved', { exact: true })).toBeVisible()
  for (let i = 0; i < 5; i++) await other.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await first.all())[0]).toMatch(/^From one\n*$/)
  await comeBackAndRead(page, first.list)
  await expect.poll(async () => (await editorText(first.field)).trim()).toBe('From one')
})

for (const read of ['not read here', 'read here'] as const)
  test(`a meeting’s notes begun here and elsewhere, ${read}: theirs, then the words here`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const { field, all, begin, list } = await newMeetingNotes(page)
    const theirs = 'Agenda\nBudget'
    if (read === 'not read here') await begin(theirs)
    await page.keyboard.type('Mine')
    if (read === 'read here') {
      await begin(theirs)
      await comeBackAndRead(page, list)
    }
    await expect.poll(() => editorText(field)).toBe(`${theirs}\n\nMine`)
    await page.keyboard.type(', and more')
    await expect.poll(all).toEqual([`${theirs}\n\nMine, and more`])
    await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(await editorText(field)).toBe(`${theirs}\n\nMine, and more`)
  })

test('a meeting’s words whose first save was lost join the note begun elsewhere one time', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.clock.install()
  const { field, all, begin } = await newMeetingNotes(page)
  // Each try's own number, and what is stored once it is over.
  const tries: { save: string | undefined; after: string[] }[] = []
  let asked = 0
  // The first never comes to the server; the second is stored, and its answer is lost.
  await page.route(/\/api\/v1\/notes$/, async (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    const n = ++asked
    const answer = n > 1 ? await r.fetch() : null
    tries.push({ save: r.request().headers()['x-ctws-save'], after: await all() })
    if (answer && n > 2) await r.fulfill({ response: answer })
    else await r.fulfill({ status: 504, body: '' })
  })
  await page.keyboard.type('Mine')
  await page.clock.runFor(1_000)
  await expect(page.getByRole('alert')).toBeVisible()
  await begin('Theirs')
  await page.clock.fastForward(16_000)
  // The second try's words are read, which does not say whose they are: it is asked again at once,
  // under the same number, and that adds nothing.
  await expect.poll(() => tries.length).toBeGreaterThanOrEqual(3)
  const both = ['Theirs\n\nMine']
  expect(tries.map((t) => t.after)).toEqual([[], ...tries.slice(1).map(() => both)])
  expect(tries[0]!.save).toBeTruthy()
  expect(new Set(tries.map((t) => t.save)).size).toBe(1)
  await expect.poll(() => editorText(field)).toBe(both[0])
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(await all()).toEqual(both)
})
