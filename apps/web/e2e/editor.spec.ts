import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import {
  apiPost,
  editorText,
  fillSignUp,
  freshEmail,
  hideTab,
  holdFirstSave,
  LEAVINGS,
  makeProject,
  makeTask,
  navLink,
  PASSWORD,
  pressSignOut,
  registerFreshUser,
  slowLine,
  WEB,
  openRow,
  taskNotes,
  meetingNotes,
  test,
} from './helpers'

// What is written is checked where it is kept, the note on the server; what shows, in the
// editor's own lines.

const editor = (page: Page) => page.getByRole('textbox', { name: 'Note' })
const lineOf = (page: Page, words: string) =>
  page.locator('[data-markdown-editor] .cm-line').filter({ hasText: words })

/** The note as the server keeps it, once the editor's last pause has been saved. */
async function stored(page: Page, id: string): Promise<string> {
  const res = await page.request.get('/api/v1/notes')
  const notes = (await res.json()) as
    { id: string; body: string }[] | { notes: { id: string; body: string }[] }
  const list = Array.isArray(notes) ? notes : notes.notes
  return list.find((n) => n.id === id)?.body ?? ''
}

async function openNote(page: Page, body: string): Promise<string> {
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body })
  await page.goto(`/notes/${note.id}`)
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  return note.id
}

for (const width of [1440, 390])
  test(`what a mark follows looks as it does with none, at ${width}`, async ({ page }) => {
    // Tall enough for every line: the editor draws only those near the window.
    await page.setViewportSize({ width, height: 2000 })
    await registerFreshUser(page)
    const kinds = [
      ['`code`', '.cm-md-code'],
      ['**bold**', '.cm-md-strong'],
      ['*slant*', '.cm-md-em'],
      ['~~gone~~', '.cm-md-del'],
      ['[words](https://example.com)', '.cm-md-link'],
    ] as const
    const after = [' x', '.', ', x', ') x']
    const lines = kinds.flatMap(([text]) => after.map((mark) => text + mark))
    await openNote(page, ['start', ...lines].join('\n\n'))
    await lineOf(page, 'start').click()
    for (const [i, [text, what]] of kinds.entries()) {
      // Drawn a moment after the lines are, once the text is read.
      await expect(
        page.locator('[data-markdown-editor] .cm-line').filter({ has: page.locator(what) }),
      ).toHaveCount(after.length)
      // The pieces it is drawn in, as one: no gap between them, and as wide as in one piece.
      const drawn = await page.locator('[data-markdown-editor] .cm-content').evaluate(
        (content, [first, count, what]) =>
          [...content.querySelectorAll('.cm-line')]
            .filter((l) => l.textContent !== '')
            .slice(1 + first, 1 + first + count)
            .map((l) => {
              const pieces = [...l.querySelectorAll<HTMLElement>(what)].map((el) => ({
                box: el.getBoundingClientRect(),
                edges: getComputedStyle(el),
              }))
              return {
                width: pieces.at(-1)!.box.right - pieces[0]!.box.left,
                gaps: pieces.slice(1).map((p, n) => p.box.left - pieces[n]!.box.right),
                edges: pieces.reduce(
                  (n, { edges: e }) =>
                    n + parseFloat(e.borderLeftWidth) + parseFloat(e.borderRightWidth),
                  0,
                ),
              }
            }),
        [i * after.length, after.length, what] as const,
      )
      const [whole, ...followed] = drawn
      for (const [n, one] of followed.entries()) {
        const name = text + after[n + 1]!
        expect(Math.abs(one.width - whole!.width), name).toBeLessThan(1)
        expect(one.edges, name).toBeCloseTo(whole!.edges)
        for (const gap of one.gaps) expect(Math.abs(gap), name).toBeLessThan(0.5)
      }
    }
  })

test('a heading reads as one off its line, and shows its ## on it', async ({ page }) => {
  await registerFreshUser(page)
  await openNote(page, 'First words.\n\n## Plan\n\nLast words.')
  await lineOf(page, 'Last words').click()
  await expect(lineOf(page, 'Plan')).toHaveText('Plan')
  await expect(lineOf(page, 'Plan')).toHaveClass(/cm-md-h2/)
  await lineOf(page, 'Plan').click()
  await expect(lineOf(page, 'Plan')).toHaveText('## Plan')
})

test('left for its title, a note reads whole: no line shows its marks', async ({ page }) => {
  await registerFreshUser(page)
  await openNote(page, '## Plan\n\nLast words.')
  await lineOf(page, 'Plan').click()
  await expect(lineOf(page, 'Plan')).toHaveText('## Plan')
  await page.getByRole('textbox', { name: 'Title' }).click()
  await expect(lineOf(page, 'Plan')).toHaveText('Plan')
})

test('what is typed is kept: lists go on, Ctrl B bolds, Ctrl Shift K links', async ({ page }) => {
  await registerFreshUser(page)
  const id = await openNote(page, '- one')
  await lineOf(page, 'one').click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('two')
  // Enter on an empty item leaves the list, an empty line after it.
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('soon')
  await page.keyboard.press('Shift+Home')
  await page.keyboard.press('ControlOrMeta+b')
  await page.keyboard.press('End')
  await page.keyboard.type(' and ')
  await page.keyboard.press('ControlOrMeta+Shift+k')
  // The editor's press, not search's.
  await expect(page.getByRole('dialog', { name: 'Add a link' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Search' })).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Address' }).fill('example.com/docs')
  await page.getByRole('textbox', { name: 'Name (optional)' }).fill('docs')
  await page.keyboard.press('Enter')
  await expect
    .poll(() => stored(page, id))
    .toBe('- one\n- two\n\n**soon** and [docs](https://example.com/docs)')
})

const MENTION = '[@Mira Chen](ctws://person/0199f0d6-0000-7000-8000-000000000001)'

// Character by character: a browser may write another kind of space for the one that is typed.
for (const [what, body, keys, kept] of [
  ['an item', '', ['- one two'], '- one two'],
  ['the next, after Enter', '', ['- one', 'Enter', 'two'], '- one\n- two'],
  ['the next of a nested one', '- a\n  - one', ['Enter', 'two'], '- a\n  - one\n  - two'],
  ['a level in', '- one\n', ['  - two three'], '- one\n  - two three'],
  ['a task', '', ['- [ ] one', 'Enter', 'two'], '- [ ] one\n- [ ] two'],
  ['a numbered one', '', ['1. one', 'Enter', 'two'], '1. one\n2. two'],
  ['one in a quote', '', ['> - one', 'Enter', 'two'], '> - one\n> - two'],
  ['a quote', '', ['> one', 'Enter', 'two'], '> one\n> two'],
  ['a quote in one', '', ['- > one two'], '- > one two'],
  ['its words written again', '- one', [...Array(3).fill('Backspace'), 'two'], '- two'],
  // Backspace takes a mark whole, and leaves its room.
  ['its mark taken back', '- one', [...Array(4).fill('Backspace'), ' two'], ' two'],
  ['its mark written again', '- one', [...Array(4).fill('Backspace'), '- two'], '- two'],
  ['a space in and out', '- one', ['  ', 'Backspace', 'two'], '- one two'],
  ['a line under its words', '- one\n', ['  two three'], '- one\n  two three'],
  ['spaces after the mark', '', ['-   one'], '-   one'],
  ['indented from its start', '- one', ['Home', '  ', 'End', ' two'], '  - one two'],
  [
    'the words of a link, written on',
    '[docs](https://example.com/x) end',
    ['Home', ...Array(5).fill('ArrowRight'), ' to', ' read', ' now'],
    '[docs to read now](https://example.com/x) end',
  ],
  [
    'a comma after a link',
    'see [docs](https://example.com/x)',
    [',', ' now', ' on'],
    'see [docs](https://example.com/x), now on',
  ],
  [
    'a comma after an address',
    '',
    ['see https://example.com/x', ',', ' now', ' on'],
    'see https://example.com/x, now on',
  ],
  ['a heading', '', ['## one two', 'Enter', 'three four'], '## one two\nthree four'],
] as [string, string, string[], string][])
  test(`what is typed is kept as typed: ${what}`, async ({ page }) => {
    await registerFreshUser(page)
    const id = await openNote(page, body)
    await editor(page).focus()
    await page.keyboard.press('ControlOrMeta+End')
    for (const key of keys)
      if (/^(?:Enter|Backspace|Home|End|ArrowRight)$/.test(key)) await page.keyboard.press(key)
      else await page.keyboard.type(key)
    await expect.poll(() => stored(page, id)).toBe(kept)
  })

for (const [where, mark] of [
  ['a paragraph', ''],
  ['a list', '- '],
  ['a quote', '> '],
  ['a heading', '## '],
] as const)
  test(`words typed after an address, a mention or bold are kept as typed, in ${where}`, async ({
    page,
  }) => {
    test.slow()
    await page.setViewportSize({ width: 1000, height: 3000 })
    await registerFreshUser(page)
    const texts = [
      'https://example.com/x',
      '<https://example.com/x>',
      'www.example.com',
      'ann@example.com',
      '[docs](https://example.com/x)',
      MENTION,
      '**bold**',
      '*soft*',
      '~~gone~~',
      '`code`',
      '$x^2$',
    ]
    const id = await openNote(page, texts.map((_, i) => `${mark}w${i}`).join('\n\n'))
    for (const [i, text] of texts.entries()) {
      await lineOf(page, `w${i}`).first().click()
      await page.keyboard.press('End')
      // In parts, so that each is drawn before the next is typed.
      for (const part of [` ${text}`, ' now', ' on', ' it']) {
        await page.keyboard.type(part)
        await page.waitForTimeout(50)
      }
    }
    const kept = texts.map((text, i) => `${mark}w${i} ${text} now on it`).join('\n\n')
    await expect.poll(() => stored(page, id)).toBe(kept)
  })

// Safari is what this is for: Chrome keeps the spaces of its editor apart whatever the styles say.
test('nowhere that is typed in do spaces run together, drawn or in the source', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 3000 })
  await registerFreshUser(page)
  const texts = [
    'see https://example.com/x, <https://example.com/x>, www.example.com, ann@example.com',
    `**b** *i* ~~s~~ \`c\` $x$ [docs](https://example.com/x) ${MENTION}`,
  ]
  const lines = [
    ...['', '# ', '## ', '> ', '- ', '1. ', '- [ ] ', '   - ', '> - ', '- > '].flatMap((mark) =>
      texts.flatMap((text) => [mark + text, '']),
    ),
    '- a\n  - b\n    joined',
    '',
    '```js\nlet a = 1\n```',
    '',
    '| A | B |\n| - | - |\n| c d | e |',
    '',
    '$$\nx\n$$',
    '',
    'end',
  ].join('\n')
  await openNote(page, lines)
  /** Where text can be typed: not in what is drawn in place of it. */
  const wrong = () =>
    page.locator('.cm-content').evaluate((content) =>
      [content, ...content.querySelectorAll('*')]
        .filter((el) => !el.closest('[contenteditable=false]') && el.tagName !== 'BR')
        .map((el) => [el.className, getComputedStyle(el).whiteSpace].join(': '))
        .filter((s) => !/: (?:pre|pre-wrap|break-spaces)$/.test(s)),
    )
  const all = lines.split('\n').length
  await lineOf(page, 'end').click()
  expect(await wrong()).toEqual([])
  for (let n = 1; n < all; n++) {
    await page.keyboard.press('ArrowUp')
    expect(await wrong(), `${n} lines up`).toEqual([])
  }
  await page.keyboard.press('ControlOrMeta+Shift+V')
  await expect(page.locator('.cm-src')).toBeVisible()
  expect(await wrong()).toEqual([])
})

