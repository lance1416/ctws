import { WORKSPACE_HEADER } from '@ctws/contracts'
import { type BrowserContext, expect, type Locator, type Page } from '@playwright/test'
import {
  apiPost,
  joinTeam,
  makeTeam,
  nameAccount,
  registerFreshUser,
  serverSaysNow,
  sidewaysScroll,
  taskMore,
  test as base,
  WEB,
} from './helpers'
import { ADDRESSES, AWAY, DIAGRAMS, FORMULAS, LINKS, MARKUP, NAMES, TEXT, TURNS } from './hostile'

// What one member writes runs nothing in the page of another, and asks nothing of another site. The
// page's security policy, which would stop both, is off: this is about the text alone. No link here
// is pressed: where each leads is read from the page.

const NOW = '2027-01-12T14:20:10Z'
const TODAY = '2027-01-12'

/** What ran, and what was asked of another site, in any page of the test. */
type Seen = { ran: string[]; asked: string[] }

const test = base.extend<{ seen: Seen; watched: BrowserContext }>({
  seen: async ({}, run) => {
    const seen: Seen = { ran: [], asked: [] }
    await run(seen)
    expect(seen).toEqual({ ran: [], asked: [] })
  },
  // Before the test's first page, which is of this context.
  watched: [
    async ({ context, seen }, run) => {
      await watch(context, seen)
      await run(context)
    },
    { auto: true },
  ],
})
test.use({ bypassCSP: true, timezoneId: 'UTC', viewport: { width: 1440, height: 900 } })

async function watch(context: BrowserContext, seen: Seen) {
  await context.exposeBinding('ran', (_source, what: unknown) => {
    seen.ran.push(String(what))
  })
  context.on('request', (r) => {
    const { protocol, hostname } = new URL(r.url())
    if (/^(https?|wss?):$/.test(protocol) && hostname !== 'localhost') seen.asked.push(r.url())
  })
  // Nothing leaves, whatever is asked.
  await context.route(
    (url) => /^https?:$/.test(url.protocol) && url.hostname !== 'localhost',
    (route) => route.abort(),
  )
}

/**
 * What of the page could run or lead somewhere it may not: a listener written as an attribute, an
 * element that runs or brings in another page, and an address that is not one of the web, a letter,
 * a call or CTWS itself. Also the signs that turn the writing round, outside of a text that is read, which
 * has a block of its own and turns nothing beside it.
 */
const faults = (page: Page) =>
  page.evaluate((turns) => {
    const found: string[] = []
    const own = location.origin
    for (const el of document.querySelectorAll('*')) {
      const tag = el.tagName.toLowerCase()
      if (/^(iframe|object|embed|base|form\[action\]|foreignobject|math:script)$/.test(tag))
        found.push(tag)
      if (tag === 'script' && !el.closest('head') && !(el as HTMLScriptElement).src.startsWith(own))
        found.push('script')
      for (const { name, value } of el.attributes) {
        if (/^on/i.test(name) || name === 'srcdoc') found.push(`${tag} ${name}=${value}`)
        if (value.includes(turns)) found.push(`${tag} ${name} is turned`)
        if (!/^(href|xlink:href|src|srcset|action|formaction|data|poster|ping)$/i.test(name))
          continue
        const { protocol, origin } = new URL(value, location.href)
        const isLink = tag === 'a' && /href$/.test(name)
        const good = isLink
          ? /^(https?|mailto|tel|sms):$/.test(protocol)
          : /^(data|blob):$/.test(protocol) || origin === own
        if (!good) found.push(`${tag} ${name}=${value}`)
      }
    }
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let at = texts.nextNode(); at; at = texts.nextNode())
      if (
        at.nodeValue!.includes(turns) &&
        !at.parentElement!.closest(
          '[data-note-md], [data-markdown-editor], .whitespace-pre-wrap, .line-clamp-3',
        )
      )
        found.push(`turned: ${at.nodeValue!.slice(0, 80)}`)
    if (document.title.includes(turns)) found.push('the title is turned')
    return found
  }, TURNS)

/** The page has come, with what it reads, and nothing in it is at fault. */
async function isHarmless(page: Page, where: string) {
  await page.waitForLoadState('networkidle')
  expect(await faults(page), where).toEqual([])
}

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

