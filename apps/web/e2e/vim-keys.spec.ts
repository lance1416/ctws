import { expect, test, type Page } from '@playwright/test'
import { apiPost, comeBackAndRead, editorText, registerFreshUser, WEB } from './helpers'

/**
 * Vim's keys come before the editor's own, on a Mac too, where the editor has Emacs's Ctrl keys:
 * Ctrl V is the visual block and not a page down, Ctrl D half a page and not a letter gone. The
 * page is told which machine it is on, so a Mac is tested wherever the tests run.
 */

const MAC = 'MacIntel'
const LINUX = 'Linux x86_64'

const mode = (page: Page) => page.locator('footer[aria-label="Status"] [data-vim-mode]')
const note = (page: Page) => page.getByRole('textbox', { name: 'Note' })

/** A note open in vim's NORMAL on such a machine, the cursor at its start. */
async function open(page: Page, platform: string, body: string): Promise<string> {
  await page.addInitScript(
    (p) => Object.defineProperty(navigator, 'platform', { get: () => p }),
    platform,
  )
  await registerFreshUser(page)
  await page.request.patch('/api/v1/auth/me', { headers: WEB, data: { vimKeys: true } })
  const made = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body })
  await page.goto(`/notes/${made.id}`)
  await note(page).focus()
  await expect(mode(page)).toContainText('NORMAL')
  await page.keyboard.type('gg0')
  await expect(mode(page)).toContainText('Ln 1, Col 1')
  return made.id
}

const text = (page: Page) => expect.poll(() => editorText(note(page)))

async function stored(page: Page, id: string): Promise<string> {
  const res = await page.request.get(`/api/v1/notes/${id}`)
  return ((await res.json()) as { body: string }).body
}

const GRID = 'abcd\nefgh\nijkl\nmnop'