/** The ends of the lines whose link's arrow is not beside its last letter. */
const arrowsAlone = (page: Page) =>
  page.locator('a.cm-md-open').evaluateAll((all) =>
    all
      .filter((a) => {
        // Its last letter alone: the link's own box has the arrow's room in it.
        const words = [...a.closest('.cm-line')!.querySelectorAll('.cm-md-link')].at(-1)!
        const walk = document.createTreeWalker(words, NodeFilter.SHOW_TEXT)
        let text: Text | null = null
        while (walk.nextNode())
          if (!walk.currentNode.parentElement!.closest('a')) text = walk.currentNode as Text
        const range = document.createRange()
        range.setStart(text!, text!.data.length - 1)
        range.setEnd(text!, text!.data.length)
        const letter = [...range.getClientRects()].at(-1)!
        const arrow = a.getBoundingClientRect()
        return Math.abs(letter.bottom - arrow.bottom) > 8 || arrow.left < letter.right - 2
      })
      .map((a) => a.closest('.cm-line')!.textContent!.slice(-40)),
  )

for (const [where, width] of [
  ['a desk', 1280],
  ['a phone', 390],
] as const)
  test(`the arrow after a link is never alone on a row, on ${where}`, async ({ page }) => {
    // 48 keys, and all 144 links measured after each: more than a busy machine does in 30 s.
    test.slow()
    // Tall enough that all of it is drawn.
    await page.setViewportSize({ width, height: 12_000 })
    await registerFreshUser(page)
    const links = [
      '[ab](https://example.com/x)',
      '[计划](https://example.com/x)',
      '[a **plan**](https://example.com/x)',
      'www.ex.com',
      'a@b.co',
      '<https://ex.com>',
    ]
    const after = [' and on', ', then', '。然后', '']
    const long = width > 1000 ? 100 : 5
    const lines = Array.from({ length: 144 }, (_, i) => {
      const mark = ['', '- ', '> '][Math.floor(i / 48)]!
      const link = links[i % links.length]!
      return `${mark}${'x '.repeat(long + (i % 25))}${link}${after[Math.floor(i / 6) % 4]!}`
    })
    await openNote(page, ['start', ...lines, 'end'].join('\n\n'))
    await lineOf(page, 'start').click()
    await expect(page.locator('a.cm-md-open')).toHaveCount(lines.length)
    expect(await arrowsAlone(page)).toEqual([])
    // And with the cursor there, the address after the words.
    const off: string[] = []
    for (let i = 0; i < 48; i++) {
      await page.keyboard.press('ArrowDown')
      off.push(...(await arrowsAlone(page)))
    }
    expect(off).toEqual([])
  })

/** The ends of the lines where a mark after `what`, a link, is not on the row of its last letter. */
const marksAlone = (page: Page, what = '.cm-md-link') =>
  page.locator('.cm-line', { has: page.locator(what) }).evaluateAll(
    (all, what) =>
      all
        .filter((line) => {
          const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
          const rows: number[] = []
          let after = false
          while (walk.nextNode()) {
            const text = walk.currentNode as Text
            const inLink = text.parentElement!.closest(what) !== null
            if (!inLink && !after) continue
            const range = document.createRange()
            const row = (at: number) => {
              range.setStart(text, at)
              range.setEnd(text, at + 1)
              return [...range.getClientRects()].at(-1)!.bottom
            }
            if (inLink) {
              after = true
              rows.splice(0, rows.length, row(text.data.length - 1))
              continue
            }
            const marks = /^[。，,.)）]+/.exec(text.data)?.[0].length ?? 0
            for (let i = 0; i < marks; i++) rows.push(row(i))
            if (marks < text.data.length) break
          }
          return rows.some((r) => Math.abs(r - rows[0]!) > 8)
        })
        .map((line) => line.textContent!.slice(-24)),
    what,
  )

for (const [where, widths, short, long] of [
  ['a desk', [1280, 1100, 900, 700], 26, 64],
  ['a phone', [430, 390, 360, 320], 8, 30],
] as const)
  test(`a mark after a link stays on the link’s row, on ${where}`, async ({ page }) => {
    test.slow()
    await registerFreshUser(page)
    for (const link of [
      '[计划书](https://example.com/x)',
      '[plan](https://example.com/x)',
      '**[计划书](https://example.com/x)**',
      'www.ex.com',
      '<a@b.co>',
    ]) {
      // An address runs on to the next space.
      const space = link.startsWith('w') ? ' ' : ''
      const lines = ['。', ', ', ')', '）。'].flatMap((mark) =>
        Array.from(
          { length: long - short },
          (_, i) => '字'.repeat(short + i) + space + link + mark + space + '后面',
        ),
      )
      // Tall enough that all of it is drawn.
      await page.setViewportSize({ width: widths[0], height: 16_000 })
      await openNote(page, ['start', ...lines, 'end'].join('\n\n'))
      await lineOf(page, 'start').click()
      for (const width of widths) {
        await page.setViewportSize({ width, height: 16_000 })
        await expect(page.locator('a.cm-md-open')).toHaveCount(lines.length)
        expect(await marksAlone(page), `${link}, ${width} wide`).toEqual([])
        expect(await arrowsAlone(page), `${link}, ${width} wide`).toEqual([])
      }
    }
  })

for (const [where, widths, short, long] of [
  ['a desk', [1280, 900], 26, 64],
  ['a phone', [390, 320], 8, 30],
] as const)
  test(`a mark after bold, italic or code, or a long address, stays on its row, on ${where}`, async ({
    page,
  }) => {
    test.slow()
    await registerFreshUser(page)
    const cases: [string, string, (i: number) => string][] = [
      ['**计划书**', '.cm-md-strong', () => '**计划书**'],
      ['*计划书*', '.cm-md-em', () => '*计划书*'],
      ['`code`', '.cm-md-code', () => '`code`'],
      ['~~计划书~~', '.cm-md-del', () => '~~计划书~~'],
      ['***计划书***', '.cm-md-em', () => '***计划书***'],
      ['a long link', '.cm-md-link', (i) => `[${'长'.repeat(40 + i)}](https://example.com/x)`],
      ['a long address', '.cm-md-link', (i) => `<https://example.com/${'x'.repeat(60 + i)}>`],
    ]
    for (const [name, what, words] of cases) {
      const lines = ['。', ', ', '）。'].flatMap((mark) =>
        Array.from(
          { length: long - short },
          (_, i) => `${'字'.repeat(short + i)}${words(i)}${mark}后面`,
        ),
      )
      await page.setViewportSize({ width: widths[0], height: 16_000 })
      await openNote(page, ['start', ...lines, 'end'].join('\n\n'))
      await lineOf(page, 'start').click()
      for (const width of widths) {
        await page.setViewportSize({ width, height: 16_000 })
        await expect(page.locator('.cm-line', { has: page.locator(what) })).toHaveCount(
          lines.length,
        )
        expect(await marksAlone(page, what), `${name}, ${width} wide`).toEqual([])
      }
    }
  })

for (const [where, width] of [
  ['a desk', 1280],
  ['a phone', 390],
] as const)
  test(`a line or a row with nothing to see on it keeps its height, on ${where}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 3000 })
    await registerFreshUser(page)
    const link = '[ab](https://example.com/x)'
    // Its last line, and the rows that takes.
    const all: [string, number][] = [
      ['>', 1],
      ['> ', 1],
      ['>>', 1],
      ['<br>', 1],
      ['<br/>', 1],
      ['<br><br>', 2],
      ['#', 1],
      ['# ', 1],
      ['##', 1],
      ['###', 1],
      ['> # ', 1],
      ['Title\n===', 1],
      ['Title\n---', 1],
      ['**[](https://example.com/x)**.', 1],
      ['**a**.', 1],
      [`> ${link}`, 1],
      [`# ${link}`, 1],
      [`${link}<br>`, 1],
      [`${link}<br><br>`, 2],
      [`> **${link}**<br><br>`, 2],
      [`${link}<br><br>x`, 3],
      [`<br><br>${link}`, 3],
    ]
    const body = ['start', ...all.map(([words]) => words), 'end'].join('\n\n')
    await openNote(page, body)
    await lineOf(page, 'start').click()
    await expect(lineOf(page, 'start')).toHaveClass(/cm-md-active/)
    const lines = page.locator('[data-markdown-editor] .cm-line')
    await expect(lines).toHaveCount(body.split('\n').length)
    // Drawn as the note is read, which on a slow computer goes on after the first of it is shown.
    await expect(async () => {
      let at = 0
      for (const [words, rows] of all) {
        at += 1 + words.split('\n').length
        const height = (await lines.nth(at).boundingBox())!.height
        // A row is 24 high, and a heading's no more than 30.
        expect(height, words).toBeGreaterThanOrEqual(rows * 24)
        expect(height, words).toBeLessThanOrEqual(rows * 30)
      }
    }).toPass({ timeout: 5000 })
  })

