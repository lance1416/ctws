import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  apiPost,
  makeProject,
  makeTask,
  openRow,
  registerFreshUser,
  taskNotes,
  WEB,
} from './helpers'

/**
 * A list as it is written: every row of an item, wrapped or continued, starts where its words do,
 * and stays there as the cursor comes to its line and shows its marks.
 */

const LONG = 'words that go on for long enough to wrap onto a second and then a third row, '
  .repeat(2)
  .trim()
const ZH =
  '这是一个很长的列表项目，需要在比较窄的面板里换行，换行以后要和第一个字对齐，不能从最左边开始。'
const URL = `https://example.com/${'abcdefghij'.repeat(12)}`

/**
 * How far off its place a row may be. The words follow a space of the text, and one is not as wide in
 * every type, or on every machine: Linux sets it at 5 pixels, where a Mac has 4.5. One space, so half
 * a pixel at most, and a letter's own room on its left.
 */
const NEAR = 1

/** Each line, and how far in its words start, in pixels: 24 a level, a box 26, `100.` its width. */
const LINES: [string, number][] = [
  [`- bullet ${LONG}`, 24],
  [`  - nested ${LONG}`, 48],
  [`    - deeper ${LONG}`, 72],
  [`\t\t- by tabs ${LONG}`, 96],
  [`- [ ] task ${LONG}`, 26],
  [`  - [x] done ${LONG}`, 52],
  [`* ${ZH}`, 24],
  [`- **bold** [link](https://example.com/a) \`code\` $x^2$ ${LONG}`, 24],
  [`- ${URL}`, 24],
  [`- [address](${URL}) ${LONG}`, 24],
  ['', 0],
  [`1. one ${LONG}`, 24],
  [`2. two ${LONG}`, 24],
  [`   - under it ${LONG}`, 48],
  ['', 0],
  ['Between.', 0],
  ['', 0],
  [`9. nine ${LONG}`, 28.5],
  [`10. ten ${LONG}`, 28.5],
  ['', 0],
  ['Between.', 0],
  ['', 0],
  [`100. hundred ${LONG}`, 36.5],
  ['', 0],
  ['Between.', 0],
  ['', 0],
  [`- first ${LONG}`, 24],
  [`joined ${LONG}`, 0],
  ['', 0],
  ['Between.', 0],
  ['', 0],
  [`- again ${LONG}`, 24],
  [`  joined, typed in ${LONG}`, 24],
  ['', 0],
  [`  ${URL}`, 24],
  ['', 0],
  [`  second paragraph ${LONG}`, 24],
  ['', 0],
  [`> - quoted ${LONG}`, 40],
  [`>   - nested ${LONG}`, 64],
  [`> - [ ] task ${LONG}`, 42],
  ['', 0],
  ['Between.', 0],
  ['', 0],
  [`- holds a quote ${LONG}`, 24],
  [`  > - in it ${LONG}`, 64],
  [`  >   joined ${LONG}`, 64],
  ['', 0],
  ['Between.', 0],
  ['', 0],
  [` - one space ${LONG}`, 24],
  ['', 0],
  ['Between.', 0],
  ['', 0],
  [`   - three spaces ${LONG}`, 27.8],
  [`        - five more ${LONG}`, 53.4],
  ['', 0],
  ['Between.', 0],
  ['', 0],
  [`  1. two spaces ${LONG}`, 30.7],
  ['', 0],
  ['Between.', 0],
  ['', 0],
  [`  - [ ] a task ${LONG}`, 36.2],
  ['', 0],
  ['Between.', 0],
  ['', 0],
  [`>   - two in a quote ${LONG}`, 40],
  ['', 0],
  ['The end.', 0],
]
const BODY = LINES.map(([text]) => text).join('\n')