for (const platform of [MAC, LINUX]) {
  test.describe(`on ${platform}`, () => {
    test('Ctrl V is the visual block, drawn down its columns, and the bar says so', async ({
      page,
    }) => {
      await open(page, platform, GRID)
      await page.keyboard.press('l')
      await page.keyboard.press('Control+v')
      await expect(mode(page)).toContainText('V-BLOCK')
      await page.keyboard.type('jjl')
      await expect(mode(page)).toContainText('3 lines')
      await expect(page.locator('.cm-selectionBackground')).toHaveCount(3)
      await page.keyboard.press('Escape')
      await expect(mode(page)).toContainText('NORMAL')
      await expect(mode(page)).toContainText('Ln 3, Col 3')
      await page.keyboard.press('Shift+V')
      await expect(mode(page)).toContainText('V-LINE')
      await page.keyboard.press('v')
      await expect(mode(page)).toHaveText(/^VISUAL/)
    })

    test('a block is deleted, changed, put before, put after, replaced, copied and put', async ({
      page,
    }) => {
      await open(page, platform, GRID)
      const block = async (keys: string) => {
        await page.keyboard.type('gg0l')
        await page.keyboard.press('Control+v')
        await expect(mode(page)).toContainText('V-BLOCK')
        await page.keyboard.type(keys)
      }
      const undone = async () => {
        await expect(mode(page)).toContainText('NORMAL')
        await page.keyboard.press('u')
        // One step, whatever was done down the lines.
        await text(page).toBe(GRID)
      }
      await block('jjld')
      await text(page).toBe('ad\neh\nil\nmnop')
      await undone()
      await block('jjlcXY')
      await page.keyboard.press('Escape')
      await text(page).toBe('aXYd\neXYh\niXYl\nmnop')
      // A change is two steps back, as `cw` is: the words typed, then what they replaced.
      await page.keyboard.press('u')
      await text(page).toBe('ad\neh\nil\nmnop')
      await undone()
      await block('jjIX')
      await page.keyboard.press('Escape')
      await text(page).toBe('aXbcd\neXfgh\niXjkl\nmnop')
      await undone()
      await block('jjAX')
      await page.keyboard.press('Escape')
      await text(page).toBe('abXcd\nefXgh\nijXkl\nmnop')
      await undone()
      await block('jjlr-')
      await text(page).toBe('a--d\ne--h\ni--l\nmnop')
      await undone()
      await block('jlyP')
      await text(page).toBe('abcbcd\nefgfgh\nijkl\nmnop')
      await undone()
      await block('jlyp')
      await text(page).toBe('abbccd\neffggh\nijkl\nmnop')
      await undone()
      await block('j$d')
      await text(page).toBe('a\ne\nijkl\nmnop')
      await undone()
      // The other end of the block moves after `o`.
      await block('jlohd')
      await text(page).toBe('d\nh\nijkl\nmnop')
      await undone()
    })

    test('vim’s Ctrl keys move, and change nothing', async ({ page }) => {
      const lines = Array.from({ length: 200 }, (_, i) => `line ${i + 1}`)
      const id = await open(page, platform, lines.join('\n'))
      await page.keyboard.type('10gg0ll')
      await expect(mode(page)).toContainText('Ln 10, Col 3')
      const line = async () => Number(/Ln (\d+)/.exec((await mode(page).textContent()) ?? '')?.[1])
      await page.keyboard.press('Control+d')
      // Half the window, not half the note.
      await expect.poll(line).toBeGreaterThan(15)
      expect(await line()).toBeLessThan(40)
      await page.keyboard.press('Control+u')
      await expect.poll(line).toBeLessThan(15)
      if (platform === MAC) {
        await page.keyboard.press('Control+f')
        await expect.poll(line).toBeGreaterThan(25)
        expect(await line()).toBeLessThan(80)
        await page.keyboard.press('Control+b')
        await expect.poll(line).toBeLessThan(15)
      }
      // The line of the cursor to the top of the window, and to the foot of it.
      await page.keyboard.type('100gg')
      const at = page.locator('.cm-line').filter({ hasText: /^line 100$/ })
      const y = async () => (await at.boundingBox())?.y ?? NaN
      await expect(at).toBeInViewport()
      await page.keyboard.type('zt')
      await expect.poll(y).toBeLessThan(200)
      await page.keyboard.type('zb')
      await expect.poll(y).toBeGreaterThan(400)
      await page.keyboard.type('10gg0ll')
      await page.keyboard.press('Control+h')
      await expect(mode(page)).toContainText('Ln 10, Col 2')
      for (const key of ['Backspace', 'Control+t']) await page.keyboard.press(key)
      await expect(mode(page)).toContainText('Ln 10, Col 1')
      await page.keyboard.press('Enter')
      await expect(mode(page)).toContainText('Ln 11, Col 1')
      await page.keyboard.press('Control+o')
      for (const key of ['Control+e', 'Control+y']) await page.keyboard.press(key)
      await page.keyboard.type('iX')
      await expect.poll(() => stored(page, id)).toContain('X')
      expect((await stored(page, id)).replace('X', '')).toBe(lines.join('\n'))
      await page.keyboard.press('Escape')
      await page.keyboard.press('u')
      await text(page).not.toContain('X')
      await page.keyboard.press('Control+r')
      await text(page).toContain('X')
    })

    test('what is typed in INSERT is the editor’s: a list, a table’s Tab, bold, a link, undo', async ({
      page,
    }) => {
      const mod = platform === MAC ? 'Meta' : 'Control'
      const id = await open(page, platform, '- one\n\n| A | B |\n| - | - |\n| 1 | 2 |')
      await page.keyboard.press('A')
      await page.keyboard.press('Enter')
      await page.keyboard.type('two')
      await expect.poll(() => stored(page, id)).toContain('- one\n- two\n')
      await page.keyboard.press(`${mod}+z`)
      await text(page).not.toContain('two')
      await page.keyboard.press('Escape')
      await page.keyboard.press('u')

      // Down with the arrow, into the drawn table: its source, the cursor on its first line.
      await page.keyboard.type('gg0')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await expect(mode(page)).toContainText('Ln 3, Col 1')
      await page.keyboard.press('i')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      await expect(mode(page)).toContainText('Ln 3, Col 7')
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('ArrowUp')
      await expect(mode(page)).toContainText('Ln 1')
      await page.keyboard.press('End')
      await page.keyboard.type(' ')
      await page.keyboard.press(`${mod}+b`)
      await page.keyboard.type('big')
      await text(page).toContain('- one **big**')
      await page.keyboard.press('End')
      await page.keyboard.press(`${mod}+i`)
      await page.keyboard.type('thin')
      await text(page).toContain('- one **big***thin*')
      await page.keyboard.press('End')
      await page.keyboard.press(`${mod}+Shift+K`)
      await page.getByRole('textbox', { name: 'Address' }).fill('https://example.com')
      await page.getByRole('textbox', { name: 'Name (optional)' }).fill('words')
      await page.keyboard.press('Enter')
      await expect(page.locator('.cm-content')).toBeFocused()
      // Still in INSERT.
      await page.keyboard.type('!')
      await text(page).toContain('- one **big***thin*[words](https://…)!')
    })

    test('the @ list takes its arrows, Enter and Esc', async ({ page }) => {
      await open(page, platform, 'Ask')
      await apiPost(page, '/people', { name: 'Mira Chen' })
      await apiPost(page, '/people', { name: 'Mira Stone' })
      await page.keyboard.press('A')
      await page.keyboard.type(' @Mira')
      const rows = page.getByRole('listbox').getByRole('option')
      await expect(rows).toHaveCount(2)
      const second = (await rows.nth(1).textContent()) ?? ''
      await expect(rows.first()).toHaveAttribute('aria-selected', 'true')
      // The list takes no key in its first moment, against a quick Enter.
      await expect(async () => {
        await page.keyboard.press('ArrowDown')
        await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true', { timeout: 200 })
      }).toPass()
      await page.keyboard.press('Enter')
      await text(page).toContain(`@${/Mira \w+/.exec(second)![0]}`)
      await expect(mode(page)).toContainText('INSERT')
      await page.keyboard.type('@Mira')
      await expect(rows).toHaveCount(2)
      await page.keyboard.press('Escape')
      await expect(rows).toHaveCount(0)
      await expect(mode(page)).toContainText('INSERT')
      await page.keyboard.press('Escape')
      await expect(mode(page)).toContainText('NORMAL')
    })

    test('the find bar and search keep their keys, in NORMAL and in INSERT', async ({ page }) => {
      const mod = platform === MAC ? 'Meta' : 'Control'
      await open(page, platform, 'A ledger.')
      const bar = page.getByRole('search', { name: 'Find in this note' })
      for (const into of ['', 'i']) {
        await note(page).focus()
        if (into) await page.keyboard.press(into)
        await page.keyboard.press(`${mod}+f`)
        await expect(bar).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(bar).toHaveCount(0)
      }
      await note(page).focus()
      await page.keyboard.press('Control+k')
      await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible()
    })
  })
}