test('the arrows stop at the empty line of a quote, both ways', async ({ page }) => {
  await registerFreshUser(page)
  await openNote(page, '> one\n>\n> two\n\nend')
  await lineOf(page, 'one').click()
  const active = page.locator('[data-markdown-editor] .cm-md-active')
  for (const [key, words] of [
    ['ArrowDown', '>'],
    ['ArrowDown', '> two'],
    ['ArrowUp', '>'],
    ['ArrowUp', '> one'],
  ] as const) {
    await page.keyboard.press(key)
    await expect(active, key).toHaveText(words)
  }
})

test('a link of one long word keeps its arrow with it, and on the page, at 320', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 40_000 })
  await registerFreshUser(page)
  const url = 'https://example.com/'
  const lines = Array.from({ length: 14 }, (_, i) => {
    const after = [' after', ', then', ''][i % 3]!
    return [
      ...['a', 'W', '中'].map((letter) => `[${letter.repeat(110 + i)}](${url}x)${after}`),
      `${url}${'a'.repeat(60 + i)}${after}`,
      `<${url}${'a'.repeat(60 + i)}>${after}`,
    ].flatMap((link) => [link, `- ${link}`])
  }).flat()
  await openNote(page, ['start', ...lines].join('\n\n'))
  await lineOf(page, 'start').click()
  await expect(page.locator('a.cm-md-open')).toHaveCount(lines.length)
  // The cursor's line too, its address after the words.
  const off: string[] = []
  for (let i = 0; i < 20; i++) {
    off.push(...(await arrowsAlone(page)))
    await page
      .locator('.cm-line')
      .nth(i * 2 + 2)
      .click({ position: { x: 100, y: 8 } })
  }
  expect(off).toEqual([])
  const content = (await page.locator('.cm-content').boundingBox())!
  const arrows = await page
    .locator('a.cm-md-open')
    .evaluateAll((all) => all.map((a) => a.getBoundingClientRect().right))
  expect(Math.max(...arrows)).toBeLessThanOrEqual(content.x + content.width)
  expect(await arrowsAlone(page)).toEqual([])
  const scroller = page.locator('[data-markdown-editor] .cm-scroller')
  expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
})

test('Home, End, the arrows and a press at the edge go by what is typed in an item', async ({
  page,
}) => {
  test.slow()
  // Tall enough that all of it is drawn.
  await page.setViewportSize({ width: 1000, height: 3000 })
  await registerFreshUser(page)
  const items = [
    '- one',
    '1. one',
    '10. one',
    '- [ ] one',
    '- [x] one',
    '- a\n  - one',
    '- a\n  - [ ] one',
    '- a\n  one',
    '> one',
    '> - one',
    '> - [ ] one',
    '- > one',
    '- a\n  > - one',
    '-   one',
    '  - one',
    '- ',
  ]
  await openNote(page, items.map((text) => `${text}\n\nand\n\n`).join(''))
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform))
  const place = page.locator('[data-editor-place]')
  let number = 0
  for (const text of items) {
    const rows = text.split('\n')
    number += rows.length
    const at = rows.at(-1)!
    const col = async (n: number, what: string) =>
      expect(place, `${JSON.stringify(text)}: ${what}`).toContainText(
        new RegExp(`Ln ${number}, Col ${n}(?!\\d)`),
      )
    // Its first letter, then the line's: the editor's Home, in a list as anywhere.
    const first = /^ */.exec(at)![0].length + 1
    const line = page.locator('.cm-line').nth(number - 1)
    // A press past its words: on a task's box one ticks it.
    await line.click({ position: { x: (await line.boundingBox())!.width - 6, y: 12 } })
    await col(at.length + 1, 'a press past the end')
    for (const key of ['Home', 'Shift+Home', ...(mac ? ['Meta+ArrowLeft'] : [])]) {
      await page.keyboard.press(key)
      await col(first, key)
      await page.keyboard.press(key)
      await col(1, `${key} again`)
      await page.keyboard.press('End')
      await col(at.length + 1, 'End')
    }
    for (let n = at.length; n >= 1; n--) {
      await page.keyboard.press('ArrowLeft')
      await col(n, 'left')
    }
    for (let n = 2; n <= at.length + 1; n++) {
      await page.keyboard.press('ArrowRight')
      await col(n, 'right')
    }
    await line.click({ position: { x: 1, y: 12 } })
    await col(1, 'a press left of it')
    number += 3
  }
})

test('Ctrl K is still search everywhere, the editor too', async ({ page }) => {
  await registerFreshUser(page)
  await openNote(page, 'Words.')
  await lineOf(page, 'Words').click()
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible()
})

test('a task box ticks where it is, and the note keeps it', async ({ page }) => {
  await registerFreshUser(page)
  const id = await openNote(page, '- [ ] Call\n\nEnd')
  await lineOf(page, 'End').click()
  await page.getByRole('checkbox', { name: 'Call', exact: true }).click()
  await expect.poll(() => stored(page, id)).toBe('- [x] Call\n\nEnd')
  await expect(page.getByRole('checkbox', { name: 'Call', exact: true })).toBeChecked()
})

test('@ finds someone, keeps the link and draws its chip off the line', async ({ page }) => {
  await registerFreshUser(page)
  const mira = await apiPost<{ id: string }>(page, '/people', {
    givenName: 'Mira',
    familyName: 'Chen',
  })
  const id = await openNote(page, 'Ask ')
  await lineOf(page, 'Ask').click()
  await page.keyboard.press('End')
  await page.keyboard.type('@Mi')
  const option = page.getByRole('option', { name: /Mira Chen/ })
  await expect(option).toBeVisible()
  // The list takes no Enter in its first moments open, so a quick one is not a pick by mistake
  // (CodeMirror's interactionDelay, 75ms).
  await page.waitForTimeout(100)
  await page.keyboard.press('Enter')
  // The space after it comes with it, as the text box gave one.
  await page.keyboard.type('today')
  await expect.poll(() => stored(page, id)).toBe(`Ask [@Mira Chen](ctws://person/${mira.id}) today`)
  // On its line, the words as typed; off it, the chip.
  await expect(lineOf(page, 'Ask')).toContainText('@Mira Chen')
  await page.keyboard.press('Enter')
  await expect(
    page.locator(`[data-markdown-editor] [data-mention="person:${mira.id}"]`),
  ).toBeVisible()
})

test('a formula and a table are drawn off their lines', async ({ page }) => {
  await registerFreshUser(page)
  await openNote(page, 'Euler: $e^{i\\pi}$\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nEnd')
  await lineOf(page, 'End').click()
  await expect(page.locator('[data-markdown-editor] .katex').first()).toBeVisible()
  await expect(page.locator('[data-markdown-editor] table.cm-md-table td').first()).toHaveText('1')
})

test('an IME’s commit is the words only: no line is added', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'composition is typed through Chromium’s own protocol')
  await registerFreshUser(page)
  const id = await openNote(page, '- one')
  await lineOf(page, 'one').click()
  await page.keyboard.press('End')
  const cdp = await page.context().newCDPSession(page)
  for (const t of ['s', 'sa', 'san'])
    await cdp.send('Input.imeSetComposition', {
      text: t,
      selectionStart: t.length,
      selectionEnd: t.length,
    })
  await cdp.send('Input.insertText', { text: '三' })
  await expect.poll(() => stored(page, id)).toBe('- one三')
})

test('a note emptied and left is kept empty', async ({ page }) => {
  await registerFreshUser(page)
  const id = await openNote(page, 'Gone soon')
  await lineOf(page, 'Gone soon').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await expect.poll(() => editorText(editor(page))).toBe('')
  // Left from inside the app, at once: the last words are saved on the way out.
  await navLink(page, 'Today').click()
  await expect.poll(() => stored(page, id)).toBe('')
})

test('the editor’s code is fetched where a note is written, not where one is read', async ({
  page,
}) => {
  const asked: string[] = []
  page.on('request', (r) => asked.push(r.url()))
  await registerFreshUser(page)
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira' })
  const { threadId } = await apiPost<{ threadId: string }>(page, '/communication', {
    direction: 'received',
    channel: 'email',
    body: '**Read** only.',
    parties: [{ type: 'person', id: mira.id, role: 'from' }],
  })
  await page.goto(`/communication/threads/${threadId}`)
  await expect(page.locator('[data-note-md] strong')).toHaveText('Read')
  expect(asked.filter((u) => u.includes('MarkdownEditor'))).toEqual([])
  await openNote(page, 'Written')
  expect(asked.some((u) => u.includes('MarkdownEditor'))).toBe(true)
})

test('the outline lists a note’s headings; a press jumps to one and marks it', async ({ page }) => {
  await registerFreshUser(page)
  const sections = ['One', 'Two', 'Three', 'Four', 'Five']
  await openNote(page, sections.map((s) => `## ${s}\n\n${'words\n\n'.repeat(12)}`).join(''))
  const outline = page.getByRole('navigation', { name: 'Outline' })
  await expect(outline.getByRole('button')).toHaveText(sections)
  await outline.getByRole('button', { name: 'Four' }).click()
  // The cursor is on its line, so the line shows its marks; the outline says where it is.
  await expect(lineOf(page, 'Four')).toHaveText('## Four')
  await expect(lineOf(page, 'Four')).toBeInViewport()
  await expect(outline.getByRole('button', { name: 'Four' })).toHaveAttribute(
    'aria-current',
    'location',
  )
})

