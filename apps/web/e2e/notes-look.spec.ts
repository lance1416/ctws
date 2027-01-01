import { expect, type Locator, type Page } from '@playwright/test'
import { apiPost, editorText, gate, registerFreshUser, WEB, WRAPS, test } from './helpers'

/**
 * What tells a note's headings and links from its text: four steps of heading, the same wherever a
 * note is written or read, and a link's words with an arrow after them that opens it.
 */

const PHONE = { width: 393, height: 852 }

const mode = (page: Page) => page.locator('footer[aria-label="Status"] [data-vim-mode]')
const place = (page: Page) => page.locator('[data-editor-place]')
const note = (page: Page) => page.getByRole('textbox', { name: 'Note' })
const line = (page: Page, words: string) => page.locator('.cm-line').filter({ hasText: words })
const arrows = (within: Page | Locator) =>
  within.getByRole('link', { name: /^(Open .* in a new tab|Email .*)$/ })

async function open(page: Page, body: string, { vim = false } = {}) {
  await registerFreshUser(page)
  if (vim) await page.request.patch('/api/v1/auth/me', { headers: WEB, data: { vimKeys: true } })
  const made = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body })
  await page.goto(`/notes/${made.id}`)
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}

/** Its size, line height and weight, as `22/30 700`. */
const type = (at: Locator) =>
  at.evaluate((el) => {
    const { fontSize, lineHeight, fontWeight } = getComputedStyle(el)
    return `${parseFloat(fontSize)}/${parseFloat(lineHeight)} ${fontWeight}`
  })

const LEVELS = ['one', 'two', 'three', 'four', 'five', 'six']
const HEADINGS = LEVELS.map((n, i) => `${'#'.repeat(i + 1)} Level ${n}`).join('\n\n')