test('Ctrl V in INSERT is the browser’s paste, and in NORMAL never one', async ({ page }) => {
  await open(page, LINUX, 'one')
  await page.evaluate(() => {
    const seen: boolean[] = []
    Object.assign(window, { seen })
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'v') setTimeout(() => seen.push(e.defaultPrevented))
      },
      true,
    )
  })
  const seen = () => page.evaluate(() => (window as unknown as { seen: boolean[] }).seen)
  await page.keyboard.press('Control+v')
  await expect(mode(page)).toContainText('V-BLOCK')
  await page.keyboard.press('Escape')
  await page.keyboard.press('i')
  await expect(mode(page)).toContainText('INSERT')
  await page.keyboard.press('Control+v')
  await expect.poll(seen).toEqual([true, false])
})

test('a block down drawn lines shows their marks, and what is typed goes on each, and is saved', async ({
  page,
}) => {
  const id = await open(page, MAC, '- **one**\n- *two*\n\n- three\n\nlast')
  await text(page).toBe('- **one**\n• two\n\n• three\n\nlast')
  await page.keyboard.press('Control+v')
  await page.keyboard.type('jjj')
  await text(page).toBe('- **one**\n- *two*\n\n- three\n\nlast')
  await page.keyboard.type('I> ')
  await page.keyboard.press('Escape')
  await expect.poll(() => stored(page, id)).toBe('> - **one**\n> - *two*\n> \n> - three\n\nlast')
  await page.keyboard.press('u')
  await expect.poll(() => stored(page, id)).toBe('- **one**\n- *two*\n\n- three\n\nlast')
})

test('an IME composes in INSERT, its Enter its own; no key adds a cursor', async ({ page }) => {
  const id = await open(page, MAC, 'one\ntwo')
  await page.keyboard.press('A')
  await expect(mode(page)).toContainText('INSERT')
  const ime = await page.context().newCDPSession(page)
  for (const words of ['n', 'ni'])
    await ime.send('Input.imeSetComposition', {
      text: words,
      selectionStart: words.length,
      selectionEnd: words.length,
    })
  await ime.send('Input.insertText', { text: '你' })
  await expect.poll(() => stored(page, id)).toBe('one你\ntwo')
  await expect(mode(page)).toContainText('INSERT')
  await page.keyboard.press('Escape')

  for (const typing of ['', 'i']) {
    await page.keyboard.type(`gg0${typing}`)
    await page.keyboard.press('Meta+Alt+ArrowDown')
    await page.keyboard.type(typing && 'x')
    await page.keyboard.press('Escape')
  }
  await text(page).toBe('xone你\ntwo')
  await expect(note(page)).toBeFocused()
})

test('a block stays on its letters as text from elsewhere comes in above it', async ({ page }) => {
  const id = await open(page, MAC, GRID)
  await page.keyboard.type('jl')
  await page.keyboard.press('Control+v')
  await page.keyboard.type('jl')
  await expect(mode(page)).toContainText('2 lines')
  const res = await page.request.patch(`/api/v1/notes/${id}`, {
    headers: WEB,
    data: { body: `new\nnewer\n${GRID}` },
  })
  expect(res.ok()).toBe(true)
  await comeBackAndRead(page, /\/api\/v1\/notes(\?limit=\d+)?$/)
  await text(page).toBe(`new\nnewer\n${GRID}`)
  await expect(page.locator('.cm-selectionBackground')).toHaveCount(2)
  await expect(mode(page)).toContainText('V-BLOCK')
  await page.keyboard.press('d')
  await text(page).toBe('new\nnewer\nabcd\neh\nil\nmnop')
})

test('a line put in the middle of a held block from elsewhere is lit, and goes with it', async ({
  page,
}) => {
  const id = await open(page, MAC, GRID)
  await page.keyboard.type('l')
  await page.keyboard.press('Control+v')
  await page.keyboard.type('jjl')
  await expect(mode(page)).toContainText('3 lines')
  const body = 'abcd\nwxyz\nefgh\nijkl\nmnop'
  await page.request.patch(`/api/v1/notes/${id}`, { headers: WEB, data: { body } })
  await comeBackAndRead(page, /\/api\/v1\/notes(\?limit=\d+)?$/)
  await text(page).toBe(body)
  await expect(page.locator('.cm-selectionBackground')).toHaveCount(4)
  await expect(mode(page)).toContainText('4 lines')
  await page.keyboard.press('d')
  await text(page).toBe('ad\nwz\neh\nil\nmnop')
})

test('typed down a block, a line deleted elsewhere takes its cursor with it', async ({ page }) => {
  const id = await open(page, MAC, GRID)
  await page.keyboard.type('l')
  await page.keyboard.press('Control+v')
  await page.keyboard.type('jjI')
  await expect(mode(page)).toContainText('INSERT')
  await page.request.patch(`/api/v1/notes/${id}`, {
    headers: WEB,
    data: { body: 'abcd\nijkl\nmnop' },
  })
  await comeBackAndRead(page, /\/api\/v1\/notes(\?limit=\d+)?$/)
  await text(page).toBe('abcd\nijkl\nmnop')
  await page.keyboard.type('X')
  await text(page).toBe('aXbcd\niXjkl\nmnop')
})

test('a block takes an emoji whole, or leaves it whole', async ({ page }) => {
  await open(page, LINUX, 'abc\nx😀d\nabc')
  const block = async (keys: string, read: string) => {
    await page.keyboard.type('gg0l')
    await page.keyboard.press('Control+v')
    await page.keyboard.type(keys)
    await page.keyboard.press('Escape')
    await text(page).toBe(read)
    await page.keyboard.type('uu')
    await text(page).toBe('abc\nx😀d\nabc')
  }
  await block('jjd', 'ac\nxd\nac')
  await block('jjy2lp', 'abcb\nx😀😀d\nabcb')
  await page.keyboard.type('gg0ll')
  await page.keyboard.press('Control+v')
  await page.keyboard.type('jjIX')
  await page.keyboard.press('Escape')
  await text(page).toBe('abXc\nxX😀d\nabXc')
})

