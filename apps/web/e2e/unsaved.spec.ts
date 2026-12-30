import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  fillSignUp,
  freshEmail,
  makeProject,
  openNewTask,
  PASSWORD,
  registerFreshUser,
  WEB,
} from './helpers'

/**
 * What is typed is not thrown away by a stray key. Escape, the scrim, the close button and leaving the
 * page all ask first when a new thing is half written. What is there already has nothing to lose:
 * each of its values saves itself.
 */

const asked = (pane: Locator) =>
  pane.getByRole('alert').filter({ hasText: /unsaved changes|Discard the changes\?/ })

test('leaving a new person asks, and Keep editing keeps what was typed', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await page.goto('/people/new')
  const main = page.getByRole('main')
  const name = page.getByLabel('Given name', { exact: true })
  await name.fill('Yan')
  await page.getByRole('link', { name: 'Cancel' }).click()

  await expect(asked(main)).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(/\/people\/new$/)
  await expect(name).toHaveValue('Yan')

  // Away by the icon bar, the same question.
  await page
    .getByRole('navigation', { name: 'Modules' })
    .getByRole('link', { name: 'Today' })
    .click()
  await expect(asked(main)).toBeVisible()
  await expect(page).toHaveURL(/\/people\/new$/)

  // Discard is the way out when that is what was meant.
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(page).toHaveURL(/\/today$/)
})

test('leaving New person with nothing typed just goes', async ({ page }) => {
  await registerFreshUser(page, '/people')
  await page.goto('/people/new')
  await page.getByRole('link', { name: 'Cancel' }).click()
  await expect(page).toHaveURL(/\/people$/)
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
