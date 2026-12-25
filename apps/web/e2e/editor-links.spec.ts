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
const openers = (page: Page) => page.getByRole('button', { name: 'Open link' })

const BODY = [
  'start',
  'read [the plan](https://example.com/plan) first',
  'then <https://example.com/angle> after',
  'or https://example.com/bare. Last',
  'not `https://example.com/code` there',
  'nor [this one](javascript:alert(1)) here',
].join('\n')

async function open(page: Page, body: string, { vim = false } = {}): Promise<string> {
  // The pages opened are not fetched: a stand-in answers for them.
  await page
    .context()
    .route('https://example.com/**', (r) =>
      r.fulfill({ contentType: 'text/html', body: '<title>There</title>' }),
    )
  await registerFreshUser(page)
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

/** The middle of some words of the editor, where a person would press them. */
async function middleOf(page: Page, words: string) {
  const box = await note(page).evaluate((el, find) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const at = (n.textContent ?? '').indexOf(find)
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(n, at)
      range.setEnd(n, at + find.length)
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
    await press(page, 'the plan')
    await expect(place(page)).toContainText('Ln 2')
    expect(page.context().pages()).toHaveLength(1)
  })
}

test('what is code, or not the web’s, opens nothing, and has no button', async ({ page }) => {
  await open(page, BODY)
  page.on('dialog', () => expect(true, 'a script ran').toBe(false))
  await press(page, 'start')
  // The three that open something.
  await expect(openers(page)).toHaveCount(3)
  await press(page, 'example.com/code', { mod: true })
  await expect(place(page)).toContainText('Ln 5')
  await press(page, 'this one', { mod: true })
  await expect(place(page)).toContainText('Ln 6')
  // The space beside a link is not the link.
  await press(page, 'first', { mod: true })
  await expect(place(page)).toContainText('Ln 2')
  expect(page.context().pages()).toHaveLength(1)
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
    expect(await at('4gg0fb')).toBe('https://example.com/bare')
    for (const nowhere of ['1gg0', '5gg0fc', '6gg0fo']) await page.keyboard.type(`${nowhere}gx`)
    await expect(mode(page)).toContainText('Ln 6')
  }
  expect(page.context().pages()).toHaveLength(1)
  const res = await page.request.get(`/api/v1/notes/${id}`)
  expect(((await res.json()) as { body: string }).body).toBe(BODY)
})

test('the button after a link opens it, and is no part of the text', async ({ page }) => {
  const id = await open(page, 'a [b](https://example.com/plan)c\nend')
  await press(page, 'end')
  await page.keyboard.press('End')
  await expect(place(page)).toContainText('Ln 2, Col 4')
  await expect(openers(page)).toHaveAttribute('title', 'https://example.com/plan')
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

  // A plain press on it goes into the table, whose source `gx` reads.
  await press(page, 'big plan')
  await expect(mode(page)).toContainText('Ln 5')
  for (const [keys, address] of [
    ['0fb', 'https://example.com/plan'],
    ['$F_', 'https://example.com/a_b_c'],
  ] as const) {
    await page.keyboard.type(`${keys}g`)
    expect(await opened(page, () => page.keyboard.type('x'))).toBe(address)
  }
  expect(page.context().pages()).toHaveLength(1)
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

  // Each refused, by Ctrl click and by `gx`, before the one that opens: only that one does.
  const tabs: string[] = []
  page.context().on('page', (tab) => tabs.push(tab.url()))
  const before = page.context().pages().length
  await press(page, 'example.com/bad', { mod: true })
  await note(page).focus()
  await page.keyboard.type('gg4jfhgx')
  await expect(mode(page)).toContainText('Ln 5')
  await page.keyboard.type('G0fSgx')
  await expect(mode(page)).toContainText('Ln 10')
  expect(await opened(page, () => page.keyboard.type('gg2jfhgx'))).toBe(real)
  expect(tabs).toHaveLength(1)
  expect(page.context().pages()).toHaveLength(before)
})
