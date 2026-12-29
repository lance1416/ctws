import { devices, expect, test, type Page } from '@playwright/test'
import { apiPost, editorText, registerFreshUser, WEB } from './helpers'

/**
 * A link is opened from where it is written: by Ctrl click (⌘ on a Mac), by vim's `gx`, and by the
 * button after it, which a finger has too. The cursor stays where it was, and an address that is
 * not the web's opens nothing.
 */

const mode = (page: Page) => page.locator('footer[aria-label="Status"] [data-vim-mode]')
const place = (page: Page) => page.locator('[data-editor-place]')
const note = (page: Page) => page.getByRole('textbox', { name: 'Note' })
const openers = (page: Page) => page.getByRole('link', { name: /^Open .* in a new tab$/ })

const BODY = [
  'start',
  'read [the plan](https://example.com/plan) first',
  'then <https://example.com/angle> after',
  'or https://example.com/bare. Last',
  'not `https://example.com/code` there',
  'nor [this one](javascript:alert(1)) here',
].join('\n')

async function open(
  page: Page,
  body: string,
  { vim = false, signedIn = false } = {},
): Promise<string> {
  // The pages opened are not fetched: a stand-in answers for them.
  await page
    .context()
    .route('https://example.com/**', (r) =>
      r.fulfill({ contentType: 'text/html', body: '<title>There</title>' }),
    )
  if (!signedIn) await registerFreshUser(page)
  if (vim) await page.request.patch('/api/v1/auth/me', { headers: WEB, data: { vimKeys: true } })
  const made = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body })
  await page.goto(`/notes/${made.id}`)
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  return made.id
}

/** What is opened as `press` is done, once it is: its address, and what it knows of this page. */
async function opened(page: Page, press: () => Promise<void>) {
  const [tab] = await Promise.all([page.context().waitForEvent('page'), press()])
  await tab.waitForURL(/^https:\/\/example\.com/)
  const knows = await tab.evaluate(() => [window.opener as unknown, document.referrer])
  expect(knows).toEqual([null, ''])
  const url = tab.url()
  await tab.close()
  return url
}

/**
 * `nothing` opens nothing. A tab comes late, so having none yet proves nothing: `next` then opens
 * another address, and that is the only tab.
 */
async function opensNothing(
  page: Page,
  nothing: () => Promise<void>,
  next: { press: () => Promise<void>; address: string },
) {
  const tabs: Page[] = []
  const count = (tab: Page) => void tabs.push(tab)
  page.context().on('page', count)
  await nothing()
  expect(await opened(page, next.press)).toBe(next.address)
  expect(tabs).toHaveLength(1)
  page.context().off('page', count)
}

/** The middle of some words of the editor, where a person would press them. */
async function middleOf(page: Page, words: string) {
  const box = await note(page).evaluate((el, find) => {
    // Its words may be in several nodes: a link's last letter has one of its own.
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const letters: [Node, number][] = []
    for (let n = walk.nextNode(); n; n = walk.nextNode())
      for (let i = 0; i < n.textContent!.length; i++) letters.push([n, i])
    const at = letters
      .map(([n, i]) => n.textContent![i])
      .join('')
      .indexOf(find)
    if (at >= 0) {
      const range = document.createRange()
      range.setStart(...letters[at]!)
      const [last, i] = letters[at + find.length - 1]!
      range.setEnd(last, i + 1)
      const { x, y, width, height } = range.getBoundingClientRect()
      return { x: x + width / 2, y: y + height / 2 }
    }
    throw new Error(`No “${find}” in the editor`)
  }, words)
  return box
}

async function press(page: Page, words: string, { mod = false } = {}) {
  const { x, y } = await middleOf(page, words)
  if (mod) await page.keyboard.down('ControlOrMeta')
  await page.mouse.click(x, y)
  if (mod) await page.keyboard.up('ControlOrMeta')
}

