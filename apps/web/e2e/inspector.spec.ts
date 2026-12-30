import { expect, test, type Locator, type Page } from '@playwright/test'
import { dayOffset, dueAgo } from './days'
import { apiPost, makeProject, makeTask, openDay, registerFreshUser, taskMore } from './helpers'

test.use({ timezoneId: 'Europe/London', viewport: { width: 1440, height: 900 } })

test("Mira's meeting opens beside her page; an attendee takes its place; back, reload, full page", async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  const project = await makeProject(page, 'Job hunt')
  const mira = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
  await apiPost(page, '/meetings', {
    title: 'Stripe: first screen',
    startsLocal: `${dayOffset(2)}T14:00`,
    timeZone: 'Europe/London',
    durationMinutes: 45,
    joinUrl: 'https://meet.google.com/abc-defg-hij',
    projectId: project,
    attendeeIds: [mira.id, priya.id],
  })
  await page.goto(`/people/${mira.id}`)

  await page
    .getByRole('group', { name: 'Meetings' })
    .getByRole('link', { name: /Stripe/ })
    .click()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector.getByRole('heading', { name: 'Stripe: first screen' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/people/${mira.id}\\?inspect=meeting`))
  await expect(inspector.getByRole('link', { name: 'Join' })).toBeVisible()

  await inspector.getByRole('button', { name: 'Priya Nair' }).click()
  await expect(inspector.getByRole('heading', { name: 'Priya Nair' })).toBeVisible()
  await inspector.getByRole('button', { name: 'Stripe: first screen' }).first().click()
  await expect(inspector.getByRole('heading', { name: 'Stripe: first screen' })).toBeVisible()

  await inspector.getByRole('button', { name: 'Priya Nair' }).click()
  await expect(inspector.getByRole('heading', { name: 'Priya Nair' })).toBeVisible()
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(inspector.getByRole('heading', { name: 'Stripe: first screen' })).toBeVisible()

  // The address keeps only what is shown: a reload keeps it open, with no way back.
  await page.reload()
  await expect(inspector.getByRole('heading', { name: 'Stripe: first screen' })).toBeVisible()
  await expect(inspector.getByTitle('Back  Alt ←')).toHaveCount(0)

  await inspector.getByRole('button', { name: 'Open full page' }).click()
  await expect(page).toHaveURL(/\/meetings\//)
  await expect(inspector).toHaveCount(0)
})

test('Esc closes it and focus goes back to what opened it', async ({ page }) => {
  await registerFreshUser(page, '/')
  const mira = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  await apiPost(page, '/meetings', {
    title: 'Coffee',
    startsLocal: `${dayOffset(1)}T10:00`,
    timeZone: 'Europe/London',
    durationMinutes: 30,
    attendeeIds: [mira.id],
  })
  await page.goto(`/people/${mira.id}`)
  const row = page.getByRole('group', { name: 'Meetings' }).getByRole('link', { name: /Coffee/ })
  await row.click()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector.getByRole('heading', { name: 'Coffee' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(inspector).toHaveCount(0)
  await expect(row).toBeFocused()
})

test('the workbench opens a meeting beside it, as the occurrence; its notes are said by name', async ({
  page,
}) => {
  await registerFreshUser(page, '/')
  const m = await apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    title: 'Stripe: first screen',
    startsLocal: `${dayOffset(1)}T14:00`,
    timeZone: 'Europe/London',
    durationMinutes: 45,
  })
  await apiPost(page, '/notes', {
    body: '## Updates\n- Billing service in staging.',
    anchor: { type: 'meeting', id: m.meetingId, occurrenceId: m.recurrenceId },
  })
  await page.reload()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  const at = new RegExp(`\\?inspect=meeting(:|%3A)${m.meetingId}(@|%40)`)

  // Next meetings: the page stays the workbench.
  await page
    .locator('[data-next-meeting-card]')
    .getByRole('link', { name: 'Stripe: first screen' })
    .click()
  await expect(inspector.getByRole('heading', { name: 'Stripe: first screen' })).toBeVisible()
  await expect(page).toHaveURL(at)
  // A note in the timeline by its name, not its markdown.
  const timeline = inspector.getByRole('region', { name: 'Timeline' }).first()
  await expect(timeline).toContainText('Wrote notes')
  await expect(timeline).toContainText('Updates')
  await expect(timeline).not.toContainText('##')
  await page.keyboard.press('Escape')
  await expect(inspector).toHaveCount(0)

  // Next seven days, the same.
  await page.locator('[data-week-entry="occurrence"]').first().click()
  await expect(inspector.getByRole('heading', { name: 'Stripe: first screen' })).toBeVisible()
  await expect(page).toHaveURL(at)
})

test('a message’s Edit takes it to its page with the editor open', async ({ page }) => {
  await registerFreshUser(page, '/')
  const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
  const message = await apiPost(page, '/communication', {
    parties: [{ type: 'person', id: priya.id, role: 'to' }],
    direction: 'sent',
    channel: 'email',
    subject: 'Enquiry',
    occurredAt: new Date().toISOString(),
  })
  await page.goto(`/?inspect=communication:${message.id}`)
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector.getByRole('heading', { name: 'Enquiry' })).toBeVisible()
  // It reads as a link, not as a quiet line of text.
  const thread = inspector.getByRole('link', { name: 'Open the thread' })
  await expect(thread).toHaveAttribute('href', `/communication/threads/${message.threadId}`)
  await expect(thread).toHaveCSS('text-decoration-line', 'underline')
  await inspector.getByRole('button', { name: 'Edit' }).click()
  // On its thread's page, at the message, with its text open where it is.
  const at = new RegExp(
    `/communication/threads/${message.threadId as string}#message-${message.id}$`,
  )
  await expect(page).toHaveURL(at)
  await expect(inspector).toHaveCount(0)
  const text = page.getByRole('textbox', { name: 'What was said' })
  await expect(text).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(text).toHaveCount(0)
  await expect(page).toHaveURL(at)
})

