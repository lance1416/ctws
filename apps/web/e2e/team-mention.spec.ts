import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Locator, type Page } from '@playwright/test'
import { joinTeam, nameAccount, registerFreshUser, sidewaysScroll, test, WEB } from './helpers'
import { PHONE } from './targets'
import { aTeam } from './teamPage'

// “@” in a text of a team offers its members. A member there is a name: no link, and nobody is told.
test.use({ timezoneId: 'Europe/London', viewport: { width: 1440, height: 900 } })

type Asks = <T = { id: string }>(method: string, path: string, data?: object) => Promise<T>
const asking =
  (page: Page, team: string | null): Asks =>
  async <T>(method: string, path: string, data?: object) => {
    const res = await page.request.fetch(`/api/v1${path}`, {
      method,
      headers: { ...WEB, ...(team ? { [WORKSPACE_HEADER]: team } : {}) },
      ...(data ? { data } : {}),
    })
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true)
    return (res.status() === 204 ? undefined : await res.json()) as T
  }

/** Robin's team, with a task, a note and a meeting that “ma” finds, and its members' ids. */
async function harbour(page: Page, newPage: () => Promise<Page>) {
  const { team } = await aTeam(page, newPage)
  const robin = asking(page, team)
  const members = await robin<{ id: string; name: string }[]>('GET', '/teams/this/members')
  const idOf = (name: string) => members.find((m) => m.name.startsWith(name))!.id
  const { projects } = await robin<{ projects: { id: string }[] }>('GET', '/projects')
  await robin('POST', '/tasks', { projectId: projects[0]!.id, title: 'Sketch the map' })
  await robin('POST', '/notes', { title: 'How to make a build', body: 'x' })
  return { team, robin, idOf }
}

const lines = (page: Page) => page.locator('[data-markdown-editor] .cm-line')
const editor = (page: Page) => page.getByRole('textbox', { name: 'Note' })
const options = (page: Page) => page.getByRole('listbox').getByRole('option')
const named = (page: Page) => page.locator('[data-markdown-editor] .cm-md-member')

async function openNote(page: Page, ask: Asks, home: string, body: string, title = 'Playtest') {
  const { id } = await ask('POST', '/notes', { title, body })
  await page.goto(`${home}/notes/${id}`)
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  const stored = async () => (await ask<{ body: string }>('GET', `/notes/${id}`)).body
  return { id, stored }
}

/** At the end of the line that is there, where the writing goes on. */
async function write(page: Page, text: string) {
  await lines(page).last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(text)
}

/** The list takes no Enter in its first moments open, so a quick one is not a pick by mistake. */
async function enter(page: Page) {
  await page.waitForTimeout(100)
  await page.keyboard.press('Enter')
}

const headings = (list: Locator) => list.locator('completion-section')

test('offers the members first, then the things of the team, and writes a name', async ({
  page,
  newContext,
}) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  const { id, stored } = await openNote(page, robin, `/t/${team}`, 'Ask ')
  await write(page, '@ma')
  await expect(options(page).first()).toHaveText(/Maya Lindqvist$/)
  await expect(headings(page.getByRole('listbox'))).toHaveText(['Members', 'Tasks', 'Notes'])
  await expect(options(page).filter({ hasText: /Sketch the map|How to make a build/ })).toHaveCount(
    2,
  )
  // No row is out of sight while the window has the room.
  const list = page.getByRole('listbox')
  expect(await list.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0)
  await enter(page)
  await page.keyboard.type('first')
  const body = `Ask [@Maya Lindqvist](ctws://member/${idOf('Maya')}) first`
  await expect.poll(stored).toBe(body)

  // The same words on the cursor's line and off it, and a press on them goes nowhere.
  await expect(named(page)).toHaveText('@Maya Lindqvist')
  await expect(lines(page).first()).toHaveText('Ask @Maya Lindqvist first')
  await page.keyboard.press('Enter')
  await expect(lines(page).first()).toHaveText('Ask @Maya Lindqvist first')
  const before = page.url()
  await named(page).click()
  await expect(editor(page)).toBeFocused()
  await expect(named(page)).not.toHaveCSS('cursor', 'pointer')
  expect(page.url()).toBe(before)
  await expect(page.locator('[data-mention], .cm-md-link, .cm-md-open')).toHaveCount(0)

  // Nothing is connected by it.
  const of = await robin<{ groups: unknown[] }>('GET', `/relations?type=note&id=${id}`)
  expect(of.groups).toEqual([])
})

