import { expect, type Page, type Route } from '@playwright/test'
import {
  apiPost,
  makeProject,
  makeTask,
  photoFile,
  registerFreshUser,
  comeBack,
  test,
  WEB,
} from './helpers'

/**
 * The page's security policy stops a script that came in as text, and nothing else: every test
 * here fails at its end if the policy refused something the app itself does (see `test`).
 */

const SCHEMES = ['light', 'dark'] as const

/** What a note can hold that is drawn by code fetched for it, or that brings its own styles. */
const NOTE = [
  '# Plan',
  // Each size of bracket is a font of its own; the third is small enough to be put in the stylesheet.
  '$$\\Big( \\bigg( \\Bigg( \\frac{a}{b} \\Bigg) \\bigg) \\Big)$$',
  '```mermaid\ngraph TD;\n  A[Ask] --> B[Plan];\n```',
  '```ts\nconst answer: number = 42\n```',
  '| a | b |\n| - | - |\n| 1 | 2 |',
  '- [ ] one\n- [x] two',
  'The end.',
].join('\n\n')
const PICTURE = 'https://example.com/picture.png'

async function message(page: Page, body: string): Promise<string> {
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira' })
  const { threadId } = await apiPost<{ threadId: string }>(page, '/communication', {
    direction: 'received',
    channel: 'email',
    subject: 'The plan',
    body,
    parties: [{ type: 'person', id: mira.id, role: 'from' }],
  })
  return `/communication/threads/${threadId}`
}

/** The formula, the diagram and the code are drawn, and the formula in its own fonts. */
async function isDrawn(page: Page, where: string) {
  const note = page.locator(where)
  await expect(note.locator('.katex').first()).toBeVisible()
  await expect(note.locator('[data-note-diagram="ready"] svg')).toBeVisible()
  await expect(note.getByText('const', { exact: true })).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.fonts].filter((f) => f.family.includes('KaTeX_Size3')).map((f) => f.status),
      ),
    )
    .toEqual(['loaded'])
}

for (const scheme of SCHEMES)
  test(`the front page, the ways in and every place, in ${scheme}`, async ({ page }) => {
    test.slow()
    await page.emulateMedia({ colorScheme: scheme })
    for (const path of ['/', '/login', '/signup']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    }

    await registerFreshUser(page)
    const pid = await makeProject(page, 'Atlas')
    await makeTask(page, pid, 'Ship it')
    const made = async (path: string, body: Record<string, unknown>) =>
      `${path}/${(await apiPost<{ id: string }>(page, path, body)).id}`
    const things = [
      await made('/people', { name: 'Sam Patel' }),
      await made('/organisations', { name: 'Wise' }),
      await made('/notes', { title: 'Prep', body: 'words' }),
      `/projects/${pid}`,
    ]
    const places = ['/', '/today', '/calendar', '/review', '/projects', '/tasks', '/notes']
      .concat(['/meetings', '/people', '/organisations', '/communication', '/reading'])
      .concat(['/more', '/settings/profile', '/settings/preferences', '/settings/account'])
    for (const path of [...places, ...things]) {
      await page.goto(path)
      await expect(page.getByRole('main')).toBeVisible()
      await page.waitForLoadState('networkidle')
    }
  })

test('the theme chosen in the settings is there before the app is', async ({ page }) => {
  await registerFreshUser(page, '/settings/preferences')
  await page.getByRole('radio', { name: 'Dark' }).click()
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'dark')
  // Without the app's own files only the script written in the page is left to set it.
  await page.route('**/assets/*.js', (route) => route.abort())
  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await page.unrouteAll()
})

for (const scheme of SCHEMES) {
  test(`a note with a formula, a diagram and code, in the editor, in ${scheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await registerFreshUser(page)
    const note = await apiPost<{ id: string }>(page, '/notes', {
      title: 'Plan',
      body: `![A picture](${PICTURE})\n\n${NOTE}`,
    })
    await page.goto(`/notes/${note.id}`)
    await isDrawn(page, '[data-markdown-editor]')
    await page.getByText('The end.').click()
    await page.keyboard.type(' And more.')
    await expect
      .poll(async () => (await (await page.request.get(`/api/v1/notes/${note.id}`)).json()).body)
      .toContain('And more.')
  })

  test(`a message with the same, read, in ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await registerFreshUser(page)
    await page.goto(await message(page, NOTE))
    await isDrawn(page, '[data-note-md]')
  })
}

