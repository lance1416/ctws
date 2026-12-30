import { expect, test, type Page } from '@playwright/test'
import { apiPost, editorText, meetingNotes, registerFreshUser, WEB } from './helpers'
import { dayOffset } from './days'

/**
 * The overview's list, a note's page and what it hangs on. What a note's day says is in
 * notes.pinned.spec.ts; what its Markdown renders is in notes.spec.ts.
 */

const list = (page: Page) =>
  page.getByRole('main').getByRole('region', { name: 'Notes', exact: true })
const rows = (page: Page) => list(page).locator('[data-note]')
const row = (page: Page, id: string) => list(page).locator(`[data-note="${id}"]`)

test('a note hung on a meeting says it is on the meeting, and is that meeting’s notes', async ({
  page,
}) => {
  await registerFreshUser(page)
  const m = await apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    title: 'Weekly sync',
    startsLocal: `${dayOffset(1)}T18:00`,
    timeZone: 'America/Toronto',
    durationMinutes: 60,
  })
  const note = await apiPost(page, '/notes', {
    body: 'Ship the importer by Friday.',
    anchor: { type: 'meeting', id: m.meetingId, occurrenceId: m.recurrenceId },
  })
  await page.goto('/notes')

  // Its row: a meeting note with no title is that meeting's on that day.
  const hung = row(page, note.id)
  await expect(hung).toContainText(/Weekly sync, [A-Z][a-z]{2} \d+/)
  await expect(hung).toContainText('Weekly sync')
  await hung.getByRole('link', { name: /^Weekly sync, / }).click()
  await expect(page).toHaveURL(new RegExp(`/notes/${note.id}$`))
  const main = page.getByRole('main')
  await expect(main).toContainText(/On\s*Weekly sync/)
  await expect
    .poll(() => editorText(main.getByRole('textbox', { name: 'Note' })))
    .toBe('Ship the importer by Friday.')

  // The line is the way to the occurrence it was written for, where it is the notes.
  await main.getByRole('link', { name: 'Weekly sync' }).click()
  await expect(page).toHaveURL(new RegExp(`/meetings/${m.meetingId}\\?`))
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Weekly sync')
  await expect
    .poll(async () => editorText(await meetingNotes(page)))
    .toBe('Ship the importer by Friday.')
})

test('a note deleted from its page is gone from the list, and the rest stay', async ({ page }) => {
  await registerFreshUser(page)
  await apiPost(page, '/notes', { title: 'Keep me', body: 'Still here.' })
  const doomed = await apiPost(page, '/notes', { title: 'Delete me', body: 'Not for long.' })
  await page.goto('/notes')
  await expect(rows(page)).toHaveCount(2)

  await row(page, doomed.id).click()
  // The line says what it deletes.
  await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Delete Delete me…' }).click()
  const ask = page.getByRole('alertdialog', { name: 'Delete Delete me' })
  await expect(ask).toContainText(
    'Delete Delete me? The note goes, with everything written in it. The people and things it mentions stay. This cannot be undone.',
  )
  await ask.getByRole('button', { name: 'Delete Delete me' }).click()

  await expect(page).toHaveURL(/\/notes$/)
  await expect(rows(page)).toHaveCount(1)
  await expect(list(page)).toContainText('Keep me')
  await expect(list(page)).not.toContainText('Delete me')
})

test('the last words typed are kept when the note is left before they rest', async ({ page }) => {
  // The note saves as the typing rests; leaving sooner must not lose what was typed last.
  await registerFreshUser(page)
  const note = await apiPost(page, '/notes', { title: 'Interview prep', body: 'First words' })
  await page.goto(`/notes/${note.id}`)
  await page.getByRole('textbox', { name: 'Note' }).fill('First words, and the last ones')
  await page
    .getByRole('navigation', { name: 'Modules' })
    .getByRole('link', { name: 'Notes' })
    .click()
  await expect(page).toHaveURL(/\/notes$/)
  await expect
    .poll(async () => {
      const res = await page.request.get(`/api/v1/notes/${note.id}`, { headers: WEB })
      return ((await res.json()) as { body: string }).body
    })
    .toBe('First words, and the last ones')
})