/** A team whose owner means harm, by every name in it too, and `page`, signed in as a member. */
async function foreignTeam(page: Page, newContext: () => Promise<BrowserContext>, seen: Seen) {
  const context = await newContext()
  await watch(context, seen)
  const other = await context.newPage()
  await registerFreshUser(other, '/')
  const team = await makeTeam(other)
  const write = asking(other, team)
  await asking(other, null)('PATCH', '/auth/me', { givenName: NAMES.markup, familyName: null })
  await write('PATCH', '/teams/this', { name: NAMES.link })
  await registerFreshUser(page, '/')
  await nameAccount(page, 'Maya Lindqvist')
  await joinTeam(page, team, '2026-12-04T10:00:00Z')
  await serverSaysNow(page, NOW)
  const { projects } = await write<{ projects: { id: string; isInbox: boolean }[] }>(
    'GET',
    '/projects',
  )
  return { team, home: `/t/${team}`, write, inbox: projects.find((p) => p.isInbox)!.id, other }
}
const contexts = (newContext: (o?: object) => Promise<BrowserContext>) => () =>
  newContext({ bypassCSP: true, timezoneId: 'UTC' })

const foot = (page: Page) => page.locator('[data-toast]')
const shows = (page: Page, text: string): Locator =>
  page.getByText(text, { exact: false }).filter({ visible: true }).first()

/** A name as CTWS keeps it. */
const kept = (name: string) => name.replaceAll(TURNS, '')

test('the texts do run, and do ask, where they are taken for HTML', async ({ page, seen }) => {
  await page.goto('/login')
  for (const html of Object.values(MARKUP)) {
    await page.evaluate((text) => {
      const host = document.body.appendChild(document.createElement('div'))
      host.innerHTML = text
    }, html)
  }
  await expect
    .poll(() => [...new Set(seen.ran)].sort())
    .toEqual(expect.arrayContaining(['1', '4', '6']))
  await expect.poll(() => seen.asked.length).toBeGreaterThan(0)
  expect((await faults(page)).length).toBeGreaterThan(5)
  seen.ran.length = 0
  seen.asked.length = 0
  await page.goto('about:blank')
  seen.ran.length = 0
  seen.asked.length = 0
})

test('names of every kind of thing, wherever a member meets them', async ({
  page,
  newContext,
  seen,
}) => {
  test.setTimeout(240_000)
  const { team, home, write, inbox } = await foreignTeam(page, contexts(newContext), seen)
  const me = asking(page, null)
  const { id: maya } = await me('GET', '/auth/me')
  const pages: [string, string][] = []
  for (const name of Object.values(NAMES)) {
    const project = await write('POST', '/projects', { name })
    await write('PATCH', `/projects/${project.id}`, { purpose: name })
    await write('PUT', `/projects/${project.id}/weeks/2027-01-11`, { line: name })
    const { stages } = await write<{ stages: { id: string }[] }>(
      'PUT',
      `/projects/${project.id}/stages`,
      { stages: [{ name }, { name: `${name} 2` }] },
    )
    const task = await write('POST', '/tasks', {
      projectId: project.id,
      title: 'Another name',
      notes: name,
      stageId: stages[0]!.id,
      scheduledOn: TODAY,
      assigneeId: maya,
    })
    // Its history has the one it had.
    await write('PATCH', `/tasks/${task.id}`, { title: name })
    await write('PATCH', `/tasks/${task.id}`, { title: `${name} now` })
    const folder = await write('POST', '/notes/folders', { name })
    const note = await write('POST', '/notes', { title: name, body: name })
    await write('PATCH', `/notes/${note.id}`, { folderId: folder.id })
    const { meetingId } = await write<{ meetingId: string }>('POST', '/meetings', {
      title: name,
      startsLocal: `${TODAY}T16:00`,
      timeZone: 'UTC',
      durationMinutes: 30,
      location: name,
      joinUrl: `${AWAY}/join`,
      note: name,
      projectId: project.id,
    })
    for (const owner of [project.id, inbox])
      await write('POST', '/resources', {
        owner: { type: 'project', id: owner },
        url: `${AWAY}/${encodeURIComponent(name)}`,
        name,
      })
    await write('POST', '/relations', {
      from: { type: 'task', id: task.id },
      to: { type: 'note', id: note.id },
      note: name,
    })
    const gone = await write('POST', '/tasks', { projectId: inbox, title: `${name} gone` })
    await write('DELETE', `/tasks/${gone.id}?series=stop`)
    pages.push(
      [`/projects/${project.id}`, name],
      [`/tasks/${task.id}`, `${name} now`],
      [`/notes/${note.id}`, name],
      [`/meetings/${meetingId}`, name],
      [`/notes?inspect=note:${note.id}`, name],
      [`/calendar?inspect=task:${task.id}`, `${name} now`],
    )
  }
  const lists = ['/', '/projects', '/tasks', '/notes', '/meetings', '/calendar', '/review']
  for (const [path, name] of [
    ...lists.map((path) => [path, NAMES.markup] as const).slice(0, -1),
    ...pages,
    ['/settings/deleted', `${NAMES.turned} gone`] as const,
    ['/settings/teams', NAMES.link] as const,
  ]) {
    await page.goto(`${home}${path}`)
    await expect(shows(page, kept(name)), path).toBeVisible()
    await isHarmless(page, path)
  }
  // In one's own places, where the team's things come too.
  for (const path of ['/', '/today', '/calendar', `/settings/teams/${team}`]) {
    await page.goto(path)
    await expect(page.getByRole('main')).toBeVisible()
    await isHarmless(page, path)
  }
  // On paper, and on a phone.
  await page.goto(`${home}/projects`)
  await page.emulateMedia({ media: 'print' })
  await isHarmless(page, 'print')
  await page.emulateMedia({ media: null })
  await page.setViewportSize({ width: 390, height: 844 })
  for (const path of ['/', '/projects', '/tasks', '/notes', '/calendar']) {
    await page.goto(`${home}${path}`)
    await expect(page.getByRole('main')).toBeVisible()
    await isHarmless(page, `${path} on a phone`)
  }
})

