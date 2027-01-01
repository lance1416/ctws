import { expect, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, photoFile, registerFreshUser, test } from './helpers'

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

test('a picture from outside in a message is a link, and nothing is asked for', async ({
  page,
}) => {
  const outside: string[] = []
  page.on('request', (r) => {
    const { hostname, protocol } = new URL(r.url())
    if (protocol.startsWith('http') && hostname !== 'localhost') outside.push(r.url())
  })
  await registerFreshUser(page)
  await page.goto(await message(page, `![A picture](${PICTURE})\n\n![](${PICTURE}?2)\n\nThe end.`))
  const read = page.locator('[data-note-md]')
  await expect(read.getByRole('link', { name: 'A picture' })).toHaveAttribute('href', PICTURE)
  await expect(read.getByRole('link', { name: `${PICTURE}?2` })).toBeVisible()
  await expect(read.locator('img')).toHaveCount(0)
  await page.waitForLoadState('networkidle')
  expect(outside).toEqual([])
})