/** Where each row of a line's words starts, and how tall it is: marks and what is before them not. */
const rowsOf = (editor: Locator) =>
  editor.locator('.cm-content').evaluate((content) => {
    const edge = content.getBoundingClientRect().left + 8
    return [...content.querySelectorAll('.cm-line')].map((l) => {
      const walk = document.createTreeWalker(l, NodeFilter.SHOW_TEXT)
      // The leftmost of each row's letters: not a mark's, nor a space's.
      const lefts = new Map<number, number>()
      let first: number | null = null
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (n.parentElement!.closest('.cm-md-mark, .cm-md-bullet, .katex, .cm-md-chip')) continue
        for (let i = 0; i < n.textContent!.length; i++) {
          if (/\s/.test(n.textContent![i]!)) continue
          const range = document.createRange()
          range.setStart(n, i)
          range.setEnd(n, i + 1)
          const r = range.getBoundingClientRect()
          if (r.width === 0) continue
          first ??= r.left
          const row = Math.floor(((r.top + r.bottom) / 2 - l.getBoundingClientRect().top) / 24)
          lefts.set(row, Math.min(lefts.get(row) ?? Infinity, r.left))
        }
      }
      return {
        first: first === null ? 0 : first - edge,
        lefts: [...lefts.values()].map((x) => x - edge),
        tall: l.getBoundingClientRect().height,
      }
    })
  })

const rows = (page: Page) => rowsOf(page.locator('[data-markdown-editor]'))

const ONE_FACE =
  "[data-markdown-editor] .cm-scroller { font-family: 'CTWS Noto Sans SC' !important }"

async function openNote(page: Page, body: string, { vim = false } = {}) {
  await registerFreshUser(page)
  if (vim) await page.request.patch('/api/v1/auth/me', { headers: WEB, data: { vimKeys: true } })
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body })
  await page.goto(`/notes/${note.id}`)
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return note.id
}

/** A long note is read as Markdown a part at a time: until every line of a list is known as one. */
const allRead = (page: Page, lines: [string, number][]) =>
  expect(page.locator('.cm-md-item')).toHaveCount(lines.filter(([, at]) => at > 0).length)

async function openPane(page: Page, body: string) {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Job hunt')
  await makeTask(page, pid, 'Prepare', { notes: body })
  await page.goto(`/projects/${pid}`)
  await openRow(page, 'Prepare')
  await taskNotes(page)
  await page.evaluate(() => document.fonts.ready)
}

const PLACES = [
  ['a note on a desk', { width: 1000, height: 4000 }, openNote],
  ['a task in the pane', { width: 1280, height: 4000 }, openPane],
  ['a note on a phone', { width: 393, height: 4000 }, openNote],
] as const

/** A space as it is, and at the whole pixels it is on one machine or another. */
const SPACES = [
  ['', null],
  [', a space 5 pixels wide', 5],
  [', a space 4 pixels wide', 4],
] as const
async function spaced(page: Page, wide: number | null) {
  if (wide === null) return
  const is = await page.locator('[data-markdown-editor] .cm-scroller').evaluate((el) => {
    const probe = el.appendChild(document.createElement('span'))
    probe.style.cssText = 'position: absolute; white-space: pre'
    probe.textContent = ' '.repeat(10)
    const { width } = probe.getBoundingClientRect()
    probe.remove()
    return width / 10
  })
  await page.addStyleTag({
    content: `[data-markdown-editor] .cm-scroller { word-spacing: ${wide - is}px !important }`,
  })
}

for (const [where, viewport, open] of PLACES)
  test.describe(where, () => {
    test.use({ viewport })

    for (const [how, by] of SPACES)
      test(`every row of an item starts where its words do${how}`, async ({ page }) => {
        await open(page, BODY)
        await spaced(page, by)
        await page.locator('.cm-line', { hasText: 'The end.' }).click()
        await allRead(page, LINES)
        const got = await rows(page)
        expect(got).toHaveLength(LINES.length)
        const off: string[] = []
        let wrapped = 0
        for (const [i, [text, at]] of LINES.entries()) {
          const { first, lefts, tall } = got[i]!
          if (text === '') continue
          if (Math.abs(first - at) > NEAR) off.push(`${text.slice(0, 20)}: ${first}, not ${at}`)
          for (const x of lefts)
            if (Math.abs(x - at) > NEAR) off.push(`${text.slice(0, 20)} row at ${x}`)
          if (lefts.length > 1) wrapped++
          // Its rows are a paragraph's, and nothing before the words makes them taller (a
          // formula does, by a pixel, in any line).
          if (Math.abs(tall - lefts.length * 24) > 1.5)
            off.push(`${text.slice(0, 20)}: ${lefts.length} rows, ${tall}`)
        }
        expect(off).toEqual([])
        expect(wrapped).toBeGreaterThan(20)
      })

    for (const [how, by] of SPACES)
      test(`nothing moves as the cursor comes to a line of it and goes${how}`, async ({ page }) => {
        // Not the ones with marks inside their words, which show there as in any line.
        const plain = LINES.filter(([text]) => !/\*\*|\]\(/.test(text))
        await open(page, plain.map(([text]) => text).join('\n'))
        await spaced(page, by)
        const end = page.locator('.cm-line', { hasText: 'The end.' })
        await end.click()
        await expect(end).toHaveClass(/cm-md-active/)
        await allRead(page, plain)
        const before = await rows(page)
        const moved: string[] = []
        for (const [i, [text]] of plain.entries()) {
          if (text === '') continue
          const line = page.locator('.cm-line').nth(i)
          const box = (await line.boundingBox())!
          await line.click({ position: { x: box.width - 12, y: 12 } })
          await expect(line).toHaveClass(/cm-md-active/)
          const after = await rows(page)
          for (const [n, row] of after.entries()) {
            const was = before[n]!
            const same =
              row.tall === was.tall &&
              row.lefts.length === was.lefts.length &&
              row.lefts.every((x, k) => Math.abs(x - was.lefts[k]!) < NEAR) &&
              Math.abs(row.first - was.first) < NEAR
            if (!same) moved.push(`${text.slice(0, 16)}: line ${n}, ${was.first} to ${row.first}`)
          }
        }
        expect(moved).toEqual([])
      })
  })