test('names in the title, the search, a question, the foot and the deleted things', async ({
  page,
  newContext,
  seen,
}) => {
  test.slow()
  const { home, write, inbox } = await foreignTeam(page, contexts(newContext), seen)
  const name = NAMES.markup
  const note = await write('POST', '/notes', { title: name, body: TEXT })
  const task = await write('POST', '/tasks', { projectId: inbox, title: name, notes: TEXT })

  await page.goto(`${home}/notes/${note.id}`)
  await expect(page).toHaveTitle(new RegExp(`^${name.replace(/[()]/g, '\\$&')}`))

  await page.keyboard.press('Control+k')
  const box = page.getByRole('combobox', { name: 'Search' })
  for (const words of ['onerror', 'javascript', 'gnp']) {
    await box.fill(words)
    await expect(page.getByRole('option').first()).toBeVisible()
    await isHarmless(page, `search for ${words}`)
  }
  await page.keyboard.press('Escape')

  await page.goto(`${home}/tasks/${task.id}`)
  await taskMore(page, 'Delete…')
  const ask = page.getByRole('alertdialog')
  await expect(ask).toBeVisible()
  await isHarmless(page, 'the question')
  await ask.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(foot(page)).toContainText(name)
  await isHarmless(page, 'the foot')

  await page.goto(`${home}/settings/deleted`)
  await page.getByRole('button', { name: `Restore ${name}`, exact: true }).click()
  await expect(foot(page)).toContainText(name)
  await isHarmless(page, 'restored')
})

