import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser } from './helpers'

/**
 * Writing on a phone with its keyboard up. The keyboard takes no room from the page: only what
 * shows of it (`visualViewport`) gets shorter, or moves down over it, which is stood in for here.
 */
const WINDOW = { width: 390, height: 844 }
const SHOWS = 480

test.use({ viewport: WINDOW, hasTouch: true, isMobile: true })

type Keyboard = { keyboard: (height: number, offsetTop?: number) => void }

test.beforeEach(async ({ page }) => {
  await page.addInitScript((full) => {
    const shown = Object.assign(new EventTarget(), {
      width: 390,
      height: full,
      offsetTop: 0,
      offsetLeft: 0,
      pageTop: 0,
      pageLeft: 0,
      scale: 1,
    })
    Object.defineProperty(window, 'visualViewport', { get: () => shown })
    // As Safari has it: less by what the page was moved up.
    Object.defineProperty(window, 'innerHeight', { get: () => full - shown.offsetTop })
    ;(window as unknown as Keyboard).keyboard = (height, offsetTop = 0) => {
      const resized = shown.height !== height
      Object.assign(shown, { height, offsetTop })
      if (resized) shown.dispatchEvent(new Event('resize'))
      shown.dispatchEvent(new Event('scroll'))
    }
  }, WINDOW.height)
})

const keyboard = (page: Page, shows: number, offsetTop = 0) =>
  page.evaluate(([h, top]) => (window as unknown as Keyboard).keyboard(h!, top), [shows, offsetTop])

const row = (page: Page) => page.getByRole('toolbar', { name: 'Formatting' })

/** The line with the caret is whole between the top of what shows and the row. */
async function writtenInSight(page: Page, text: Locator, offsetTop = 0) {
  const place = async () => {
    const line = (await text.locator('.cm-md-active').last().boundingBox())!
    const foot = (await row(page).boundingBox())!.y
    return { above: line.y >= offsetTop, clear: line.y + line.height <= foot }
  }
  await expect.poll(place).toEqual({ above: true, clear: true })
}

const LINES = Array.from({ length: 40 }, (_, i) => `Line ${i}`).join('\n')

const PLACES: Record<string, (page: Page, body: string) => Promise<Locator>> = {
  'a note': async (page, body) => {
    const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body })
    await page.goto(`/notes/${id}`)
    return page.getByRole('textbox', { name: 'Note' })
  },
  'a task’s notes': async (page, body) => {
    const pid = await makeProject(page, 'Move')
    await makeTask(page, pid, 'Pick a mover', { notes: body })
    await page.goto(`/projects/${pid}`)
    await page.getByRole('button', { name: 'Pick a mover', exact: true }).tap()
    return page.getByRole('textbox', { name: 'Notes', exact: true })
  },
  'a meeting’s notes': async (page, body) => {
    const at = '2026-09-11T10:30'
    const made = await apiPost<{ meetingId: string }>(page, '/meetings', {
      title: 'Weekly sync',
      startsLocal: at,
      timeZone: 'Europe/London',
      durationMinutes: 30,
    })
    if (body)
      await apiPost(page, '/notes', {
        title: null,
        body,
        anchor: { type: 'meeting', id: made.meetingId, occurrenceId: at },
      })
    await page.goto(`/meetings/${made.meetingId}?at=${at}&write=1`)
    return page.getByRole('textbox', { name: 'Notes', exact: true })
  },
  'a message': async (page) => {
    await page.goto('/communication')
    await page.getByRole('main').getByRole('button', { name: /^Log/ }).first().click()
    return page
      .getByRole('form', { name: 'Log a message' })
      .getByRole('textbox', { name: 'What was said' })
  },
}

for (const [where, open] of Object.entries(PLACES))
  test(`the line being written stays above the row, in ${where}`, async ({ page }) => {
    await registerFreshUser(page)
    const text = await open(page, '')
    await expect(page.locator('.cm-content').first()).toBeVisible()
    await text.tap()
    await keyboard(page, SHOWS)
    await expect(row(page)).toBeVisible()
    for (let i = 0; i < 25; i++) {
      await page.keyboard.type(`line ${i}`)
      if (i % 6 === 0 || i > 22) await writtenInSight(page, text)
      await page.keyboard.press('Enter')
    }
    await page.keyboard.type('the end')
    await writtenInSight(page, text)
    // A keyboard with a row of suggestions is taller.
    await keyboard(page, SHOWS - 60)
    await writtenInSight(page, text)
    // The page moved up over the keyboard, as Safari does.
    await keyboard(page, SHOWS, 260)
    await page.keyboard.type('!')
    await writtenInSight(page, text, 260)
  })