test('a block a thousand lines long is put at once, not a line at a time', async ({ page }) => {
  const rows = Array.from({ length: 1000 }, (_, i) => `row ${i} of it`)
  await open(page, LINUX, rows.join('\n'))
  /** The longest the page stood still for what these keys did. */
  const held = async (keys: string) => {
    const at = await page.evaluate(() => performance.now())
    await page.keyboard.type(keys)
    return (await page.evaluate(() => performance.now())) - at
  }
  await page.keyboard.press('Control+v')
  await page.keyboard.type('Glly')
  const put = await held('p')
  await expect(note(page)).toContainText('rrowow 0 of it')
  await page.keyboard.press('u')
  await expect(note(page)).toContainText('row 0 of it')
  await page.keyboard.type('gg0')
  await page.keyboard.press('Control+v')
  await page.keyboard.type('Gll')
  const cut = await held('d')
  // One change each, so they take about as long; a change a line was seventy times it.
  expect(put).toBeLessThan(cut * 15)
})

test('the block cursor on an italic letter shows that letter, not an upright one over it', async ({
  page,
}) => {
  await open(page, MAC, 'some *falling* words')
  await page.keyboard.type('ff')
  const cursor = page.locator('.cm-fat-cursor')
  await expect(cursor).toHaveText('f')
  // Its own copy of the letter is there for its width, and does not show; its ground does.
  await expect(cursor).toHaveCSS('color', 'rgba(0, 0, 0, 0)')
  await expect(cursor).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`in ${colorScheme}`, () => {
    test.use({ colorScheme })
    test('what is selected is on its own tint, code too, over the text and not behind it', async ({
      page,
    }) => {
      await open(page, MAC, '```\nabcd\nefgh\n```')
      await page.keyboard.type('jvjl')
      const select = await page.evaluate(() => {
        const probe = document.body.appendChild(document.createElement('i'))
        probe.style.backgroundColor = 'var(--color-selected-text)'
        const colour = getComputedStyle(probe).backgroundColor
        probe.remove()
        return colour
      })
      await expect(page.locator('.cm-selectionBackground').first()).toHaveCSS(
        'background-color',
        select,
      )
      // A block of code has a ground of its own, which hid a selection drawn behind it.
      const over = await page
        .locator('.cm-selectionLayer')
        .evaluate((el) => Number(getComputedStyle(el).zIndex))
      expect(over).toBeGreaterThan(0)
    })
  })
}

test('on a Mac no Ctrl key jumps or deletes in INSERT but vim’s own', async ({ page }) => {
  const id = await open(
    page,
    MAC,
    Array.from({ length: 90 }, (_, i) => `one two ${i + 1}`).join('\n'),
  )
  const at = (place: string) => expect(mode(page)).toHaveText(`INSERT${place}`)
  const first = async () => (await stored(page, id)).split('\n')[1]
  await page.keyboard.type('jwi')
  await at('Ln 2, Col 5')
  await page.keyboard.press('Control+v')
  await at('Ln 2, Col 5')
  // Along the line, or one line: no further.
  for (const [key, place] of [
    ['e', 'Ln 2, Col 10'],
    ['a', 'Ln 2, Col 1'],
    ['f', 'Ln 2, Col 2'],
    ['b', 'Ln 2, Col 1'],
    ['n', 'Ln 3, Col 1'],
    ['p', 'Ln 2, Col 1'],
  ] as const) {
    await page.keyboard.press(`Control+${key}`)
    await at(place)
  }
  // Vim's: in, and out again; the word before; the line before; a letter before.
  await page.keyboard.press('Control+e')
  await page.keyboard.press('Control+t')
  await expect.poll(first).toBe('  one two 2')
  await page.keyboard.press('Control+d')
  await expect.poll(first).toBe('one two 2')
  await page.keyboard.press('Control+h')
  await expect.poll(first).toBe('one two ')
  await page.keyboard.press('Control+w')
  await expect.poll(first).toBe('one ')
  await page.keyboard.press('Control+u')
  await expect.poll(first).toBe('')
  // One command of NORMAL, and back.
  await page.keyboard.press('Control+o')
  await page.keyboard.press('j')
  await expect(mode(page)).toContainText('INSERTLn 3')
  expect((await stored(page, id)).split('\n')).toHaveLength(90)
})

test('in NORMAL no key but vim’s changes the text on a Mac', async ({ page }) => {
  const id = await open(page, MAC, GRID)
  await page.keyboard.type('jll')
  for (const key of ['Control+Alt+h', 'Alt+Backspace', 'Meta+Backspace', 'Shift+Enter'])
    await page.keyboard.press(key)
  await page.keyboard.type('gg0iX')
  await expect.poll(() => stored(page, id)).toContain('X')
  expect(await stored(page, id)).toBe(`X${GRID}`)
})

test('the paste key pastes in INSERT, and ⌘ V in NORMAL too', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await registerFreshUser(page)
  await page.request.patch('/api/v1/auth/me', { headers: WEB, data: { vimKeys: true } })
  const made = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: 'one two' })
  await page.goto(`/notes/${made.id}`)
  await note(page).focus()
  await expect(mode(page)).toContainText('NORMAL')
  await page.evaluate(() => navigator.clipboard.writeText('PUT '))
  await page.keyboard.type('gg0wi')
  await expect(mode(page)).toContainText('INSERTLn 1, Col 5')
  await page.keyboard.press('ControlOrMeta+v')
  await expect.poll(() => stored(page, made.id)).toBe('one PUT two')
  await page.keyboard.press('Escape')
  await page.keyboard.type('0')
  await expect(mode(page)).toContainText('NORMALLn 1, Col 1')
  await page.keyboard.press('ControlOrMeta+v')
  // Elsewhere than on a Mac the paste key is vim's in NORMAL.
  if (process.platform === 'darwin')
    await expect.poll(() => stored(page, made.id)).toBe('PUT one PUT two')
  else await expect(mode(page)).toContainText('V-BLOCK')
})