for (const [where, viewport, drawn, source] of [
  [
    'a desk',
    { width: 1280, height: 800 },
    ['22/30 700', '19/28 700', '17/24 600', '15/24 600', '15/24 600', '15/24 600'],
    ['20/30 700', '17/28 700', '15/24 600', '14/24 600', '14/24 600', '14/24 600'],
  ],
  [
    'a phone',
    PHONE,
    ['22/30 700', '20/28 700', '18/26 600', '16/24 600', '16/24 600', '16/24 600'],
    ['20/30 700', '17/28 700', '16/26 600', '16/24 600', '16/24 600', '16/24 600'],
  ],
] as const) {
  test.describe(`on ${where}`, () => {
    test.use({ viewport })

    test('each level of heading is its own step, drawn and in the source', async ({ page }) => {
      await open(page, `${HEADINGS}\n\nend`)
      const steps = () => Promise.all(LEVELS.map((n) => type(line(page, `Level ${n}`))))
      // Drawn as the note is read, which on a slow computer goes on after the first of it is shown.
      await expect.poll(steps).toEqual(drawn)
      if (viewport.width > 1000) await page.keyboard.press('ControlOrMeta+Shift+V')
      else {
        await page.getByRole('button', { name: 'More' }).click()
        await page.getByRole('dialog').getByRole('button', { name: 'Show source' }).click()
      }
      await expect(page.locator('.cm-src')).toBeVisible()
      await expect.poll(steps).toEqual(source)
      await expect(arrows(page)).toHaveCount(0)
    })

    test('no line grows or moves as the cursor shows its marks', async ({ page }) => {
      const link = '[the plan](https://example.com/p)'
      const lines = [
        ...LEVELS.map((n, i) => `${'#'.repeat(i + 1)} Level ${n}`),
        `# ${link} **b** \`c\``,
        `## 标题 ${link}`,
        `### *it* ~~d~~ ${link}`,
        `#### ${link}, x`,
        `> # Quoted ${link}`,
        `- item ${link}`,
        '- [ ] task **b**',
        `text ${link} 中文 \`code\``,
        'end',
      ]
      await open(page, lines.join('\n\n'))
      await line(page, 'end').click()
      await expect(line(page, 'end')).toHaveClass(/cm-md-active/)
      const tops = () =>
        note(page).evaluate((el) => {
          const from = el.getBoundingClientRect().top
          return [...el.querySelectorAll('.cm-line')].map((l) =>
            Number((l.getBoundingClientRect().top - from).toFixed(2)),
          )
        })
      const before = await tops()
      expect(before).toHaveLength(lines.length * 2 - 1)
      const seen: string[] = []
      for (let i = 0; i < lines.length; i++) {
        const at = page.locator('.cm-line').nth(i * 2)
        // Past its words: a press on a task's box ticks it.
        const wide = (await at.boundingBox())!.width
        await at.click({ position: { x: wide - 6, y: 12 } })
        await expect(at).toHaveClass(/cm-md-active/)
        const after = await tops()
        if (JSON.stringify(after) !== JSON.stringify(before)) seen.push(lines[i]!)
      }
      expect(seen).toEqual([])
    })

    test('a long address wraps on the cursor’s line, whatever comes after the link', async ({
      page,
    }) => {
      const long = `https://example.com/${'abcdefghij'.repeat(30)}`
      const lines = [', then', '，然后', '然后', ''].map((after) => `See [plan](${long})${after}`)
      await open(page, [...lines, long, 'end'].join('\n\n'))
      for (let i = 0; i <= lines.length; i++) {
        const at = page.locator('.cm-line').nth(i * 2)
        await at.click({ position: { x: 4, y: 12 } })
        await page.keyboard.press('Home')
        await expect(at).toHaveClass(/cm-md-active/)
        // Into the address, which shows it all.
        for (let k = 0; k < 14; k++) await page.keyboard.press('ArrowRight')
        await expect(at).toContainText(long)
        // The line would widen with an address that does not wrap: against the window's edge.
        const { right, tall } = await at.evaluate((el) => ({
          right: el.getBoundingClientRect().right,
          tall: el.getBoundingClientRect().height,
        }))
        expect(right, lines[i] ?? 'bare').toBeLessThanOrEqual(viewport.width)
        expect(tall).toBeGreaterThan(40)
      }
    })

    test('the arrow stays with the link’s last letter, wherever the line breaks', async ({
      page,
    }) => {
      // Tall enough that the editor draws every line.
      await page.setViewportSize({ width: viewport.width, height: 9000 })
      const lines = Array.from(
        { length: 60 },
        (_, i) =>
          `${'x '.repeat(i + (viewport.width > 1000 ? 100 : 5))}[${i % 2 ? '计划' : 'plan'}](https://example.com/${i}), y`,
      )
      await open(page, ['start', ...lines].join('\n'))
      await line(page, 'start').click()
      const apart = await note(page).evaluate((el) => {
        const all = [...el.querySelectorAll('a.cm-md-open')]
        const out = all.filter((a) => {
          const words = a.closest('.cm-line')!.querySelectorAll('.cm-md-link')
          // The arrow's room is the last letter's: they end together.
          const letter = [...[...words].at(-1)!.getClientRects()].at(-1)!
          const arrow = a.getBoundingClientRect()
          return Math.abs(letter.bottom - arrow.bottom) > 8 || arrow.right < letter.right - 2
        })
        return { out: out.map((a) => a.getAttribute('href')), seen: all.length }
      })
      expect(apart.out).toEqual([])
      expect(apart.seen).toBe(lines.length)
    })
  })
}

test('an arrow is for an address that opens, in a heading, a quote, a list and a table', async ({
  page,
}) => {
  const url = 'https://example.com/docs'
  const body = [
    'start',
    `# Head [h](${url})`,
    `> quote [q](${url})`,
    '',
    `- list [l](${url})`,
    '',
    '| A | B |',
    '| - | - |',
    `| [t](${url}) | [no](javascript:alert(1)) |`,
    '',
    'bare https://example.com/docs and <mailto:mira@example.com> and [root](https://example.com/)',
    '',
    `not ![p](${url}.png) nor [bad](file:///etc/passwd) nor \`${url}\` nor <ftp://example.com/x>`,
    '',
    `[ref]: ${url}`,
  ].join('\n')
  await open(page, body)
  await line(page, 'start').click()
  const docs = 'Open example.com/docs in a new tab'
  await expect(arrows(page)).toHaveCount(7)
  const names = await arrows(page).evaluateAll((all) =>
    all.map((a) => [
      a.getAttribute('aria-label'),
      a.getAttribute('title'),
      a.getAttribute('target'),
    ]),
  )
  expect(names).toEqual(
    [docs, docs, docs, docs, docs, 'Email mira@example.com', 'Open example.com in a new tab'].map(
      // A letter opens the machine's own mail: only read here, never pressed.
      (n) => [n, n, n.startsWith('Email') ? null : '_blank'],
    ),
  )
  expect(await editorText(note(page))).not.toContain('\u2060')
})