test('Ctrl F in the editor finds in this note; elsewhere it is the browser’s', async ({ page }) => {
  await registerFreshUser(page)
  await openNote(page, 'A ledger question.\n\nThe ledger on paper.\n\nEnd')
  // Outside the editor the press is not ours.
  await page.getByRole('textbox', { name: 'Title' }).click()
  await page.keyboard.press('ControlOrMeta+f')
  const bar = page.getByRole('search', { name: 'Find in this note' })
  await expect(bar).toHaveCount(0)

  await lineOf(page, 'End').click()
  await page.keyboard.press('ControlOrMeta+f')
  await expect(bar.getByRole('textbox', { name: 'Find' })).toBeFocused()
  await page.keyboard.type('LEDGER')
  // From the cursor on, round the end: the cursor was at the last line.
  await expect(bar).toContainText('1 of 2')
  await expect(page.locator('[data-markdown-editor] .cm-md-found-here')).toHaveText('ledger')
  await page.keyboard.press('Enter')
  await expect(bar).toContainText('2 of 2')
  await page.keyboard.press('Shift+Enter')
  await expect(bar).toContainText('1 of 2')
  await page.keyboard.type('x')
  await expect(bar).toContainText('No matches')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Escape')
  await expect(bar).toHaveCount(0)
  await expect(page.locator('[data-markdown-editor] .cm-md-found')).toHaveCount(0)
  await expect(editor(page)).toBeFocused()
  // Back in the text, the place the bar was on selected, drawn in the select colour.
  await expect(page.locator('[data-markdown-editor] .cm-selectionBackground').first()).toBeVisible()
})

test('a note downloads as a .md file, its text as written', async ({ page }) => {
  await registerFreshUser(page)
  const text = '## Plan\n\n- [ ] Call\n\n$e^{i\\pi}$ 和中文'
  await openNote(page, text)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Download .md' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('Prep.md')
  const chunks: Buffer[] = []
  for await (const c of (await file.createReadStream())!) chunks.push(c as Buffer)
  expect(Buffer.concat(chunks).toString('utf8')).toBe(text)
})

test('a table is entered from above with ↓, and a press on a cell edits it, Tab the next', async ({
  page,
}) => {
  await registerFreshUser(page)
  const id = await openNote(page, 'Above\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nEnd')
  const table = page.locator('[data-markdown-editor] table.cm-md-table')
  await lineOf(page, 'Above').click()
  await expect(table).toBeVisible()
  // ↓ from the line above goes into it, past the blank line: its source shows.
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(table).toHaveCount(0)
  await expect(lineOf(page, '| A | B |')).toBeVisible()

  // Left, it is drawn again; a press on the cell "2" puts the cursor there, and Tab goes on.
  await lineOf(page, 'End').click()
  await expect(table).toBeVisible()
  await table.getByRole('cell', { name: '1' }).click()
  await expect(table).toHaveCount(0)
  await page.keyboard.type('0')
  await page.keyboard.press('Tab')
  await page.keyboard.type('9')
  await expect.poll(() => stored(page, id)).toContain('| 01 | 92 |')
  await expect(editor(page)).toBeFocused()
})

test('@ lists kinds in search’s order, people first, and Enter takes the first', async ({
  page,
}) => {
  await registerFreshUser(page)
  // A note that matches too: by their headings' letters, Notes would come before People.
  await apiPost(page, '/notes', { title: 'Mira onsite questions', body: 'x' })
  const mira = await apiPost<{ id: string }>(page, '/people', {
    givenName: 'Mira',
    familyName: 'Chen',
  })
  const id = await openNote(page, 'Ask ')
  await lineOf(page, 'Ask').click()
  await page.keyboard.press('End')
  await page.keyboard.type('@Mi')
  const options = page.getByRole('listbox').getByRole('option')
  await expect(options.first()).toContainText('Mira Chen')
  // In the app's type, as every menu, not CodeMirror's monospace.
  expect(await options.first().evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/Inter/)
  await expect(options.nth(1)).toContainText('Mira onsite questions')
  await page.waitForTimeout(100) // CodeMirror's interactionDelay, as above
  await page.keyboard.press('Enter')
  await expect.poll(() => stored(page, id)).toBe(`Ask [@Mira Chen](ctws://person/${mira.id}) `)
})

test('the editor arriving late takes no focus from a menu opened meanwhile', async ({ page }) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: 'Words.' })
  // Its code held back, as on a slow line.
  await page.route(/MarkdownEditor/, async (route) => {
    await new Promise((r) => setTimeout(r, 1500))
    await route.continue()
  })
  await page.goto(`/notes/${note.id}`)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Download .md' })).toBeVisible()
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Download .md' })).toBeVisible()
})

test('typed into the stand-in while the editor loads, nothing is lost as it takes over', async ({
  page,
}) => {
  await registerFreshUser(page)
  const id = (await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })).id
  await page.route(/MarkdownEditor/, async (route) => {
    await new Promise((r) => setTimeout(r, 1200))
    await route.continue()
  })
  await page.goto(`/notes/${id}`)
  const box = page.getByRole('textbox', { name: 'Note' })
  await box.click()
  // Across the moment the editor replaces the box: it takes the focus and the caret too.
  await box.pressSequentially('abcdefghijkl', { delay: 150 })
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
  await expect.poll(() => stored(page, id)).toBe('abcdefghijkl')
})

/** Opens a note with the editor's code held back, so its text box stands in till `arrive`. */
const openHeld = async (page: Page, body: string) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body })
  let release = () => {}
  const held = new Promise<void>((r) => (release = r))
  await page.route(/MarkdownEditor/, async (route) => {
    await held
    await route.continue()
  })
  await page.goto(`/notes/${id}`)
  const box = page.locator('textarea[aria-label="Note"]')
  await box.waitFor()
  return {
    id,
    /** Selects `words` in the box, or puts the caret after them. */
    select: (words: string, { caret = false } = {}) =>
      box.evaluate(
        (el: HTMLTextAreaElement, [words, caret]) => {
          const from = el.value.indexOf(words as string)
          const to = from + (words as string).length
          el.focus()
          el.setSelectionRange(caret ? to : from, to)
        },
        [words, caret] as const,
      ),
    arrive: async () => {
      release()
      await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
    },
  }
}

test('words selected in the stand-in are still selected as the editor takes over', async ({
  page,
}) => {
  const note = await openHeld(page, 'First words')
  await note.select('First words')
  await note.arrive()
  await page.keyboard.type('Second')
  await expect.poll(() => stored(page, note.id)).toBe('Second')
})

const MIRA = '[@Mira Chen](ctws://person/0199f0d6-0000-7000-8000-000000000001)'
for (const { what, words, caret, becomes } of [
  { what: 'words after it', words: 'deck', caret: false, becomes: `Ask ${MIRA} for the XY.` },
  { what: 'a caret after it', words: 'the', caret: true, becomes: `Ask ${MIRA} for theXY deck.` },
  { what: 'its own words', words: '@Mira Chen', caret: false, becomes: 'Ask XY for the deck.' },
  { what: 'it and more', words: 'Ask @Mira Chen for', caret: false, becomes: 'XY the deck.' },
]) {
  test(`the editor takes over where the stand-in was, past a mention: ${what}`, async ({
    page,
  }) => {
    const note = await openHeld(page, `Ask ${MIRA} for the deck.`)
    await note.select(words, { caret })
    await note.arrive()
    await page.keyboard.type('XY')
    await expect.poll(() => stored(page, note.id)).toBe(becomes)
  })
}

test('the editor takes over part of a mention the note ends with', async ({ page }) => {
  const note = await openHeld(page, `Ask ${MIRA}`)
  await note.select('Chen')
  await note.arrive()
  await page.keyboard.type('XY')
  await expect.poll(() => stored(page, note.id)).toBe(`Ask ${MIRA.replace('Chen', 'XY')}`)
})

for (const { where, words, becomes } of [
  { where: 'the end', words: 'One\nTwo\nThree', becomes: 'One\nTwo\nThreeXY' },
  { where: 'a line in the middle', words: 'Two', becomes: 'One\nTwoXY\nThree' },
]) {
  test(`the editor takes over a note of CRLF lines at ${where}`, async ({ page }) => {
    const note = await openHeld(page, 'One\r\nTwo\r\nThree')
    await note.select(words, { caret: true })
    await note.arrive()
    await page.keyboard.type('XY')
    await expect.poll(() => stored(page, note.id)).toBe(becomes)
  })
}

/** Longer than the pause a note is saved after. */
const SAVED_AFTER = 1200

test('a slow save does not land over the words written after it', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
  const save = await holdFirstSave(page)
  await page.goto(`/notes/${id}`)
  const editor = page.locator('[data-markdown-editor] .cm-content')
  await editor.click()
  await page.keyboard.type('One')
  await save.sent
  await page.keyboard.type(' two')
  await page.waitForTimeout(SAVED_AFTER)
  save.release()
  await save.landed
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await expect.poll(() => stored(page, id)).toBe('One two')
})

test('words taken back while their save is on the way are not kept', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: 'One' })
  const save = await holdFirstSave(page)
  await page.goto(`/notes/${id}`)
  const editor = page.locator('[data-markdown-editor] .cm-content')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('XY')
  await save.sent
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await expect(editor).toHaveText('One')
  await page.waitForTimeout(SAVED_AFTER)
  save.release()
  await save.landed
  await expect.poll(() => stored(page, id)).toBe('One')
})

test('leaving while a save is on the way keeps the words written after it', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
  const save = await holdFirstSave(page)
  await page.goto(`/notes/${id}`)
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('One')
  await save.sent
  await page.keyboard.type(' two')
  await navLink(page, 'Today').click()
  await expect(page).toHaveURL(/today$/)
  await page.waitForTimeout(SAVED_AFTER)
  save.release()
  await save.landed
  await expect.poll(() => stored(page, id)).toBe('One two')
})

