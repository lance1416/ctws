import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, gate, pickOne, registerFreshUser, WEB } from './helpers'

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

test('Esc closes what is open over the window first, and what is typed in it stays', async ({
  page,
}) => {
  await registerFreshUser(page)
  const wise = await apiPost<{ id: string }>(page, '/organisations', { name: 'Wise' })
  const { id } = await apiPost<{ id: string }>(page, '/people', { givenName: 'Femi' })
  await page.request.put(`/api/v1/people/${id}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: wise.id, title: 'Engineer', from: '2024-02' }] },
  })
  const options = page.getByRole('option')
  const calendar = page.locator('[data-calendar-open]')
  /** The first Esc takes `over` away and leaves the window. */
  const onlyOver = async (window: Locator, over: Locator) => {
    await expect(over.first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(over).toHaveCount(0)
    await expect(window).toBeVisible()
  }
  const closes = async (window: Locator) => {
    await page.keyboard.press('Escape')
    await expect(window).toHaveCount(0)
  }

  // The organisations that fit.
  await page.goto(`/people/${id}`)
  await page.getByRole('button', { name: 'Change works at' }).click()
  const job = box(page, 'Job')
  const role = job.getByRole('textbox', { name: 'Role 1', exact: true })
  await role.fill('Adviser')
  await job.getByRole('button', { name: /^Organisation of job 1/ }).click()
  await job.getByRole('combobox', { name: 'Organisation of job 1' }).fill('Wi')
  await onlyOver(job, options)
  await expect(role).toHaveValue('Adviser')
  await closes(job)

  // A menu, and the countries, which are a panel of their own.
  await page.getByRole('button', { name: 'Add phone, email or link' }).click()
  const way = box(page, 'Phone, email or link')
  await way.getByRole('textbox', { name: 'Label' }).fill('Desk')
  await way.getByRole('button', { name: /^Type/ }).click()
  await onlyOver(way, page.getByRole('menu'))
  await pickOne(way, 'Type', 'Phone')
  await way.getByRole('button', { name: /^Country: / }).click()
  await onlyOver(way, options)
  await expect(way.getByRole('textbox', { name: 'Label' })).toHaveValue('Desk')
  await closes(way)

  // The people that fit, with nobody among them too.
  const m = await apiPost<{ id: string }>(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    parties: [{ type: 'person', id, role: 'to' }],
    body: 'The route.',
  })
  await page.goto(`/communication/${m.id}`)
  await page.getByRole('button', { name: 'Change To' }).click()
  const people = box(page, 'People')
  await people.getByRole('combobox', { name: 'To' }).fill('Zoe')
  await onlyOver(people, options)
  await expect(people.getByRole('button', { name: 'Remove Femi' })).toBeVisible()
  await closes(people)

  // A calendar opened by its button, and paged: Safari gives neither button the focus.
  await page.getByRole('button', { name: /change the date and time$/ }).click()
  const when = box(page, 'Date and time')
  await when.getByRole('textbox', { name: 'When, time' }).fill('07:45')
  await when.getByRole('button', { name: 'Open the calendar' }).click()
  await onlyOver(when, calendar)
  await when.getByRole('button', { name: 'Open the calendar' }).click()
  await when.getByRole('button', { name: 'Previous month' }).click()
  await onlyOver(when, calendar)
  await expect(when.getByRole('textbox', { name: 'When, time' })).toHaveValue('07:45')
  await closes(when)
})

test('Tab in what opened from the window, or in another one, is not the window’s', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/people', { givenName: 'Ana' })
  await page.goto(`/people/${id}`)
  await page.getByRole('button', { name: 'Add phone, email or link' }).click()
  const way = box(page, 'Phone, email or link')
  await way.getByRole('textbox', { name: 'Label' }).fill('Desk')
  await pickOne(way, 'Type', 'Phone')
  await way.getByRole('button', { name: /^Country: / }).click()
  await expect(page.getByRole('combobox', { name: 'Find a country' })).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(way.getByRole('textbox', { name: 'Label' })).toHaveValue('Desk')

  // One still being saved stays, and a dialog opens over it.
  const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Review',
    startsLocal: '2027-01-05T09:00',
    timeZone: 'UTC',
    durationMinutes: 30,
  })
  await page.goto(`/meetings/${meetingId}`)
  const saved = gate()
  await page.route('**/api/v1/people', async (route) => {
    if (route.request().method() === 'POST') await saved.wait
    await route.fallback()
  })
  await page
    .getByRole('main')
    .getByRole('button', { name: /^(Change|Add).*attend|^Attending/i })
    .first()
    .click()
  const attending = box(page, 'Attending')
  await attending.getByRole('searchbox').fill('Zoe Lind')
  await attending.getByRole('searchbox').press('Enter')
  await attending.getByRole('searchbox').press('Tab')
  await attending.getByRole('button', { name: 'Set', exact: true }).click()
  await page.getByRole('main').getByRole('button', { name: 'Task', exact: true }).click()
  const task = page.getByRole('dialog', { name: 'New task' })
  await expect(task.locator(':focus')).toHaveCount(1)
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    await expect(task.locator(':focus')).toHaveCount(1)
  }
  saved.open()
  await expect(attending).toHaveCount(0)
})