test('Tab with the @ list open picks nothing, and leaves the editor', async ({ page }) => {
  await open(page, MAC, 'Ask')
  await apiPost(page, '/people', { name: 'Mira Chen' })
  await page.keyboard.type('A @Mira')
  await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Tab')
  await expect(note(page)).not.toBeFocused()
  await text(page).toBe('Ask @Mira')
})

test('the arrows go into a drawn formula in NORMAL, from above and from below', async ({
  page,
}) => {
  await open(page, MAC, 'above\n\n$$\nx^2\n$$\n\nbelow')
  await expect(page.locator('.cm-md-math-block')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(mode(page)).toContainText('Ln 3, Col 1')
  await expect(page.locator('.cm-md-math-block')).toHaveCount(0)
  await page.keyboard.type('G')
  await expect(page.locator('.cm-md-math-block')).toBeVisible()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(mode(page)).toContainText('Ln 5, Col 1')
})

test('Ctrl E and Y scroll a line, and H, M, L and zz go by the window, not the note', async ({
  page,
}) => {
  await open(page, MAC, Array.from({ length: 200 }, (_, i) => `line ${i + 1}`).join('\n'))
  const line = async () => Number(/Ln (\d+)/.exec((await mode(page).textContent()) ?? '')?.[1])
  const row = (n: number) => page.locator('.cm-line').filter({ hasText: new RegExp(`^line ${n}$`) })
  const y = async (n: number) => (await row(n).boundingBox())?.y ?? NaN
  await page.keyboard.type('100gg')
  await expect(row(100)).toBeInViewport()
  await page.keyboard.type('zz')
  const middle = page.viewportSize()!.height / 2
  await expect.poll(() => y(100)).toBeGreaterThan(middle - 80)
  await expect.poll(() => y(100)).toBeLessThan(middle + 80)

  const before = await y(100)
  await page.keyboard.press('Control+e')
  await expect.poll(async () => before - (await y(100))).toBeGreaterThan(10)
  expect(before - (await y(100))).toBeLessThan(40)
  await page.keyboard.press('Control+y')
  await expect.poll(async () => Math.abs(before - (await y(100)))).toBeLessThan(5)
  await expect(mode(page)).toContainText('Ln 100')

  await page.keyboard.press('Shift+H')
  await expect.poll(line).toBeLessThan(97)
  const top = await line()
  await page.keyboard.press('Shift+L')
  await expect.poll(line).toBeGreaterThan(103)
  const last = await line()
  expect(last - top).toBeLessThan(45)
  await expect(row(top)).toBeInViewport()
  await expect(row(last)).toBeInViewport()
  await page.keyboard.press('Shift+M')
  await expect.poll(async () => Math.abs((await line()) - (top + last) / 2)).toBeLessThan(3)
})

test('vim turned off in another tab leaves a visual block’s one selection, not one on each line', async ({
  page,
}) => {
  const id = await open(page, LINUX, GRID)
  await page.keyboard.press('l')
  await page.keyboard.press('Control+v')
  await page.keyboard.type('jjl')
  await expect(page.locator('.cm-selectionBackground')).toHaveCount(3)

  const other = await page.context().newPage()
  // The account's choice, which every tab takes over as it opens.
  await page.request.patch('/api/v1/auth/me', { headers: WEB, data: { vimKeys: false } })
  await other.goto('/')
  await expect.poll(() => other.evaluate(() => localStorage.getItem('ctws.editor.vim'))).toBe('0')
  await other.close()

  await expect(page.locator('.cm-vimMode')).toHaveCount(0)
  await expect(page.locator('.cm-selectionBackground')).toHaveCount(1)
  await note(page).focus()
  await page.keyboard.type('X')
  // The block's last line, where the cursor was: `jk` goes, and the lines above keep theirs.
  await text(page).toBe('abcd\nefgh\niXl\nmnop')
  await expect.poll(() => stored(page, id)).toBe('abcd\nefgh\niXl\nmnop')
})

/** A block copied by `yank` put over the selection `over`, from the text's start: as Vim does it. */
const BLOCK_PUTS = [
  ['as wide and as tall', 'jy', '2l', 'j', 'abad\nefeh\nijkl\nmnop'],
  ['narrower', 'jy', 'l', 'jl', 'aad\neeh\nijkl\nmnop'],
  ['wider', 'jly', '3l', 'j', 'abcab\nefgef\nijkl\nmnop'],
  ['shorter', 'jy', 'l', 'jj', 'aacd\neegh\nikl\nmnop'],
  ['longer', 'jjjy', '2l', 'j', 'abad\nefeh\nijikl\nmnmop'],
  ['past the note’s end', 'jjy', '2jl', 'j', 'abcd\nefgh\niakl\nmeop\n i'],
] as const

for (const [what, yank, to, over, read] of BLOCK_PUTS)
  test(`a copied block ${what} is put over a block, by p and by P, in one step`, async ({
    page,
  }) => {
    await open(page, LINUX, GRID)
    for (const put of ['p', 'P']) {
      await page.keyboard.type('gg0')
      await page.keyboard.press('Control+v')
      await page.keyboard.type(`${yank}gg0${to}`)
      await page.keyboard.press('Control+v')
      await page.keyboard.type(over)
      await expect(mode(page)).toContainText('V-BLOCK')
      await page.keyboard.type(put)
      await text(page).toBe(read)
      await expect(mode(page)).toContainText('NORMAL')
      await page.keyboard.press('u')
      await text(page).toBe(GRID)
    }
  })

test('after a block is put over another, p puts what was there, and P what was copied', async ({
  page,
}) => {
  await open(page, LINUX, GRID)
  const put = async (keys: string) => {
    await page.keyboard.press('Control+v')
    await page.keyboard.type('jygg02l')
    await page.keyboard.press('Control+v')
    await page.keyboard.type(keys)
  }
  await put('jp')
  await expect(mode(page)).toContainText('Ln 1, Col 3')
  await page.keyboard.type('0p')
  await text(page).toBe('acbad\negfeh\nijkl\nmnop')
  await page.keyboard.type('uugg0')
  await text(page).toBe(GRID)
  await put('jP')
  await page.keyboard.type('0p')
  await text(page).toBe('aabad\neefeh\nijkl\nmnop')
})

test('a copied block is put over letters, and over whole lines as lines of its own', async ({
  page,
}) => {
  await open(page, LINUX, GRID)
  const put = async (keys: string, read: string) => {
    await page.keyboard.type('gg0')
    await page.keyboard.press('Control+v')
    await page.keyboard.type(`jy${keys}`)
    await text(page).toBe(read)
    await page.keyboard.press('u')
    await text(page).toBe(GRID)
  }
  await put('jlvjp', 'abcd\neakl\nmenop')
  await put('jVp', 'abcd\na\ne\nijkl\nmnop')
  await put('GVp', 'abcd\nefgh\nijkl\na\ne')
  await put('jlvj2p', 'abcd\neaakl\nmeenop')
  await put('jV2p', 'abcd\na\ne\na\ne\nijkl\nmnop')
  // Text that is no block goes over a selection as it did.
  await page.keyboard.type('gg0yljlvlp')
  await text(page).toBe('abcd\neah\nijkl\nmnop')
})

/** What Vim itself makes of each: a text, the keys (`^V` the visual block), and what is left. */
const AS_VIM: readonly [what: string, body: string, keys: string, read: string][] = [
  ['D of a block one column wide', 'ab\ncd\nef', 'l^VjD', 'a\nc\nef'],
  ['D of a block drawn leftwards', 'abcd\nefgh\nijkl', 'lll^VjhD', 'ab\nef\nijkl'],
  ['C of a block with a short line', 'abcd\nefgh\nij', 'l^VjjCX', 'aX\neX\niX'],
  ['J of a block', 'ab\ncd\nef\ngh', 'l^VjjJ', 'ab cd ef\ngh'],
  ['gJ of a block', 'ab\ncd\nef', 'l^VjgJ', 'abcd\nef'],
  ['J of one line selected', 'ab\ncd\nef', 'VJ', 'ab cd\nef'],
  ['I passes over what is too short', 'abcd\ne\n\nijkl', 'll^VjjjIX', 'abXcd\ne\n\nijXkl'],
  ['I on a line that just reaches', 'abcd\nef\n\nijkl', 'll^VjjjIX', 'abXcd\nefX\n\nijXkl'],
  ['c passes over what is too short', 'abcd\ne\n\nijkl', 'll^VjjjcX', 'abXd\ne\n\nijXl'],
  ['I down empty lines from the edge', 'ab\n\n\ncd', '^VjjjIX', 'Xab\nX\nX\nXcd'],
  ['p of a word', 'ZZ abcd\nefghij\ni\nijklmn', 'yewl^Vjjjp', 'ZZ aZZcd\nefghZZj\ni\nijklZZn'],
  ['2p of a word', 'ZZ abcd\nefghij\nijklmn', 'yewl^Vjj2p', 'ZZ aZZZZcd\nefghZZZZj\nijklZZZZn'],
  ['p of a line', 'top\nabcd\nefgh\nijkl', 'yyjl^Vjp', 'top\nacd\negh\ntop\nijkl'],
  ['P of a line', 'top\nabcd\nefgh\nijkl', 'yyjl^VjP', 'top\ntop\nacd\negh\nijkl'],
  ['p of letters over two lines', 'to\nabcd\nefgh', 'vjyjl^Vjp', 'to\nato\nacd\negh'],
  ['a count before a register', 'ab cd', '"ayw2"ap', 'aab ab b cd'],
  ['a count on each side of it', 'ab cd', '"ayw2"a3p', 'aab ab ab ab ab ab b cd'],
  ['a count before a register, for d', 'a\nb\nc\nd', '2"add', 'c\nd'],
  ['. after p over letters', 'ZZ abcd efgh', 'yewvlpw.', 'ZZ ZZcd gh'],
  ['p after that puts what it took', 'ZZ abcd efgh', 'yewvlpw.p', 'ZZ ZZcd gefh'],
  ['. after P over letters', 'ZZ abcd efgh', 'yewvlPw.p', 'ZZ ZZcd gZZh'],
  ['. with a count after p', 'ZZ abcd efgh', 'yewvlpw3.', 'ZZ ZZcd gh'],
  ['. after p over two lines', 'ZZ abcd\nmnop q\nabcd\nmnop q\nz', 'yewvjpj0.', 'ZZ ZZ q\n q\nz'],
  ['. after p over a line', 'ab\ncd\nef\ngh', 'yyjVpj.', 'ab\nab\ngh'],
  [
    '. after p over a block',
    'ZZ abcd\nmnopqr\nabcd\nefgh\ni',
    'yew^Vjlpjj0.',
    'ZZ ZZcd\nmnoZZr\ncd\ngh\ni',
  ],
  ['Enter in VISUAL moves down', 'one\n\ntwo', 'jj$v⏎', 'one\n\ntwo'],
  ['Enter in VISUAL takes the line’s first letter', 'abc\n def\ng', 'v⏎d', 'ef\ng'],
]

test('a selection is changed as Vim changes it, and u takes it back', async ({ page }) => {
  test.slow()
  await open(page, MAC, GRID)
  const made = async (body: string) =>
    (await apiPost<{ id: string }>(page, '/notes', { title: 'Next', body })).id
  for (const [what, body, keys, read] of AS_VIM) {
    await page.goto(`/notes/${await made(body)}`)
    await note(page).focus()
    await expect(mode(page)).toContainText('NORMAL')
    await page.keyboard.type('gg0')
    for (const key of keys.split(/(\^V|⏎)/))
      if (key === '^V') await page.keyboard.press('Control+v')
      else if (key === '⏎') await page.keyboard.press('Enter')
      else await page.keyboard.type(key)
    await page.keyboard.press('Escape')
    await expect.poll(() => editorText(note(page)), what).toBe(read)
    if (read === body) continue
    // What is typed after a change is a step of its own.
    await page.keyboard.type('uuu')
    await expect.poll(() => editorText(note(page)), `${what}, u`).toBe(body)
  }
})

for (const leave of ['Escape', 'Control+[']) {
  test(`gv after ${leave} takes the same lines, block or letters again`, async ({ page }) => {
    await open(page, LINUX, GRID)
    const again = async (key: string, move: string, says: string, read: string) => {
      await page.keyboard.type('gg0l')
      await page.keyboard.press(key)
      await page.keyboard.type(move)
      await expect(mode(page)).toContainText(says)
      await page.keyboard.press(leave)
      await expect(mode(page)).toContainText('NORMAL')
      await page.keyboard.type('Ggv')
      await expect(mode(page)).toContainText(says)
      await expect(mode(page)).toContainText('2 lines')
      await page.keyboard.press('d')
      await text(page).toBe(read)
      await page.keyboard.press('u')
      await text(page).toBe(GRID)
    }
    await again('Shift+V', 'j', 'V-LINE', 'ijkl\nmnop')
    await again('Control+v', 'jl', 'V-BLOCK', 'ad\neh\nijkl\nmnop')
    await again('v', 'j', 'VISUAL', 'agh\nijkl\nmnop')
  })

  test(`${leave} out of INSERT steps left once; . and gi go on from there`, async ({ page }) => {
    await open(page, LINUX, GRID)
    await page.keyboard.type('2lixy')
    await expect(mode(page)).toContainText('INSERT')
    await page.keyboard.press(leave)
    await expect(mode(page)).toContainText('NORMAL')
    await expect(mode(page)).toContainText('Ln 1, Col 4')
    await page.keyboard.type('j.')
    await text(page).toBe('abxycd\nefgxyh\nijkl\nmnop')
    await expect(mode(page)).toContainText('Ln 2, Col 5')
    await page.keyboard.type('gggiz')
    await page.keyboard.press(leave)
    await text(page).toBe('abxycd\nefgxyzh\nijkl\nmnop')
    await expect(mode(page)).toContainText('Ln 2, Col 6')
  })
}

test('a block copied to the clipboard is put over a block and over lines', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await open(page, LINUX, GRID)
  await page.keyboard.press('Control+v')
  await page.keyboard.type('j"+ygg02l')
  await page.keyboard.press('Control+v')
  await page.keyboard.type('j"+p')
  await text(page).toBe('abad\nefeh\nijkl\nmnop')
  await page.keyboard.press('u')
  await text(page).toBe(GRID)
  await page.keyboard.type('ggjV"+p')
  await text(page).toBe('abcd\na\ne\nijkl\nmnop')
})