test('a new note still being made is made once, with all its words', async ({ page }) => {
  await registerFreshUser(page)
  const save = await holdFirstSave(page)
  await page.goto('/notes/new')
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('One')
  await save.sent
  await page.keyboard.type(' two')
  await page.waitForTimeout(SAVED_AFTER)
  save.release()
  await save.landed
  const bodies = async () => {
    const all = (await (await page.request.get('/api/v1/notes')).json()) as {
      notes: { body: string }[]
    }
    return all.notes.map((n) => n.body)
  }
  await expect(page).not.toHaveURL(/new$/)
  await expect.poll(bodies).toEqual(['One two'])
})

/** The bodies of every note there is, read apart from the page, which may be gone. */
async function bodies(request: APIRequestContext): Promise<string[]> {
  const all = (await (await request.get('/api/v1/notes')).json()) as { notes: { body: string }[] }
  return all.notes.map((n) => n.body)
}

for (const [how, leave] of Object.entries(LEAVINGS)) {
  test(`a page ${how} at once keeps the last words of a note`, async ({ page }) => {
    await registerFreshUser(page)
    const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
    await page.goto(`/notes/${id}`)
    await page.locator('[data-markdown-editor] .cm-content').click()
    await page.keyboard.type('One')
    const { request } = page.context()
    await leave(page)
    await expect.poll(() => bodies(request)).toEqual(['One'])
  })

  test(`a page ${how} while a save is on the way keeps the words after it`, async ({
    browser,
    baseURL,
  }) => {
    const line = await slowLine(baseURL!)
    const context = await browser.newContext({ baseURL: line.url })
    try {
      const page = await context.newPage()
      await registerFreshUser(page)
      const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
      await page.goto(`/notes/${id}`)
      await page.locator('[data-markdown-editor] .cm-content').click()
      await page.keyboard.type('One')
      await expect.poll(() => line.saves).toEqual(['One'])
      await page.keyboard.type(' two')
      // Long enough for the second save to be waiting its turn, not only the pause.
      await page.waitForTimeout(SAVED_AFTER)
      await leave(page)
      await expect.poll(() => line.saves).toEqual(['One', 'One two'])
      await expect.poll(() => bodies(context.request)).toEqual(['One two'])
    } finally {
      await context.close()
      line.close()
    }
  })

  test(`a page ${how} at once makes a new note, and makes it once`, async ({ page }) => {
    await registerFreshUser(page)
    await page.goto('/notes/new')
    await page.locator('[data-markdown-editor] .cm-content').click()
    await page.keyboard.type('One')
    const { request } = page.context()
    await leave(page)
    await expect.poll(() => bodies(request)).toEqual(['One'])
    // A second one would have been sent by now.
    await new Promise((r) => setTimeout(r, SAVED_AFTER))
    expect(await bodies(request)).toEqual(['One'])
  })
}

test('a page hidden while a save is on the way has sent the words after it', async ({
  browser,
  baseURL,
}) => {
  const line = await slowLine(baseURL!)
  const context = await browser.newContext({ baseURL: line.url })
  try {
    const page = await context.newPage()
    await registerFreshUser(page)
    const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
    await page.goto(`/notes/${id}`)
    await page.locator('[data-markdown-editor] .cm-content').click()
    await page.keyboard.type('One')
    await expect.poll(() => line.saves).toEqual(['One'])
    await page.keyboard.type(' two')
    // A phone may end it now without another word to it.
    await hideTab(page)
    await expect.poll(() => bodies(context.request)).toEqual(['One two'])
    // The first arrives after all, and goes over nothing; come back to, the page writes on.
    await line.deliverHeld()
    expect(await bodies(context.request)).toEqual(['One two'])
    await page.keyboard.type(' three')
    await expect.poll(() => bodies(context.request)).toEqual(['One two three'])
    await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    expect(line.saves).toEqual(['One', 'One two', 'One two three'])
  } finally {
    await context.close()
    line.close()
  }
})

const LEAVING_WHILE_MADE = {
  ...LEAVINGS,
  'left for another site': (page: Page) => page.goto('about:blank'),
}
for (const [how, leave] of Object.entries(LEAVING_WHILE_MADE)) {
  test(`a page ${how} as its new note is sent, the account not answering, keeps it`, async ({
    browser,
    baseURL,
  }) => {
    const line = await slowLine(baseURL!)
    const context = await browser.newContext({ baseURL: line.url })
    try {
      const page = await context.newPage()
      await registerFreshUser(page)
      await page.goto('/notes/new')
      await page.locator('[data-markdown-editor] .cm-content').click()
      line.holdAccount()
      const sent = page.waitForRequest(
        (r) =>
          r.url().endsWith('/auth/me') || (r.method() === 'POST' && r.url().endsWith('/notes')),
      )
      await page.keyboard.type('One')
      await sent
      // Not waited for: a reloaded page may be drawn only once the account is read.
      void leave(page).catch(() => {})
      // Maybe twice: a page told of a failure as it goes sends once more, rather than lose it.
      await expect.poll(() => bodies(context.request)).toContain('One')
    } finally {
      await context.close()
      line.close()
    }
  })
}

test('a save still on its way as the page goes does not land over the last words', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
  const save = await holdFirstSave(page)
  await page.goto(`/notes/${id}`)
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('One')
  await save.sent
  await page.keyboard.type(' two')
  const calledBack = page.waitForEvent('requestfailed', (r) => r.method() === 'PATCH')
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
  await expect.poll(() => stored(page, id)).toBe('One two')
  // Let go before the browser has heard of it, the one held would still be sent.
  await calledBack
  // Nothing more comes from a page that has gone.
  await page.route(/\/api\/v1\/notes\/[^/]+$/, (route) => route.abort())
  save.release()
  // The one held back would have landed by now.
  await page.waitForTimeout(SAVED_AFTER)
  expect(await stored(page, id)).toBe('One two')
})

test('a save called back that arrives all the same does not take the last words off', async ({
  browser,
  baseURL,
}) => {
  const line = await slowLine(baseURL!)
  const context = await browser.newContext({ baseURL: line.url })
  try {
    const page = await context.newPage()
    await registerFreshUser(page)
    const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
    await page.goto(`/notes/${id}`)
    await page.locator('[data-markdown-editor] .cm-content').click()
    await page.keyboard.type('One')
    await expect.poll(() => line.saves).toEqual(['One'])
    await page.keyboard.type(' two')
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
    await expect.poll(() => stored(page, id)).toBe('One two')
    expect(await line.deliverHeld()).toBe(200)
    expect(await stored(page, id)).toBe('One two')
  } finally {
    await context.close()
    line.close()
  }
})

test('a day note keeps what was typed while its first save was on the way', async ({
  browser,
  baseURL,
}) => {
  const line = await slowLine(baseURL!)
  const context = await browser.newContext({ baseURL: line.url })
  try {
    const page = await context.newPage()
    await registerFreshUser(page)
    await page.goto('/today/wrap-up')
    await page.locator('[data-markdown-editor] .cm-content').click()
    await page.keyboard.type('One')
    await expect.poll(() => line.saves).toEqual(['One'])
    // Held outside the browser, where calling it back does not reach.
    const late = new Promise((done) => setTimeout(done, 1500)).then(() => line.deliverHeld())
    await page.keyboard.type(' two NEWEST')
    await page.close()
    expect(await late).toBe(200)
    // The browser holds the second back until the first is answered, gone page or not.
    await expect.poll(() => line.saves).toEqual(['One', 'One two NEWEST'])
    await expect.poll(() => bodies(context.request)).toEqual(['One two NEWEST'])
  } finally {
    await context.close()
    line.close()
  }
})

test('a tab put behind another saves a note at once, however long it is', async ({ page }) => {
  await registerFreshUser(page)
  // More than a request that outlives its page may carry.
  const long = 'word '.repeat(16_000)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: long })
  await page.goto(`/notes/${id}`)
  await page.locator('[data-markdown-editor] .cm-content').click()
  // The pause never ends: only the hiding can save it.
  await page.clock.install()
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
  await page.keyboard.type('One ')
  await hideTab(page)
  await expect.poll(async () => (await stored(page, id)).includes('One ')).toBe(true)
})

const foot = (page: Page) => page.locator('[data-toast]')

/** The next save of a note is refused by a server that is down, once `release` lets it be. */
async function failFirstSave(page: Page) {
  let release = () => {}
  const held = new Promise<void>((r) => (release = r))
  let onSent = () => {}
  const sent = new Promise<void>((r) => (onSent = r))
  let first = true
  await page.route(/\/api\/v1\/notes(\/[^/]+)?$/, async (route) => {
    if (!first || !['PATCH', 'POST'].includes(route.request().method())) return route.fallback()
    first = false
    onSent()
    await held
    await route.fulfill({ status: 503, json: { title: 'Down' } })
  })
  return { sent, release }
}

test('a save that fails after its note was left says so, and Try again saves it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
  const save = await failFirstSave(page)
  await page.goto(`/notes/${id}`)
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('One')
  await save.sent
  await navLink(page, 'Today').click()
  await expect(page).toHaveURL(/today$/)
  // The address changes first: a failure met by the editor is sent again as it goes, unsaid.
  await expect(page.locator('[data-markdown-editor]')).toHaveCount(0)
  save.release()
  await expect(foot(page)).toContainText('Couldn’t save')
  await foot(page).getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => stored(page, id)).toBe('One')
})

test('a note opened again while its save is on the way has its latest words', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Alpha', body: 'base' })
  await apiPost(page, '/notes', { title: 'Beta', body: 'other' })
  const save = await holdFirstSave(page)
  await page.goto(`/notes/${id}`)
  const content = page.locator('[data-markdown-editor] .cm-content')
  await content.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' one')
  await save.sent
  const list = page.getByRole('navigation', { name: 'Notes' })
  await list.getByRole('link', { name: 'Beta' }).click()
  await expect(content).toHaveText('other')
  await list.getByRole('link', { name: 'Alpha' }).click()
  await expect(content).toHaveText('base one')
  await expect(page.getByText('Saved', { exact: true })).toHaveCount(0)
  await content.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' x')
  await page.waitForTimeout(SAVED_AFTER)
  save.release()
  await save.landed
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  expect(await stored(page, id)).toBe('base one x')
})

