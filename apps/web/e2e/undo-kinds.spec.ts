import { expect, type Locator, type Page, test } from '@playwright/test'
import { weekdayFrom } from './days'
import { apiPost, makeProject, makeReading, registerFreshUser, WEB } from './helpers'

// Every kind that is deleted from a page of its own comes back three ways, against the server:
// by Undo, from the list in Settings, and from the page that says it was deleted.

const LIST = '/settings/deleted'
const main = (page: Page) => page.getByRole('main')
const foot = (page: Page) => page.locator('[data-toast]')
const press = (page: Page, name: string) =>
  foot(page).getByRole('button', { name, exact: true }).click()
const card = (page: Page) => page.locator('[data-deleted-notice]')
const heading = (page: Page) => main(page).locator('h1').filter({ visible: true })

type Kind = {
  title: string
  /** Makes it, and answers with the address of its page. */
  make: (page: Page) => Promise<string>
  /** Its item in the "…" of its page. */
  item: RegExp
  /** What the last line of the question calls it. */
  them?: true
  api: string
  /** What has the focus on its page, when not the title: a note is opened to be written on. */
  focus?: (page: Page) => Locator
  /** Where its delete leads: its area; a thread's page stays, and says so. */
  after: RegExp
}

const idOf = (path: string) => /[0-9a-f-]{36}/.exec(path)![0]

const WEEKLY = {
  title: 'Weekly review',
  startsLocal: '2026-10-05T10:00',
  timeZone: 'Europe/London',
  durationMinutes: 30,
}

const KINDS: Record<string, Kind> = {
  project: {
    title: 'Old flat',
    make: async (page) => `/projects/${await makeProject(page, 'Old flat')}`,
    item: /^Delete Old flat/,
    api: 'projects',
    after: /\/projects$/,
  },
  person: {
    title: 'Theo Knight',
    make: async (page) => `/people/${(await apiPost(page, '/people', { name: 'Theo Knight' })).id}`,
    item: /^Delete Theo Knight/,
    them: true,
    api: 'people',
    after: /\/people$/,
  },
  organisation: {
    title: 'Stripe',
    make: async (page) =>
      `/organisations/${(await apiPost(page, '/organisations', { name: 'Stripe' })).id}`,
    item: /^Delete Stripe/,
    api: 'organisations',
    after: /\/organisations$/,
  },
  reading: {
    title: 'Thinking in Systems',
    make: async (page) =>
      `/reading/${await makeReading(page, { kind: 'book', title: 'Thinking in Systems' })}`,
    item: /^Delete Thinking/,
    api: 'reading',
    after: /\/reading$/,
  },
  note: {
    title: 'Packing list',
    make: async (page) =>
      `/notes/${(await apiPost(page, '/notes', { title: 'Packing list', body: 'Boxes' })).id}`,
    item: /^Delete Packing list/,
    api: 'notes',
    focus: (page) => page.getByRole('textbox', { name: 'Note', exact: true }),
    after: /\/notes$/,
  },
  meeting: {
    title: 'Recruiter catch-up',
    make: async (page) => {
      const m = await apiPost(page, '/meetings', { ...WEEKLY, title: 'Recruiter catch-up' })
      return `/meetings/${m.meetingId}`
    },
    item: /^Delete Recruiter/,
    api: 'meetings',
    after: /\/meetings$/,
  },
}

const question = (page: Page) => page.getByRole('alertdialog')

async function askToDelete(page: Page, kind: Kind) {
  await main(page).getByRole('button', { name: 'More', exact: true }).first().click()
  await page.getByRole('menuitem', { name: kind.item }).click()
  await expect(question(page)).toContainText(
    `You can get ${kind.them ? 'them' : 'it'} back for 30 days.`,
  )
  await question(page)
    .getByRole('button', { name: /^Delete/ })
    .click()
}

async function deleteFromPage(page: Page, kind: Kind) {
  await askToDelete(page, kind)
  await expect(foot(page)).toContainText(`Deleted ${kind.title}`)
  await expect(page).toHaveURL(kind.after)
}

const removed = async (page: Page, path: string) => {
  const gone = await page.request.delete(path, { headers: WEB })
  expect(gone.ok(), `${gone.status()} ${await gone.text()}`).toBe(true)
}