test('a photo is cropped, set and shown, and a note downloads', async ({ page }) => {
  await registerFreshUser(page, '/settings/profile')
  await page.locator('input[type=file]').setInputFiles(await photoFile(page))
  await page
    .getByRole('dialog', { name: 'Crop your photo' })
    .getByRole('button', { name: 'Set photo' })
    .click()
  const photo = page.getByRole('region', { name: 'Photo' }).locator('img')
  await expect(photo).toBeVisible()
  await expect
    .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0)

  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Plan', body: 'words' })
  await page.goto(`/notes/${note.id}`)
  await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Download .md' }).click()
  expect((await download).suggestedFilename()).toBe('Plan.md')
})

test('a script that got into the page as text does not run', async ({ page, refused }) => {
  await registerFreshUser(page)
  await page.evaluate(() => {
    const host = document.createElement('div')
    host.innerHTML =
      '<img src="data:," onerror="window.ran = 1"><a href="javascript:window.ran = 2">x</a>'
    const script = document.createElement('script')
    script.textContent = 'window.ran = 3'
    const far = document.createElement('script')
    far.src = 'https://example.com/far.js'
    document.body.append(host, script, far)
    host.querySelector('a')!.click()
  })
  await expect.poll(() => refused.length).toBe(4)
  expect(await page.evaluate(() => 'ran' in window)).toBe(false)
  expect(refused.splice(0).every((what) => what.startsWith('script-src'))).toBe(true)
})

/** Every request to somewhere else, and every picture CTWS was asked for. */
function asked(page: Page) {
  const outside: string[] = []
  const pictures: string[] = []
  page.on('request', (r) => {
    const { hostname, protocol, pathname, searchParams } = new URL(r.url())
    if (protocol.startsWith('http') && hostname !== 'localhost') outside.push(r.url())
    if (pathname === '/api/v1/outside-picture') pictures.push(searchParams.get('url')!)
  })
  return { outside, pictures }
}

/** Answers for the pictures from outside, as the server would: the test reaches no other site. */
async function answerPictures(page: Page, answer: (route: Route, address: string) => unknown) {
  await page.route('**/api/v1/outside-picture?*', (route) =>
    answer(route, new URL(route.request().url()).searchParams.get('url')!),
  )
}
const picture = (route: Route) =>
  route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#8a8"/></svg>',
  })

test('pictures from outside in a message show when asked for, and only CTWS is asked', async ({
  page,
}) => {
  const { outside, pictures } = asked(page)
  await answerPictures(page, picture)
  await registerFreshUser(page)
  await page.goto(
    await message(page, `Hi,\n\n![A picture](${PICTURE})\n\n![](${PICTURE}?2)\n\nThe end.`),
  )
  const read = page.locator('[data-note-md]')
  await expect(read.getByRole('link', { name: 'A picture' })).toHaveAttribute('href', PICTURE)
  await expect(read.getByRole('link', { name: 'example.com/picture.png' })).toBeVisible()
  await expect(read.locator('img')).toHaveCount(0)
  await page.waitForLoadState('networkidle')
  expect({ outside, pictures }).toEqual({ outside: [], pictures: [] })

  const show = read.getByRole('button', { name: 'Show pictures 2' })
  await expect(show).toHaveAttribute('aria-expanded', 'false')
  const above = await read.getByText('Hi,').boundingBox()
  await show.click()
  const hide = read.getByRole('button', { name: 'Hide pictures 2' })
  await expect(hide).toHaveAttribute('aria-expanded', 'true')
  await expect(hide).toBeFocused()
  for (const name of ['A picture', 'example.com/picture.png'])
    await expect
      .poll(() => read.getByRole('img', { name }).evaluate((i: HTMLImageElement) => i.naturalWidth))
      .toBe(600)
  expect(await read.getByText('Hi,').boundingBox()).toEqual(above)
  // A press on one is no press in the words, which opens them to write in.
  await read.getByRole('img', { name: 'A picture' }).click()
  await expect(hide).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'What was said' })).toHaveCount(0)
  expect({ outside, pictures }).toEqual({ outside: [], pictures: [PICTURE, `${PICTURE}?2`] })

  // Hidden, the page holds on to none of them.
  const blob = (await read.getByRole('img').first().getAttribute('src'))!
  const held = () =>
    page.evaluate(
      (src) =>
        new Promise<boolean>((done) => {
          const img = new Image()
          img.onload = () => done(true)
          img.onerror = () => done(false)
          img.src = src
        }),
      blob,
    )
  expect(blob).toMatch(/^blob:/)
  expect(await held()).toBe(true)
  await hide.click()
  await expect(read.getByRole('link', { name: 'A picture' })).toBeVisible()
  await expect(read.locator('img')).toHaveCount(0)
  expect(await held()).toBe(false)

  // Left and come back to, they are hidden again.
  await show.click()
  await expect(read.locator('img')).toHaveCount(2)
  await page
    .getByRole('navigation', { name: 'Modules' })
    .getByRole('link', { name: /^Today/ })
    .click()
  await expect(read).toHaveCount(0)
  const before = pictures.length
  await page.goBack()
  await expect(show).toBeVisible()
  await expect(read.locator('img')).toHaveCount(0)
  expect(pictures).toHaveLength(before)
})