test('/meetings/new names no meeting, and goes to the meetings', async ({ page }) => {
  await registerFreshUser(page, '/meetings/new')
  await expect(page).toHaveURL(/\/meetings$/)
})

/** Opens the fourth of seven late tasks from Today's list of them, in the inspector. */
/** On the row at `n` of seven, the latest first: its name, and on the desk its place. */
async function isAt(inspector: Locator, n: number) {
  await expect(inspector.getByLabel('Title', { exact: true })).toHaveValue(`Late ${8 - n}`)
  if ((inspector.page().viewportSize()?.width ?? 0) >= 1024)
    await expect(inspector.getByText(`${n} of 7`)).toBeVisible()
}

async function fourthLate(page: Page) {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Job hunt')
  for (let i = 1; i <= 7; i++) await makeTask(page, pid, `Late ${i}`, { dueAt: dueAgo(i) })
  await page.reload()
  const block = page.getByRole('region', { name: 'Late', exact: true })
  await block.getByRole('button', { name: 'All 7' }).click()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await inspector.getByRole('button', { name: 'Late 4', exact: true }).click()
  await isAt(inspector, 4)
  return inspector
}

/** What opens over a task in the inspector, each with the keyboard in it. */
const LAYERS = {
  'the status menu': async (page: Page) => {
    await page.getByRole('button', { name: /^Status:/ }).click()
    return page.getByRole('menu')
  },
  'the “…” menu': async (page: Page) => {
    await page
      .getByRole('complementary', { name: 'Inspector' })
      .getByRole('button', { name: 'More', exact: true })
      .click()
    return page.getByRole('menu')
  },
  'the calendar': async (page: Page) => {
    const calendar = await openDay(page, 'Due')
    await calendar.getByRole('button', { name: 'Due tomorrow' }).focus()
    return calendar
  },
  'the Move to dialog': async (page: Page) => {
    await taskMore(page, 'Move to…')
    const dialog = page.getByRole('dialog', { name: /^Move “Late 4” to/ })
    await dialog.locator('button').first().focus()
    return dialog
  },
}

for (const width of [1440, 390])
  for (const [name, openLayer] of Object.entries(LAYERS))
    test(`at ${width} the arrows belong to ${name} while it is open`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const inspector = await fourthLate(page)
      const layer = await openLayer(page)
      await expect(layer).toBeVisible()
      // Each key, and which of a menu's items it goes to.
      for (const [key, item] of [
        ['ArrowDown', 0],
        ['ArrowDown', 1],
        ['ArrowUp', 0],
        ['Alt+ArrowLeft', 0],
      ] as const) {
        await page.keyboard.press(key)
        if (name.endsWith('menu'))
          await expect(layer.getByRole('menuitem').nth(item), key).toBeFocused()
        await isAt(inspector, 4)
        await expect(layer, key).toBeVisible()
      }
      // Esc closes it alone, and the arrows are the inspector's again.
      await page.keyboard.press('Escape')
      await expect(layer).toHaveCount(0)
      await isAt(inspector, 4)
      // From a menu's button too, which ↓ does not open here; and again, without a press in between.
      await inspector.getByRole('button', { name: 'More', exact: true }).focus()
      await page.keyboard.press('ArrowDown')
      await isAt(inspector, 5)
      await expect(layer).toHaveCount(0)
      await page.keyboard.press('ArrowUp')
      await isAt(inspector, 4)
      await page.keyboard.press('Alt+ArrowLeft')
      await expect(inspector.getByRole('heading', { name: 'Late', exact: true })).toBeVisible()
    })

test('in a field of the inspector the arrows move in its text', async ({ page }) => {
  const inspector = await fourthLate(page)
  await inspector.getByRole('textbox', { name: 'Title' }).click()
  for (const key of ['ArrowDown', 'ArrowUp', 'Alt+ArrowLeft']) {
    await page.keyboard.press(key)
    await isAt(inspector, 4)
    await expect(inspector.getByRole('textbox', { name: 'Title' }), key).toBeFocused()
  }
})

test('an address that asks for a project beside the page opens the project’s page', async ({
  page,
}) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Atlas')
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/people')
    await page.goto(`/notes?inspect=project:${project}`)
    await expect(page).toHaveURL(new RegExp(`/projects/${project}$`))
    await expect(page.getByRole('heading', { name: 'Atlas', level: 1 })).toBeVisible()
    await expect(page.getByRole('complementary', { name: 'Inspector' })).toHaveCount(0)
    // In place of it: Back goes to where one was, not to the address that would send one here again.
    await page.goBack()
    await expect(page).toHaveURL(/\/people$/)
  }
})