for (const [name, kind] of Object.entries(KINDS))
  test.describe(name, () => {
    test('by Undo: its page opens again, with the focus on its title', async ({ page }) => {
      await registerFreshUser(page)
      const path = await kind.make(page)
      await page.goto(path)
      await expect(heading(page)).toContainText(kind.title)
      await deleteFromPage(page, kind)
      // Its page is gone too, not its address alone: Undo opens it anew.
      await expect(heading(page).filter({ hasText: kind.title })).toHaveCount(0)
      await press(page, 'Undo')
      await expect(page).toHaveURL(new RegExp(path))
      await expect(heading(page)).toContainText(kind.title)
      await expect((kind.focus ?? heading)(page)).toBeFocused()
      await expect(foot(page)).toHaveCount(0)
    })

    test('by Ctrl Z', async ({ page }) => {
      await registerFreshUser(page)
      const path = await kind.make(page)
      await page.goto(path)
      await deleteFromPage(page, kind)
      await page.keyboard.press('ControlOrMeta+z')
      await expect(page).toHaveURL(new RegExp(path))
      await expect(heading(page)).toContainText(kind.title)
    })

    test('by a key pressed before its area is drawn', async ({ page }) => {
      await registerFreshUser(page)
      const path = await kind.make(page)
      await page.goto(path)
      await expect(heading(page)).toContainText(kind.title)
      // The address changes first, and the page after it.
      await page.evaluate((own) => {
        const { pushState, replaceState } = history
        const pressing = (write: typeof pushState) =>
          function (this: History, ...to: Parameters<typeof pushState>) {
            const left = location.pathname.startsWith(own)
            write.apply(this, to)
            if (left && !location.pathname.startsWith(own))
              document.body.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }),
              )
          }
        history.pushState = pressing(pushState)
        history.replaceState = pressing(replaceState)
      }, path)
      const back = page.waitForResponse((r) => r.url().endsWith('/restore'))
      await askToDelete(page, kind)
      await back
      await expect(page).toHaveURL(new RegExp(path))
      await expect(heading(page)).toContainText(kind.title)
      // Never left, a note's page is not opened anew, and its title has the focus as any other's.
      const focused = page.locator(':focus')
      const theirs = kind.focus ? heading(page).or(kind.focus(page)) : heading(page)
      await expect(theirs.and(focused)).toHaveCount(1)
      await expect(foot(page)).toHaveCount(0)
    })

    test('from the list, and Open leads to it', async ({ page }) => {
      await registerFreshUser(page)
      const path = await kind.make(page)
      await removed(page, `/api/v1/${kind.api}/${idOf(path)}`)
      await page.goto(LIST)
      await page.getByRole('button', { name: `Restore ${kind.title}` }).click()
      await expect(foot(page)).toContainText(`Restored ${kind.title}`)
      await press(page, 'Open')
      await expect(page).toHaveURL(new RegExp(path))
      await expect(heading(page)).toContainText(kind.title)
    })

    test('from its own page', async ({ page }) => {
      await registerFreshUser(page)
      const path = await kind.make(page)
      await removed(page, `/api/v1/${kind.api}/${idOf(path)}`)
      await page.goto(path)
      await expect(card(page)).toContainText(/You can get it back until .+\./)
      await card(page).getByRole('button', { name: 'Restore', exact: true }).click()
      await expect(foot(page)).toHaveText(`Restored ${kind.title}`)
      await expect(card(page)).toHaveCount(0)
      await expect(heading(page)).toContainText(kind.title)
      await expect((kind.focus ?? heading)(page)).toBeFocused()
    })
  })