test('New note after one was made is another note', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/notes/new')
  const content = page.locator('[data-markdown-editor] .cm-content')
  await content.click()
  await page.keyboard.type('One')
  await expect(page).not.toHaveURL(/new$/)
  // The same editor as its address changes: what is typed on goes on.
  await page.keyboard.type(' two')
  await expect(content).toHaveText('One two')
  await page.getByLabel('New note', { exact: true }).first().click()
  await expect(page).toHaveURL(/new\b/)
  await expect(content).toHaveText(/^(Start writing\..*)?$/)
  await content.click()
  await page.keyboard.type('Three')
  await expect.poll(async () => (await bodies(page.request)).sort()).toEqual(['One two', 'Three'])
})

test('a note made after its page was left does not call the person back', async ({ page }) => {
  await registerFreshUser(page)
  const save = await holdFirstSave(page)
  await page.goto('/notes/new')
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('One')
  await save.sent
  await navLink(page, 'Today').click()
  await expect(page).toHaveURL(/today$/)
  save.release()
  await save.landed
  await expect.poll(() => bodies(page.request)).toEqual(['One'])
  await page.waitForTimeout(SAVED_AFTER)
  await expect(page).toHaveURL(/today$/)
})

test('a note made after its address has gone elsewhere does not take it back', async ({ page }) => {
  await registerFreshUser(page)
  const save = await holdFirstSave(page)
  await page.goto('/notes/new')
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('One')
  await save.sent
  // The address has moved on while the page still shows the note: a slow move to another page.
  await page.evaluate(() => history.pushState(null, '', '/today'))
  save.release()
  await save.landed
  await expect.poll(() => bodies(page.request)).toEqual(['One'])
  await page.waitForTimeout(SAVED_AFTER)
  await expect(page).toHaveURL(/today$/)
})

test('New note before the first is made opens another, empty', async ({ page }) => {
  await registerFreshUser(page)
  const save = await holdFirstSave(page)
  await page.goto('/notes/new')
  const title = page.getByRole('textbox', { name: 'Title' })
  const content = page.locator('[data-markdown-editor] .cm-content')
  await title.fill('T1')
  await content.click()
  await page.keyboard.type('first')
  await save.sent
  await page.getByLabel('New note', { exact: true }).first().click()
  await expect(title).toHaveValue('')
  await expect(content).toHaveText(/^(Start writing\..*)?$/)
  await title.fill('T2')
  await content.click()
  await page.keyboard.type('second')
  save.release()
  const notes = async () => {
    const all = (await (await page.request.get('/api/v1/notes')).json()) as {
      notes: { title: string | null; body: string }[]
    }
    return all.notes.map((n) => `${n.title}|${n.body}`).sort()
  }
  await expect.poll(notes).toEqual(['T1|first', 'T2|second'])
  await expect(content).toHaveText('second')
})

const LOST = 'Account changed. Your unsaved note was lost.'

test('a new note is not made in an account that signed in from another tab', async ({
  page,
  context,
}) => {
  await registerFreshUser(page)
  await page.route(/\/api\/v1\/notes$/, (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 500, body: '' })
      : route.fallback(),
  )
  await page.goto('/notes/new')
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('X only')
  const retry = page.getByRole('main').getByRole('button', { name: 'Try again' })
  await expect(retry).toBeVisible()
  await page.unroute(/\/api\/v1\/notes$/)
  // Another tab signs out and in as someone else; this one has not read it yet. Not a page of
  // its own, or this one, put behind it, reads the account again.
  const other = context
  await other.request.post('/api/v1/auth/logout', { headers: WEB })
  const y = await other.request.post('/api/v1/auth/register', {
    headers: WEB,
    data: { email: freshEmail(), password: PASSWORD, timezone: 'UTC' },
  })
  expect(y.status()).toBe(201)
  await retry.click()
  // What X wrote is let go here, as it is when the account change is read.
  await expect(page.locator('[data-markdown-editor] .cm-content')).not.toContainText('X only')
  expect(await bodies(other.request)).toEqual([])
  // Not without a word: it stays until it is closed, and offers nothing that cannot be done.
  await expect(foot(page)).toHaveText(LOST)
  await expect(foot(page).getByRole('button', { name: 'Try again' })).toHaveCount(0)
  // What is written next is the other account's.
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('Y writes')
  await expect.poll(() => bodies(other.request)).toEqual(['Y writes'])
  await expect(foot(page)).toHaveText(LOST)
  await foot(page).getByRole('button', { name: 'Close' }).click()
  await expect(foot(page)).toHaveCount(0)
})

test('signing out with a note not saved asks first', async ({ page }) => {
  await registerFreshUser(page)
  await page.route(/\/api\/v1\/notes$/, (route) =>
    route.request().method() === 'POST' ? route.abort() : route.fallback(),
  )
  await page.goto('/notes/new')
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('Not kept')
  await expect(page.getByRole('main').getByRole('button', { name: 'Try again' })).toBeVisible()
  await pressSignOut(page)
  const ask = page.getByRole('alertdialog', { name: 'Sign out' })
  await expect(ask).toContainText('Something you wrote isn’t saved')
  await ask.getByRole('button', { name: 'Keep writing' }).click()
  await expect(ask).toHaveCount(0)
  await expect(page.locator('[data-markdown-editor] .cm-content')).toHaveText('Not kept')
  await expect(page.getByTestId('current-user')).toBeVisible()
  await pressSignOut(page)
  await page
    .getByRole('alertdialog', { name: 'Sign out' })
    .getByRole('button', { name: 'Sign out anyway' })
    .click()
  await expect(page.getByLabel('Email')).toBeVisible()
})

test('signing out as soon as a note is written asks when it cannot be saved', async ({ page }) => {
  await registerFreshUser(page)
  await page.route(/\/api\/v1\/notes$/, (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 503 }) : route.fallback(),
  )
  await page.goto('/notes/new')
  const content = page.locator('[data-markdown-editor] .cm-content')
  await content.click()
  await page.keyboard.type('Just now')
  await pressSignOut(page)
  const ask = page.getByRole('alertdialog', { name: 'Sign out' })
  await ask.getByRole('button', { name: 'Keep writing' }).click()
  await expect(content).toHaveText('Just now')
  await page.unroute(/\/api\/v1\/notes$/)
  await page.getByRole('main').getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => bodies(page.request)).toEqual(['Just now'])
})

test('a note that cannot be saved says so in the app’s words', async ({ page, context }) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
  await page.route(/\/api\/v1\/notes\/[^/]+$/, (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({ status: 500, body: '' })
      : route.fallback(),
  )
  await page.goto(`/notes/${id}`)
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('One')
  const said = page.getByRole('main').getByRole('alert')
  await expect(said).toHaveText('Couldn’t save the note.')
  await page.unroute(/\/api\/v1\/notes\/[^/]+$/)
  await context.setOffline(true)
  await page.keyboard.type(' two')
  await expect(said).toHaveText('Offline. Nothing can be saved until the connection is back.')
  await context.setOffline(false)
})

for (const [title, name] of [
  ['Prep', 'Prep'],
  [null, 'your note'],
] as const)
  test(`left unsaved, ${title ? 'a note' : 'one with no title'} is named at the foot, and says why on its page`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const { id } = await apiPost<{ id: string }>(page, '/notes', { title, body: 'One' })
    await page.route(/\/api\/v1\/notes\/[^/]+$/, (route) =>
      route.request().method() === 'PATCH'
        ? route.fulfill({ status: 422, body: '' })
        : route.fallback(),
    )
    await page.goto(`/notes/${id}`)
    await page.locator('[data-markdown-editor] .cm-content').click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type(' two')
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('The server refused that.')
    await page.getByRole('link', { name: 'Today', exact: true }).first().click()
    await expect(foot(page)).toContainText(`Couldn’t save ${name}`)
    await expect(foot(page)).not.toContainText('refused')
    await page.unroute(/\/api\/v1\/notes\/[^/]+$/)
    await foot(page).getByRole('button', { name: 'Try again' }).click()
    await expect(foot(page)).toHaveCount(0)
    await expect.poll(() => bodies(page.request)).toEqual(['One two'])
  })

test('words written offline are saved when the connection is back', async ({ page, context }) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
  await page.goto(`/notes/${id}`)
  const content = page.locator('[data-markdown-editor] .cm-content')
  await content.click()
  await context.setOffline(true)
  await page.keyboard.type('One')
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible()
  await expect(page.getByText('Saved', { exact: true })).toHaveCount(0)
  await expect(content).toHaveText('One')
  await context.setOffline(false)
  await expect.poll(() => stored(page, id)).toBe('One')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
})

test('a new note whose answer is lost goes again by itself from any page, and is one note', async ({
  page,
}) => {
  await registerFreshUser(page)
  let tries = 0
  let down = true
  // The server makes it, and the gateway before it gives up waiting.
  await page.route(/\/api\/v1\/notes$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    tries++
    if (!down) return route.fallback()
    await route.fetch()
    await route.fulfill({ status: 504, body: 'Gateway Timeout' })
  })
  await page.clock.install()
  await page.goto('/notes/new')
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('One')
  await expect(page.getByRole('main').getByRole('button', { name: 'Try again' })).toBeVisible()
  await navLink(page, 'Today').click()
  await expect(foot(page).getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect.poll(() => tries).toBe(2)
  // Each try is some seconds after the last has failed.
  const goesAgain = () => {
    const before = tries
    return expect(async () => {
      await page.clock.fastForward(16_000)
      expect(tries).toBeGreaterThan(before)
    }).toPass()
  }
  await goesAgain()
  down = false
  await goesAgain()
  await expect(foot(page)).toHaveCount(0)
  const sent = tries
  await page.clock.fastForward(60_000)
  expect(tries).toBe(sent)
  expect(await bodies(page.request)).toEqual(['One'])
})

/** The page asks who is signed in, as it does when its tab is come back to. */
const comeBack = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))