test('in a low window the list stays inside it, its last row in reach', async ({
  page,
  newContext,
}) => {
  const { team, robin } = await harbour(page, async () => (await newContext()).newPage())
  for (const n of [1, 2, 3, 4]) await robin('POST', '/notes', { title: `Map ${n}`, body: 'x' })
  await page.setViewportSize({ width: 1440, height: 420 })
  await openNote(page, robin, `/t/${team}`, 'Ask ')
  await write(page, '@ma')
  await expect(page.locator('.cm-tooltip-autocomplete')).toBeInViewport({ ratio: 1 })
  await page.waitForTimeout(100)
  await page.keyboard.press('ArrowUp')
  await expect(options(page).last()).toHaveAttribute('aria-selected', 'true')
  await expect(options(page).last()).toBeInViewport({ ratio: 1 })
})

test('an empty note says that a member can be named', async ({ page, newContext }) => {
  const { team, robin } = await harbour(page, async () => (await newContext()).newPage())
  await openNote(page, robin, `/t/${team}`, '')
  await expect(editor(page)).toContainText('@ names a member, a task or a meeting.')
  await openNote(page, asking(page, null), '', '')
  await expect(editor(page)).toContainText('@ names a person.')
})

test('a name stays when the person leaves, and is not offered any more', async ({
  page,
  newContext,
}) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  const { projects } = await robin<{ projects: { id: string }[] }>('GET', '/projects')
  const text = `[@Maya Lindqvist](ctws://member/${idOf('Maya')}) brings the build`
  const task = await robin('POST', '/tasks', {
    projectId: projects[0]!.id,
    title: 'Playtest day',
    notes: text,
  })
  await robin('DELETE', `/teams/this/members/${idOf('Maya')}`)
  await openNote(page, robin, `/t/${team}`, `${text}\n\nAsk `)
  await expect(named(page)).toHaveText('@Maya Lindqvist')
  await write(page, '@ma')
  await expect(options(page).first()).toHaveText(/Sketch the map$/)
  await expect(headings(page.getByRole('listbox'))).toHaveText(['Tasks', 'Notes'])
  await page.goto(`/t/${team}/tasks/${task.id}`)
  await expect(page.getByText('@Maya Lindqvist brings the build')).toBeVisible()
})

test('a private note offers no member, and a team no person of one’s own', async ({
  page,
  newContext,
}) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  const own = asking(page, null)
  await own('POST', '/people', { givenName: 'Marta', familyName: 'Reyes' })
  const asked: string[] = []
  page.on('request', (r) => asked.push(new URL(r.url()).pathname))
  // An address of a member that came in with a pasted text is the name there too.
  const pasted = `From [@Maya Lindqvist](ctws://member/${idOf('Maya')}).`
  await openNote(page, own, '', `${pasted}\n\nAsk `)
  await expect(named(page)).toHaveText('@Maya Lindqvist')
  await write(page, '@ma')
  await expect(options(page).first()).toHaveText(/Marta Reyes$/)
  await expect(options(page).filter({ hasText: 'Maya' })).toHaveCount(0)
  await expect(headings(page.getByRole('listbox')).first()).toHaveText('People')
  expect(asked.filter((path) => path.endsWith('/members'))).toEqual([])

  await openNote(page, robin, `/t/${team}`, 'Ask ')
  await write(page, '@mar')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await page.keyboard.press('Backspace')
  await expect(options(page).first()).toHaveText(/Maya Lindqvist$/)
  await expect(options(page).filter({ hasText: 'Marta' })).toHaveCount(0)
})

