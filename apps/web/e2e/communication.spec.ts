import { expect, test, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, textContrast, WEB } from './helpers'

async function put(page: Page, path: string, data: object) {
  const res = await page.request.put(`/api/v1${path}`, { headers: WEB, data })
  expect(res.ok(), `${path}: ${res.status()}`).toBe(true)
  return res.json() as Promise<unknown>
}

async function harbour(page: Page) {
  await registerFreshUser(page)
  const firm = await apiPost(page, '/organisations', {
    name: 'Harbour & Lane LLP',
    type: 'Law firm',
  })
  const sarah = await apiPost(page, '/people', { givenName: 'Sarah', familyName: 'Whitfield' })
  await put(page, `/people/${sarah.id}/roles`, {
    roles: [{ organisationId: firm.id, title: 'Partner' }],
  })
  const lawyer = await makeProject(page, 'Find a lawyer')
  return { firm, sarah, lawyer }
}

const pane = (page: Page) => page.getByRole('dialog', { name: 'Log a message' })

test('N X on an organisation logs a message to it, and it is on every timeline it belongs on', async ({
  page,
}) => {
  const { firm, sarah, lawyer } = await harbour(page)
  await page.goto(`/organisations/${firm.id as string}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Harbour & Lane LLP' })).toBeVisible()
  await page.keyboard.press('n')
  await page.keyboard.press('x')

  const form = pane(page)
  await expect(form).toBeVisible()
  // Logged from the organisation, it is with the organisation already.
  await expect(form.getByRole('button', { name: 'Remove Harbour & Lane LLP' })).toBeVisible()
  await form.getByRole('combobox', { name: 'To' }).fill('sarah')
  await form.getByRole('option', { name: 'Sarah Whitfield' }).click()
  await expect(form.getByRole('button', { name: 'Remove Sarah Whitfield' })).toBeVisible()
  // Her organisation was there already: it is not added twice.
  await expect(form.getByRole('button', { name: 'Remove Harbour & Lane LLP' })).toHaveCount(1)

  await form.getByRole('textbox', { name: 'Subject' }).fill('Signed engagement letter')
  await form.getByRole('textbox', { name: 'What was said' }).fill('Signed and attached.')
  await form.getByRole('button', { name: 'Add a link' }).click()
  await form.getByRole('textbox', { name: 'Link' }).fill('harbour-lane.example/letter.pdf')
  await form.getByRole('textbox', { name: 'Link' }).press('Enter')
  await form
    .getByRole('radiogroup', { name: 'Channel' })
    .getByRole('radio', { name: 'Email' })
    .click()
  // Filed under a project, it is on the project's timeline too.
  await form.getByRole('button', { name: 'Projects: No project' }).click()
  await page.getByRole('menuitemradio', { name: 'Find a lawyer' }).click()
  await form.getByRole('textbox', { name: 'What was said' }).press('Control+Enter')
  await expect(form).toHaveCount(0)

  const first = page
    .getByRole('region', { name: 'Timeline' })
    .locator('[data-timeline-entry]')
    .first()
  await expect(first).toContainText('Signed engagement letter')
  await expect(first).toContainText('To Harbour & Lane LLP, Sarah Whitfield')
  await expect(first.getByRole('link', { name: 'letter.pdf' })).toHaveAttribute(
    'href',
    'https://harbour-lane.example/letter.pdf',
  )
  // Closed, the way to log another is still on the head.
  await expect(page.getByRole('button', { name: /^Log a message\s*N/ })).toBeVisible()

  await page.goto(`/people/${sarah.id as string}`)
  await expect(page.getByRole('region', { name: 'Timeline' })).toContainText(
    'Signed engagement letter',
  )
  await page.goto('/communication')
  const recent = page.getByRole('navigation', { name: 'Communication' })
  await recent.getByRole('link', { name: /Signed engagement letter/ }).click()
  await expect(
    page.getByRole('heading', { level: 1, name: 'Signed engagement letter' }),
  ).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: 'Find a lawyer' })).toHaveAttribute(
    'href',
    `/projects/${lawyer}`,
  )
})

test('a message needs someone it was with, and leaving a typed one asks first', async ({
  page,
}) => {
  await registerFreshUser(page, '/communication')
  await page.getByRole('heading', { name: 'No communication yet' }).waitFor()
  await page.keyboard.press('n')
  await page.keyboard.press('x')
  const form = pane(page)
  await form.getByRole('textbox', { name: 'Subject' }).fill('Half written')
  await form.getByRole('button', { name: /^Save/ }).click()
  await expect(form.getByRole('alert').filter({ hasText: 'Say who it was to' })).toBeVisible()
  await form.getByRole('button', { name: 'Cancel' }).click()
  await expect(form.getByRole('alert').filter({ hasText: 'Discard the changes?' })).toBeVisible()
  await form.getByRole('button', { name: 'Discard changes' }).click()
  await expect(form).toHaveCount(0)
})

test('Log a message on a person’s page is with them', async ({ page }) => {
  const { sarah } = await harbour(page)
  await page.goto(`/people/${sarah.id as string}`)
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Log a message/ })
    .click()
  const form = pane(page)
  // With her, and with where she works now.
  await expect(form.getByRole('button', { name: 'Remove Sarah Whitfield' })).toBeVisible()
  await expect(form.getByRole('button', { name: 'Remove Harbour & Lane LLP' })).toBeVisible()
  await form.getByRole('textbox', { name: 'Subject' }).fill('Coffee next week?')
  await form.getByRole('button', { name: /^Save/ }).click()
  await expect(form).toHaveCount(0)
  await expect(
    page.getByRole('region', { name: 'Timeline' }).locator('[data-timeline-entry="message"]'),
  ).toContainText('Coffee next week?')
})

test('a call logged without a subject has one name everywhere, and Open goes to it', async ({
  page,
}) => {
  const { sarah } = await harbour(page)
  await page.goto(`/people/${sarah.id as string}`)
  const timeline = page.getByRole('region', { name: 'Timeline' })
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Log a message/ })
    .click()
  const form = pane(page)
  await form.getByRole('radio', { name: 'Call', exact: true }).click()
  await expect(form.getByRole('textbox', { name: 'Subject' })).toHaveAttribute(
    'placeholder',
    'Call with Sarah',
  )
  await form.getByRole('textbox', { name: 'What was said' }).fill('The lease comes on Monday.')
  await form.getByRole('button', { name: /^Save/ }).click()
  await expect(form).toHaveCount(0)
  await expect(page.getByText('Message logged', { exact: true })).toBeVisible()

  // What was said is under the name, not in place of it.
  const entry = timeline.locator('[data-timeline-entry="message"]')
  await expect(entry).toContainText('Call with Sarah')
  await expect(entry).toContainText('The lease comes on Monday.')
  await entry.getByText('Call with Sarah', { exact: true }).click()
  await expect(
    page.getByRole('complementary').getByRole('heading', { name: 'Call with Sarah' }),
  ).toBeVisible()

  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(page).toHaveURL(/\/communication\/threads\//)
  await expect(page.getByRole('heading', { level: 1, name: 'Call with Sarah' })).toBeVisible()
})

test('beside an open form the tables drop a column, and every name still reads', async ({
  page,
}) => {
  const { firm, sarah, lawyer } = await harbour(page)
  const { stages } = (await put(page, `/projects/${lawyer}/stages`, {
    stages: [{ name: 'Phone screen booked' }],
  })) as { stages: { id: string }[] }
  const node = await makeTask(page, lawyer, 'Harbour & Lane', { stageId: stages[0]!.id })
  await apiPost(page, '/relations', {
    from: { type: 'task', id: node },
    to: { type: 'organisation', id: firm.id },
  })
  for (const subject of ['Enquiry: review of our employment contracts', 'Engagement letter'])
    await apiPost(page, '/communication', {
      direction: 'sent',
      channel: 'email',
      parties: [{ type: 'person', id: sarah.id, role: 'to' }],
      subject,
      awaitingReply: true,
      followUpOn: '2030-01-01',
    })
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/communication')
    const waiting = page.getByRole('main').locator('[data-thread]').first()
    await expect(waiting.getByText(/Enquiry|Engagement/).first()).toBeVisible()
    await page.keyboard.press('n')
    await page.keyboard.press('x')
    await expect(pane(page)).toBeVisible()
    for (const row of [waiting]) {
      const seen = await row.evaluate((li) => {
        const cells = [...li.children].filter((c) => c.getClientRects().length > 0)
        const name = li.querySelector('a.truncate')!
        return {
          nameCut: name.scrollWidth - name.clientWidth,
          // Cells that draw past where the next one starts.
          over: cells.filter((c, i) => {
            const next = cells[i + 1]
            if (!next) return false
            const ends = [c, ...c.querySelectorAll('*')]
              .filter((el) => !el.matches('.sr-only') && !el.parentElement!.closest('.truncate'))
              .map((el) => el.getBoundingClientRect().right)
            return Math.max(...ends) > next.getBoundingClientRect().left
          }).length,
        }
      })
      expect(seen, `at ${width}`).toEqual({ nameCut: 0, over: 0 })
    }
  }
})

test('a message’s follow-up day reads on its strip', async ({ page }) => {
  const { sarah } = await harbour(page)
  const message = await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    parties: [{ type: 'person', id: sarah.id, role: 'to' }],
    subject: 'Engagement letter',
    awaitingReply: true,
    // Long past, so the chip is red.
    followUpOn: '2020-01-02',
  })
  await page.goto(`/communication/${message.id}`)
  const chip = page.getByRole('main').getByText(/^Follow up was Jan 2/)
  expect(await textContrast(chip)).toBeGreaterThanOrEqual(4.5)
})

test('a message whose answer was lost is logged once, as it says when sent again', async ({
  page,
}) => {
  await registerFreshUser(page)
  await apiPost(page, '/people', { givenName: 'Lena', familyName: 'Fischer' })
  await page.goto('/communication')
  await page.getByRole('main').getByRole('button', { name: 'Log a message' }).first().click()
  const pane = page.getByRole('dialog', { name: 'Log a message' })
  await pane.getByRole('combobox', { name: 'To' }).fill('lena')
  await pane.getByRole('option', { name: 'Lena Fischer' }).click()
  await pane.getByRole('textbox', { name: 'Subject' }).fill('Lease')
  await page.route('**/api/v1/communication', async (r) => {
    if (r.request().method() !== 'POST') return r.continue()
    await r.fetch()
    await r.abort()
  })
  await page.keyboard.press('Control+Enter')
  await expect(pane.getByRole('alert')).toBeVisible()
  await page.unroute('**/api/v1/communication')
  await pane.getByRole('textbox', { name: 'Subject' }).fill('Lease, signed')
  await page.keyboard.press('Control+Enter')
  await expect(pane).toHaveCount(0)
  const { threads } = await (
    await page.request.get('/api/v1/communication/threads', { headers: WEB })
  ).json()
  expect(threads.map((t: { title: string }) => t.title)).toEqual(['Lease, signed'])
})

test('a message logged for no one yet opens with the caret in To', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/communication')
  await page.getByRole('main').getByRole('button', { name: 'Log a message' }).first().click()
  const to = page.getByRole('combobox', { name: 'To' })
  await expect(to).toBeFocused()
  // Turned round, the caret stays where it was put.
  const received = page.getByRole('radio', { name: 'Received' })
  await received.click()
  await expect(page.getByRole('combobox', { name: 'From' })).toBeVisible()
  await expect(received).toBeFocused()
})

test('a call asks who called, and someone met in person only who', async ({ page }) => {
  await registerFreshUser(page)
  await apiPost(page, '/people', { name: 'Mira Chen' })
  type Logged = { direction: string; channel: string }
  const log = async (channel: string, way: string | null) => {
    await page.goto('/communication')
    await page.getByRole('main').getByRole('button', { name: 'Log a message' }).first().click()
    const form = pane(page)
    // First how it was, then which way it went.
    await expect(form.getByRole('radiogroup').first()).toHaveAccessibleName('Channel')
    // Picked for an email, it does not go on unseen where there is no way to pick.
    await form.getByRole('radio', { name: 'Received' }).click()
    await form.getByRole('radio', { name: channel }).click()
    const ways = form.getByRole('radiogroup', { name: 'Direction' })
    if (way) {
      await expect(ways.getByRole('radio')).toHaveText(['I called', 'They called'])
      await ways.getByRole('radio', { name: way }).click()
    } else await expect(ways).toHaveCount(0)
    await form.getByRole('combobox', { name: 'With' }).fill('Mira')
    await form.getByRole('option', { name: 'Mira Chen' }).click()
    const sent = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/api/v1/communication'),
    )
    await form.getByRole('textbox', { name: 'What was said' }).press('Control+Enter')
    const logged = (await (await sent).json()) as Logged & { id: string }
    await expect(form).toHaveCount(0)
    await page.goto(`/communication/${logged.id}`)
    return logged
  }
  const message = page.getByRole('article')
  expect(await log('Call', 'I called')).toMatchObject({ channel: 'call', direction: 'sent' })
  await expect(message).toContainText(/I called[A-Z]/)
  expect(await log('Call', 'They called')).toMatchObject({ channel: 'call', direction: 'received' })
  await expect(message).toContainText(/They called[A-Z]/)
  expect(await log('In person', null)).toMatchObject({ channel: 'in_person', direction: 'sent' })
  await expect(message).toContainText(/Met[A-Z]/)
  await expect(message.getByTitle(/^(Sent|Received)$/)).toHaveCount(0)

  // The list says the same, the cup of the one met only once, and the days in one column.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/communication')
  const rows = page.locator('[data-thread]')
  const marks = rows
    .getByTitle(/^(Sent|Received|I called|They called|Met)$/)
    .filter({ visible: true })
  await expect(marks).toHaveCount(2)
  await expect(marks.filter({ hasText: 'I called' })).toHaveCount(1)
  await expect(marks.filter({ hasText: 'They called' })).toHaveCount(1)
  const days = await rows
    .locator('.font-mono:visible')
    .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().x))
  expect(days).toHaveLength(3)
  expect(new Set(days).size).toBe(1)
})