test('words written after the session ended are saved once the account is back', async ({
  page,
  context,
}) => {
  const email = await registerFreshUser(page)
  await page.goto('/notes/new')
  const content = page.locator('[data-markdown-editor] .cm-content')
  await content.click()
  await context.clearCookies()
  await page.keyboard.type('Private')
  await expect(page.getByRole('status')).toHaveText('Your session ended. Sign in to continue.')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(content).toBeVisible()
  await expect.poll(() => bodies(page.request)).toEqual(['Private'])
})

test('words one account left unsaved are not the next one’s', async ({ page, context }) => {
  await registerFreshUser(page)
  await page.goto('/notes/new')
  const content = page.locator('[data-markdown-editor] .cm-content')
  await content.click()
  await context.clearCookies()
  await page.keyboard.type('Private')
  await expect(page.getByRole('status')).toHaveText('Your session ended. Sign in to continue.')
  await page.getByRole('link', { name: 'Create an account' }).click()
  await fillSignUp(page, freshEmail())
  await expect(page).toHaveURL(/notes\/new$/)
  await expect(content).toHaveText(/^(Start writing\..*)?$/)
  await content.click()
  await page.keyboard.type('Mine')
  await expect.poll(() => bodies(page.request)).toEqual(['Mine'])
  await expect(content).toHaveText('Mine')
})

test('an account changed in another tab leaves a fresh editor here', async ({ page }) => {
  await registerFreshUser(page)
  const save = await failFirstSave(page)
  save.release()
  await page.goto('/notes/new')
  const content = page.locator('[data-markdown-editor] .cm-content')
  await content.click()
  await page.keyboard.type('Private')
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible()
  const res = await page.request.post('/api/v1/auth/register', {
    headers: WEB,
    data: { email: freshEmail(), password: PASSWORD, timezone: 'Europe/London' },
  })
  expect(res.status()).toBe(201)
  await comeBack(page)
  await expect(content).toHaveText(/^(Start writing\..*)?$/)
  await expect(foot(page)).toHaveText(LOST)
  await content.click()
  await page.keyboard.type('Mine')
  await expect.poll(() => bodies(page.request)).toEqual(['Mine'])
})

test('a rename while the note is being saved is what its editor shows', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Alpha', body: '' })
  const save = await holdFirstSave(page)
  await page.goto(`/notes/${id}`)
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('One')
  await save.sent
  const list = page.getByRole('navigation', { name: 'Notes' })
  await list.getByRole('link', { name: 'Alpha' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Beta')
  await page.keyboard.press('Enter')
  await expect(list.getByRole('link', { name: 'Beta' })).toBeVisible()
  save.release()
  await save.landed
  const title = page.getByRole('textbox', { name: 'Title' })
  await expect(title).toHaveValue('Beta')
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' two')
  await expect.poll(() => stored(page, id)).toBe('One two')
  await expect(title).toHaveValue('Beta')
  await expect(list.getByRole('link', { name: 'Beta' })).toBeVisible()
})

test('signing out at once saves the last words first', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
  await page.goto(`/notes/${id}`)
  await page.locator('[data-markdown-editor] .cm-content').click()
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().endsWith(`/notes/${id}`),
  )
  await page.keyboard.type('One')
  await pressSignOut(page)
  expect((await saved).status()).toBe(200)
  await expect(page).toHaveURL(/login$/)
})