/** Where the cursor is, from the text's left edge and top. */
const cursor = (page: Page) =>
  page.locator('[data-markdown-editor]').evaluate(async (el) => {
    // It is drawn the frame after the keys that move it.
    const frame = () => new Promise((r) => requestAnimationFrame(r))
    await frame()
    await frame()
    const content = el.querySelector('.cm-content')!.getBoundingClientRect()
    // Vim's is a second one, after the browser's kind, which is out of sight; that one stands half
    // a pixel or so left of where it is.
    const at = [...el.querySelectorAll('.cm-cursor-primary')].at(-1)!
    const { marginLeft } = getComputedStyle(at)
    const r = at.getBoundingClientRect()
    return { x: r.left - parseFloat(marginLeft) - content.left - 8, y: r.top - content.top }
  })
/** Where a line's words start: the end of what is before them. */
const wordsAt = (line: Locator) =>
  line.evaluate(
    (l) =>
      l.querySelector('.cm-md-lead')!.getBoundingClientRect().right -
      l.closest('.cm-content')!.getBoundingClientRect().left -
      8,
  )
/** Vim comes a moment after the editor: a key before it is typed into the note. */
const inNormal = (page: Page) =>
  expect(page.locator('footer[aria-label="Status"] [data-vim-mode]')).toContainText('NORMAL')
const place = (page: Page) => page.locator('[data-editor-place]')
const lineOf = (page: Page, words: string) => page.locator('.cm-line').filter({ hasText: words })
const stored = async (page: Page, id: string) => {
  const got = await page.request.get(`/api/v1/notes/${id}`)
  return ((await got.json()) as { body: string }).body
}

test('the same in full screen, in a meeting’s notes and in a message', async ({ page }) => {
  // Full screen is wide.
  const long = `${LONG} ${LONG}`
  const body = `- one ${long}\n  - two ${long}\n- [ ] three ${long}\n\nend`
  const inPlace = async (editor: Locator) => {
    await editor.locator('.cm-line', { hasText: 'end' }).click()
    await expect(editor.locator('.cm-md-item')).toHaveCount(3)
    const check = async () => {
      const got = (await rowsOf(editor)).slice(0, 3)
      for (const [i, at] of [24, 48, 26].entries()) {
        expect(got[i]!.lefts.length).toBeGreaterThan(1)
        for (const x of got[i]!.lefts) expect(Math.abs(x - at)).toBeLessThan(NEAR)
      }
      return got
    }
    const away = await check()
    await editor.locator('.cm-line').nth(1).click()
    expect(await check()).toEqual(away)
  }
  await openPane(page, body)
  await page.getByRole('button', { name: 'Full screen' }).click()
  await inPlace(page.getByRole('dialog', { name: 'Prepare' }).locator('[data-markdown-editor]'))

  const made = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Atlas weekly',
    startsLocal: '2026-09-11T10:30',
    timeZone: 'Europe/London',
    durationMinutes: 30,
  })
  await page.goto(`/meetings/${made.meetingId}?at=2026-09-11T10:30`)
  await page.getByRole('button', { name: 'Write the notes' }).click()
  await page.getByRole('textbox', { name: 'Notes for this meeting' }).fill(body)
  await inPlace(page.locator('[data-markdown-editor]'))

  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira Chen' })
  await page.goto(`/people/${mira.id}`)
  await page
    .getByRole('button', { name: /^Log a message/ })
    .first()
    .click()
  await page.getByRole('textbox', { name: 'What was said' }).fill(body)
  await inPlace(page.locator('[data-markdown-editor]'))
})

