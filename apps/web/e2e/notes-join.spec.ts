import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  cutLine,
  editorText,
  comeBack,
  hideTab,
  LEAVINGS,
  makeProject,
  makeTask,
  type Ending,
  registerFreshUser,
  TASK_NOTES,
  WEB,
} from './helpers'

/**
 * Tabs that each began the note of one meeting occurrence, of one day, or a task's: it is one note, with the
 * words of all of them, one time each, whichever of them has a slow or a broken line, or is gone
 * before it can hear of the others.
 */

const START = '2026-09-11T10:30'

/** Opens the box, in any tab and over any line, on a place that has no note yet. */
const PLACES: Record<
  string,
  (page: Page) => Promise<(tab: Page, line?: string) => Promise<Locator>>
> = {
  'a meeting’s notes': async (page: Page) => {
    const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
      title: 'Weekly sync',
      startsLocal: START,
      timeZone: await accountZone(page),
      durationMinutes: 30,
    })
    return async (tab: Page, line = '') => {
      await tab.goto(`${line}/meetings/${meetingId}?at=${START}`)
      await tab.getByRole('button', { name: 'Write the notes' }).click()
      return tab.getByRole('textbox', { name: 'Notes for this meeting' })
    }
  },
  'a day’s note':
    async () =>
    async (tab: Page, line = '') => {
      await tab.goto(`${line}/today/wrap-up`)
      return tab.getByRole('textbox', { name: /^Notes on / })
    },
  ...Object.fromEntries(
    Object.entries(TASK_NOTES).map(([place, open]) => [
      place,
      async (page: Page) => {
        const pid = await makeProject(page, 'P')
        const id = await makeTask(page, pid, 'Pick a mover')
        return (tab: Page, line = '') => open(tab, pid, line, id)
      },
    ]),
  ),
}

/** The notes there are, a task's among them. */
const stored = async (page: Page) => {
  const { request } = page.context()
  const notes = await request.get('/api/v1/notes', { headers: WEB })
  const all = ((await notes.json()) as { notes: { body: string }[] }).notes.map((n) => n.body)
  const projects = await request.get('/api/v1/projects', { headers: WEB })
  for (const { id } of ((await projects.json()) as { projects: { id: string }[] }).projects) {
    const tasks = await request.get(`/api/v1/tasks?projectId=${id}`, { headers: WEB })
    for (const t of ((await tasks.json()) as { tasks: { notes: string | null }[] }).tasks)
      if (t.notes !== null) all.push(t.notes)
  }
  return all
}

type Line = Awaited<ReturnType<typeof cutLine>>
const lines: Line[] = []
test.afterEach(() => lines.splice(0).forEach((line) => line.close()))

type Tab = { page: Page; field: Locator; line: Line; type: (words: string) => Promise<void> }

/** Tabs, each over a line of its own, with the box of one place open in all and nothing in it. */
async function tabs(page: Page, place: string, to: string, most = 2): Promise<Tab[]> {
  await registerFreshUser(page)
  const open = await PLACES[place]!(page)
  const all: Tab[] = []
  for (let i = 0; i < most; i++) {
    const line = await cutLine(to)
    lines.push(line)
    const tab = await page.context().newPage()
    const field = await open(tab, line.url)
    await field.click()
    await expect(field.and(tab.locator('.cm-content'))).toBeFocused()
    all.push({ page: tab, field, line, type: (words) => tab.keyboard.type(words) })
  }
  return all
}

/** A first tab that wrote `Theirs`, and a second that read before it did and reads no more. */
async function both(page: Page, place: string, to: string) {
  const [first, second] = (await tabs(page, place, to)) as [Tab, Tab]
  second.line.cutReads()
  await first.type('Theirs')
  await expect.poll(() => stored(page)).toEqual(['Theirs'])
  return { first, second }
}

/** The first tab's first save has landed, its answer not back; the second has joined since. */
async function firstNotAnswered(page: Page, place: string, to: string) {
  const [first, second] = (await tabs(page, place, to)) as [Tab, Tab]
  const save = first.line.holdWrite()
  await first.type('Theirs')
  await save.landed
  await second.type('Mine')
  await expect.poll(() => stored(page)).toEqual(['Theirs\n\nMine'])
  return { first, second, save }
}

/** One note with these words, and still so once another save would have gone. */
async function keeps(page: Page, body: string) {
  await expect.poll(() => stored(page)).toEqual([body])
  await new Promise((r) => setTimeout(r, 1500))
  expect(await stored(page)).toEqual([body])
}

/** What is stored is in the box, and it says so. */
async function showsSaved(page: Page, { page: tab, field }: Tab) {
  await expect(async () => {
    await comeBack(tab)
    expect([await editorText(field)]).toEqual(await stored(page))
  }).toPass()
  await expect(tab.getByText('Saved', { exact: true })).toBeVisible()
  await expect(tab.getByRole('alert')).toHaveCount(0)
}

const online = (tab: Page) => tab.evaluate(() => window.dispatchEvent(new Event('online')))

