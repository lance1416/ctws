import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, registerFreshUser, WEB } from './helpers'

/**
 * A small window with Set keeps the focus: words typed in it are not lost to a Tab. Run in WebKit
 * too: Safari's Tab passes over buttons, so from the last text box it goes out of the window.
 */
test.use({ viewport: { width: 1440, height: 900 } })

const box = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })

/** Tab all the way round, and back: it is open at each step, with the focus in it. */
async function goesRound(page: Page, window: Locator) {
  for (const key of ['Tab', 'Shift+Tab'])
    for (let i = 0; i < 18; i++) {
      await page.keyboard.press(key)
      await expect(window, `${key} ${i + 1}`).toBeVisible()
      await expect(window.locator(':focus'), `${key} ${i + 1}`).toHaveCount(1)
    }
}

/** A press on the page beside it closes it, also after Tab. */
async function pressedOutside(page: Page, window: Locator) {
  await page.mouse.click(1430, 890)
  await expect(window).toHaveCount(0)
}

test('Tab stays in a job, a value of one box and the people of a message', async ({ page }) => {
  await registerFreshUser(page)
  const wise = await apiPost<{ id: string }>(page, '/organisations', { name: 'Wise' })
  const { id } = await apiPost<{ id: string }>(page, '/people', { givenName: 'Femi' })
  await page.request.put(`/api/v1/people/${id}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: wise.id, title: 'Engineer', from: '2024-02' }] },
  })
  await page.goto(`/people/${id}`)
  await page.getByRole('button', { name: 'Change works at' }).click()
  const job = box(page, 'Job')
  const from = job.getByRole('textbox', { name: 'Job 1 from' })
  await from.fill('Apr 2025')
  await goesRound(page, job)
  await expect(from).toHaveValue('Apr 2025')
  await job.getByRole('button', { name: 'Set', exact: true }).click()
  await expect(job).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Works at' })).toContainText('Since Apr 2025')

  await page.getByRole('button', { name: 'Add other names' }).click()
  const names = box(page, 'Other names')
  await names.getByRole('textbox').first().fill('Olu')
  await goesRound(page, names)
  await expect(names.getByRole('textbox').first()).toHaveValue('Olu')
  await pressedOutside(page, names)

  const m = await apiPost<{ id: string }>(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    parties: [{ type: 'person', id, role: 'to' }],
    body: 'The route.',
  })
  await page.goto(`/communication/${m.id}`)
  await page.getByRole('button', { name: 'Change To' }).click()
  const people = box(page, 'People')
  await people.getByRole('combobox', { name: 'To' }).fill('Zoe Lind')
  await goesRound(page, people)
  await expect(people.getByRole('combobox', { name: 'To' })).toHaveValue('Zoe Lind')
  await page.keyboard.press('Escape')
  await pressedOutside(page, people)
})

test('Tab stays in who attends a meeting', async ({ page }) => {
  await registerFreshUser(page)
  await apiPost(page, '/people', { givenName: 'Ana' })
  const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Review',
    startsLocal: '2027-01-05T09:00',
    timeZone: 'UTC',
    durationMinutes: 30,
  })
  await page.goto(`/meetings/${meetingId}`)
  await page
    .getByRole('main')
    .getByRole('button', { name: /^(Change|Add).*attend|^Attending/i })
    .first()
    .click()
  const window = box(page, 'Attending')
  await window.getByRole('checkbox', { name: 'Ana' }).check()
  await goesRound(page, window)
  await expect(window.getByRole('checkbox', { name: 'Ana' })).toBeChecked()
  await window.getByRole('button', { name: 'Set', exact: true }).click()
  await expect(window).toHaveCount(0)
})

test('Esc closes the calendar first, and the window it is in at the next press', async ({
  page,
}) => {
  await registerFreshUser(page)
  const wise = await apiPost<{ id: string }>(page, '/organisations', { name: 'Wise' })
  const { id } = await apiPost<{ id: string }>(page, '/people', { givenName: 'Femi' })
  await page.request.put(`/api/v1/people/${id}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: wise.id, title: 'Engineer', from: '2024-02' }] },
  })
  await page.goto(`/people/${id}`)
  await page.getByRole('button', { name: 'Change works at' }).click()
  const job = box(page, 'Job')
  const from = job.getByRole('textbox', { name: 'Job 1 from' })
  await from.click()
  await from.fill('Apr 2025')
  await expect(job.locator('[data-calendar-open]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(job.locator('[data-calendar-open]')).toHaveCount(0)
  await expect(from).toHaveValue('Apr 2025')
  await page.keyboard.press('Escape')
  await expect(job).toHaveCount(0)
})