test.describe('message', () => {
  const make = async (page: Page, subject: string, more: object = {}) => {
    const person = await apiPost(page, '/people', { name: 'Marsh Lane Lettings' })
    return apiPost(page, '/communication', {
      direction: 'received',
      channel: 'email',
      subject,
      parties: [{ type: 'person', id: person.id, role: 'from' }],
      ...more,
    })
  }
  const deleteIt = async (page: Page, id: string) => {
    await page.locator(`#message-${id}`).getByRole('button', { name: /^More/ }).click()
    await page.getByRole('menuitem', { name: 'Delete message…' }).click()
    await expect(question(page)).toContainText('You can get it back for 30 days.')
    await question(page).getByRole('button', { name: 'Delete message' }).click()
  }

  test('the last of a thread, by Undo and from the thread’s page', async ({ page }) => {
    await registerFreshUser(page)
    const m = await make(page, 'Quote for the van')
    const path = `/communication/threads/${m.threadId}`
    await page.goto(path)
    await deleteIt(page, m.id)
    await expect(card(page)).toBeVisible()
    await expect(foot(page)).toContainText('Deleted Quote for the van')
    await press(page, 'Undo')
    await expect(heading(page)).toContainText('Quote for the van')
    await expect(heading(page)).toBeFocused()

    await deleteIt(page, m.id)
    await card(page).getByRole('button', { name: 'Restore', exact: true }).click()
    await expect(heading(page)).toContainText('Quote for the van')
    await expect(page.locator(`#message-${m.id}`)).toBeVisible()
  })

  test('the old address of its thread has Restore', async ({ page }) => {
    await registerFreshUser(page)
    const m = await make(page, 'Quote for the van')
    const path = `/communication/threads/${m.threadId}`
    await page.goto(path)
    await deleteIt(page, m.id)
    await expect(page).toHaveURL(new RegExp(`/communication/${m.id}$`))

    await page.goto(path)
    await expect(card(page)).toContainText('“Quote for the van”')
    await expect(card(page)).toContainText(/You can get it back until .+\./)
    await card(page).getByRole('button', { name: 'Restore', exact: true }).click()
    await expect(card(page)).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect(heading(page)).toContainText('Quote for the van')
    await expect(heading(page)).toBeFocused()
    await expect(page.locator(`#message-${m.id}`)).toBeVisible()
  })

  test('from the list, at its place in the thread', async ({ page }) => {
    await registerFreshUser(page)
    const m = await make(page, 'Quote for the van')
    await removed(page, `/api/v1/communication/${m.id}`)
    await page.goto(LIST)
    await page.getByRole('button', { name: 'Restore Quote for the van' }).click()
    await press(page, 'Open')
    await expect(page).toHaveURL(new RegExp(`/communication/threads/.+#message-${m.id}`))
  })
})

test.describe('folder', () => {
  const more = async (page: Page, name: string, item: string) => {
    await page.getByRole('button', { name, exact: true }).first().hover()
    await page.getByRole('button', { name: `More for ${name}` }).click()
    await page.getByRole('menuitem', { name: item }).click()
  }
  const folderOf = async (page: Page, id: string) =>
    ((await (await page.request.get(`/api/v1/notes/${id}`)).json()) as { folderId: string | null })
      .folderId

  test('its note goes back in, by Undo and from the list', async ({ page }) => {
    await registerFreshUser(page)
    const talks = await apiPost(page, '/notes/folders', { name: 'Talks' })
    const note = await apiPost(page, '/notes', {
      title: 'Shape Up',
      body: 'x',
      folderId: talks.id,
    })
    await page.goto('/notes')
    for (const way of ['Undo', 'list']) {
      await more(page, 'Talks', 'Delete…')
      await expect(question(page)).toContainText('You can get it back for 30 days.')
      await question(page).getByRole('button', { name: 'Delete Talks' }).click()
      await expect(foot(page)).toContainText('Deleted Talks')
      expect(await folderOf(page, note.id)).toBeNull()
      if (way === 'Undo') await press(page, 'Undo')
      else {
        await page.goto(LIST)
        await page.getByRole('button', { name: 'Restore Talks' }).click()
        await press(page, 'Open')
        await expect(page).toHaveURL(new RegExp(`/notes\\?folder=${talks.id}`))
      }
      await expect(page.getByRole('button', { name: 'Talks', exact: true }).first()).toBeVisible()
      await expect.poll(() => folderOf(page, note.id)).toBe(talks.id)
    }
  })

  test('an empty one goes unasked, and Undo brings it back', async ({ page }) => {
    await registerFreshUser(page)
    await apiPost(page, '/notes/folders', { name: 'Empty one' })
    await page.goto('/notes')
    await more(page, 'Empty one', 'Delete…')
    await expect(foot(page)).toContainText('Deleted Empty one')
    await expect(page.getByRole('button', { name: 'Empty one', exact: true })).toHaveCount(0)
    await press(page, 'Undo')
    await expect(page.getByRole('button', { name: 'Empty one', exact: true })).toBeVisible()
  })
})

