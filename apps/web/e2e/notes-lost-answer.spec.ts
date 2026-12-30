import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  comeBack,
  cutLine,
  editorText,
  makeProject,
  makeTask,
  hideTab,
  LEAVINGS,
  registerFreshUser,
  TASK_NOTES,
  WEB,
  meetingNotes,
} from './helpers'

/**
 * A save of a text that was there already, whose answer is slow or lost, while words come into it
 * from another tab: in every editor there is, what each wrote stays, one time.
 */

const START = '2026-09-11T10:30'

/** Writes a text, and gives where it is stored, and how a tab opens it over any line. */
type Place = { at: string; open: (tab: Page, line: string) => Promise<Locator> }
const PLACES: Record<string, (page: Page, body: string) => Promise<Place>> = {
  'a note’s page': async (page: Page, body: string) => {
    const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body })
    return {
      at: `/notes/${id}`,
      open: async (tab, line) => {
        await tab.goto(`${line}/notes/${id}`)
        return tab.getByRole('textbox', { name: 'Note', exact: true })
      },
    }
  },
  'a meeting’s notes': async (page: Page, body: string) => {
    const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
      title: 'Weekly sync',
      startsLocal: START,
      timeZone: await accountZone(page),
      durationMinutes: 30,
    })
    const { id } = await apiPost<{ id: string }>(page, '/notes', {
      body,
      anchor: { type: 'meeting', id: meetingId, occurrenceId: START },
    })
    return {
      at: `/notes/${id}`,
      open: async (tab, line) => {
        await tab.goto(`${line}/meetings/${meetingId}?at=${START}`)
        return meetingNotes(tab)
      },
    }
  },
  'a day’s note': async (page: Page, body: string) => {
    await page.goto('/today/wrap-up')
    await page.getByRole('textbox', { name: /^Notes on / }).click()
    await expect(page.locator('[data-markdown-editor] .cm-content')).toBeFocused()
    await page.keyboard.type(body)
    await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    const res = await page.request.get('/api/v1/notes')
    const { id } = ((await res.json()) as { notes: { id: string }[] }).notes[0]!
    await page.goto('about:blank')
    return {
      at: `/notes/${id}`,
      open: async (tab, line) => {
        await tab.goto(`${line}/today/wrap-up`)
        return tab.getByRole('textbox', { name: /^Notes on / })
      },
    }
  },
  ...Object.fromEntries(
    Object.entries(TASK_NOTES).map(([place, open]) => [
      place,
      async (page: Page, body: string) => {
        const pid = await makeProject(page, 'P')
        const id = await makeTask(page, pid, 'Pick a mover', { notes: body })
        return {
          at: `/tasks/${id}`,
          open: (tab: Page, line: string) => open(tab, pid, line, id),
        }
      },
    ]),
  ),
}

const lines: Awaited<ReturnType<typeof cutLine>>[] = []
test.afterEach(() => lines.splice(0).forEach((line) => line.close()))

/** `One` in two tabs, the caret at its end in both, each over a line of its own. */
async function twoTabs(page: Page, place: string, to: string) {
  await registerFreshUser(page)
  const { at, open } = await PLACES[place]!(page, 'One')
  const stored = async () => {
    const res = await page.context().request.get(`/api/v1${at}`, { headers: WEB })
    const { body, notes } = (await res.json()) as { body?: string; notes?: string }
    return body ?? notes
  }
  const tab = async (body = 'One') => {
    const line = await cutLine(to)
    lines.push(line)
    const its = await page.context().newPage()
    const field = await open(its, line.url)
    await field.click()
    await expect(field.and(its.locator('.cm-content'))).toBeFocused()
    await expect.poll(() => editorText(field)).toBe(body)
    await its.keyboard.press('ControlOrMeta+End')
    return { page: its, field, line, type: (words: string) => its.keyboard.type(words) }
  }
  return { stored, tab }
}

for (const place of Object.keys(PLACES))
  test.describe(place, () => {
    for (const ending of ['504', 'cut'] as const)
      test(`the answer ends in ${ending === 'cut' ? 'a line cut' : 'a 504'}, words added elsewhere before it: all stay`, async ({
        page,
        baseURL,
      }) => {
        const { stored, tab } = await twoTabs(page, place, baseURL!)
        const first = await tab()
        const save = first.line.holdWrite()
        await first.type(' two')
        await save.landed
        const second = await tab('One two')
        await second.type(' three')
        await expect.poll(stored).toBe('One two three')
        // Read again after it, the text would say that the line is back, and be saved at once.
        first.line.cutReads()
        save.end(ending)
        // A request whose line is cut may be sent again by the browser itself, unsaid.
        if (ending === '504') await expect(first.page.getByRole('alert')).not.toHaveCount(0)
        first.line.cutReads(false)
        // The connection is said to be back: what failed is sent again, and is not written over
        // theirs.
        await first.page.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect.poll(() => editorText(first.field)).toBe('One two three')
        expect(await stored()).toBe('One two three')
        await expect(first.page.getByText('Saved', { exact: true })).toBeVisible()
        await expect(first.page.getByRole('alert')).toHaveCount(0)
        // The caret stayed after the word it typed.
        await first.type('!')
        await expect.poll(stored).toBe('One two! three')
        await comeBack(second.page)
        await expect.poll(() => editorText(second.field)).toBe('One two! three')
      })

    for (const [how, leave] of Object.entries({ ...LEAVINGS, 'put behind another': hideTab }))
      test(`the tab ${how} before the answer is back, words added elsewhere since: all stay`, async ({
        page,
        baseURL,
      }) => {
        const { stored, tab } = await twoTabs(page, place, baseURL!)
        const first = await tab()
        const save = first.line.holdWrite()
        await first.type(' two')
        await save.landed
        const second = await tab('One two')
        await second.type(' three')
        await expect.poll(stored).toBe('One two three')
        await first.type('!')
        await leave(first.page)
        save.end('answered')
        await expect.poll(stored).toBe('One two! three')
      })

    test('written on one line in two tabs, Undo takes back its own words and leaves theirs whole', async ({
      page,
      baseURL,
    }) => {
      const { stored, tab } = await twoTabs(page, place, baseURL!)
      const [first, second] = [await tab(), await tab()]
      await first.type(' mine')
      await expect.poll(stored).toBe('One mine')
      await second.type(' theirs')
      await expect.poll(stored).toMatch(/theirs/)
      await first.type(' too')
      await expect.poll(stored).toMatch(/mine too/)
      const both = await stored()
      expect(both?.split(' ').sort()).toEqual(['One', 'mine', 'theirs', 'too'])
      await expect.poll(() => editorText(first.field)).toBe(both)
      for (let i = 0; i < 6; i++) await first.page.keyboard.press('ControlOrMeta+z')
      await expect.poll(stored).toBe('One theirs')
      expect(await editorText(first.field)).toBe('One theirs')
    })
  })