test('two of one name are told apart, and names with brackets are kept whole', async ({
  page,
  newContext,
}) => {
  const { team, robin } = await harbour(page, async () => (await newContext()).newPage())
  for (const [name, timezone] of [
    ['Alex Kim', 'America/New_York'],
    ['Alex Kim', 'Asia/Seoul'],
    ['Zed [art](x)]', 'Asia/Seoul'],
  ] as const) {
    const other = await (await newContext()).newPage()
    await registerFreshUser(other, '/')
    await nameAccount(other, name)
    await other.request.patch('/api/v1/auth/me', { headers: WEB, data: { timezone } })
    await joinTeam(other, team, '2027-01-09T10:00:00Z')
  }
  type Member = { id: string; name: string; timezone: string }
  const all = await robin<Member[]>('GET', '/teams/this/members')
  const seoul = all.find((m) => m.name === 'Alex Kim' && m.timezone === 'Asia/Seoul')!
  const zed = all.find((m) => m.name.startsWith('Zed'))!
  const { stored } = await openNote(page, robin, `/t/${team}`, 'Ask ')
  await write(page, '@alex')
  await expect(options(page)).toHaveText([/Alex KimNew York$/, /Alex KimSeoul$/])
  await page.waitForTimeout(100)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.keyboard.type('and @zed')
  await expect(options(page)).toHaveCount(1)
  await enter(page)
  const first = `Ask [@Alex Kim](ctws://member/${seoul.id}) and `
  await expect.poll(stored).toBe(String.raw`${first}[@Zed \[art\](x)\]](ctws://member/${zed.id}) `)
  await page.keyboard.press('Enter')
  await expect(lines(page).first()).toHaveText('Ask @Alex Kim and @Zed [art](x)]')
  // Oneself is said to be.
  await page.keyboard.type('@robin')
  await expect(options(page)).toHaveText([/Robin HaleYou$/])
})

test('found in the search and in Recently deleted by the name, not the address', async ({
  page,
  newContext,
}) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  const body = `[@苏晴](ctws://member/${idOf('苏晴')}) has the keys`
  const { id } = await robin('POST', '/notes', { title: null, body })
  type Found = { groups: { type: string; items: { title: string }[] }[] }
  const q = encodeURIComponent('苏晴 has')
  const found = await robin<Found>('GET', `/search?q=${q}&notes=true`)
  expect(found.groups.flatMap((g) => g.items.map((i) => i.title))).toEqual(['@苏晴 has the keys'])
  await robin('DELETE', `/notes/${id}`)
  await page.goto(`/t/${team}/settings/deleted`)
  await expect(page.locator('[data-deletion]')).toContainText('@苏晴 has the keys')
  await page.getByRole('button', { name: 'Restore @苏晴 has the keys' }).click()
  await expect
    .poll(async () =>
      (
        await page.request.get(`/api/v1/notes/${id}`, {
          headers: { ...WEB, [WORKSPACE_HEADER]: team },
        })
      ).status(),
    )
    .toBe(200)
  expect((await robin<{ body: string }>('GET', `/notes/${id}`)).body).toBe(body)
})

test('in the text box, as the editor could not be had', async ({ page, newContext }) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  await page.route(/MarkdownEditor/, (r) => r.abort())
  const { id } = await robin('POST', '/notes', { title: 'Playtest', body: 'Ask ' })
  await page.goto(`/t/${team}/notes/${id}`)
  const box = page.locator('textarea').and(page.getByRole('textbox', { name: 'Note' }))
  await box.press('End')
  await box.pressSequentially('@ma')
  const list = page.getByRole('listbox', { name: 'Mention' })
  await expect(list).toContainText(/^Members.*Maya Lindqvist.*Tasks.*Sketch the map.*Notes/)
  await box.press('Enter')
  await expect(box).toHaveValue('Ask @Maya Lindqvist ')
  await expect
    .poll(async () => (await robin<{ body: string }>('GET', `/notes/${id}`)).body)
    .toBe(`Ask [@Maya Lindqvist](ctws://member/${idOf('Maya')}) `)
})