test('a press, the arrows, Home and End go by the rows of a wrapped item', async ({ page }) => {
  const id = await openNote(page, `start\n\n- outer\n  - ${LONG}\n- [ ] ${LONG}\n\nend`)
  const line = page.locator('.cm-line').nth(3)
  const box = (await line.boundingBox())!
  // On the second row, left of its words: their start on that row.
  await page.mouse.click(box.x + 20, box.y + 36)
  await expect.poll(async () => (await cursor(page)).x).toBeCloseTo(48, 0)
  const second = await cursor(page)
  await page.keyboard.press('End')
  expect((await cursor(page)).y).toBe(second.y)
  expect((await cursor(page)).x).toBeGreaterThan(200)
  await page.keyboard.press('Home')
  expect(await cursor(page)).toEqual(second)
  await page.keyboard.press('ArrowUp')
  await expect.poll(async () => (await cursor(page)).y).toBeCloseTo(second.y - 24, 0)
  expect((await cursor(page)).x).toBeCloseTo(48, 0)
  // Back over the gap, the mark and the spaces, a character each.
  await expect(place(page)).toContainText('Ln 4, Col 5')
  let was = (await cursor(page)).x
  for (const col of [4, 3, 2, 1]) {
    await page.keyboard.press('ArrowLeft')
    await expect(place(page)).toContainText(`Ln 4, Col ${col}`)
    const { x } = await cursor(page)
    expect(x).toBeLessThan(was)
    was = x
  }
  expect(was).toBeCloseTo(0, 0)
  // The words of a press are the words pressed.
  const at = await line.evaluate((l) => {
    const walk = document.createTreeWalker(l, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const i = n.textContent!.lastIndexOf('third')
      if (i < 0) continue
      const range = document.createRange()
      range.setStart(n, i)
      range.setEnd(n, i + 5)
      const r = range.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    }
    throw new Error('Not there')
  })
  await page.mouse.dblclick(at.x, at.y)
  await page.keyboard.type('THIRD')
  await expect.poll(() => stored(page, id)).toContain('a THIRD row,\n- [ ]')
})

test('Enter and a letter in a new item: the cursor is where the letter goes', async ({ page }) => {
  const id = await openNote(page, '- one\n  1. two')
  await page.locator('.cm-line').first().click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('Enter')
  await expect(place(page)).toContainText('Ln 3, Col 6')
  const before = await cursor(page)
  expect(before.x).toBeCloseTo(48, 0)
  await page.keyboard.type('three')
  const [row] = (await rows(page)).slice(2)
  expect(row!.first).toBeCloseTo(48, 0)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('four')
  await expect.poll(() => stored(page, id)).toContain('- one\n  1. two\n  2. three\n')
})

test('a selection over a list is drawn from its rows, a note that starts with one too', async ({
  page,
}) => {
  await openNote(page, `- ${LONG}\n- two\n\nplain ${LONG}`)
  await page.locator('.cm-line').first().click()
  await page.keyboard.press('ControlOrMeta+a')
  const drawn = page.locator('.cm-selectionBackground')
  await expect(drawn.first()).toBeVisible()
  const lefts = await page.locator('[data-markdown-editor]').evaluate((el) => {
    const edge = el.querySelector('.cm-content')!.getBoundingClientRect().left + 8
    return [...el.querySelectorAll('.cm-selectionBackground')].map((s) =>
      Math.round(s.getBoundingClientRect().left - edge),
    )
  })
  // From its start on the first row and the editor's edge on the rest, as CodeMirror draws any.
  expect(lefts).toEqual([0, -8, -8])
})