test('a task’s notes grow with what is written, and a message to twelve lines, then scrolls', async ({
  page,
}) => {
  await registerFreshUser(page)
  const lines = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join('\n')
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, 'Long', { notes: lines })
  await page.goto(`/projects/${pid}`)
  await openRow(page, 'Long')
  await taskNotes(page)
  // As on a note's page: the pane scrolls, not a box inside it.
  const notes = page.locator('[data-markdown-editor]')
  expect((await notes.boundingBox())!.height).toBeGreaterThan(720)
  expect(await notes.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(false)

  // A message's body: twelve lines of 24, the box's padding and edge, then it scrolls.
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira Chen' })
  await page.goto(`/people/${mira.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Mira Chen' })).toBeVisible()
  await page.keyboard.press('n')
  await page.keyboard.press('x')
  const said = page.getByRole('dialog', { name: 'Log a message' }).locator('[data-markdown-editor]')
  await expect(said.locator('.cm-content')).toBeVisible()
  await said.locator('.cm-content').click()
  for (let i = 0; i < 20; i++) await page.keyboard.press('Enter')
  expect((await said.boundingBox())!.height).toBeLessThanOrEqual(12 * 24 + 12 + 2)
  expect(await said.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
})

/**
 * Written in, an empty editor still fills its box and scrolls neither way: the cursor line's ground
 * runs past the text, and with scroll bars always shown (a Mac with a mouse) a scroller it ran past
 * drew both bars and squeezed the line between them.
 */
async function fitsWritten(field: Locator, { full = true } = {}) {
  await expect(field.locator('.cm-editor.cm-focused')).toBeVisible()
  await expect(field.locator('.cm-md-active')).toBeVisible()
  // The editor's own boxes scroll neither way (when what is written fits); every box round it
  // that can scroll, not sideways.
  const scrolled = await field.locator('.cm-scroller').evaluate((from, full) => {
    const out: string[] = []
    let own = full
    for (let el: Element | null = from; el; el = el.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(el)
      const can = el === document.documentElement || /auto|scroll/.test(overflowX + overflowY)
      const sideways = el.scrollWidth > el.clientWidth
      if (can && (sideways || (own && el.scrollHeight > el.clientHeight)))
        out.push(el.className || el.tagName)
      if (el.hasAttribute('data-markdown-editor')) own = false
    }
    return out
  }, full)
  expect(scrolled).toEqual([])
  if (!full) return
  // The editor is the whole of its box inside the box's padding.
  const short = await field.evaluate((el) => {
    const cs = getComputedStyle(el)
    const inside = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
    return inside - el.querySelector('.cm-editor')!.getBoundingClientRect().height
  })
  expect(short).toBeLessThanOrEqual(1)
}

test('an empty editor fills its box, scrolls neither way, and writes from anywhere in it', async ({
  page,
}) => {
  await registerFreshUser(page)

  // A new note: written from a press at the foot of its 20rem, not only on its first line.
  await page.goto('/notes/new')
  const note = page.locator('[data-markdown-editor]')
  await expect(note.locator('.cm-content')).toBeVisible()
  const box = (await note.boundingBox())!
  expect(box.height).toBeGreaterThanOrEqual(320)
  await page.mouse.click(box.x + 40, box.y + box.height - 10)
  await fitsWritten(note)

  // A task's empty notes in its pane, then in Full screen.
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, 'Bare')
  await page.goto(`/projects/${pid}`)
  await openRow(page, 'Bare')
  const notes = page.locator('[data-markdown-editor]')
  await notes.locator('.cm-content').click()
  await fitsWritten(notes)
  await page.getByRole('button', { name: 'Full screen' }).click()
  const whole = page.getByRole('dialog', { name: 'Bare' }).locator('[data-markdown-editor]')
  await whole.locator('.cm-content').click()
  await fitsWritten(whole)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // A meeting's notes.
  const made = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Atlas weekly',
    startsLocal: '2026-09-11T10:30',
    timeZone: 'Europe/London',
    durationMinutes: 30,
  })
  await page.goto(`/meetings/${made.meetingId}?at=2026-09-11T10:30`)
  await meetingNotes(page)
  const minutes = page.locator('[data-markdown-editor]')
  await minutes.locator('.cm-content').click()
  await fitsWritten(minutes)

  // A message's body.
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira Chen' })
  await page.goto(`/people/${mira.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Mira Chen' })).toBeVisible()
  await page.keyboard.press('n')
  await page.keyboard.press('x')
  const said = page.getByRole('dialog', { name: 'Log a message' }).locator('[data-markdown-editor]')
  await said.locator('.cm-content').click()
  await fitsWritten(said)
})

test('the cursor stands before and after the first letter of an item, whatever it is written in', async ({
  page,
}) => {
  await registerFreshUser(page)
  // Each item, how long its first letter is, and how far in it starts.
  const items: [string, number, number][] = [
    ['- 中文字', 1, 24],
    ['1. 中文字', 1, 24],
    ['- [ ] 中文字', 1, 26],
    ['- かな', 1, 24],
    ['- 😀 b', 2, 24],
    ['- 👩‍💻 b', 5, 24],
    ['- e\u0301a', 2, 24],
    ['- abc', 1, 24],
  ]
  await openNote(page, items.map(([text]) => text).join('\n\nand\n\n'))
  // All in the one face: a browser may draw what is between the mark and the words in it too.
  await page.addStyleTag({
    content: "[data-markdown-editor] .cm-scroller { font-family: 'CTWS Noto Sans SC' !important }",
  })
  await page.evaluate(() => document.fonts.ready)
  const place = page.locator('[data-editor-place]')
  const x = () =>
    page.locator('[data-markdown-editor]').evaluate(async (el) => {
      // It is drawn the frame after what moves it, half a pixel or so left of where it is.
      const frame = () => new Promise((r) => requestAnimationFrame(r))
      await frame()
      await frame()
      const at = el.querySelector('.cm-cursor-primary')!
      const { marginLeft } = getComputedStyle(at)
      const edge = el.querySelector('.cm-content')!.getBoundingClientRect().left + 8
      return at.getBoundingClientRect().left - parseFloat(marginLeft) - edge
    })
  for (const [i, [text, letter, at]] of items.entries()) {
    const line = page.locator('.cm-line').nth(i * 4)
    const from = /^(?:- \[ \]|-|1\.) /.exec(text)![0].length
    const col = (n: number) => new RegExp(`Ln ${i * 4 + 1}, Col ${n}(?!\\d)`)
    // Against the words, not a number: Safari says a letter is at the whole pixel under where it is
    // (23 for 23.98), and the cursor with it. A box, as what is before the words is, is not cut.
    const starts = () =>
      line.locator('.cm-md-lead').evaluate((lead) => {
        const edge = lead.closest('.cm-content')!.getBoundingClientRect().left + 8
        return lead.getBoundingClientRect().right - edge
      })
    const before = async () => {
      const words = await starts()
      expect(Math.abs(words - at), text).toBeLessThan(1)
      const under = words - (await x())
      expect(under, text).toBeGreaterThan(-0.1)
      expect(under, text).toBeLessThan(1)
    }
    // A press on the letter's left is before it. From another line: the cursor's is wider.
    await page
      .locator('.cm-line')
      .nth(i * 4 + (i ? -2 : 2))
      .click()
    await line.click({ position: { x: (await starts()) + 1, y: 12 } })
    await expect(place, text).toContainText(col(from + 1))
    await before()
    await page.keyboard.press('ArrowRight')
    await expect(place, text).toContainText(col(from + 1 + letter))
    expect(await x(), text).toBeGreaterThan(at + 4)
    await page.keyboard.press('ArrowLeft')
    await expect(place, text).toContainText(col(from + 1))
    await before()
  }
})

test('the cursor shows on a dark ground, and a press anywhere on a line puts it on that line', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  // Tall enough that the whole note sits above the status bar.
  await page.setViewportSize({ width: 1280, height: 1100 })
  await registerFreshUser(page)
  await openNote(
    page,
    [
      'First words.',
      '',
      '## Plan',
      '',
      '```js',
      'const a = 1',
      'const b = 2',
      '```',
      '',
      'After the code.',
      '',
      '| ID | Name |',
      '| --- | --- |',
      '| 1 | mail |',
      '',
      'After the table.',
      '',
      '$$',
      'a^2 + b^2',
      '$$',
      '',
      'After the formula.',
      '',
      '- one',
      '- two',
    ].join('\n'),
  )

  // Drawn by the editor, in the ink: the browser's own is hidden.
  await lineOf(page, 'First words').click()
  const cursor = page.locator('[data-markdown-editor] .cm-cursor').first()
  await expect(cursor).toBeVisible()
  const { drawn, ink } = await cursor.evaluate((el) => ({
    drawn: getComputedStyle(el).borderLeftColor,
    ink: getComputedStyle(el.closest('.cm-editor')!).color,
  }))
  expect(drawn).toBe(ink)

  // The cursor's line in a fence stays inside the fence: where the line next to it is.
  await lineOf(page, 'const b').click()
  const fenced = (await lineOf(page, 'const b').boundingBox())!
  const beside = (await lineOf(page, 'const a').boundingBox())!
  expect([fenced.x, fenced.width]).toEqual([beside.x, beside.width])
  await expect(lineOf(page, 'const b')).toHaveClass(/cm-md-active/)

  // Near its top, its middle and its foot, every line below a code block, a table and a formula
  // as well as above them: what the editor measures is where the line is drawn.
  for (const words of [
    'First words',
    'const b',
    'After the code',
    'After the table',
    'After the formula',
    'two',
    'Plan',
    'After the code',
  ]) {
    for (const at of ['top', 'middle', 'foot'] as const) {
      const box = (await lineOf(page, words).boundingBox())!
      const y = { top: box.y + 3, middle: box.y + box.height / 2, foot: box.y + box.height - 3 }[at]
      await page.mouse.click(box.x + 40, y)
      await expect(
        page.locator('[data-markdown-editor] .cm-md-active'),
        `${words}, near its ${at}`,
      ).toContainText(words)
    }
  }
})

test('up and down move one line at a time past a code block, a table and a formula', async ({
  page,
}) => {
  await registerFreshUser(page)
  /** The line of the note, as kept, the letter was typed on. */
  const typedOn = async (id: string, letter: string) =>
    (await stored(page, id))
      .split('\n')
      .find((l) => l.includes(letter))
      ?.replace(letter, '')
  for (const block of [
    ['```js', 'code one', 'code two', '```'],
    ['| A | B |', '| - | - |', '| 1 | 2 |'],
    ['$$', 'x^2', '$$'],
  ]) {
    const id = await openNote(
      page,
      ['# H', 'para', '', ...block, '', '## Heading two', 'last line'].join('\n'),
    )
    await lineOf(page, 'last line').click()
    await page.keyboard.press('ArrowUp')
    await page.keyboard.type('X')
    await expect.poll(() => typedOn(id, 'X'), block[0]).toBe('## Heading two')
    await page.keyboard.press('Backspace')
    // Down from the line above the block: the blank line, then the block's first line.
    await lineOf(page, 'para').click()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.type('Y')
    await expect.poll(() => typedOn(id, 'Y'), block[0]).toBe(block[0])
  }
})

test('a long address or a long run of Chinese wraps: no editor scrolls sideways', async ({
  page,
}) => {
  await registerFreshUser(page)
  const address = 'https://example.com/' + 'a'.repeat(280)
  const words = '这是一段很长的中文'.repeat(34)
  /** Writes the two long lines and a short one in `field`, and checks it with the cursor off them and on each. */
  async function wraps(field: Locator) {
    await field.locator('.cm-content').click()
    await page.keyboard.insertText(`${address}\n${words}\nEnd`)
    await fitsWritten(field, { full: false })
    for (const on of [address.slice(0, 30), words.slice(0, 9)]) {
      await field.locator('.cm-line').filter({ hasText: on }).click()
      await fitsWritten(field, { full: false })
    }
  }

  await page.goto('/notes/new')
  await wraps(page.locator('[data-markdown-editor]'))

  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, 'Bare')
  await page.goto(`/projects/${pid}`)
  await openRow(page, 'Bare')
  await wraps(page.locator('[data-markdown-editor]'))

  const made = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Atlas weekly',
    startsLocal: '2026-09-11T10:30',
    timeZone: 'Europe/London',
    durationMinutes: 30,
  })
  await page.goto(`/meetings/${made.meetingId}?at=2026-09-11T10:30`)
  await meetingNotes(page)
  await wraps(page.locator('[data-markdown-editor]'))

  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira Chen' })
  await page.goto(`/people/${mira.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Mira Chen' })).toBeVisible()
  await page.keyboard.press('n')
  await page.keyboard.press('x')
  await wraps(page.getByRole('dialog', { name: 'Log a message' }).locator('[data-markdown-editor]'))
})

test('up and down walk every line of a note, one at a time, in and out of every block', async ({
  page,
}) => {
  // Tall enough that the whole note sits above the status bar.
  await page.setViewportSize({ width: 1280, height: 1300 })
  await registerFreshUser(page)
  const lines = [
    '# Gitea',
    'para',
    '',
    '```bash',
    'code one',
    'code two',
    'code three',
    'code four',
    '```',
    '',
    '## Table',
    '',
    '| A | B |',
    '| - | - |',
    '| 1 | 2 |',
    '',
    '$$',
    'x^2',
    '$$',
    '',
    '### Small',
    'last line',
  ]
  await openNote(page, lines.join('\n'))
  const active = page.locator('[data-markdown-editor] .cm-md-active')
  await lineOf(page, 'last line').click()
  await page.keyboard.press('End')
  for (let n = lines.length - 1; n >= 0; n--) {
    await expect(active, `up, at line ${n + 1}`).toHaveText(lines[n]!)
    if (n > 0) await page.keyboard.press('ArrowUp')
  }
  for (let n = 0; n < lines.length; n++) {
    await expect(active, `down, at line ${n + 1}`).toHaveText(lines[n]!)
    if (n < lines.length - 1) await page.keyboard.press('ArrowDown')
  }
})

test('an account changed in another tab says nothing when all was saved', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/notes/new')
  const content = page.locator('[data-markdown-editor] .cm-content')
  await content.click()
  await page.keyboard.type('Private')
  await expect.poll(() => bodies(page.request)).toEqual(['Private'])
  await expect(page.getByRole('main').getByText('Saved', { exact: true })).toBeVisible()
  const res = await page.request.post('/api/v1/auth/register', {
    headers: WEB,
    data: { email: freshEmail(), password: PASSWORD, timezone: 'Europe/London' },
  })
  expect(res.status()).toBe(201)
  await comeBack(page)
  await expect(page.locator('[data-markdown-editor]').getByText('Private')).toHaveCount(0)
  await expect(foot(page)).toHaveCount(0)
})

test('a note deleted elsewhere says so, with no Try again that could not work', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: '' })
  await page.goto(`/notes/${id}`)
  const content = page.locator('[data-markdown-editor] .cm-content')
  await content.click()
  expect((await page.request.delete(`/api/v1/notes/${id}`, { headers: WEB })).ok()).toBe(true)
  await page.keyboard.type('Too late')
  const main = page.getByRole('main')
  await expect(main.getByRole('alert')).toContainText(
    'This note was deleted. Your words aren’t saved.',
  )
  await expect(content).toHaveText('Too late')
  await expect(main.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  // Left, the foot of the window says what became of the words.
  await navLink(page, 'Today').click()
  await expect(foot(page)).toContainText('This note was deleted. Your words aren’t saved.')
  await expect(foot(page).getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await foot(page).getByRole('button', { name: 'Close' }).click()
  await expect(foot(page)).toHaveCount(0)
})

test('<br> is a line break but on the cursor’s line, in a table’s cell too', async ({ page }) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/notes', {
    title: 'Breaks',
    body: 'first\n\none<br>two\n\n| a |\n| --- |\n| left<br>right |\n\nlast',
  })
  await page.goto(`/notes/${id}`)
  const content = page.locator('[data-markdown-editor] .cm-content')
  await expect(content).toContainText('one')
  await expect(content).not.toContainText('<br>')
  const line = content.locator('.cm-line').nth(2)
  const last = content.locator('.cm-line').last()
  const height = async (l: typeof line) => (await l.boundingBox())!.height
  expect(await height(line)).toBeCloseTo(2 * (await height(last)), 0)
  await expect(content.locator('td')).toHaveText('left\nright', { useInnerText: true })
  // The cursor on the line shows what is written there.
  await line.click()
  await expect(line).toHaveText('one<br>two')
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  await expect.poll(async () => (await bodies(page.request))[0]!.split('\n')[2]).toBe('one<br>two!')
})