test('the arrow opens its own link, one of three on a line, and lights as the pointer comes', async ({
  page,
}) => {
  await page
    .context()
    .route('https://example.com/**', (r) =>
      r.fulfill({ contentType: 'text/html', body: '<title>There</title>' }),
    )
  await open(
    page,
    'start\n\n# On [a](https://example.com/a), [b](https://example.com/b) and [c](https://example.com/c).',
  )
  await line(page, 'start').click()
  for (const active of [false, true]) {
    if (active) await line(page, 'On').click({ position: { x: 4, y: 12 } })
    for (const [i, name] of ['a', 'b', 'c'].entries()) {
      const [tab] = await Promise.all([
        page.context().waitForEvent('page'),
        arrows(page).nth(i).click(),
      ])
      await tab.waitForURL(`https://example.com/${name}`)
      expect(await tab.evaluate(() => [window.opener as unknown, document.referrer])).toEqual([
        null,
        '',
      ])
      await tab.close()
    }
    await expect(place(page)).toContainText(active ? 'Ln 3' : 'Ln 1')
  }
  const arrow = arrows(page).first()
  await page.mouse.move(0, 0)
  const look = () =>
    arrow.evaluate((el) => {
      const icon = getComputedStyle(el.querySelector('svg')!)
      return { colour: getComputedStyle(el).color, ground: icon.backgroundColor }
    })
  const link = await page
    .locator('.cm-md-link')
    .first()
    .evaluate((el) => getComputedStyle(el).color)
  const rest = await look()
  expect(rest.colour).not.toBe(link)
  expect(rest.ground).toBe('rgba(0, 0, 0, 0)')
  await arrow.hover()
  await expect.poll(async () => (await look()).colour).toBe(link)
  expect((await look()).ground).not.toBe('rgba(0, 0, 0, 0)')
  const box = (await arrow.locator('svg').boundingBox())!
  expect([box.width, box.height]).toEqual([18, 20])
})

test('Ctrl click on an arrow, in the text or a table, opens its link once', async ({ page }) => {
  // Counted by what the tabs ask for, not by Playwright's `page` events: Chromium sometimes does
  // not tell it that the second of two tabs has loaded, and it then never reports that tab.
  const asked: string[] = []
  await page.context().route('https://example.com/**', (r) => {
    asked.push(new URL(r.request().url()).pathname)
    return r.fulfill({ contentType: 'text/html', body: '<title>There</title>' })
  })
  await open(
    page,
    '[a](https://example.com/a) and\n\n| T |\n| - |\n| [b](https://example.com/b) |\n\n[c](https://example.com/c)',
  )
  for (const n of [0, 1])
    await arrows(page)
      .nth(n)
      .click({ modifiers: ['ControlOrMeta'] })
  await expect.poll(() => [...asked].sort()).toEqual(['/a', '/b'])
  // One that comes after them: a second of either would be here by then.
  await arrows(page).nth(2).click()
  await expect.poll(() => asked).toContain('/c')
  expect([...asked].sort()).toEqual(['/a', '/b', '/c'])
})

test('Tab does not stop on an arrow: it leaves the editor as before', async ({ page }) => {
  await open(page, 'see [a](https://example.com/a) now')
  await line(page, 'see').click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Tab')
  await expect(note(page)).not.toBeFocused()
  await expect(arrows(page)).not.toBeFocused()
  // Focused some other way, it shows it.
  await arrows(page).focus()
  await expect(arrows(page).locator('svg')).toHaveCSS('outline-width', '2px')
})

test.describe('with a finger', () => {
  test.use({ viewport: PHONE, hasTouch: true })

  test('the arrow is 24 by 32, clear of the words on both sides', async ({ page }) => {
    await open(page, 'see [plan](https://example.com/a) now')
    const [target, words, line] = await Promise.all([
      arrows(page).locator('svg').boundingBox(),
      // The words alone: the link's own box has the arrow's room in it.
      page.locator('.cm-md-link-end').evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el.firstChild!)
        return range.getBoundingClientRect().right
      }),
      page.locator('.cm-line').evaluate((el) => {
        const range = document.createRange()
        const last = [...el.childNodes].at(-1)!
        range.selectNodeContents(last)
        return range.getBoundingClientRect().left
      }),
    ])
    expect([target!.width, target!.height]).toEqual([24, 32])
    expect(target!.x).toBeGreaterThanOrEqual(words - 0.5)
    expect(target!.x + target!.width).toBeLessThanOrEqual(line + 0.5)
  })
})

const DEEP = '## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n## Again\n\nend'