test('vim goes by lines, rows and columns in a list', async ({ page }) => {
  const id = await openNote(page, `abcdef\n- bcdef ${LONG}\n  - cdef\n1. def\n- [ ] ef\nuvwxyz`, {
    vim: true,
  })
  const mode = page.locator('footer[aria-label="Status"] [data-vim-mode]')
  await page.getByRole('textbox', { name: 'Note' }).focus()
  await expect(mode).toContainText('NORMAL')
  const at = (ln: number, col: number) =>
    expect(mode).toContainText(new RegExp(`Ln ${ln}, Col ${col}(?!\\d)`))
  await page.keyboard.type('gg0')
  for (const n of [2, 3, 4, 5, 6]) {
    await page.keyboard.press('j')
    await at(n, 1)
  }
  for (const n of [5, 4, 3, 2]) {
    await page.keyboard.press('k')
    await at(n, 1)
  }
  await page.keyboard.type('$0')
  await at(2, 1)
  await page.keyboard.type('3G^')
  await at(3, 3)
  // A row down in the wrapped line, not the line under it; and back.
  await page.keyboard.type('2G0ll')
  await at(2, 3)
  const top = await cursor(page)
  await page.keyboard.type('gj')
  await expect(mode).toContainText('Ln 2,')
  await expect.poll(async () => (await cursor(page)).y).toBeCloseTo(top.y + 24, 0)
  expect((await cursor(page)).x).toBeCloseTo(24, 0)
  await page.keyboard.type('gk')
  await at(2, 3)
  await page.keyboard.type('2G0')
  await page.keyboard.press('Control+v')
  await page.keyboard.type('jjl')
  await expect(mode).toContainText('3 lines')
  await expect(page.locator('.cm-selectionBackground')).toHaveCount(3)
  await page.keyboard.press('d')
  await expect
    .poll(() => stored(page, id))
    .toBe(`abcdef\nbcdef ${LONG}\n- cdef\n def\n- [ ] ef\nuvwxyz`)
  await page.keyboard.press('u')
  await expect.poll(() => stored(page, id)).toContain('\n1. def\n')
})

test('a mark stays where it is as the space after it is typed', async ({ page }) => {
  await openNote(page, 'start\n')
  await page.locator('.cm-line').first().click()
  await page.keyboard.press('ControlOrMeta+End')
  const mark = () =>
    page
      .locator('.cm-line')
      .nth(1)
      .evaluate((l) => {
        const range = document.createRange()
        range.selectNodeContents(l.querySelector('.cm-md-box, .cm-md-mark') ?? l)
        const content = l.closest('.cm-content')!.getBoundingClientRect()
        return range.getBoundingClientRect().left - content.left - 8
      })
  await page.keyboard.type('-')
  expect(await mark()).toBeCloseTo(0, 0)
  await page.keyboard.type(' ')
  expect(await mark()).toBeCloseTo(0, 0)
  await page.keyboard.type('a')
  expect(await mark()).toBeCloseTo(0, 0)
})

for (const vim of [false, true])
  test(`Enter twice leaves the list, ${vim ? 'in vim’s INSERT' : 'without vim'}: one empty line, then words at the edge`, async ({
    page,
  }) => {
    const id = await openNote(page, '- one\n- two', { vim })
    await page.getByRole('textbox', { name: 'Note' }).focus()
    if (vim) {
      await inNormal(page)
      await page.keyboard.type('GA')
    } else await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.press('Enter')
    await expect.poll(() => stored(page, id)).toBe('- one\n- two\n- ')
    await page.keyboard.press('Enter')
    await expect.poll(() => stored(page, id)).toBe('- one\n- two\n\n')
    expect((await cursor(page)).x).toBeCloseTo(0, 0)
    if (!vim) {
      await page.keyboard.press('ControlOrMeta+z')
      await expect.poll(() => stored(page, id)).toBe('- one\n- two\n- ')
      await page.keyboard.press('Enter')
    }
    await page.keyboard.type('A sentence')
    await expect.poll(() => stored(page, id)).toBe('- one\n- two\n\nA sentence')
    expect((await rows(page)).at(-1)!.first).toBeCloseTo(0, 0)
    if (!vim) return
    // `o` opens a line, as ever, with no mark of its own.
    await page.keyboard.press('Escape')
    await page.keyboard.type('ggox')
    await expect.poll(() => stored(page, id)).toBe('- one\nx\n- two\n\nA sentence')
  })