test('with vim’s keys: chosen in INSERT, and dw takes none of the address', async ({
  page,
  newContext,
}) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  await asking(page, null)('PATCH', '/auth/me', { vimKeys: true })
  const { stored } = await openNote(page, robin, `/t/${team}`, 'Ask ')
  const mode = page.locator('footer[aria-label="Status"] [data-vim-mode]')
  await lines(page).last().click()
  await expect(mode).toContainText('NORMAL')
  await page.keyboard.press('A')
  await expect(mode).toContainText('INSERT')
  await page.keyboard.type('@ma')
  await expect(options(page).first()).toHaveText(/Maya Lindqvist$/)
  await enter(page)
  await page.keyboard.type('now')
  const body = `Ask [@Maya Lindqvist](ctws://member/${idOf('Maya')}) now`
  await expect.poll(stored).toBe(body)
  await page.keyboard.press('Escape')
  await expect(mode).toContainText('NORMAL')
  await page.keyboard.press('0')
  await page.keyboard.press('d')
  await page.keyboard.press('w')
  await expect.poll(stored).toBe(body.replace('Ask ', ''))
  await expect(named(page)).toHaveText('@Maya Lindqvist')
})

test('Backspace, Delete and the keys for a word take a name whole, and Undo has it back', async ({
  page,
  newContext,
}) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  const maya = `[@Maya Lindqvist](ctws://member/${idOf('Maya')})`
  const { stored } = await openNote(page, robin, `/t/${team}`, `${maya} and`)
  const keys = async (...all: string[]) => {
    for (const key of all) await page.keyboard.press(key)
  }
  // At the start of the line and of the text, then at the end of both, chosen from the list.
  await lines(page).last().click()
  await keys('Home', 'Delete')
  await expect(lines(page).first()).toHaveText(' and')
  await keys('ControlOrMeta+z')
  await expect(lines(page).first()).toHaveText('@Maya Lindqvist and')
  await keys('End')
  await page.keyboard.type(' @ma')
  await expect(options(page).first()).toHaveText(/Maya Lindqvist$/)
  await enter(page)
  await expect(lines(page).first()).toHaveText('@Maya Lindqvist and @Maya Lindqvist ')
  await keys('Backspace', 'Backspace')
  await expect(lines(page).first()).toHaveText('@Maya Lindqvist and ')
  await keys('ControlOrMeta+z')
  await expect(named(page)).toHaveCount(2)
  await expect.poll(stored).toBe(`${maya} and ${maya}`)
  await keys('ControlOrMeta+Backspace')
  await expect.poll(stored).toBe(`${maya} and `)

  // Out of its words by an arrow, the cursor looks to be before or after it, and is taken to be.
  await keys('Home', 'ArrowRight', 'ArrowLeft', 'Backspace', 'End')
  await page.keyboard.type('so')
  await expect.poll(stored).toBe(`${maya} and so`)
  for (let i = 0; i <= ' and so'.length; i++) await keys('ArrowLeft')
  await keys('Backspace')
  await expect.poll(stored).toBe(' and so')
})

test('a name cut by a part of it, or by its words alone, is pasted whole', async ({
  page,
  newContext,
}) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  const maya = `[@Maya Lindqvist](ctws://member/${idOf('Maya')})`
  const { stored } = await openNote(page, robin, `/t/${team}`, `Ask ${maya} now`)
  const cut = async (from: number, letters: number) => {
    await page.keyboard.press('Home')
    for (let i = 0; i < from; i++) await page.keyboard.press('ArrowRight')
    for (let i = 0; i < letters; i++) await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('ControlOrMeta+x')
  }
  await lines(page).last().click()
  // From “k” into the name.
  await cut(2, 8)
  await expect(lines(page).first()).toHaveText('As now')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(lines(page).first()).toHaveText('Ask @Maya Lindqvist now')
  await page.keyboard.press('End')
  await page.keyboard.press('ControlOrMeta+v')
  await expect.poll(stored).toBe(`Ask ${maya} nowk ${maya}`)
  // Its words and nothing else.
  await cut(4, '@Maya Lindqvist'.length + 1)
  await page.keyboard.press('End')
  await page.keyboard.press('ControlOrMeta+v')
  await expect.poll(stored).toBe(`Ask  nowk ${maya}${maya}`)
})