test('a text, read, written in and in the panel', async ({ page, newContext, seen }) => {
  test.slow()
  const { home, write, inbox } = await foreignTeam(page, contexts(newContext), seen)
  const note = await write('POST', '/notes', { title: 'Plan', body: TEXT })
  const task = await write('POST', '/tasks', { projectId: inbox, title: 'Ship', notes: TEXT })
  const { meetingId } = await write<{ meetingId: string }>('POST', '/meetings', {
    title: 'Playtest',
    startsLocal: `${TODAY}T16:00`,
    timeZone: 'UTC',
    durationMinutes: 30,
    note: TEXT,
  })
  await write('POST', '/notes', {
    body: TEXT,
    anchor: { type: 'meeting', id: meetingId, occurrenceId: `${TODAY}T16:00` },
  })
  for (const path of [`/notes/${note.id}`, `/tasks/${task.id}`, `/meetings/${meetingId}`]) {
    await page.goto(`${home}${path}`)
    await expect(page.locator('.cm-content').getByText('The start.')).toBeVisible()
    await isHarmless(page, path)
    // The editor draws what is on the screen: each part of the text in its turn.
    const end = page.locator('.cm-content').getByText('The end.', { exact: true })
    await expect(async () => {
      await page.locator('.cm-content').hover()
      await page.mouse.wheel(0, 700)
      expect(await faults(page), path).toEqual([])
      await expect(end).toBeInViewport({ timeout: 100 })
    }).toPass({ timeout: 60_000, intervals: [50] })
    await isHarmless(page, `the end of ${path}`)
  }

  await page.goto(`${home}/calendar?inspect=note:${note.id}`)
  const read = page.locator('[data-note-md]')
  await expect(read.getByText('The end.')).toBeVisible()
  await expect(read.locator('.katex').first()).toBeVisible()
  await isHarmless(page, 'the panel')
  const to = await read
    .getByRole('link')
    .evaluateAll((all) => all.map((a) => a.getAttribute('href')!))
  expect(to).toContain(`${AWAY}/page`)
  expect(to).toContain('mailto:robin@away.invalid?subject=x')
  expect(
    to.filter(
      (href) => !/^(https:\/\/away\.invalid\/|mailto:|#user-content-|\/t\/[\w-]+\/%5C)/.test(href),
    ),
  ).toEqual([])
  for (const link of await read.locator('a[target]').all())
    await expect(link).toHaveAttribute('rel', /noopener/)
  await page.emulateMedia({ media: 'print' })
  await isHarmless(page, 'the panel on paper')
})

test('each address that is no page or letter is words, in the editor too', async ({
  page,
  newContext,
  seen,
}) => {
  const { home, write, inbox, other, team } = await foreignTeam(page, contexts(newContext), seen)
  const note = await write('POST', '/notes', {
    title: 'Plan',
    body: ADDRESSES.map((to, i) => `[link ${i}](<${to}>)`).join('\n\n') + `\n\n${LINKS}`,
  })
  await page.goto(`${home}/notes/${note.id}`)
  await expect(page.getByText('link 1', { exact: true }).first()).toBeVisible()
  await isHarmless(page, 'the editor')

  // And no thing takes one for its address.
  for (const url of ADDRESSES) {
    const owner = { type: 'project', id: inbox }
    const res = await other.request.post('/api/v1/resources', {
      headers: { ...WEB, [WORKSPACE_HEADER]: team },
      data: { owner, url },
    })
    if (res.ok()) expect(((await res.json()) as { url: string }).url).toMatch(/^https?:\/\//)
    const meeting = await other.request.post('/api/v1/meetings', {
      headers: { ...WEB, [WORKSPACE_HEADER]: team },
      data: {
        title: 'x',
        startsLocal: `${TODAY}T16:00`,
        timeZone: 'UTC',
        durationMinutes: 30,
        joinUrl: url,
      },
    })
    expect(meeting.status(), url).toBe(400)
  }
})

for (const [what, source] of Object.entries(DIAGRAMS))
  test(`a diagram: ${what}`, async ({ page }) => {
    await registerFreshUser(page)
    const body = `The start.\n\n\`\`\`mermaid\n${source}\n\`\`\`\n\nThe end.`
    const note = await apiPost(page, '/notes', { title: 'Plan', body })
    const state = what === 'no diagram at all' || what.startsWith('picture') ? 'failed' : 'ready'
    for (const path of [`/notes/${note.id}`, `/calendar?inspect=note:${note.id}`]) {
      await page.goto(path)
      await expect(page.locator('[data-note-diagram]')).toHaveAttribute('data-note-diagram', state)
      await isHarmless(page, path)
      if (what.startsWith('picture'))
        await expect(
          page.getByText('Couldn’t draw the diagram: it asks for a picture'),
        ).toBeVisible()
    }
  })

test('a formula covers nothing but its place', async ({ page }) => {
  await registerFreshUser(page)
  const body = ['The start.', ...FORMULAS.map((f) => `$$\n${f}\n$$`)]
    .concat(String.raw`$$\rule{9999em}{9999em}$$`, 'The end.')
    .join('\n\n')
  const note = await apiPost(page, '/notes', { title: 'Plan', body })
  await page.goto(`/calendar?inspect=note:${note.id}`)
  await expect(page.locator('[data-note-md] .katex').first()).toBeVisible()
  await isHarmless(page, 'the formulas')
  const tall = await page.locator('[data-note-md]').evaluate((el) => el.scrollHeight)
  expect(tall).toBeLessThan(5000)
})

for (const way of ['paste', 'drop'] as const)
  test(`HTML by ${way} comes in as its words`, async ({ page }) => {
    await registerFreshUser(page)
    const note = await apiPost(page, '/notes', { title: 'Plan', body: 'The start.' })
    await page.goto(`/notes/${note.id}`)
    const editor = page.locator('[data-markdown-editor] .cm-content')
    await editor.click()
    for (const html of Object.values(MARKUP)) {
      await editor.evaluate(
        (el, { way, html }) => {
          const data = new DataTransfer()
          data.setData('text/html', `<b>words</b>${html}`)
          data.setData('text/plain', 'words ')
          const { left, top } = el.querySelector('.cm-line')!.getBoundingClientRect()
          const at = { bubbles: true, cancelable: true, clientX: left + 5, clientY: top + 5 }
          el.dispatchEvent(
            way === 'paste'
              ? new ClipboardEvent('paste', { ...at, clipboardData: data })
              : new DragEvent('drop', { ...at, dataTransfer: data }),
          )
        },
        { way, html },
      )
    }
    await expect(editor).toContainText('words '.repeat(Object.keys(MARKUP).length).trim())
    await isHarmless(page, way)

    // What is copied out of the editor is its words alone.
    const copied = await editor.evaluate((el) => {
      const data = new DataTransfer()
      el.dispatchEvent(
        new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }),
      )
      return [...data.types]
    })
    expect(copied).toEqual(['text/plain'])
  })