test('a line tapped low on the page comes above the row as the keyboard opens', async ({
  page,
}) => {
  await registerFreshUser(page)
  const text = await PLACES['a note']!(page, LINES)
  await expect(page.locator('.cm-content')).toBeVisible()
  const main = page.getByRole('main')
  for (const last of [false, true]) {
    if (last) await main.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    const line = text.locator('.cm-line', { hasText: last ? 'Line 39' : 'Line 20' })
    await line.tap()
    await keyboard(page, SHOWS)
    await expect(text.locator('.cm-md-active')).toHaveText(last ? 'Line 39' : 'Line 20')
    await writtenInSight(page, text)
    await keyboard(page, WINDOW.height)
    await text.blur()
    await expect(row(page)).toHaveCount(0)
  }
  // Nothing of the room it was given is left.
  expect(await main.evaluate((el) => el.style.paddingBottom)).toBe('')
})

test('the page is left where a hand moved it, until a key is typed', async ({ page }) => {
  await registerFreshUser(page)
  const text = await PLACES['a note']!(page, LINES)
  await text.locator('.cm-line', { hasText: 'Line 20' }).tap()
  await keyboard(page, SHOWS)
  await writtenInSight(page, text)
  const main = page.getByRole('main')
  // The tap's own selection has landed.
  await page.waitForTimeout(400)
  await main.evaluate((el) => el.scrollTo(0, 0))
  await keyboard(page, SHOWS, 40)
  await page.waitForTimeout(400)
  expect(await main.evaluate((el) => el.scrollTop)).toBe(0)
  await page.keyboard.type('!')
  await writtenInSight(page, text, 40)
})

test('the tab bar is away while the row is over the keyboard, and comes back', async ({ page }) => {
  await registerFreshUser(page)
  const text = await PLACES['a note']!(page, LINES)
  const tabs = page.getByRole('navigation', { name: 'Main navigation' })
  await text.locator('.cm-line').first().tap()
  await expect(tabs).toBeVisible()
  await keyboard(page, SHOWS)
  await expect(tabs).toBeHidden()
  await keyboard(page, SHOWS, 260)
  await expect(row(page)).toHaveCSS('bottom', `${WINDOW.height - SHOWS - 260}px`)
  await expect(tabs).toBeHidden()
  await keyboard(page, WINDOW.height)
  await expect(tabs).toBeVisible()
})

test('past the end of the page Safari shows the row’s ground, and the page’s own after it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const text = await PLACES['a note']!(page, LINES)
  const ground = (of: Locator) => of.evaluate((el) => getComputedStyle(el).backgroundColor)
  const body = page.locator('body')
  const own = await ground(body)
  await text.tap()
  await keyboard(page, SHOWS)
  await expect(row(page)).toBeVisible()
  const rows = await ground(row(page))
  expect(rows).not.toBe(own)
  await expect.poll(() => ground(body)).toBe(rows)
  await keyboard(page, WINDOW.height)
  await expect.poll(() => ground(body)).toBe(own)
})

for (const late of [false, true])
  test(`one press of a key is one edit on an iPhone${late ? ', its own edit coming late' : ''}`, async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== 'chromium',
      'a key and its edit are sent apart by Chrome’s own protocol',
    )
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'vendor', { get: () => 'Apple Computer, Inc.' })
      Object.defineProperty(navigator, 'userAgent', {
        get: () =>
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1',
      })
    })
    await registerFreshUser(page)
    const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body: 'one' })
    await page.goto(`/notes/${id}`)
    const text = page.locator('.cm-content')
    await text.tap()
    await expect(text).toBeFocused()
    await page.keyboard.type(' two')
    const cdp = await page.context().newCDPSession(page)
    const enter = async () => {
      const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
      // Longer than CodeMirror waits for the edit.
      if (late) await page.waitForTimeout(150)
      await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: '\r', ...key })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
      await page.waitForTimeout(150)
    }
    await enter()
    await page.keyboard.type('three')
    await enter()
    await enter()
    await page.keyboard.type('four')
    await expect(text.locator('.cm-line')).toHaveText(['one two', 'three', '', 'four'])
  })