/** The cursor `n` letters from the start of the line, as the line is drawn with a name in it. */
async function lettersIn(page: Page, n: number, key = 'ArrowRight') {
  await page.keyboard.press('Home')
  for (let i = 0; i < n; i++) await page.keyboard.press(key)
}

test('letters typed at either edge of a whole name go beside it', async ({ page, newContext }) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  const maya = `[@Maya Lindqvist](ctws://member/${idOf('Maya')})`
  const { stored } = await openNote(page, robin, `/t/${team}`, maya)
  await lines(page).last().click()
  await page.keyboard.press('End')
  await page.keyboard.type('now')
  await expect.poll(stored).toBe(`${maya}now`)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(stored).toBe(maya)
  // Out of the name by the arrows, to its end and to its start.
  await page.keyboard.press('End')
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowLeft']) await page.keyboard.press(key)
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight']) await page.keyboard.press(key)
  await page.keyboard.type('!')
  await expect.poll(stored).toBe(`${maya}!`)
  await lettersIn(page, 1)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('So ')
  await expect.poll(stored).toBe(`So ${maya}!`)
  // A press just beside it.
  const box = (await named(page).boundingBox())!
  await page.mouse.click(box.x + box.width - 1, box.y + box.height / 2)
  await page.keyboard.type('?')
  await expect.poll(stored).toBe(`So ${maya}?!`)
  await page.mouse.click(box.x + 1, box.y + box.height / 2)
  await page.keyboard.type('x')
  await expect.poll(stored).toBe(`So x${maya}?!`)
  // Enter there breaks the line, not the mention.
  await page.keyboard.press('End')
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowLeft']) await page.keyboard.press(key)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect.poll(stored).toBe(`So x${maya}\n?!`)
})

test('typed or pasted over a part of a whole name, all of it is replaced', async ({
  page,
  newContext,
}) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  const maya = `[@Maya Lindqvist](ctws://member/${idOf('Maya')})`
  const { stored } = await openNote(page, robin, `/t/${team}`, `Ask ${maya} now`)
  await lines(page).last().click()
  await lettersIn(page, 2)
  for (let i = 0; i < 8; i++) await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.type('k them')
  await expect.poll(stored).toBe('Ask them now')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(stored).toBe(`Ask ${maya} now`)
  // From the end of the line into the name, over it what “As” was copied as.
  await lettersIn(page, 2, 'Shift+ArrowRight')
  await page.keyboard.press('ControlOrMeta+c')
  await page.keyboard.press('End')
  for (let i = 0; i < 8; i++) await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('ControlOrMeta+v')
  await expect.poll(stored).toBe('Ask As')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(stored).toBe(`Ask ${maya} now`)
})

