import { expect, test, type Page } from '@playwright/test'
import { captureBox, makeProject, makeTask, registerFreshUser, serverTask } from './helpers'

/** Undo for one who takes longer than the line shows. The page's timers are the test's to turn. */
const foot = (page: Page) => page.locator('[data-toast]')

async function planned(page: Page) {
  await page.clock.install()
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving flat')
  await makeTask(page, pid, 'Book the van')
  await makeTask(page, pid, 'Pack the books')
  await page.reload()
  const plan = (title: string) =>
    page
      .getByRole('region', { name: 'Ready to start' })
      .getByRole('button', { name: `Plan “${title}” for today` })
  await plan('Book the van').click()
  await expect(foot(page)).toContainText('Plan changed')
  const day = async (title: string) => (await serverTask(page, pid, title)).scheduledOn
  await expect.poll(() => day('Book the van')).not.toBeNull()
  await page.mouse.move(5, 5)
  return { plan, day }
}

test('the line stays while Undo has the focus', async ({ page }) => {
  await planned(page)
  const undo = foot(page).getByRole('button', { name: 'Undo' })
  await undo.focus()
  await page.clock.runFor(20_000)
  await expect(undo).toBeFocused()
  await undo.blur()
  await page.clock.runFor(6000)
  await expect(foot(page)).toHaveCount(0)
})

test('Ctrl Z still takes back a change whose line has gone, and says so', async ({ page }) => {
  const { day } = await planned(page)
  await page.clock.runFor(6000)
  await expect(foot(page)).toHaveCount(0)
  await page.locator('body').press('ControlOrMeta+z')
  await expect.poll(() => day('Book the van')).toBeNull()
  await expect(foot(page)).toContainText('Taken back: Plan changed')
})

test('a row that goes once it is saved takes no focus from its Undo', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving flat')
  for (const title of ['Book the van', 'Pack the books']) await makeTask(page, pid, title)
  await page.reload()
  let answer!: () => void
  const held = new Promise<void>((resolve) => (answer = resolve))
  await page.route('**/api/v1/tasks/*', async (route) => {
    if (route.request().method() === 'PATCH') await held
    await route.continue()
  })
  const ready = page.getByRole('region', { name: 'Ready to start' })
  await ready.getByRole('button', { name: 'Plan “Book the van” for today' }).click()
  const undo = foot(page).getByRole('button', { name: 'Undo' })
  await undo.focus()
  answer()
  await expect
    .poll(async () => (await serverTask(page, pid, 'Book the van')).scheduledOn)
    .not.toBeNull()
  await page.waitForLoadState('networkidle')
  await expect(ready.getByText('Book the van')).toHaveCount(0)
  await expect(undo).toBeFocused()
})

test('a finished task that leaves Today takes no focus from what is being typed', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving flat')
  for (const title of ['Book the van', 'Pack the books'])
    await makeTask(page, pid, title, { status: 'in_progress' })
  await page.goto('/today')
  const main = page.getByRole('main')
  await main
    .getByRole('button', { name: 'Mark “Book the van” done' })
    .and(page.locator('[data-status-button]'))
    .click()
  await page.keyboard.press('c')
  const box = captureBox(page)
  await box.fill('Ask about the lift')
  // It stays a moment, finished, then goes.
  await expect(main.locator('[data-today-row]').filter({ hasText: 'Book the van' })).toHaveCount(0)
  await page.keyboard.type(' too')
  await expect(box).toBeFocused()
  await expect(box).toHaveValue('Ask about the lift too')
})