test('what another program copied since is put as it is, not as the block it took the place of', async ({
  page,
}) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await open(page, LINUX, GRID)
  const other = (said: string) => page.evaluate((t) => navigator.clipboard.writeText(t), said)
  await page.keyboard.press('Control+v')
  await page.keyboard.type('j"+y')
  await other('one\ntwo')
  await page.keyboard.type('gg0"+p')
  await text(page).toBe('aone\ntwobcd\nefgh\nijkl\nmnop')
  await page.keyboard.press('u')
  await text(page).toBe(GRID)
  // After a whole line was copied here, words are words: none of their letters is lost.
  await page.keyboard.type('gg0"+yy')
  await other('one')
  await page.keyboard.type('"+p')
  await text(page).toBe('aonebcd\nefgh\nijkl\nmnop')
})

test('a copied block is put in NORMAL as many times as asked, each line kept to its column', async ({
  page,
}) => {
  await open(page, LINUX, GRID)
  const put = async (keys: string, read: string, at: string) => {
    await page.keyboard.type('gg0')
    await page.keyboard.press('Control+v')
    await page.keyboard.type(`jly${keys}`)
    await text(page).toBe(read)
    await expect(mode(page)).toContainText(at)
    await page.keyboard.press('u')
    await text(page).toBe(GRID)
  }
  await put('p', 'aabbcd\neeffgh\nijkl\nmnop', 'Ln 1, Col 2')
  await put('2p', 'aababbcd\neefeffgh\nijkl\nmnop', 'Ln 1, Col 2')
  await put('2P', 'abababcd\nefefefgh\nijkl\nmnop', 'Ln 1, Col 1')
  await put('$2p', 'abcdabab\nefghefef\nijkl\nmnop', 'Ln 1, Col 5')
  await put('G2p', 'abcd\nefgh\nijkl\nmababnop\n efef', 'Ln 4, Col 2')
})

