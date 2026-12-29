import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  apiPost,
  fillSignUp,
  freshEmail,
  makeProject,
  openNewTask,
  PASSWORD,
  registerFreshUser,
  WEB,
} from './helpers'
import { dayOffset } from './days'

/**
 * An edit is not thrown away by a stray key. Escape, the scrim, the close button and leaving the
 * page all ask first when a person, a meeting or a reading item has unsaved changes. A task has none
 * to lose: each of its fields saves itself.
 */

const asked = (pane: Locator) =>
  pane.getByRole('alert').filter({ hasText: /unsaved changes|Discard the changes\?/ })

/** A person's edit page, open; a person is edited on a page, not in a pane. */
async function person(page: Page, channels: object[] = []) {
  await registerFreshUser(page, '/people')
  const made = await apiPost(page, '/people', { name: 'Ying Chen', channels })
  await page.goto(`/people/${made.id}/edit`)
  await expect(page.getByLabel('Given name', { exact: true })).toBeVisible()
  return made.id as string
}

test('leaving an edited person asks, and Keep editing keeps the edit', async ({ page }) => {
  const id = await person(page)
  const main = page.getByRole('main')
  const name = page.getByLabel('Given name', { exact: true })
  await name.fill('Yan')
  await page.getByRole('link', { name: 'Cancel' }).click()

  await expect(asked(main)).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(new RegExp(`/people/${id}/edit$`))
  await expect(name).toHaveValue('Yan')

  // Discard is the way out when that is what was meant.
  await page.getByRole('link', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(page).toHaveURL(new RegExp(`/people/${id}$`))
})

test('leaving a person form with nothing changed just goes', async ({ page }) => {
  const id = await person(page)
  await page.getByRole('link', { name: 'Cancel' }).click()
  await expect(page).toHaveURL(new RegExp(`/people/${id}$`))
})

test('a person whose phone is stored in an older spelling is left untouched without asking', async ({
  page,
}) => {
  const id = await person(page, [{ kind: 'phone', value: '+86-138-0000-0000', label: null }])
  // The phone module has had its turn: the number is shown settled.
  await expect(page.getByRole('textbox', { name: 'Phone number' })).toHaveValue('138 0000 0000')
  await page.getByRole('link', { name: 'Cancel' }).click()
  await expect(page).toHaveURL(new RegExp(`/people/${id}$`))
})

test('leaving an edited meeting asks, and Keep editing keeps the edit', async ({ page }) => {
  // A meeting is edited on a page, guarded as a person's is.
  await registerFreshUser(page)
  const m = await apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    title: 'Weekly',
    startsLocal: `${dayOffset(5)}T18:00`,
    timeZone: 'America/Toronto',
    durationMinutes: 60,
  })
  const occurrence = new URLSearchParams({ at: m.recurrenceId })
  await page.goto(`/meetings/${m.meetingId}/edit?${occurrence}&scope=all`)
  const main = page.getByRole('main')
  const title = page.getByLabel('Title', { exact: true })
  await title.fill('Weekly sync')
  await main.getByRole('button', { name: 'Cancel', exact: true }).click()

  await expect(asked(main)).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(new RegExp(`/meetings/${m.meetingId}/edit`))
  await expect(title).toHaveValue('Weekly sync')

  // Discard is the way out when that is what was meant.
  await main.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Weekly')
})

