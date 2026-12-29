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
    return page.getByRole('textbox', { name: 'Notes for this meeting' })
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