test('letters inside a name, and at the edge of a web link, stay where they are typed', async ({
  page,
  newContext,
}) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  const maya = `[@Maya Lindqvist](ctws://member/${idOf('Maya')})`
  const { stored } = await openNote(page, robin, `/t/${team}`, maya)
  await lines(page).last().click()
  await page.keyboard.press('End')
  for (const key of ['ArrowLeft', 'ArrowLeft']) await page.keyboard.press(key)
  await page.keyboard.type('x')
  await expect.poll(stored).toBe(maya.replace('vist', 'visxt'))
  // Its last word written anew is in the name to the last letter; Enter is after it.
  const box = (await named(page).boundingBox())!
  await page.mouse.dblclick(box.x + box.width - 20, box.y + box.height / 2)
  await page.keyboard.type('Berg')
  const berg = maya.replace('Lindqvist', 'Berg')
  await expect.poll(stored).toBe(berg)
  await page.keyboard.press('Enter')
  await page.keyboard.type('Hi')
  await expect.poll(stored).toBe(`${berg}\nHi`)

  const web = '[the site](https://example.com/a)'
  const link = await openNote(page, robin, `/t/${team}`, web)
  await lines(page).last().click()
  await lettersIn(page, '[the site'.length)
  await page.keyboard.type('s')
  await expect.poll(link.stored).toBe(web.replace('site', 'sites'))
})

test('letters an IME composes at either edge of a whole name go beside it', async ({
  page,
  newContext,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'composition is driven through Chromium’s protocol')
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  const maya = `[@Maya Lindqvist](ctws://member/${idOf('Maya')})`
  const { stored } = await openNote(page, robin, `/t/${team}`, maya)
  const cdp = await page.context().newCDPSession(page)
  const compose = async (...steps: string[]) => {
    // An IME’s key comes first, as 229.
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: 'Process',
      windowsVirtualKeyCode: 229,
    })
    for (const text of steps)
      await cdp.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      })
    await cdp.send('Input.insertText', { text: '三' })
  }
  await lines(page).last().click()
  await page.keyboard.press('End')
  await compose('s', 'sa', 'san')
  await expect.poll(stored).toBe(`${maya}三`)
  await lettersIn(page, 1)
  await page.keyboard.press('ArrowLeft')
  await compose('s', 'sa', 'san')
  await expect.poll(stored).toBe(`三${maya}三`)
  // Over the end of the name and the letter after it.
  await page.keyboard.press('End')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft')
  await compose('s', 'sa', 'san')
  await expect.poll(stored).toBe('三三')
})

test('with vim’s keys: INSERT at either edge writes beside a whole name', async ({
  page,
  newContext,
}) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  await asking(page, null)('PATCH', '/auth/me', { vimKeys: true })
  const maya = `[@Maya Lindqvist](ctws://member/${idOf('Maya')})`
  const { stored } = await openNote(page, robin, `/t/${team}`, maya)
  const mode = page.locator('footer[aria-label="Status"] [data-vim-mode]')
  await lines(page).last().click()
  await expect(mode).toContainText('NORMAL')
  await page.keyboard.press('I')
  await page.keyboard.type('So ')
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  await expect.poll(stored).toBe(`So ${maya}!`)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('?')
  await expect.poll(stored).toBe(`So ${maya}?!`)
  await page.keyboard.press('Escape')
  await page.keyboard.press('u')
  await expect.poll(stored).not.toBe(`So ${maya}?!`)
  await expect(named(page)).toHaveText('@Maya Lindqvist')
})

test('one Undo after choosing a name has the letters typed back', async ({ page, newContext }) => {
  const { team, robin } = await harbour(page, async () => (await newContext()).newPage())
  const { stored } = await openNote(page, robin, `/t/${team}`, 'Ask ')
  await write(page, '@ma')
  await expect(options(page).first()).toHaveText(/Maya Lindqvist$/)
  await enter(page)
  await expect(named(page)).toHaveCount(1)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(named(page)).toHaveCount(0)
  await expect.poll(stored).toBe('Ask @ma')
})