test('words at the edge under a list stay there from their first letter on', async ({ page }) => {
  await openNote(page, '- one\n- two\n')
  await page.getByRole('textbox', { name: 'Note' }).focus()
  await page.keyboard.press('ControlOrMeta+End')
  expect((await cursor(page)).x).toBeCloseTo(0, 0)
  for (const letter of 'A n') {
    await page.keyboard.type(letter)
    expect((await rows(page)).at(-1)!.first).toBeCloseTo(0, 0)
  }
  await page.keyboard.insertText(`ew sentence with ${LONG} ${LONG}`)
  const last = (await rows(page)).at(-1)!
  expect(last.lefts.length).toBeGreaterThan(1)
  for (const x of last.lefts) expect(x).toBeCloseTo(0, 0)
})

// A machine may set each letter at a whole number of pixels, as Linux does: a space is then not as
// wide as it is counted on, and four of them less so. Other type is further out still.
for (const [type, css] of [
  ['the app’s type', ''],
  ['type whose spaces are narrower', ':root { --font-mono: Arial !important }'],
  [
    'type whose spaces are wider',
    "[data-markdown-editor] .cm-scroller { font-family: 'Courier New' !important }",
  ],
] as const)
  test(`Backspace on an empty item: the cursor is where the next letter goes, in ${type}`, async ({
    page,
  }) => {
    await openNote(page, '- one\n  - two')
    if (css) await page.addStyleTag({ content: css })
    await page.locator('.cm-line').first().click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Backspace')
    const { x } = await cursor(page)
    await page.keyboard.type('m')
    expect(Math.abs((await rows(page)).at(-1)!.first - x)).toBeLessThan(0.1)
  })

test('what is before the words is one piece, and a long address starts beside it', async ({
  page,
}) => {
  await openNote(page, `start\n\n- one\n\n  ${URL}\n\n- ${URL}\n- [ ] ${URL}\n\nend`)
  for (const on of ['end', 'one', 'start']) {
    await page.locator('.cm-line', { hasText: on }).click()
    await expect(page.locator('.cm-md-lead')).toHaveCount(4)
    // The joiner after it is outside its boxes, or a line could break there.
    await expect(page.locator('.cm-md-box .cm-md-lead')).toHaveCount(0)
    await expect(page.locator('.cm-md-lead > .cm-md-space:last-child')).toHaveCount(4)
    const got = (await rows(page)).filter((r) => r.lefts.length > 1)
    expect(got).toHaveLength(3)
    for (const { lefts, tall } of got) expect(tall).toBe(lefts.length * 24)
  }
})

/** Where an input method's letters are drawn, each on its own, and how. */
const composed = (page: Page, letters: string) =>
  page.locator('.cm-content').evaluate(async (content, letters) => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const left = content.getBoundingClientRect().left + 8
    const walk = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      const at = n.data.indexOf(letters)
      if (at < 0) continue
      const rects = [...letters].map((_, i) => {
        const range = document.createRange()
        range.setStart(n, at + i)
        range.setEnd(n, at + i + 1)
        const r = range.getBoundingClientRect()
        return { x: r.left - left, w: r.width, y: Math.round(r.top) }
      })
      const { fontFamily, fontSize, fontWeight, color, letterSpacing } = getComputedStyle(
        n.parentElement!,
      )
      const look = [fontFamily, fontSize, fontWeight, color, letterSpacing].join()
      return { x: rects[0]!.x, rects, look }
    }
    throw new Error(`no ${letters}`)
  }, letters)