for (const place of Object.keys(PLACES)) {
  test.describe(place, () => {
    test('begun in two tabs: the second joins the first', async ({ page, baseURL }) => {
      const { second } = await both(page, place, baseURL!)
      await second.type('Mine')
      await expect.poll(() => editorText(second.field)).toBe('Theirs\n\nMine')
      await keeps(page, 'Theirs\n\nMine')
      await expect(second.page.getByText('Saved', { exact: true })).toBeVisible()
    })

    for (const [how, leave] of Object.entries(LEAVINGS)) {
      test(`begun in two tabs, the second ${how} at once: both are kept`, async ({
        page,
        baseURL,
      }) => {
        const { second } = await both(page, place, baseURL!)
        await second.type('Mine')
        // Chrome ends a page that is busy for half a second at its close without telling it.
        await second.page.evaluate(() => new Promise((r) => requestIdleCallback(r)))
        await leave(second.page)
        await keeps(page, 'Theirs\n\nMine')
      })

      test(`the second ${how} before its answer is back: both are kept`, async ({
        page,
        baseURL,
      }) => {
        const { second } = await both(page, place, baseURL!)
        const save = second.line.holdWrite()
        await second.type('Mine')
        await save.landed
        await leave(second.page)
        save.end('answered')
        await keeps(page, 'Theirs\n\nMine')
      })

      test(`the first ${how} before its answer is back, the second joined since: both are kept`, async ({
        page,
        baseURL,
      }) => {
        const { first, second, save } = await firstNotAnswered(page, place, baseURL!)
        await leave(first.page)
        save.end('answered')
        await keeps(page, 'Theirs\n\nMine')
        await showsSaved(page, second)
      })
    }

    test('the second put behind another tab during its first save, and never told more: both', async ({
      page,
      baseURL,
    }) => {
      const { second } = await both(page, place, baseURL!)
      const save = second.line.holdWrite()
      await second.type('Mine')
      await save.landed
      await hideTab(second.page)
      await keeps(page, 'Theirs\n\nMine')
    })

    test('added as the tab was hidden, the answer lost, and written on: not added twice', async ({
      page,
      baseURL,
    }) => {
      const { second } = await both(page, place, baseURL!)
      const save = second.line.holdWrite()
      await second.type('Mine')
      await hideTab(second.page)
      await save.landed
      await second.type(' more')
      // It reads again now, as a page come back to does.
      second.line.cutReads(false)
      save.end('504')
      await keeps(page, 'Theirs\n\nMine more')
      await showsSaved(page, second)
    })

    test('the second put behind another tab keeps both, and goes on in the one', async ({
      page,
      baseURL,
    }) => {
      const { second } = await both(page, place, baseURL!)
      await second.type('Mine')
      await hideTab(second.page)
      await expect.poll(() => editorText(second.field)).toBe('Theirs\n\nMine')
      await second.type(', and on')
      await expect.poll(() => stored(page)).toEqual(['Theirs\n\nMine, and on'])
    })

    for (const [what, ending] of [
      ['a 504', '504'],
      ['a line cut', 'cut'],
    ] as [string, Ending][])
      test(`the first save of the first ends in ${what} once the second has joined: both are kept`, async ({
        page,
        baseURL,
      }) => {
        const { first, second, save } = await firstNotAnswered(page, place, baseURL!)
        save.end(ending)
        // Its own words are read back beside theirs.
        await expect.poll(() => editorText(first.field)).toBe('Theirs\n\nMine')
        await first.type(' too')
        await keeps(page, 'Theirs too\n\nMine')
        await showsSaved(page, first)
        await showsSaved(page, second)
      })

    test('a 504 to the first, then no line: sent again when it is back, both are kept', async ({
      page,
      baseURL,
    }) => {
      const { first, second, save } = await firstNotAnswered(page, place, baseURL!)
      first.line.cutReads()
      save.end('504')
      await expect(first.page.getByRole('alert')).not.toHaveCount(0)
      await online(first.page)
      await expect.poll(() => editorText(first.field)).toBe('Theirs\n\nMine')
      await keeps(page, 'Theirs\n\nMine')
      first.line.cutReads(false)
      await showsSaved(page, first)
      await showsSaved(page, second)
    })

    test('a slow answer to the first, put behind another tab meanwhile: both are kept', async ({
      page,
      baseURL,
    }) => {
      const { first, second, save } = await firstNotAnswered(page, place, baseURL!)
      await hideTab(first.page)
      await keeps(page, 'Theirs\n\nMine')
      save.end('answered')
      await showsSaved(page, first)
      await showsSaved(page, second)
    })

    test('the first writes on with no read since the second joined: the words of both stay', async ({
      page,
      baseURL,
    }) => {
      const { first, second } = await both(page, place, baseURL!)
      first.line.cutReads()
      await expect(first.page.getByText('Saved', { exact: true })).toBeVisible()
      await second.type('Mine')
      await expect.poll(() => stored(page)).toEqual(['Theirs\n\nMine'])
      await first.type(' too')
      await expect.poll(() => editorText(first.field)).toBe('Theirs too\n\nMine')
      // The caret is still after the words it typed.
      await first.type(', and on')
      await keeps(page, 'Theirs too, and on\n\nMine')
      await expect(first.page.getByText('Saved', { exact: true })).toBeVisible()
      second.line.cutReads(false)
      await showsSaved(page, second)
    })

    test('begun in three tabs at once, and written on in each: all is there one time', async ({
      page,
      baseURL,
    }) => {
      const all = await tabs(page, place, baseURL!, 3)
      const there = async (...words: string[]) => {
        await expect(async () => {
          const [body = '', ...others] = await stored(page)
          expect(others).toEqual([])
          expect(words.map((w) => body.split(w).length - 1)).toEqual(words.map(() => 1))
        }).toPass()
      }
      await Promise.all(all.map((tab, i) => tab.type(`Begun${i}`)))
      await there('Begun0', 'Begun1', 'Begun2')
      await Promise.all(all.map((tab, i) => tab.type(` more${i}`)))
      await there('Begun0 more0', 'Begun1 more1', 'Begun2 more2')
      for (const tab of all) await showsSaved(page, tab)
      await there('Begun0 more0', 'Begun1 more1', 'Begun2 more2')
    })
  })
}

test('a day’s note begun with the same words in two tabs, then emptied in one, is emptied in the other', async ({
  page,
}) => {
  await registerFreshUser(page)
  const open = await PLACES['a day’s note']!(page)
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