test('a picture says that it loads, and one that cannot is its link, to try again', async ({
  page,
}) => {
  let answers = () => {}
  const waited = new Promise<void>((done) => (answers = done))
  let works = false
  await answerPictures(page, async (route, address) => {
    if (address === PICTURE) await waited
    else if (!works) return route.fulfill({ status: 404, json: { title: 'Picture not found' } })
    return picture(route)
  })
  await registerFreshUser(page)
  await page.goto(await message(page, `![A picture](${PICTURE})\n\n![Lost](${PICTURE}?2)`))
  const read = page.locator('[data-note-md]')
  await read.getByRole('button', { name: 'Show pictures 2' }).click()
  const says = read.getByRole('status')
  await expect(says.filter({ hasText: 'Loading A picture' })).toBeVisible()
  await expect(says.filter({ hasText: 'Couldn’t load this picture.' })).toBeVisible()
  await expect(read.getByRole('link', { name: 'Lost' })).toHaveAttribute('href', `${PICTURE}?2`)
  answers()
  await expect(read.getByRole('img', { name: 'A picture' })).toBeVisible()
  works = true
  await read.getByRole('button', { name: 'Try again, Lost' }).focus()
  await page.keyboard.press('Enter')
  await expect(read.getByRole('img', { name: 'Lost' })).toBeVisible()
  // The focus stays at the picture it was pressed for, and is seen and named there.
  const lost = read.getByRole('group', { name: 'Lost' })
  await expect(lost).toBeFocused()
  await expect(lost).toHaveCSS('outline-style', 'solid')
})

test('each message shows its own pictures, and so does the panel', async ({ page }) => {
  const { pictures } = asked(page)
  await answerPictures(page, picture)
  await registerFreshUser(page)
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira' })
  const said = (body: string, threadId?: string) =>
    apiPost<{ id: string; threadId: string }>(page, '/communication', {
      direction: 'received',
      channel: 'email',
      body,
      parties: [{ type: 'person', id: mira.id, role: 'from' }],
      ...(threadId ? { threadId } : {}),
    })
  const first = await said(`![First](${PICTURE}?1)`)
  await said(`![Second](${PICTURE}?2)`, first.threadId)
  await page.goto(`/communication/threads/${first.threadId}`)
  const message = page.locator('[data-note-md]').filter({ hasText: 'First' })
  await expect(page.getByRole('button', { name: 'Show pictures 1' })).toHaveCount(2)
  await message.getByRole('button', { name: 'Show pictures 1' }).click()
  await expect(page.getByRole('img', { name: 'First' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Second' })).toBeVisible()
  expect(pictures).toEqual([`${PICTURE}?1`])

  const note = await apiPost<{ id: string }>(page, '/notes', {
    title: 'Plan',
    body: `![Third](${PICTURE}?3)`,
  })
  for (const [thing, name] of [
    [`communication:${first.id}`, 'First'],
    [`note:${note.id}`, 'Third'],
  ] as const) {
    await page.goto(`/calendar?inspect=${thing}`)
    await expect(page.getByRole('link', { name })).toBeVisible()
    await page.getByRole('button', { name: 'Show pictures 1' }).click()
    await expect(page.getByRole('img', { name })).toBeVisible()
  }

  // Changed elsewhere since, the text may hold a picture nobody has asked for.
  const before = pictures.length
  await page.request.patch(`/api/v1/notes/${note.id}`, {
    headers: WEB,
    data: { body: `![Third](${PICTURE}?3) ![Fourth](${PICTURE}?4)` },
  })
  await comeBack(page)
  await expect(page.getByRole('button', { name: 'Show pictures 2' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Fourth' })).toBeVisible()
  expect(pictures).toHaveLength(before)
})

test('a server that fetches no pictures offers none', async ({ page }) => {
  await page.route('**/api/v1/auth/me', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, json: { ...(await res.json()), outsidePictures: false } })
  })
  await registerFreshUser(page)
  await page.goto(await message(page, `![A picture](${PICTURE})`))
  const read = page.locator('[data-note-md]')
  await expect(read.getByRole('link', { name: 'A picture' })).toBeVisible()
  await expect(read.getByRole('button')).toHaveCount(0)
})