test('an invitation, before anybody has signed in', async ({ page, newContext, seen }) => {
  const owner = await contexts(newContext)()
  await watch(owner, seen)
  const other = await owner.newPage()
  await registerFreshUser(other, '/')
  const team = await makeTeam(other)
  const write = asking(other, team)
  for (const name of Object.values(NAMES)) {
    await asking(other, null)('PATCH', '/auth/me', { givenName: name, familyName: null })
    await write('PATCH', '/teams/this', { name })
    const { token } = await write<{ token: string }>('POST', '/teams/this/invitations')
    await page.goto(`/join/${token}`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      `${kept(name)} invites you to ${kept(name)}`,
    )
    await isHarmless(page, name)
  }
})

test('one’s own things, named as a letter from outside had it', async ({ page }) => {
  test.slow()
  await registerFreshUser(page)
  const pages: string[] = []
  for (const name of Object.values(NAMES)) {
    const person = await apiPost(page, '/people', { name })
    const organisation = await apiPost(page, '/organisations', { name })
    const reading = await apiPost(page, '/reading', {
      kind: 'link',
      url: `${AWAY}/%E2%80%AEfdp.exe`,
    })
    await asking(page, null)('PATCH', `/reading/${reading.id}`, { title: name })
    const { threadId } = await apiPost<{ threadId: string }>(page, '/communication', {
      direction: 'received',
      channel: 'email',
      subject: name,
      body: `${name}\n\n${LINKS}`.slice(0, 10_000),
      parties: [{ type: 'person', id: person.id, role: 'from' }],
      attachments: [`${AWAY}/letter%E2%80%AEfdp.exe`],
    })
    pages.push(
      `/people/${person.id}`,
      `/organisations/${organisation.id}`,
      `/reading/${reading.id}`,
      `/communication/threads/${threadId}`,
    )
  }
  for (const path of ['/people', '/organisations', '/reading', '/communication', ...pages]) {
    await page.goto(path)
    await expect(page.getByRole('main')).toBeVisible()
    await isHarmless(page, path)
  }
})

test('a name or a note without end leaves the page in use', async ({ page, newContext, seen }) => {
  test.slow()
  const { home, write, inbox, other, team } = await foreignTeam(page, contexts(newContext), seen)
  const add = (path: string, data: object) =>
    other.request.post(`/api/v1${path}`, { headers: { ...WEB, [WORKSPACE_HEADER]: team }, data })
  const endless = 'x'.repeat(100_000)
  for (const res of [
    await add('/tasks', { projectId: inbox, title: endless }),
    await add('/projects', { name: endless }),
    await add('/notes', { title: endless, body: '' }),
  ])
    expect(res.status()).toBe(400)

  // As long as each can be, and nowhere to break it.
  const task = await write('POST', '/tasks', { projectId: inbox, title: 'x'.repeat(500) })
  const project = await write('POST', '/projects', { name: 'x'.repeat(200) })
  const deep = await write('POST', '/notes', { title: 'Deep', body: `${'>'.repeat(4000)}x` })
  const long = await write('POST', '/notes', { title: 'x'.repeat(500), body: endless })
  const breaks = await write('POST', '/notes', { title: 'Breaks', body: '<br>\n'.repeat(4000) })
  for (const path of [
    '/',
    '/tasks',
    '/projects',
    '/notes',
    `/tasks/${task.id}`,
    `/projects/${project.id}`,
    ...[deep, long, breaks].flatMap(({ id }) => [`/notes/${id}`, `/calendar?inspect=note:${id}`]),
  ]) {
    await page.goto(`${home}${path}`)
    await isHarmless(page, path)
    await expect(page.getByText('Something went wrong')).toHaveCount(0)
    expect((await sidewaysScroll(page)).doc, path).toBeLessThanOrEqual(0)
    await page
      .getByRole('navigation', { name: 'Modules' })
      .getByRole('link', { name: /^Meetings/ })
      .click()
    await expect(page).toHaveURL(/\/meetings$/)
  }
})
