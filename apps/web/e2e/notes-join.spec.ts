import { expect, test, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  editorText,
  gate,
  hideTab,
  LEAVINGS,
  registerFreshUser,
  WEB,
} from './helpers'

/**
 * Two tabs that each began the note of one meeting occurrence, or of one day: it is one note, with
 * the words of both, though the second tab is gone before it can hear of the first.
 */

const START = '2026-09-11T10:30'

/** Opens the box, in any tab, on a place that has no note yet. */
const PLACES = {
  'a meeting’s notes': async (page: Page) => {
    const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
      title: 'Weekly sync',
      startsLocal: START,
      timeZone: await accountZone(page),
      durationMinutes: 30,
    })
    return async (tab: Page) => {
      await tab.goto(`/meetings/${meetingId}?at=${START}`)
      await tab.getByRole('button', { name: 'Write the notes' }).click()
      return tab.getByRole('textbox', { name: 'Notes for this meeting' })
    }
  },
  'a day’s note': async () => async (tab: Page) => {
    await tab.goto('/today/wrap-up')
    return tab.getByRole('textbox', { name: /^Notes on / })
  },
}

const stored = async (page: Page) => {
  const res = await page.context().request.get('/api/v1/notes', { headers: WEB })
  return ((await res.json()) as { notes: { body: string }[] }).notes.map((n) => n.body)
}

const READS = /\/api\/v1\/notes(\/days\/[^/]+)?(\?.*)?$/
const WRITES = /\/api\/v1\/notes(\/days\/[^/]+)?$/

/** A first tab that wrote `Theirs`, and a second that read before it did and reads no more. */
async function both(page: Page, place: keyof typeof PLACES) {
  await registerFreshUser(page)
  const open = await PLACES[place](page)
  const other = await page.context().newPage()
  const field = await open(other)
  await field.click()
  await expect(other.locator('[data-markdown-editor] .cm-content')).toBeFocused()
  await other.route(READS, (r) => (r.request().method() === 'GET' ? r.abort() : r.fallback()))
  const first = await open(page)
  await first.click()
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
  await page.keyboard.type('Theirs')
  await expect.poll(() => stored(page)).toEqual(['Theirs'])
  return { other, field }
}

/** One note with both, and still so once a second save would have gone. */
async function keptBoth(page: Page) {
  await expect.poll(() => stored(page)).toEqual(['Theirs\n\nMine'])
  await new Promise((r) => setTimeout(r, 1500))
  expect(await stored(page)).toEqual(['Theirs\n\nMine'])
}

for (const place of Object.keys(PLACES) as (keyof typeof PLACES)[]) {
  test.describe(place, () => {
    test('begun in two tabs: the second is told, and joins them', async ({ page }) => {
      const { other, field } = await both(page, place)
      await other.keyboard.type('Mine')
      await expect.poll(() => editorText(field)).toBe('Theirs\n\nMine')
      await keptBoth(page)
      await expect(other.getByText('Saved', { exact: true })).toBeVisible()
    })

    for (const [how, leave] of Object.entries(LEAVINGS)) {
      test(`begun in two tabs, the second ${how} at once: both are kept`, async ({ page }) => {
        const { other } = await both(page, place)
        await other.keyboard.type('Mine')
        // Chrome ends a page that is busy for half a second at its close without telling it.
        await other.evaluate(() => new Promise((r) => requestIdleCallback(r)))
        await leave(other)
        await keptBoth(page)
      })

      test(`the second ${how} before its refusal is back: both are kept`, async ({ page }) => {
        const { other } = await both(page, place)
        const [landed, lost] = [gate(), gate()]
        let held = false
        await other.route(WRITES, async (r) => {
          const request = r.request()
          if (request.method() === 'GET' || held) return r.fallback()
          held = true
          const response = await r.fetch()
          expect(response.status()).toBe(409)
          landed.open()
          await lost.wait
          // The page that asked may be gone by now.
          await r.fulfill({ response }).catch(() => {})
        })
        await other.keyboard.type('Mine')
        await landed.wait
        await leave(other)
        lost.open()
        await keptBoth(page)
      })
    }

    test('the second put behind another tab during its first save, and never told more: both', async ({
      page,
    }) => {
      const { other } = await both(page, place)
      const landed = gate()
      let first = true
      // The refusal never comes back, and no page is there to hear one: a phone puts an end to a
      // page behind another without a word to it.
      await other.route(WRITES, async (r) => {
        if (r.request().method() === 'GET' || !first) return r.fallback()
        first = false
        expect((await r.fetch()).status()).toBe(409)
        landed.open()
      })
      await other.keyboard.type('Mine')
      await landed.wait
      await hideTab(other)
      await keptBoth(page)
    })

    test('added as the tab was hidden, the answer lost, and written on: not added twice', async ({
      page,
    }) => {
      const { other, field } = await both(page, place)
      const [landed, lost] = [gate(), gate()]
      let first = true
      await other.route(WRITES, async (r) => {
        if (r.request().method() === 'GET' || !first) return r.fallback()
        first = false
        await r.fetch()
        landed.open()
        await lost.wait
        await r.fulfill({ status: 504, body: '' })
      })
      await other.keyboard.type('Mine')
      await hideTab(other)
      await landed.wait
      await other.keyboard.type(' more')
      // It reads again now, as a page come back to does.
      await other.unroute(READS)
      lost.open()
      await expect.poll(() => stored(page)).toEqual(['Theirs\n\nMine more'])
      expect(await editorText(field)).toBe('Theirs\n\nMine more')
      await expect(other.getByText('Saved', { exact: true })).toBeVisible()
    })

    test('the second put behind another tab keeps both, and goes on in the one', async ({
      page,
    }) => {
      const { other, field } = await both(page, place)
      await other.keyboard.type('Mine')
      await hideTab(other)
      await expect.poll(() => editorText(field)).toBe('Theirs\n\nMine')
      await other.keyboard.type(', and on')
      await expect.poll(() => stored(page)).toEqual(['Theirs\n\nMine, and on'])
    })
  })
}

test('a day’s note begun with the same words in two tabs, then emptied in one, is emptied in the other', async ({
  page,
}) => {
  await registerFreshUser(page)
  const open = await PLACES['a day’s note']()
  const other = await page.context().newPage()
  const field = await open(other)
  const first = await open(page)
  await first.click()
  await page.keyboard.type('Same')
  await expect.poll(() => stored(page)).toEqual(['Same'])
  await field.click()
  await other.keyboard.type('Same')
  await expect(other.getByText('Saved', { exact: true })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.press('Backspace')
  await expect.poll(() => stored(page)).toEqual([])
  await expect(async () => {
    await other.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true })),
    )
    expect(await editorText(field)).toBe('')
  }).toPass()
})