test('leaving an edited reading item asks, and Keep editing keeps the edit', async ({ page }) => {
  // A reading item is edited on a page, guarded as a person's is.
  await registerFreshUser(page)
  const item = await apiPost(page, '/reading', { kind: 'book', title: 'The C book' })
  await page.goto(`/reading/${item.id}/edit`)
  const main = page.getByRole('main')
  const title = page.getByLabel('Title', { exact: true })
  await title.fill('The C Programming Language')
  await main.getByRole('button', { name: 'Cancel', exact: true }).click()

  await expect(asked(main)).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(new RegExp(`/reading/${item.id}/edit$`))
  await expect(title).toHaveValue('The C Programming Language')

  // Away by the icon bar, the same question.
  await page
    .getByRole('navigation', { name: 'Modules' })
    .getByRole('link', { name: 'Today' })
    .click()
  await expect(asked(main)).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/reading/${item.id}/edit$`))

  // Discard is the way out when that is what was meant.
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(page).toHaveURL(/\/today$/)
  await page.goto(`/reading/${item.id}`)
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('The C book')
})

test('leaving a reading edit with nothing changed just goes', async ({ page }) => {
  await registerFreshUser(page)
  const item = await apiPost(page, '/reading', { kind: 'book', title: 'The C book' })
  await page.goto(`/reading/${item.id}/edit`)
  await page.getByRole('main').getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/reading/${item.id}$`))
})

/** Each dialog: its name, its box, and a way to open it, again and again from the same place. */
const newDialogs: [string, string, (page: Page) => Promise<() => Promise<unknown>>][] = [
  [
    'New task',
    'Title',
    async (page) => {
      const pid = await makeProject(page, 'P')
      await page.goto(`/projects/${pid}`)
      return () => openNewTask(page)
    },
  ],
  [
    'New meeting',
    'Title',
    async (page) => {
      await page.goto('/meetings')
      return () =>
        page
          .getByRole('main')
          .getByRole('button', { name: /^New meeting/ })
          .first()
          .click()
    },
  ],
]

for (const [name, field, setUp] of newDialogs) {
  test(`Escape closes a typed-in ${name} dialog and keeps it; Cancel asks`, async ({ page }) => {
    await registerFreshUser(page)
    const open = await setUp(page)
    await open()
    const dialog = page.getByRole('dialog', { name })
    const box = dialog.getByLabel(field, { exact: true })
    await box.fill('Half typed')

    // Esc and the scrim close it without asking; opened again, it is as it was.
    await box.press('Escape')
    await expect(dialog).toHaveCount(0)
    await open()
    await expect(box).toHaveValue('Half typed')
    await page.mouse.click(5, 5)
    await expect(dialog).toHaveCount(0)
    await open()
    await expect(box).toHaveValue('Half typed')

    // Cancel is the way to let it go, and it asks first.
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(asked(dialog)).toContainText('Discard the changes?')
    await dialog.getByRole('button', { name: 'Keep editing' }).click()
    await expect(box).toHaveValue('Half typed')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await dialog.getByRole('button', { name: 'Discard changes' }).click()
    await expect(dialog).toHaveCount(0)
    await open()
    await expect(box).toHaveValue('')
  })
}

test('what one account half typed is not in the form of the next to sign in', async ({ page }) => {
  const first = await registerFreshUser(page)
  const next = freshEmail()
  const typed = async () => {
    await page.goto('/meetings')
    await page
      .getByRole('main')
      .getByRole('button', { name: /^New meeting/ })
      .first()
      .click()
    return page.getByRole('dialog', { name: 'New meeting' }).getByLabel('Title', { exact: true })
  }
  /** The session ends under the page, and `email` signs in where it was. */
  const signInAgain = async (email: string, how: 'Sign in' | 'Create an account') => {
    await page.request.post('/api/v1/auth/logout', { headers: WEB })
    await page.reload()
    if (how === 'Create an account') {
      await page.getByRole('link', { name: how }).click()
      await fillSignUp(page, email)
    } else {
      await page.getByLabel('Email').fill(email)
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
      await page.getByRole('button', { name: how }).click()
    }
    await page.getByTestId('current-user').waitFor()
  }
  const box = await typed()
  await box.fill('Half typed')
  await box.press('Escape')

  await signInAgain(first, 'Sign in')
  await expect(await typed()).toHaveValue('Half typed')

  await signInAgain(next, 'Create an account')
  await expect(await typed()).toHaveValue('')
})