for (const vim of [false, true]) {
  test(`Ctrl click opens a link and the cursor stays, vim’s keys ${vim ? 'on' : 'off'}`, async ({
    page,
  }) => {
    await open(page, BODY, { vim })
    await press(page, 'start')
    if (vim) await expect(mode(page)).toContainText('NORMAL')
    await page.keyboard.press('Home')
    await expect(place(page)).toContainText('Ln 1, Col 1')
    const each = async () => {
      expect(await opened(page, () => press(page, 'the plan', { mod: true }))).toBe(
        'https://example.com/plan',
      )
      expect(await opened(page, () => press(page, 'example.com/angle', { mod: true }))).toBe(
        'https://example.com/angle',
      )
      expect(await opened(page, () => press(page, 'example.com/bare', { mod: true }))).toBe(
        'https://example.com/bare',
      )
      await expect(place(page)).toContainText('Ln 1, Col 1')
      await expect(page.locator(vim ? '.cm-fat-cursor' : '.cm-cursor')).toHaveCount(1)
    }
    await each()
    await page.keyboard.press('ControlOrMeta+Shift+V')
    await expect(place(page)).toContainText('Source')
    await each()

    // A plain press is the cursor's.
    await opensNothing(
      page,
      async () => {
        await press(page, 'the plan')
        await expect(place(page)).toContainText('Ln 2')
      },
      {
        press: () => press(page, 'example.com/angle', { mod: true }),
        address: 'https://example.com/angle',
      },
    )
  })
}

test('what is code, or not the web’s, opens nothing, and has no button', async ({ page }) => {
  await open(page, BODY)
  page.on('dialog', () => expect(true, 'a script ran').toBe(false))
  await press(page, 'start')
  // The three that open something.
  await expect(openers(page)).toHaveCount(3)
  const angle = {
    press: () => press(page, 'example.com/angle', { mod: true }),
    address: 'https://example.com/angle',
  }
  for (const [words, line] of [
    ['example.com/code', 'Ln 5'],
    ['this one', 'Ln 6'],
  ] as const)
    await opensNothing(
      page,
      async () => {
        await press(page, words, { mod: true })
        await expect(place(page)).toContainText(line)
      },
      angle,
    )
})

test('Ctrl click opens the link it was pressed on, whatever is under it when it is let go', async ({
  page,
}) => {
  await open(page, BODY)
  const bare = {
    press: () => press(page, 'example.com/bare', { mod: true }),
    address: 'https://example.com/bare',
  }
  // Beside a link: the press shows the line's source, which moves the address under the pointer.
  await press(page, 'start')
  await expect(place(page)).toContainText('Ln 1')
  await opensNothing(
    page,
    async () => {
      await press(page, 'first', { mod: true })
      await expect(place(page)).toContainText('Ln 2')
    },
    bare,
  )

  // On it, drawn and then with its marks shown.
  await press(page, 'start')
  await expect(place(page)).toContainText('Ln 1')
  const plan = () => press(page, 'the plan', { mod: true })
  expect(await opened(page, plan)).toBe('https://example.com/plan')
  await expect(place(page)).toContainText('Ln 1')
  await press(page, 'first')
  await expect(place(page)).toContainText('Ln 2')
  expect(await opened(page, plan)).toBe('https://example.com/plan')

  // Moved between the press and the release, on the same link and off it.
  await press(page, 'start')
  await expect(place(page)).toContainText('Ln 1')
  for (const to of ['the plan', 'first', 'example.com/angle']) {
    await opensNothing(
      page,
      async () => {
        const from = await middleOf(page, 'the plan')
        const end = await middleOf(page, to)
        await page.keyboard.down('ControlOrMeta')
        await page.mouse.move(from.x - 15, from.y)
        await page.mouse.down()
        await page.mouse.move(end.x, end.y, { steps: 4 })
        await page.mouse.up()
        await page.keyboard.up('ControlOrMeta')
      },
      bare,
    )
  }

  // The button, let go of somewhere else.
  await opensNothing(
    page,
    async () => {
      const box = (await openers(page).first().boundingBox())!
      const end = await middleOf(page, 'first')
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(end.x, end.y, { steps: 4 })
      await page.mouse.up()
    },
    bare,
  )
})