/** How far in each of the outline's words start, from the first's. */
const indents = (buttons: Locator) =>
  buttons.evaluateAll((all) => {
    const lefts = all.map((b) => {
      const range = document.createRange()
      range.selectNodeContents(b)
      return range.getBoundingClientRect().left
    })
    return lefts.map((x) => x - lefts[0]!)
  })

test('the outline goes 12px in for each level, from the note’s highest', async ({ page }) => {
  await open(page, DEEP)
  const outline = page.getByRole('navigation', { name: 'Outline' }).getByRole('button')
  await expect(outline).toHaveText(['Two', 'Three', 'Four', 'Five', 'Again'])
  expect(await indents(outline)).toEqual([0, 12, 24, 24, 0])
  await line(page, 'end').click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\n\n# One')
  await expect(outline).toHaveCount(6)
  expect((await indents(outline)).map((x, _, all) => x - all[5]!)).toEqual([12, 24, 36, 36, 12, 0])
})

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true })

  test('the outline’s sheet goes 16px in for each level', async ({ page }) => {
    await open(page, DEEP)
    await page.getByRole('button', { name: 'Outline' }).click()
    const outline = page.getByRole('dialog', { name: 'Outline' }).getByRole('list', {
      name: 'Outline',
    })
    await expect(outline.getByRole('button')).toHaveText(['Two', 'Three', 'Four', 'Five', 'Again'])
    expect(await indents(outline.getByRole('button'))).toEqual([0, 16, 32, 32, 0])
  })
})

test('read, a note has the same headings and links; its arrow is only a sign', async ({ page }) => {
  const words = `${HEADINGS}\n\n# **Bold**\n\nSee [the plan](https://example.com/p), https://example.com/q, [bad](javascript:alert(1)) and [notes](/notes).`
  await registerFreshUser(page)
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira Chen' })
  // A message on its page is read at the size a note is written; the panel's words are smaller.
  const { threadId } = await apiPost<{ threadId: string }>(page, '/communication', {
    direction: 'received',
    channel: 'email',
    body: words,
    parties: [{ type: 'person', id: mira.id, role: 'from' }],
  })
  await page.goto(`/communication/threads/${threadId}`)
  const read = page.locator('[data-note-md]')
  await expect(read.getByRole('heading')).toHaveCount(7)
  const seen = await read.locator('h1, h2, h3, h4, h5, h6').evaluateAll((all) =>
    all.slice(0, 6).map((el) => {
      const { fontSize, lineHeight, fontWeight, marginTop, marginBottom } = getComputedStyle(el)
      return [fontSize, lineHeight, fontWeight, marginTop, marginBottom].map(parseFloat).join(' ')
    }),
  )
  expect(seen).toEqual([
    // The first starts at the top.
    '22 30 700 0 12',
    '19 28 700 24 8',
    '17 24 600 20 6',
    '15 24 600 16 6',
    '15 24 600 16 6',
    '15 24 600 16 6',
  ])
  await expect(read.locator('h1 strong')).toHaveCSS('font-weight', '700')
  await expect(read.getByRole('link')).toHaveText(['the plan', 'https://example.com/q', 'notes'])
  await expect(read.locator('.note-open')).toHaveCount(2)
  await expect(read.getByRole('link', { name: 'the plan', exact: true })).toHaveAttribute(
    'href',
    'https://example.com/p',
  )
  await expect(read.getByText('bad')).toBeVisible()
})

test('the cursor steps through a heading with a link a letter at a time, past the arrow', async ({
  page,
}) => {
  const text = '# 标题 *it* [计划 b](https://example.com/p), c'
  await open(page, `start\n\n${text}\n\nend`)
  await line(page, '标题').click()
  await page.keyboard.press('Home')
  await expect(place(page)).toContainText('Ln 3, Col 1')
  for (let col = 2; col <= text.length + 1; col++) {
    await page.keyboard.press('ArrowRight')
    await expect(place(page)).toContainText(new RegExp(`Ln 3, Col ${col}(?!\\d)`))
  }
  for (let col = text.length; col >= 1; col--) {
    await page.keyboard.press('ArrowLeft')
    await expect(place(page)).toContainText(new RegExp(`Ln 3, Col ${col}(?!\\d)`))
  }
  // Typed at the words' end, before the arrow, it is the link's.
  const end = text.indexOf(']')
  for (let i = 0; i < end; i++) await page.keyboard.press('ArrowRight')
  await page.keyboard.type('!')
  await expect(line(page, '标题')).toContainText('计划 b!')
  await expect(arrows(page)).toHaveCount(1)
})