test('a web link goes unasked; Undo puts it in its place, and Open leads to Web links', async ({
  page,
}) => {
  await registerFreshUser(page)
  const stripe = await apiPost(page, '/organisations', { name: 'Stripe' })
  for (const name of ['Careers', 'Contract', 'Pricing'])
    await apiPost(page, '/resources', {
      owner: { type: 'organisation', id: stripe.id },
      url: `https://stripe.example/${name.toLowerCase()}`,
      name,
    })
  const links = page.locator('[data-web-link-row]').filter({ visible: true })
  const deleteIt = async () => {
    await links.filter({ hasText: 'Contract' }).hover()
    await page.getByRole('button', { name: 'More for Contract' }).click()
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await expect(foot(page)).toContainText('Deleted Contract')
    await expect(links).toHaveCount(2)
  }
  await page.goto(`/organisations/${stripe.id}`)
  await deleteIt()
  // The row that takes its place has the focus.
  await expect(page.getByRole('button', { name: 'More for Pricing' })).toBeFocused()
  await press(page, 'Undo')
  await expect(links).toHaveText([/Careers/, /Contract/, /Pricing/])

  await deleteIt()
  await page.goto(LIST)
  await page.getByRole('button', { name: 'Restore Contract' }).click()
  await expect(foot(page)).toContainText('Restored Contract on Stripe')
  await press(page, 'Open')
  await expect(page).toHaveURL(new RegExp(`/organisations/${stripe.id}`))
  await expect(
    main(page).getByRole('heading', { name: 'Web links' }).filter({ visible: true }),
  ).toBeFocused()
})

test('a series, and the end of one, come back', async ({ page }) => {
  await registerFreshUser(page)
  const m = await apiPost(page, '/meetings', { ...WEEKLY, rrule: 'FREQ=WEEKLY;BYDAY=MO' })
  const read = async () =>
    (
      (await (await page.request.get(`/api/v1/meetings/${m.meetingId}`)).json()) as {
        rrule?: string
      }
    ).rrule
  // A Monday to come.
  const at = `${weekdayFrom(1, 28)}T10:00`
  const path = `/meetings/${m.meetingId}?at=${encodeURIComponent(at)}`
  await page.goto(path)
  await main(page).getByRole('button', { name: 'More', exact: true }).first().click()
  await page.getByRole('menuitem', { name: /^End the series|^Delete this and all later/ }).click()
  await expect(question(page)).toContainText('You can get them back for 30 days.')
  await question(page)
    .getByRole('button', { name: /^(End|Delete)/ })
    .click()
  await expect(foot(page)).toContainText('Ended Weekly review')
  expect(await read()).toContain('UNTIL=')
  await press(page, 'Undo')
  await expect.poll(read).toBe('FREQ=WEEKLY;BYDAY=MO')

  await page.goto(path)
  await main(page).getByRole('button', { name: 'More', exact: true }).first().click()
  await page.getByRole('menuitem', { name: 'Delete the whole series…' }).click()
  await question(page)
    .getByRole('button', { name: /^Delete/ })
    .click()
  await expect(foot(page)).toContainText('Deleted the series Weekly review')
  await press(page, 'Undo')
  await expect(page).toHaveURL(new RegExp(`/meetings/${m.meetingId}`))
  await expect(heading(page)).toContainText('Weekly review')
})

test('a project comes back with its tasks, and a task on it says so', async ({ page }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Old flat')
  const task = await apiPost(page, '/tasks', {
    projectId: project,
    title: 'Measure',
    parentId: null,
  })
  await removed(page, `/api/v1/projects/${project}`)
  await page.goto(`/tasks/${task.id}`)
  await expect(card(page)).toContainText(
    /It was deleted with Old flat\. Restore brings back Old flat and all its tasks\. You can do this until .+\./,
  )
  await card(page).getByRole('button', { name: 'Restore Old flat' }).click()
  await expect(foot(page)).toHaveText('Restored Old flat')
  await expect(page).toHaveURL(new RegExp(`/projects/${project}\\?task=${task.id}`))
})