test('with vim’s keys: Backspace in INSERT takes a name whole, x only a letter', async ({
  page,
  newContext,
}) => {
  const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
  await asking(page, null)('PATCH', '/auth/me', { vimKeys: true })
  const maya = `[@Maya Lindqvist](ctws://member/${idOf('Maya')})`
  const { stored } = await openNote(page, robin, `/t/${team}`, `Ask ${maya}`)
  const mode = page.locator('footer[aria-label="Status"] [data-vim-mode]')
  await lines(page).last().click()
  await expect(mode).toContainText('NORMAL')
  await page.keyboard.press('0')
  for (const key of ['w', 'l', 'x']) await page.keyboard.press(key)
  const less = await expect.poll(stored).not.toBe(`Ask ${maya}`).then(stored)
  expect(less.length).toBe(`Ask ${maya}`.length - 1)
  await page.keyboard.press('A')
  await expect(mode).toContainText('INSERT')
  await page.keyboard.press('Backspace')
  await expect.poll(stored).toBe('Ask ')
  await page.keyboard.press('Escape')
  await page.keyboard.press('u')
  await expect.poll(stored).toBe(less)
})

const MEMBERS = '**/api/v1/teams/this/members'
/** The editor, and the text box where the editor could not be had. */
for (const where of ['editor', 'text box'] as const) {
  const begin = async (page: Page, newContext: () => Promise<Page>, body = 'Ask ') => {
    const { team, robin } = await harbour(page, newContext)
    if (where === 'text box') await page.route(/MarkdownEditor/, (r) => r.abort())
    const { id } = await robin('POST', '/notes', { title: 'Playtest', body })
    await page.goto(`/t/${team}/notes/${id}`)
    const box =
      where === 'editor'
        ? page.locator('[data-markdown-editor] .cm-content')
        : page.locator('textarea').and(page.getByRole('textbox', { name: 'Note' }))
    await box.click()
    await box.press('End')
  }

  test(`the things are offered where the members cannot be read, in the ${where}`, async ({
    page,
    newContext,
  }) => {
    await page.route(MEMBERS, (r) => r.fulfill({ status: 500, body: '{}' }))
    await begin(page, async () => (await newContext()).newPage())
    await page.keyboard.type('@ma')
    await expect(options(page)).toHaveText([/Sketch the map$/, /How to make a build$/])
  })

  test(`members that are long in coming hold no list up, in the ${where}`, async ({
    page,
    newContext,
  }) => {
    let answer = () => {}
    const held = new Promise<void>((done) => (answer = done))
    await page.route(MEMBERS, async (r) => {
      await held
      await r.continue()
    })
    await begin(page, async () => (await newContext()).newPage())
    await page.keyboard.type('@m')
    await expect(options(page)).toHaveText([/Sketch the map$/, /How to make a build$/])
    // There at last: no row moves under a press, and the next letter has them.
    const there = page.waitForResponse(MEMBERS)
    answer()
    await there
    await page.waitForTimeout(300)
    await expect(options(page)).toHaveCount(2)
    await page.keyboard.type('a')
    await expect(options(page).first()).toHaveText(/Maya Lindqvist$/)
    await expect(options(page)).toHaveCount(3)
  })

  test(`members that are long in coming open a list of their own, in the ${where}`, async ({
    page,
    newContext,
  }) => {
    let answer = () => {}
    const held = new Promise<void>((done) => (answer = done))
    await page.route(MEMBERS, async (r) => {
      await held
      await r.continue()
    })
    await begin(page, async () => (await newContext()).newPage())
    await page.keyboard.type('@lindq')
    await page.waitForTimeout(1500)
    await expect(options(page)).toHaveCount(0)
    answer()
    // The note itself may be a second row by now, saved with these letters in it.
    await expect(options(page).first()).toHaveText(/Maya Lindqvist$/)
  })
}

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true })

  test('the list is in the window, and a tap writes the name', async ({ page, newContext }) => {
    const { team, robin, idOf } = await harbour(page, async () => (await newContext()).newPage())
    const { stored } = await openNote(page, robin, `/t/${team}`, 'The lights and the sound: ask ')
    await write(page, '@ma')
    const maya = options(page).filter({ hasText: 'Maya Lindqvist' })
    await expect(maya).toBeInViewport({ ratio: 1 })
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
    await page.waitForTimeout(100)
    await maya.click()
    await expect.poll(stored).toContain(`[@Maya Lindqvist](ctws://member/${idOf('Maya')}) `)
  })
})