test('a block of uneven lines is filled out where text follows, and not at a line’s end', async ({
  page,
}) => {
  const uneven = 'abcd\nef\nijkl\nm'
  await open(page, LINUX, uneven)
  const put = async (keys: string, read: string) => {
    await page.keyboard.type('gg0')
    await page.keyboard.press('Control+v')
    await page.keyboard.type(`jj$y${keys}`)
    await text(page).toBe(read)
    await page.keyboard.press('u')
    await text(page).toBe(uneven)
  }
  await put('gg0P', 'abcdabcd\nef  ef\nijklijkl\nm')
  await put('gg02P', 'abcdabcdabcd\nef  ef  ef\nijklijklijkl\nm')
  await put('gg$2p', 'abcdabcdabcd\nef  ef  ef\nijklijklijkl\nm')
  await put('gg0lvp', 'aabcdcd\neef  f\niijkljkl\nm')
})

test('. after a block is put puts it again, and over a selection takes as much, as Vim does', async ({
  page,
}) => {
  await open(page, LINUX, GRID)
  await page.keyboard.press('Control+v')
  await page.keyboard.type('jyp')
  await text(page).toBe('aabcd\neefgh\nijkl\nmnop')
  await page.keyboard.type('.')
  await text(page).toBe('aaabcd\neeefgh\nijkl\nmnop')
  await page.keyboard.type('uugg0')
  await text(page).toBe(GRID)

  // Over a selection, `.` takes as much and puts nothing: what it took is what `p` puts next.
  await page.keyboard.type('2l')
  await page.keyboard.press('Control+v')
  await page.keyboard.type('jp')
  await text(page).toBe('abad\nefeh\nijkl\nmnop')
  await page.keyboard.type('0.')
  await text(page).toBe('bad\nfeh\nijkl\nmnop')
  await page.keyboard.type('0p')
  await text(page).toBe('baad\nfeeh\nijkl\nmnop')
})

