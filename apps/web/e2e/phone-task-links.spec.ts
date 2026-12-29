import { addDays } from '@ctws/core/day'
import { expect, test, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  dayInZone,
  makeProject,
  makeTask,
  registerFreshUser,
  WEB,
} from './helpers'

/** Every link to a task, on a phone: the task is there in the sheet, and Back goes to the link. */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

const sheet = (page: Page) => page.getByRole('complementary', { name: 'Inspector' })
const showsTask = (page: Page, title: string) =>
  expect(sheet(page).getByRole('textbox', { name: 'Title' })).toHaveValue(title)

async function longProject(page: Page) {
  const pid = await makeProject(page, 'House')
  for (let i = 0; i < 12; i++) await makeTask(page, pid, `Room ${i}`)
  const parent = await makeTask(page, pid, 'Kitchen')
  return { pid, parent }
}

test('an address that names a task opens it, done and folded away too', async ({ page }) => {
  await registerFreshUser(page)
  const { pid, parent } = await longProject(page)
  const open = await makeTask(page, pid, 'Paint the wall', {}, parent)
  const done = await makeTask(page, pid, 'Buy the paint', { status: 'done' }, parent)
  for (const [id, title] of [
    [open, 'Paint the wall'],
    [done, 'Buy the paint'],
  ] as const)
    for (const to of [
      `/tasks/${id}`,
      `/projects/${pid}?task=${id}`,
      `/projects/${pid}?reveal=${id}`,
    ]) {
      await page.goto('/more')
      await page.goto(to)
      await showsTask(page, title)
      await expect(page).toHaveURL(new RegExp(`/projects/${pid}\\?inspect=task%3A${id}$`))
      await page.goBack()
      await expect(page).toHaveURL(/\/more$/)
    }
  // Closed, it stays closed on a reload, over the project.
  await page.goto(`/tasks/${open}`)
  await sheet(page).getByRole('button', { name: 'Close', exact: true }).click()
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'House' })).toBeVisible()
  await expect(sheet(page)).toHaveCount(0)
})

test('a task pressed on the workbench or found by search opens, and Back returns', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { pid, parent } = await longProject(page)
  await makeTask(page, pid, 'Paint the wall', { status: 'in_progress' }, parent)
  await makeTask(page, pid, 'Buy the brushes', { status: 'done' }, parent)
  await page.goto('/')
  await page.getByRole('main').getByRole('link', { name: 'Paint the wall' }).click()
  await showsTask(page, 'Paint the wall')
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  await expect(sheet(page)).toHaveCount(0)

  // Found from the project's own page too, where only the address changes.
  for (const from of ['/more', `/projects/${pid}`]) {
    await page.goto(from)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox').fill('brushes')
    await page.getByRole('option', { name: /Buy the brushes/ }).click()
    await showsTask(page, 'Buy the brushes')
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`${from}$`))
    await expect(sheet(page)).toHaveCount(0)
  }
})

test('a task named in a note, a message, a reminder or a review opens', async ({ page }) => {
  await registerFreshUser(page)
  const { pid, parent } = await longProject(page)
  const id = await makeTask(page, pid, 'Paint the wall', {}, parent)
  await makeTask(page, pid, 'Buy the paint', { status: 'done' })
  const mention = `[@Paint the wall](ctws://task/${id})`
  const note = await apiPost(page, '/notes', { body: `See ${mention}` })
  const { id: org } = await apiPost(page, '/organisations', { name: 'Morrow' })
  const message = await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    parties: [{ type: 'organisation', id: org, role: 'to' }],
    subject: 'The wall',
    body: `About ${mention}`,
  })
  const today = dayInZone(await accountZone(page))
  await page.request.put(`/api/v1/reminders/task/${id}`, {
    headers: WEB,
    data: { onDay: today, why: null },
  })
  // The review may open on the week before: this one is asked for.
  const monday = addDays(today, -((new Date(`${today}T00:00Z`).getUTCDay() + 6) % 7))
  const mentioned = page.getByRole('main').locator('[data-mention="task"]')
  const reminder = page.getByRole('main').getByText('Paint the wall', { exact: true })
  for (const [from, link] of [
    [`/notes/${note.id}`, mentioned],
    [`/communication/${message.id}`, mentioned],
    ['/today', reminder],
    [`/review?week=${monday}`, page.getByRole('main').getByText('Buy the paint', { exact: true })],
  ] as const) {
    await page.goto(from)
    await expect(link.first()).toBeVisible()
    const at = page.url()
    await link.first().click()
    await showsTask(page, from.startsWith('/review') ? 'Buy the paint' : 'Paint the wall')
    await page.goBack()
    await expect(page).toHaveURL(at)
  }
})