test('vim over tall lines: j, k, l, the visual block and gx, in headings and beside an arrow', async ({
  page,
}) => {
  await page
    .context()
    .route('https://example.com/**', (r) =>
      r.fulfill({ contentType: 'text/html', body: '<title>There</title>' }),
    )
  const lines = [
    'abcdef',
    '# Abcdef',
    '## 标题 [w](https://example.com/w) x',
    '### Abcdef',
    '> # Quoted [q](https://example.com/q)',
    '- see [l](https://example.com/l)',
    'ghijkl',
  ]
  await open(page, lines.join('\n'), { vim: true })
  await note(page).focus()
  await expect(mode(page)).toContainText('NORMAL')
  await page.keyboard.type('gg0ll')
  for (let n = 2; n <= lines.length; n++) {
    await page.keyboard.press('j')
    await expect(mode(page)).toContainText(`Ln ${n},`)
  }
  for (let n = lines.length - 1; n >= 1; n--) {
    await page.keyboard.press('k')
    await expect(mode(page)).toContainText(`Ln ${n},`)
  }
  await expect(mode(page)).toContainText('Ln 1, Col 3')

  // Each letter of the line is one step, and the block cursor is as wide as something.
  await page.keyboard.type('3gg0')
  for (let col = 2; col <= lines[2]!.length; col++) {
    await page.keyboard.press('l')
    await expect(mode(page)).toContainText(new RegExp(`Ln 3, Col ${col}(?!\\d)`))
  }
  for (const [keys, address] of [
    ['3gg0fw', 'w'],
    ['5gg0f[', 'q'],
    ['6gg0f]', 'l'],
  ] as const) {
    await page.keyboard.type(keys)
    const [tab] = await Promise.all([page.context().waitForEvent('page'), page.keyboard.type('gx')])
    await tab.waitForURL(`https://example.com/${address}`)
    await tab.close()
  }

  await page.keyboard.type('gg0')
  await page.keyboard.press('Control+v')
  await page.keyboard.type('jjjl')
  await expect(mode(page)).toContainText('V-BLOCK')
  await expect(mode(page)).toContainText('4 lines')
  await expect(page.locator('.cm-selectionBackground')).toHaveCount(4)
  await page.keyboard.press('d')
  const stored = async () => {
    const id = page.url().split('/').at(-1)!
    const got = await page.request.get(`/api/v1/notes/${id}`)
    return ((await got.json()) as { body: string }).body.split('\n').slice(0, 5)
  }
  await expect
    .poll(stored)
    .toEqual(['cdef', 'Abcdef', ' 标题 [w](https://example.com/w) x', '# Abcdef', lines[4]])
  await page.keyboard.press('u')
  await expect.poll(stored).toEqual(lines.slice(0, 5))
  await expect(mode(page)).toContainText('NORMAL')
})

for (const [where, viewport] of [
  ['a desk', { width: 1440, height: 900 }],
  ['a phone', PHONE],
] as const)
  for (const how of ['drawn', 'as its source'] as const)
    test(`nothing moves as the editor comes to a note ${how}, on ${where}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await registerFreshUser(page)
      if (how !== 'drawn')
        await page.request.patch('/api/v1/auth/me', { headers: WEB, data: { sourceView: true } })
      const made = await apiPost<{ id: string }>(page, '/notes', {
        title: 'Prep',
        body: `${WRAPS}\n\nEnd.`,
      })
      const editor = gate()
      await page.route(/MarkdownEditor/, async (route) => {
        await editor.wait
        await route.continue()
      })
      await page.goto(`/notes/${made.id}`)
      const stand = page.locator('textarea[aria-label="Note"]')
      await expect(stand).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      const boxOf = (at: Locator) => at.evaluate((el) => el.getBoundingClientRect().toJSON())
      const faceOf = (at: Locator) =>
        at.evaluate((el) => {
          const { fontFamily, fontSize, lineHeight, paddingLeft } = getComputedStyle(el)
          return { fontFamily, fontSize, lineHeight, paddingLeft }
        })
      const [before, face] = [await boxOf(stand), await faceOf(stand)]
      editor.open()
      const content = page.locator('[data-markdown-editor] .cm-content')
      await expect(content).toBeVisible()
      const after = await boxOf(content)
      for (const side of ['x', 'y', 'width', 'height'] as const)
        expect(Math.abs(after[side] - before[side]), side).toBeLessThan(1)
      expect(await faceOf(content)).toEqual(face)
    })