/** The clipboard, answered when the test says so: with the block copied, or not at all. */
async function holdClipboard(page: Page) {
  await page.evaluate(() => {
    const asked = new Promise<string>((yes, no) =>
      Object.assign(window, { clipboardSays: yes, clipboardRefuses: () => no(new Error('no')) }),
    )
    Object.defineProperty(navigator, 'clipboard', {
      value: { readText: () => asked, writeText: () => Promise.resolve() },
    })
  })
  type Held = { clipboardSays: (text: string) => void; clipboardRefuses: () => void }
  return {
    answer: () => page.evaluate(() => (window as unknown as Held).clipboardSays('a\ne')),
    refuse: () => page.evaluate(() => (window as unknown as Held).clipboardRefuses()),
  }
}

test.describe('a block put from a clipboard that is slow or refused', () => {
  const ask = async (page: Page, over: 'Control+v' | 'Shift+V') => {
    const id = await open(page, LINUX, GRID)
    const clipboard = await holdClipboard(page)
    await page.keyboard.press('Control+v')
    await page.keyboard.type('j"+ygg02l')
    await page.keyboard.press(over)
    await page.keyboard.type('j"+p')
    return { id, clipboard }
  }
  const SAYS = { 'Control+v': 'V-BLOCK', 'Shift+V': 'V-LINE' } as const

  for (const over of ['Control+v', 'Shift+V'] as const) {
    test(`refused, over ${SAYS[over]}: nothing changes`, async ({ page }) => {
      const errors: Error[] = []
      page.on('pageerror', (e) => errors.push(e))
      const { clipboard } = await ask(page, over)
      await clipboard.refuse()
      await expect(mode(page)).toContainText(SAYS[over])
      await text(page).toBe(GRID)
      // The selection is still there, and is what `d` takes.
      await page.keyboard.press('d')
      await text(page).toBe(over === 'Shift+V' ? 'ijkl\nmnop' : 'abd\nefh\nijkl\nmnop')
      expect(errors).toEqual([])
    })

    test(`slow, over ${SAYS[over]}: put over the selection as it is by then`, async ({ page }) => {
      const { id, clipboard } = await ask(page, over)
      await text(page).toBe(GRID)
      const res = await page.request.patch(`/api/v1/notes/${id}`, {
        headers: WEB,
        data: { body: `new\nnewer\n${GRID}` },
      })
      expect(res.ok()).toBe(true)
      await comeBackAndRead(page, /\/api\/v1\/notes(\?limit=\d+)?$/)
      await text(page).toBe(`new\nnewer\n${GRID}`)
      await expect(mode(page)).toContainText(SAYS[over])
      await clipboard.answer()
      await text(page).toBe(
        over === 'Shift+V' ? 'new\nnewer\na\ne\nijkl\nmnop' : 'new\nnewer\nabad\nefeh\nijkl\nmnop',
      )
      await expect(mode(page)).toContainText('NORMAL')
    })
  }

  test('answered with the selection given up, it changes nothing', async ({ page }) => {
    const { clipboard } = await ask(page, 'Control+v')
    await page.keyboard.press('Escape')
    await expect(mode(page)).toContainText('NORMAL')
    await clipboard.answer()
    await page.keyboard.type('x')
    // Only the `x`, where the cursor was left.
    await text(page).toBe('abcd\nefh\nijkl\nmnop')
  })
})