test('vim’s gx opens the link the cursor is on, drawn or in the source, and nothing elsewhere', async ({
  page,
}) => {
  const id = await open(page, BODY, { vim: true })
  await note(page).focus()
  await expect(mode(page)).toContainText('NORMAL')
  const at = async (keys: string) => {
    await page.keyboard.type(`${keys}g`)
    return opened(page, () => page.keyboard.type('x'))
  }
  for (const look of ['drawn', 'source']) {
    if (look === 'source') {
      await page.keyboard.press('ControlOrMeta+Shift+V')
      await expect(mode(page)).toContainText('Source')
    }
    expect(await at('2gg0fp')).toBe('https://example.com/plan')
    expect(await at('3gg0fa')).toBe('https://example.com/angle')
    await opensNothing(
      page,
      async () => {
        for (const nowhere of ['1gg0', '5gg0fc', '6gg0fo']) await page.keyboard.type(`${nowhere}gx`)
        await expect(mode(page)).toContainText('Ln 6')
      },
      { press: () => page.keyboard.type('4gg0fbgx'), address: 'https://example.com/bare' },
    )
  }
  const res = await page.request.get(`/api/v1/notes/${id}`)
  expect(((await res.json()) as { body: string }).body).toBe(BODY)
})

test('the button after a link opens it, and is no part of the text', async ({ page }) => {
  const id = await open(page, 'a [b](https://example.com/plan)c\nend')
  await press(page, 'end')
  await page.keyboard.press('End')
  await expect(place(page)).toContainText('Ln 2, Col 4')
  await expect(openers(page)).toHaveAttribute('title', 'Open example.com/plan in a new tab')
  expect(await opened(page, () => openers(page).click())).toBe('https://example.com/plan')
  await expect(place(page)).toContainText('Ln 2, Col 4')

  // Past it with one key as between any two letters: from after the `)` to after the `c`.
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('End')
  await expect(place(page)).toContainText('Ln 1, Col 33')
  await page.keyboard.press('ArrowLeft')
  await expect(place(page)).toContainText('Ln 1, Col 32')
  await page.keyboard.press('ArrowLeft')
  await expect(place(page)).toContainText('Ln 1, Col 31')

  await page.keyboard.press('ControlOrMeta+a')
  const copied = await note(page).evaluate((el) => {
    const clipboardData = new DataTransfer()
    el.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }))
    return clipboardData.getData('text/plain')
  })
  expect(copied).toBe('a [b](https://example.com/plan)c\nend')
  await expect.poll(() => editorText(note(page))).toContain('c\nend')
  const res = await page.request.get(`/api/v1/notes/${id}`)
  expect(((await res.json()) as { body: string }).body).toBe(
    'a [b](https://example.com/plan)c\nend',
  )
})

test('on a phone a tap on the button opens the link, and does not start writing', async ({
  browser,
  baseURL,
}) => {
  const { viewport, userAgent, isMobile, hasTouch } = devices['Pixel 7']
  const context = await browser.newContext({
    viewport,
    userAgent,
    isMobile,
    hasTouch,
    ...(baseURL ? { baseURL } : {}),
  })
  const page = await context.newPage()
  await open(page, BODY)
  await expect(openers(page)).toHaveCount(3)
  expect(await opened(page, () => openers(page).first().tap())).toBe('https://example.com/plan')
  await expect(note(page)).not.toBeFocused()
  await context.close()
})

test('the help lists the keys that open a link', async ({ page }) => {
  await open(page, BODY, { vim: true })
  await page.goto('/')
  await expect(page.locator('footer[aria-label="Status"]')).toBeVisible()
  await page.keyboard.press('?')
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(help.getByText('Open the link while you write')).toBeVisible()
  await expect(help.getByText('Open the link the cursor is on')).toBeVisible()
})