test('New note on the overview opens an empty note', async ({ page }) => {
  await registerFreshUser(page)
  await apiPost(page, '/notes', { title: 'Something already there', body: 'x' })
  await page.goto('/notes')
  await expect(page.getByRole('heading', { level: 1, name: 'Notes' })).toBeVisible()
  await page.getByRole('main').getByRole('link', { name: 'New note' }).click()
  await expect(page).toHaveURL(/\/notes\/new$/)
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused()
  await expect.poll(() => editorText(page.getByRole('textbox', { name: 'Note' }))).toBe('')
})

test('an empty Notes is the module empty state, whose button starts a note', async ({ page }) => {
  await registerFreshUser(page, '/notes')
  await expect(page.getByRole('heading', { level: 2, name: 'No notes yet' })).toBeVisible()
  await page
    .getByRole('main')
    .getByRole('button', { name: /^New note/ })
    .click()
  await expect(page).toHaveURL(/\/notes\/new$/)
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused()
})

test('an untitled note’s Title box says what it is called, its first line', async ({ page }) => {
  await registerFreshUser(page)
  const note = await apiPost(page, '/notes', { body: '## Updates\n- Billing in staging.' })
  await page.goto(`/notes/${note.id}`)
  const title = page.getByRole('textbox', { name: 'Title' })
  await expect(title).toHaveValue('')
  await expect(title).toHaveAttribute('placeholder', 'Updates')
  await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Delete Updates…' })).toBeVisible()
})

for (const width of [1440, 390])
  test(`a long title is read whole, and Enter adds no line to it, at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await registerFreshUser(page)
    const long = 'Everything about the move to the new search, '.repeat(4).trim()
    const note = await apiPost(page, '/notes', { title: 'Plan', body: 'One' })
    await page.goto(`/notes/${note.id}`)
    const title = page.getByRole('textbox', { name: 'Title' })
    const one = (await title.boundingBox())!.height
    await title.fill(long)
    await title.press('Enter')
    await expect(title).toHaveValue(long)
    expect((await title.boundingBox())!.height).toBeGreaterThan(one)
    expect(await title.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0)
    expect(await title.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    await expect
      .poll(async () => {
        const res = await page.request.get(`/api/v1/notes/${note.id}`, { headers: WEB })
        return ((await res.json()) as { title: string }).title
      })
      .toBe(long)
  })

test('Enter and ↓ go on from the title to the text, Backspace and ↑ at its start back', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.goto('/notes/new')
  const title = page.getByRole('textbox', { name: 'Title' })
  const text = page.getByRole('textbox', { name: 'Note', exact: true })
  await expect(title).toBeFocused()
  await page.keyboard.type('Packing advice')
  await page.keyboard.press('Enter')
  await expect(text).toBeFocused()
  await page.keyboard.type('Read the guide')
  await expect(title).toHaveValue('Packing advice')
  await expect.poll(() => editorText(text)).toBe('Read the guide')
  // Inside the text the keys are the text's own.
  await page.keyboard.press('Backspace')
  await expect(text).toBeFocused()
  for (const back of ['Backspace', 'ArrowUp']) {
    for (let i = 0; i < 'Read the guid'.length; i++) await page.keyboard.press('ArrowLeft')
    await page.keyboard.press(back)
    await expect(title).toBeFocused()
    await page.keyboard.type('!')
    await page.keyboard.press('ArrowDown')
    await expect(text).toBeFocused()
    await page.keyboard.press('End')
  }
  await expect(title).toHaveValue('Packing advice!!')
  await expect.poll(() => editorText(text)).toBe('Read the guid')
  // Held, Backspace empties the text and leaves the title as it is.
  for (let i = 0; i < 20; i++) await page.keyboard.down('Backspace')
  await page.keyboard.up('Backspace')
  await expect.poll(() => editorText(text)).toBe('')
  await expect(text).toBeFocused()
  await expect(title).toHaveValue('Packing advice!!')
})

test('↓ in a title of more lines goes down it first', async ({ page }) => {
  await registerFreshUser(page)
  const long = 'Everything about the move to the new search, '.repeat(6).trim()
  const note = await apiPost(page, '/notes', { title: long, body: 'One' })
  await page.goto(`/notes/${note.id}`)
  const title = page.getByRole('textbox', { name: 'Title' })
  await expect(title).toHaveValue(long)
  await title.focus()
  await title.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0))
  await page.keyboard.press('ArrowDown')
  await expect(title).toBeFocused()
  await title.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(9999, 9999))
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toBeFocused()
})
