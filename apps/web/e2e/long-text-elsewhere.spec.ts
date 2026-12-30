import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  comeBackAndRead,
  editorText,
  makeProject,
  registerFreshUser,
  WEB,
} from './helpers'

/**
 * A long text with no editor of its own, written on two pages that each opened it before the other
 * saved: the second is asked, and neither page's words go without a word.
 */

const AT = '2026-09-11T10:30'

type Place = {
  name: string
  open: (page: Page) => Promise<{
    path: string
    /** The read that shows it. */
    read: RegExp
    /** What the server has. */
    stored: () => Promise<string | null>
    write: (text: string | null) => Promise<void>
  }>
  /** Opens its box. */
  box: (page: Page) => Promise<Locator>
}

const patch = async (page: Page, path: string, data: unknown) => {
  const res = await page.request.patch(`/api/v1${path}`, { headers: WEB, data })
  expect(res.ok()).toBe(true)
}

const PLACES: Place[] = [
  {
    name: 'Purpose',
    open: async (page) => {
      const id = await makeProject(page, 'Job hunt')
      const write = (purpose: string | null) => patch(page, `/projects/${id}`, { purpose })
      await write('A job')
      return {
        path: `/projects/${id}`,
        read: /\/api\/v1\/projects(\?.*)?$/,
        write,
        stored: async () => {
          const res = await page.request.get(`/api/v1/projects/${id}`, { headers: WEB })
          return ((await res.json()) as { purpose: string | null }).purpose
        },
      }
    },
    box: async (page) => {
      await page.getByRole('button', { name: /^Purpose: / }).click()
      return page.getByRole('textbox', { name: 'Purpose' })
    },
  },
  {
    name: 'Description',
    open: async (page) => {
      const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
        title: 'Lease review',
        startsLocal: AT,
        timeZone: await accountZone(page),
        durationMinutes: 30,
        note: 'A job',
      })
      return {
        path: `/meetings/${meetingId}?at=${AT}`,
        read: /\/api\/v1\/meetings\/.*occurrences/,
        write: (note) => patch(page, `/meetings/${meetingId}`, { note }),
        stored: async () => {
          const res = await page.request.get(`/api/v1/meetings/${meetingId}`, { headers: WEB })
          return ((await res.json()) as { note: string | null }).note
        },
      }
    },
    box: async (page) => {
      await page.getByRole('button', { name: 'A job' }).click()
      return page.getByRole('textbox', { name: 'Description' })
    },
  },
]

for (const place of PLACES)
  for (const width of [1440, 1100, 390])
    test.describe(`${place.name} at ${width}`, () => {
      test.use({ viewport: { width, height: 900 } })

      /** Its box open here with words not sent, and other words saved elsewhere. */
      async function both(page: Page) {
        await registerFreshUser(page)
        const at = await place.open(page)
        await page.goto(at.path)
        const box = await place.box(page)
        await at.write('Theirs, from the other page')
        await box.fill('Mine, from this page')
        await box.blur()
        const said = page.getByRole('main').getByRole('alert')
        await expect(said).toContainText('Mine, from this page')
        await expect(said).toContainText('This was also changed somewhere else.')
        await expect(page.getByRole('main')).toContainText('Theirs, from the other page')
        expect(await at.stored()).toBe('Theirs, from the other page')
        return { at, said }
      }

      test('what was changed elsewhere is written over only when that is asked', async ({
        page,
      }) => {
        const { at, said } = await both(page)
        await page.getByRole('button', { name: `Save again: ${place.name}` }).click()
        await expect.poll(at.stored).toBe('Mine, from this page')
        await expect(said).toHaveCount(0)
        // Undo puts back what it replaced, not what this page opened on.
        await page.getByRole('button', { name: 'Undo' }).click()
        await expect.poll(at.stored).toBe('Theirs, from the other page')
      })

      test('what was typed goes on being written, or is let go', async ({ page }) => {
        const { at, said } = await both(page)
        await page.reload()
        await expect(said).toContainText('Mine, from this page')
        await page.getByRole('button', { name: `Discard the unsaved ${place.name}` }).click()
        await expect(said).toHaveCount(0)
        await expect(page.getByRole('main')).toContainText('Theirs, from the other page')
        expect(await at.stored()).toBe('Theirs, from the other page')
      })
    })

for (const place of PLACES)
  test(`${place.name}: a box only opened writes nothing, and one page's words go on`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const at = await place.open(page)
    await page.goto(at.path)
    const writes: string[] = []
    page.on('request', (r) => r.method() === 'PATCH' && writes.push(r.url()))
    const box = await place.box(page)
    await at.write('Theirs, from the other page')
    await comeBackAndRead(page, at.read)
    await box.blur()
    await expect(page.getByRole('main')).toContainText('Theirs, from the other page')
    expect(writes).toEqual([])

    // Hidden, it is saved; written on, that is a change of what this page saved, not of another's.
    await at.write('A job')
    await page.reload()
    const again = await place.box(page)
    await again.fill('One')
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    })
    await expect.poll(at.stored).toBe('One')
    await again.fill('One and two')
    await again.blur()
    await expect.poll(at.stored).toBe('One and two')
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
  })

for (const [kind, path, body] of [
  ['a person', '/people', { name: 'Ying Chen' }],
  ['an organisation', '/organisations', { name: 'Monzo' }],
] as const)
  test(`the notes of ${kind}, written on two pages, keep the words of both`, async ({ page }) => {
    await registerFreshUser(page)
    const { id } = await apiPost(page, path, body)
    await patch(page, `${path}/${id}`, { note: 'First line' })
    const stored = async () => {
      const res = await page.request.get(`/api/v1${path}/${id}`, { headers: WEB })
      return ((await res.json()) as { note: string | null }).note
    }
    const other = await page.context().newPage()
    const notes = (p: Page) => p.getByRole('main').getByRole('textbox', { name: 'Notes' })
    for (const p of [page, other]) {
      await p.goto(`${path}/${id}`)
      await notes(p).click()
      await expect(notes(p).and(p.locator('.cm-content'))).toBeFocused()
      await p.keyboard.press('ControlOrMeta+End')
    }
    await page.keyboard.type(' and theirs')
    await expect.poll(stored).toBe('First line and theirs')
    await other.keyboard.press('Enter')
    await other.keyboard.type('Mine')
    await expect.poll(stored).toContain('Mine')
    expect(await stored()).toContain('theirs')
    await expect.poll(() => editorText(notes(other))).toContain('theirs')
  })