/** The text, where in it the letters go, and where they are to be drawn. */
const COMPOSED: [string, number][] = [
  ['- ‸', 24],
  ['10. ‸', 28.5],
  ['- [ ] ‸', 26],
  ['- one\n- ‸', 24],
  ['- one\n  - ‸', 48],
  ['- one\n\t- ‸', 48],
  ['> - ‸', 40],
  ['> 1. ‸', 40],
  ['- a\n  > - ‸', 64],
  ['> ‸', 16],
  // A quote keeps the spaces it is given.
  ['>  ‸', 20.2],
  ['-   ‸', 24],
  ['- one\n  ‸', 24],
  ['- one\n ‸', 24],
  ['- one\n\t‸', 24],
  ['- one\n    ‸', 24],
  ['> - one\n>   ‸', 40],
  ['- ‸word', 24],
  ['- [ ] ‸word', 26],
  ['  - ‸word', 24],
  ['- one\n  ‸joined', 24],
  ['> ‸quoted', 16],
]
for (const vim of [false, true])
  test(`an input method’s letters are drawn where the word will be, as it will be, ${vim ? 'in vim' : 'without vim'}`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'composition is driven through Chromium’s protocol')
    test.setTimeout(120_000)
    await openNote(page, 'start', { vim })
    const note = page.getByRole('textbox', { name: 'Note' })
    const cdp = await page.context().newCDPSession(page)
    await note.focus()
    if (vim) await inNormal(page)
    const off: string[] = []
    for (const [text, at] of COMPOSED) {
      const what = JSON.stringify(text)
      /** On a busy machine the Markdown is read a moment after the letters: it comes right by itself. */
      const right = async (
        letters: string,
        wrong: (got: Awaited<ReturnType<typeof composed>>) => (string | false)[],
      ) => {
        const end = Date.now() + 5000
        for (;;) {
          const all = wrong(await composed(page, letters)).filter((w) => w !== false)
          if (all.length === 0) return
          if (Date.now() > end) return void off.push(...all.map((w) => `${what} ${letters}: ${w}`))
        }
      }
      if (vim) await page.keyboard.type('ggdG')
      else {
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.press('Backspace')
      }
      if (vim) await page.keyboard.type('i')
      // Pasted, so that no line is given a mark of its own.
      await note.evaluate(
        (el, text) => {
          const data = new DataTransfer()
          data.setData('text/plain', text)
          el.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
          )
        },
        text.replace('‸', ''),
      )
      for (let i = text.indexOf('‸'); i < text.length - 1; i++)
        await page.keyboard.press('ArrowLeft')
      const base = await page.evaluate(() => {
        const { fontFamily, fontSize, fontWeight } = getComputedStyle(
          document.querySelector('.cm-scroller')!,
        )
        return [fontFamily, fontSize, fontWeight].join()
      })
      for (const letters of ['z', 'zhong', 'zhong wen']) {
        await cdp.send('Input.imeSetComposition', {
          text: letters,
          selectionStart: letters.length,
          selectionEnd: letters.length,
        })
        await right(letters, (got) => [
          Math.abs(got.x - at) > NEAR && `at ${got.x}`,
          !got.look.startsWith(base) && got.look,
          ...got.rects.map((r, i) => {
            const last = got.rects[i - 1]
            const beside = !last || Math.abs(r.x - last.x - last.w) <= 0.1
            return (r.w < 2 || r.w > 14 || !beside) && `${i} is ${r.w} wide at ${r.x}`
          }),
        ])
      }
      const before = await composed(page, 'zhong wen')
      await cdp.send('Input.insertText', { text: '中文' })
      await right('中文', (after) => [
        Math.abs(after.x - before.x) > 0.6 && `from ${before.x} to ${after.x}`,
        after.look !== before.look && `${before.look} to ${after.look}`,
      ])
      if (vim) await page.keyboard.press('Escape')
    }
    expect(off).toEqual([])
  })

test('no space can be typed in as another: Safari does so where spaces run together', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 4000 })
  await openNote(page, BODY)
  for (const on of ['The end.', 'one space', 'three spaces', 'two in a quote', 'joined']) {
    await page.locator('.cm-line', { hasText: on }).last().click()
    const wrong = await page.locator('.cm-content').evaluate((content) => {
      const walk = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
      const seen: string[] = []
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const el = n.parentElement!
        if (!/\s/.test(n.textContent!) || !el.isContentEditable) continue
        const { whiteSpace } = getComputedStyle(el)
        if (!/^(?:pre|pre-wrap|break-spaces)$/.test(whiteSpace))
          seen.push(`${JSON.stringify(n.textContent)} ${whiteSpace}`)
      }
      return seen
    })
    expect(wrong, on).toEqual([])
  }
})

test('an input method’s long line wraps under the words', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'composition is driven through Chromium’s protocol')
  await page.setViewportSize({ width: 390, height: 900 })
  await openNote(page, '- [ ] ')
  await page.getByRole('textbox', { name: 'Note' }).focus()
  await page.keyboard.press('ControlOrMeta+End')
  const cdp = await page.context().newCDPSession(page)
  const text = 'xian xie chu gu suan de shu zi zai shuo ming wei shen me xuan ze zhe ge fang an'
  await cdp.send('Input.imeSetComposition', {
    text,
    selectionStart: text.length,
    selectionEnd: text.length,
  })
  const { rects } = await composed(page, text)
  const width = await page.locator('.cm-content').evaluate((c) => c.clientWidth - 16)
  const starts = rects.filter((r, i) => i === 0 || r.y > rects[i - 1]!.y)
  expect(starts.length).toBeGreaterThan(1)
  for (const { x } of starts) expect(Math.abs(x - 26)).toBeLessThan(NEAR)
  for (const [i, r] of rects.entries())
    if (text[i] !== ' ') expect(r.x + r.w).toBeLessThan(width + 1)
})

