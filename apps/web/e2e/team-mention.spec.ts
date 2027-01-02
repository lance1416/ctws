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