test('a link in a table opens: drawn, by its button and by Ctrl click; in the source, by gx', async ({
  page,
}) => {
  const id = await open(
    page,
    [
      'start',
      '',
      '| Plan | Where |',
      '| - | - |',
      '| the **[big plan](https://example.com/plan)** now | https://example.com/a_b_c |',
      '| [bad](javascript:alert(1)) | `https://example.com/code` |',
    ].join('\n'),
    { vim: true },
  )
  await press(page, 'start')
  await expect(mode(page)).toContainText('NORMAL')
  const cells = page.locator('.cm-md-table td')
  await expect(cells).toHaveText([
    'the big plan now',
    'https://example.com/a_b_c',
    'bad',
    'https://example.com/code',
  ])
  await expect(openers(page)).toHaveCount(2)
  const where = await mode(page).textContent()
  expect(await opened(page, () => openers(page).first().click())).toBe('https://example.com/plan')
  expect(await opened(page, () => press(page, 'big plan', { mod: true }))).toBe(
    'https://example.com/plan',
  )
  expect(await opened(page, () => press(page, 'example.com/a_b', { mod: true }))).toBe(
    'https://example.com/a_b_c',
  )
  await expect(mode(page)).toHaveText(where!)

  // Pressed and moved is no click.
  const other = {
    press: () => press(page, 'example.com/a_b', { mod: true }),
    address: 'https://example.com/a_b_c',
  }
  await opensNothing(
    page,
    async () => {
      const { x, y } = await middleOf(page, 'big plan')
      await page.keyboard.down('ControlOrMeta')
      await page.mouse.move(x - 15, y)
      await page.mouse.down()
      await page.mouse.move(x + 5, y, { steps: 4 })
      await page.mouse.up()
      await page.keyboard.up('ControlOrMeta')
    },
    other,
  )

  // A plain press on it goes into the table, whose source `gx` reads.
  await opensNothing(
    page,
    async () => {
      await press(page, 'big plan')
      await expect(mode(page)).toContainText('Ln 5')
    },
    { press: () => page.keyboard.type('$F_gx'), address: 'https://example.com/a_b_c' },
  )
  expect(await opened(page, () => page.keyboard.type('0fbgx'))).toBe('https://example.com/plan')
  const res = await page.request.get(`/api/v1/notes/${id}`)
  expect(((await res.json()) as { body: string }).body).toContain('[big plan]')
})

test('an address in a link’s words is only words: the link’s own opens, or nothing does', async ({
  page,
}) => {
  const link = '[https://example.com/shown](https://example.com/real)'
  const refused = '[https://example.com/bad](javascript:alert(1))'
  await open(
    page,
    `start\n\nread ${link} now\n\nnot ${refused} ever\n\n| A | B |\n| - | - |\n| ${link} | ${refused} |\n| [Site](www.example.com) | end |`,
    { vim: true },
  )
  await expect(mode(page)).toContainText('NORMAL')
  const real = 'https://example.com/real'
  // One button in the text and one in the table.
  await expect(openers(page)).toHaveCount(2)
  for (const at of [0, 1])
    expect(await opened(page, () => openers(page).nth(at).click())).toBe(real)
  const cells = page.locator('.cm-md-table td')
  await expect(cells).toHaveText([
    'https://example.com/shown',
    'https://example.com/bad',
    'Site',
    'end',
  ])
  expect(await opened(page, () => press(page, 'example.com/shown', { mod: true }))).toBe(real)

  // Refused, by Ctrl click and by `gx`.
  await opensNothing(
    page,
    async () => {
      await press(page, 'example.com/bad', { mod: true })
      await note(page).focus()
      await page.keyboard.type('gg4jfhgx')
      await expect(mode(page)).toContainText('Ln 5')
      await page.keyboard.type('G0fSgx')
      await expect(mode(page)).toContainText('Ln 10')
    },
    { press: () => page.keyboard.type('gg2jfhgx'), address: real },
  )
})

const pasted = (page: Page, text: string) =>
  note(page).evaluate((el, words) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', words)
    el.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }),
    )
  }, text)