test('the cursor goes on, never back, over what is before a quote’s words', async ({ page }) => {
  await openNote(page, 'start\n\n- a\n  > - b\n  > c\n\n- > d\n\n> > - e')
  await page.getByRole('textbox', { name: 'Note' }).focus()
  for (const [line, letters] of [
    [3, 6],
    [4, 4],
    [6, 4],
    [8, 6],
  ] as const) {
    // Its first place, as Home may stop at its first letter: on from the end of the line before.
    await page
      .locator('.cm-line')
      .nth(line - 1)
      .click()
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowRight')
    let { x } = await cursor(page)
    for (let i = 0; i < letters; i++) {
      await page.keyboard.press('ArrowRight')
      const next = (await cursor(page)).x
      expect(next, `line ${line}, ${i}`).toBeGreaterThan(x + 0.5)
      x = next
    }
  }
})

test('the cursor has a place for each space before a mark, and vim deletes one', async ({
  page,
}) => {
  const id = await openNote(page, 'start\n\n   - three\n\n>   - quoted', { vim: true })
  await page.getByRole('textbox', { name: 'Note' }).focus()
  await inNormal(page)
  for (const [keys, letters] of [
    ['3G0', 5],
    ['5G0', 6],
  ] as const) {
    await page.keyboard.type(keys)
    let { x } = await cursor(page)
    for (let i = 0; i < letters; i++) {
      await page.keyboard.press('l')
      const next = (await cursor(page)).x
      expect(next, `${keys} ${i}`).toBeGreaterThan(x + 1)
      x = next
    }
  }
  await page.keyboard.type('3G0x')
  await expect.poll(() => stored(page, id)).toBe('start\n\n  - three\n\n>   - quoted')
})

test('vim’s block is on the first letter of an item, whatever it is written in', async ({
  page,
}) => {
  const items = ['- 中文字', '1. 中文字', '- [ ] 中文字', '- 😀 b', '- e\u0301a']
  await openNote(page, items.join('\n\n'), { vim: true })
  // All in the one face: a browser may draw what is between the mark and the words in it too.
  await page.addStyleTag({ content: ONE_FACE })
  await page.getByRole('textbox', { name: 'Note' }).focus()
  await inNormal(page)
  for (const [i, item] of items.entries()) {
    const at = item.startsWith('- [') ? 26 : 24
    await page.keyboard.type(`${i * 2 + 1}G0${'l'.repeat(at === 26 ? 6 : item.indexOf(' ') + 1)}`)
    const words = await wordsAt(page.locator('.cm-line').nth(i * 2))
    expect(Math.abs(words - at), item).toBeLessThan(NEAR)
    expect(Math.abs((await cursor(page)).x - words), item).toBeLessThan(0.1)
    // Vim goes by what is typed, an accent on its own too.
    await page.keyboard.type(item.includes('\u0301') ? 'll' : 'l')
    expect((await cursor(page)).x, item).toBeGreaterThan(at + 4)
  }
})

test.describe('a narrow phone', () => {
  test.use({ viewport: { width: 320, height: 1600 } })

  test('ten levels down, the words still have room, and nothing runs off the side', async ({
    page,
  }) => {
    const deep = Array.from({ length: 10 }, (_, i) => `${'  '.repeat(i)}- level ${LONG}`)
    await openNote(page, `start\n\n${deep.join('\n')}`)
    const last = lineOf(page, 'level').last()
    await expect(last).toHaveCSS('padding-left', '193.92px')
    const got = (await rows(page)).at(-1)!
    expect(Math.abs(got.first - 193.9)).toBeLessThan(NEAR)
    // About two words to a row.
    expect(got.lefts.length).toBeLessThan(18)
    const scroller = page.locator('[data-markdown-editor] .cm-scroller')
    expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  })
})
