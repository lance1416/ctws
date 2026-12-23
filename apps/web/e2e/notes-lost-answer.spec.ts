import { expect, test, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  comeBack,
  cutLine,
  editorText,
  makeProject,
  makeTask,
  openRow,
  registerFreshUser,
  taskNotes,
  WEB,
} from './helpers'

/**
 * A save of a text that was there already, whose answer is slow or lost, while words come into it
 * from another tab: in every editor there is, what each wrote stays, one time.
 */

const START = '2026-09-11T10:30'

/** Writes a text, and gives where it is stored, and how a tab opens it over any line. */
const PLACES = {
  'a note’s page': async (page: Page, body: string) => {
    const { id } = await apiPost<{ id: string }>(page, '/notes', { title: 'Prep', body })
    return {
      at: `/notes/${id}`,
      name: 'Note',
      open: (tab: Page, line: string) => tab.goto(`${line}/notes/${id}`),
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
      name: 'Notes for this meeting',
      open: async (tab: Page, line: string) => {
        await tab.goto(`${line}/meetings/${meetingId}?at=${START}`)
        await tab.getByRole('button', { name: 'Edit the notes' }).click()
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
      name: /^Notes on /,
      open: (tab: Page, line: string) => tab.goto(`${line}/today/wrap-up`),
    }
  },
  'a task’s notes': async (page: Page, body: string) => {
    const pid = await makeProject(page, 'P')
    const id = await makeTask(page, pid, 'Pick a mover', { notes: body })
    return {
      at: `/tasks/${id}`,
      name: 'Notes',
      open: async (tab: Page, line: string) => {
        await tab.goto(`${line}/projects/${pid}`)
        await openRow(tab, 'Pick a mover')
        await taskNotes(tab)
      },
    }
  },
}

const lines: Awaited<ReturnType<typeof cutLine>>[] = []
test.afterEach(() => lines.splice(0).forEach((line) => line.close()))

/** `One` in two tabs, the caret at its end in both, each over a line of its own. */
async function twoTabs(page: Page, place: keyof typeof PLACES, to: string) {
  await registerFreshUser(page)
  const { at, name, open } = await PLACES[place](page, 'One')
  const stored = async () => {
    const res = await page.context().request.get(`/api/v1${at}`, { headers: WEB })
    const { body, notes } = (await res.json()) as { body?: string; notes?: string }
    return body ?? notes
  }
  const tab = async (body = 'One') => {
    const line = await cutLine(to)
    lines.push(line)
    const its = await page.context().newPage()
    await open(its, line.url)
    const field = its.getByRole('textbox', { name, exact: typeof name === 'string' })
    await field.click()
    await expect(its.locator('[data-markdown-editor] .cm-content')).toBeFocused()
    await expect.poll(() => editorText(field)).toBe(body)
    await its.keyboard.press('ControlOrMeta+End')
    return { page: its, field, line, type: (words: string) => its.keyboard.type(words) }
  }
  return { stored, tab }
}

for (const place of Object.keys(PLACES) as (keyof typeof PLACES)[])
  for (const ending of ['504', 'cut'] as const)
    test(`${place}: the answer ends in ${ending === 'cut' ? 'a line cut' : 'a 504'}, words added elsewhere before it: all stay`, async ({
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
      save.end(ending)
      // A request whose line is cut may be sent again by the browser itself, unsaid.
      if (ending === '504') await expect(first.page.getByRole('alert')).toBeVisible()
      // The connection is said to be back: what failed is sent again, and is not written over theirs.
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