test('an address pasted over words links them; over an address or a link it takes its place', async ({
  page,
}) => {
  await registerFreshUser(page)
  const over = async (body: string, picked: string, address: string) => {
    const { id } = await apiPost(page, '/notes', { title: 'T', body })
    await page.goto(`/notes/${id}`)
    await expect(note(page).and(page.locator('.cm-content'))).toBeVisible()
    // Every character of an address is there to be picked.
    const source = page
      .getByRole('main')
      .getByRole('button', { name: /^Source/ })
      .first()
    if ((await source.getAttribute('aria-pressed')) !== 'true') await source.click()
    await note(page).click()
    await page.keyboard.press('ControlOrMeta+Home')
    const from = body.indexOf(picked)
    for (let i = 0; i < from; i++) await page.keyboard.press('ArrowRight')
    for (let i = 0; i < picked.length; i++) await page.keyboard.press('Shift+ArrowRight')
    await pasted(page, address)
    return () => editorText(note(page))
  }
  const NEW = 'https://new.com/b'
  await expect.poll(await over('see plan now', 'plan', NEW)).toBe(`see [plan](${NEW}) now`)
  await expect
    .poll(await over('see plan now', 'plan ', `${NEW}_(x`))
    .toBe(`see [plan](<${NEW}_(x>) now`)
  await expect
    .poll(await over('at https://old.com now', 'https://old.com', NEW))
    .toBe(`at ${NEW} now`)
  await expect
    .poll(await over('[x](https://old.com) y', 'https://old.com', NEW))
    .toBe(`[x](${NEW}) y`)
  await expect.poll(await over('run `npm i x` now', 'npm', NEW)).toBe(`run \`${NEW} i x\` now`)
})

test('a thing with brackets in its name is mentioned, and drawn by its name', async ({ page }) => {
  await registerFreshUser(page)
  const { id: person } = await apiPost(page, '/people', { name: 'Mira [ext] Chen' })
  const { id } = await apiPost(page, '/notes', { title: 'T', body: 'x' })
  await page.goto(`/notes/${id}`)
  await note(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' @Mira')
  await page.getByRole('option', { name: /Mira \[ext\] Chen/ }).click()
  await page.keyboard.press('Enter')
  await expect(note(page).locator(`[data-mention="person:${person}"]`)).toHaveText(
    /Mira \[ext\] Chen/,
  )
  await expect
    .poll(async () => {
      const res = await page.request.get(`/api/v1/notes/${id}`)
      return ((await res.json()) as { body: string }).body
    })
    .toContain(`[@Mira \\[ext\\] Chen](ctws://person/${person})`)
})

for (const vim of [false, true]) {
  test(`Alt Enter opens the link or the mention at the cursor, vim’s keys ${vim ? 'on' : 'off'}`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const person = await apiPost<{ id: string }>(page, '/people', { name: 'Ying Chen' })
    const id = await open(
      page,
      `[the plan](https://example.com/plan)\n\nplain words\n\n[@Ying Chen](ctws://person/${person.id}) knows`,
      { vim, signedIn: true },
    )
    await note(page).focus()
    await page.keyboard.press('ControlOrMeta+Home')
    await expect(place(page)).toContainText('Ln 1')
    expect(await opened(page, () => page.keyboard.press('Alt+Enter'))).toBe(
      'https://example.com/plan',
    )
    for (const line of [2, 3, 4, 5]) {
      await page.keyboard.press('ArrowDown')
      await expect(place(page)).toContainText(`Ln ${line}`)
      if (line === 3) await page.keyboard.press('Alt+Enter')
    }
    await page.keyboard.press('Home')
    await page.keyboard.press('Alt+Enter')
    await expect(page).toHaveURL(new RegExp(`person.*${person.id}`))
    // Nothing was written by the keys.
    const res = await page.request.get(`/api/v1/notes/${id}`)
    expect(((await res.json()) as { body: string }).body).toContain('plain words\n\n[@Ying')
  })
}

test('a heading in a note is a heading to a screen reader, at its level', async ({ page }) => {
  await open(page, '# The move\n\nwords\n\n### Boxes')
  await expect(note(page).getByRole('heading', { name: 'The move', level: 1 })).toBeVisible()
  await expect(note(page).getByRole('heading', { name: 'Boxes', level: 3 })).toBeVisible()
})
