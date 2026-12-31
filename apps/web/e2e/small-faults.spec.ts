import { expect, type Locator, type Page, test } from '@playwright/test'
import {
  apiPost,
  captureBox,
  headMore,
  headNew,
  meetingValue,
  openCapture,
  registerFreshUser,
  renameThing,
  setMeetingTime,
  WEB,
} from './helpers'

const LONG_NAME = 'Featherstonehaugh, Cholmondeley and Marjoribanks Partnership International'
const LONG_TITLE = 'Senior Associate, Regulatory Affairs and Public Policy'

const top = async (el: Locator) => (await el.boundingBox())!.y

test.describe('on a phone', () => {
  test.use({ viewport: { width: 320, height: 800 }, hasTouch: true, isMobile: true })

  const worker = async (page: Page) => {
    const org = await apiPost(page, '/organisations', { name: LONG_NAME })
    const person = await apiPost(page, '/people', { givenName: 'Ann' })
    await page.request.put(`/api/v1/people/${person.id}/roles`, {
      headers: { 'x-ctws-client': 'web' },
      data: { roles: [{ organisationId: org.id, title: LONG_TITLE }] },
    })
    return { org: org.id, person: person.id }
  }

  test('a long title and company keep their icon, the company under the title', async ({
    page,
  }) => {
    await registerFreshUser(page, '/')
    const { person } = await worker(page)
    await page.goto(`/people/${person}`)

    // Under the person's name; Connections has the company a second time.
    const head = page.getByRole('main').locator('header')
    const title = head.getByText(LONG_TITLE, { exact: true })
    const company = head.getByRole('link', { name: LONG_NAME })
    await expect(company).toBeVisible()
    expect((await company.locator('svg').boundingBox())!.width).toBeCloseTo(12, 0)
    expect((await company.boundingBox())!.x).toBeCloseTo((await title.boundingBox())!.x, 0)
    expect((await company.boundingBox())!.y).toBeGreaterThan((await title.boundingBox())!.y)
  })

  test('an organisation’s "…" stays on the row of its buttons', async ({ page }) => {
    await registerFreshUser(page, '/')
    const { org } = await worker(page)
    await page.goto(`/organisations/${org}`)

    const main = page.getByRole('main')
    const log = main.getByRole('button', { name: /^Log a message/ })
    const more = main.getByRole('button', { name: /^More/ }).first()
    await expect(more).toBeVisible()
    expect(Math.abs((await top(more)) - (await top(log)))).toBeLessThan(12)
  })

  test('a form’s bar says its whole name', async ({ page }) => {
    await registerFreshUser(page, '/')
    await page.goto('/organisations/new')

    const name = page.getByRole('heading', { name: 'New organisation' })
    await expect(name).toBeVisible()
    const cut = await name.evaluate(
      (el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
    )
    expect(cut).toBe(false)
  })

  test('an empty list page says its name, and shows no keys', async ({ page }) => {
    await registerFreshUser(page, '/')
    for (const [path, name] of [
      ['/people', 'People'],
      ['/organisations', 'Organisations'],
      ['/meetings', 'Meetings'],
      ['/reading', 'Reading'],
      ['/notes', 'Notes'],
    ]) {
      await page.goto(path!)
      const main = page.getByRole('main')
      await expect(main.getByRole('heading', { name: /^No .* yet$/ })).toBeVisible()
      const head = main.getByRole('heading', { name: name!, exact: true })
      // Read by a screen reader alone, it is a pixel.
      expect((await head.boundingBox())!.width, path).toBeGreaterThan(20)
      await expect(main.locator('kbd:visible'), path).toHaveCount(0)
    }
  })
})

test('"N R" and New › Reading open the capture box with the caret in it', async ({ page }) => {
  await registerFreshUser(page)
  await page.keyboard.press('n')
  await page.keyboard.press('r')
  await expect(captureBox(page)).toBeFocused()
  await expect(page.getByRole('radio', { name: 'Reading' })).toBeChecked()
  await page.keyboard.press('Escape')

  const project = await apiPost(page, '/projects', { name: 'Garden' })
  await page.goto(`/projects/${project.id}`)
  await page.getByRole('main').getByRole('button', { name: 'New N' }).click()
  await page.getByRole('textbox', { name: 'What to make' }).fill('reading')
  await page.keyboard.press('Enter')
  await expect(captureBox(page)).toBeFocused()
  await expect(page.getByRole('radio', { name: 'Reading' })).toBeChecked()
})

test('"N R" on a person’s page puts the caret in the line for what they recommended', async ({
  page,
}) => {
  await registerFreshUser(page)
  const person = await apiPost(page, '/people', { givenName: 'Ann' })
  await page.goto(`/people/${person.id}`)
  await expect(page.getByRole('heading', { name: 'Ann' })).toBeVisible()
  await page.keyboard.press('n')
  await page.keyboard.press('r')
  await expect(page.getByRole('textbox', { name: 'Add to the reading list' })).toBeFocused()
})

test('Esc on the capture box gives the focus back to its button', async ({ page }) => {
  await registerFreshUser(page)
  const button = page.getByRole('button', { name: /^Capture/ })
  await button.click()
  await expect(captureBox(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
})

test('Esc on a repeating meeting’s question gives the focus back to what was changed', async ({
  page,
}) => {
  await registerFreshUser(page)
  const made = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Standup',
    startsLocal: '2027-01-04T10:00',
    timeZone: 'Europe/London',
    durationMinutes: 30,
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
  })
  await page.goto(`/meetings/${made.meetingId}`)
  const name = page.getByRole('heading', { level: 1 }).getByRole('button')
  const time = meetingValue(page, 'Time').getByRole('button')
  const ask = page.getByRole('dialog', { name: 'This meeting repeats. Change which?' })
  for (const [change, back] of [
    [() => renameThing(page, 'Standup, renamed'), name],
    [() => setMeetingTime(page, '11:00'), time],
  ] as const) {
    await change()
    await expect(ask.getByRole('radio').first()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(ask).toHaveCount(0)
    await expect(back).toBeFocused()
  }
})

test('Esc on a web link being edited gives the focus back to its "…"', async ({ page }) => {
  await registerFreshUser(page)
  const org = await apiPost(page, '/organisations', { name: 'Acme' })
  await page.goto(`/organisations/${org.id}`)
  await page.getByRole('button', { name: 'Add a web link' }).click()
  await page.getByRole('textbox', { name: 'Address' }).fill('example.com/one')
  await page.keyboard.press('Enter')
  const more = page.getByRole('button', { name: /^More for/ })
  await more.click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  await expect(page.getByRole('textbox', { name: 'Address' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
})

test('Esc on a new folder asked from a note gives the focus back to its "…"', async ({ page }) => {
  await registerFreshUser(page)
  const note = await apiPost(page, '/notes', { body: 'hello' })
  await page.goto(`/notes/${note.id}`)
  const more = page.getByRole('main').getByRole('button', { name: 'More', exact: true })
  await more.click()
  await page.getByRole('menuitem', { name: 'Move to…' }).press('ArrowRight')
  await page.getByRole('menuitem', { name: 'New folder…' }).click()
  await expect(page.getByRole('textbox', { name: 'New folder' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
})

test('a cut name in Communication’s With column is told on hover', async ({ page }) => {
  await registerFreshUser(page)
  const org = await apiPost(page, '/organisations', { name: LONG_NAME })
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Hello',
    parties: [{ type: 'organisation', id: org.id, role: 'to' }],
  })
  await page.goto('/communication')
  const main = page.getByRole('main')
  await expect(main.getByText(LONG_NAME, { exact: true }).first()).toHaveAttribute(
    'title',
    LONG_NAME,
  )
})

test('a task made on a meeting’s page starts in the meeting’s project', async ({ page }) => {
  await registerFreshUser(page)
  const project = await apiPost(page, '/projects', { name: 'Job search' })
  const made = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'Interview',
    startsLocal: '2030-01-07T10:00',
    timeZone: 'Europe/London',
    durationMinutes: 30,
    projectId: project.id,
  })
  await page.goto(`/meetings/${made.meetingId}`)
  await page.getByRole('main').getByRole('button', { name: 'Task', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Job search')).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Title' }).fill('Send the portfolio')
  const written = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/tasks',
  )
  await page.keyboard.press('Enter')
  expect((await (await written).json()) as { projectId: string }).toMatchObject({
    projectId: project.id,
  })
})

test('Shift+click picks rows and selects no text', async ({ page }) => {
  await registerFreshUser(page)
  const project = await apiPost(page, '/projects', { name: 'Garden' })
  for (const title of ['Buy seeds', 'Mow the lawn'])
    await apiPost(page, '/tasks', { title, projectId: project.id })
  await page.goto(`/projects/${project.id}`)
  const rows = page.getByRole('main').locator('li[data-depth]')
  await rows.getByText('Buy seeds').click({ modifiers: ['Shift'] })
  await rows.getByText('Mow the lawn').click({ modifiers: ['Shift'] })
  await expect(page.getByText('2 selected')).toBeVisible()
  expect(await page.evaluate(() => getSelection()!.toString())).toBe('')
})

for (const width of [390, 320])
  test.describe(`on a phone ${width} wide`, () => {
    test.use({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true })

    test('More has the Inbox first, with what is open in it', async ({ page }) => {
      await registerFreshUser(page)
      await page.goto('/more')
      const projects = page.getByRole('region', { name: 'Projects' })
      const inbox = projects.getByRole('link', { name: 'Inbox', exact: true })
      await expect(inbox).toBeVisible()
      await expect(inbox).toHaveText('Inbox')

      const list = await (
        await page.request.get('/api/v1/projects', { headers: { 'x-ctws-client': 'web' } })
      ).json()
      const id = (list as { projects: { id: string; isInbox: boolean }[] }).projects.find(
        (p) => p.isInbox,
      )!.id
      for (const title of ['One', 'Two']) await apiPost(page, '/tasks', { title, projectId: id })
      await apiPost(page, '/projects', { name: 'Garden' })
      await page.reload()
      await expect(projects.getByRole('link').first()).toHaveAccessibleName('Inbox, 2 open')
      await projects.getByRole('link').first().click()
      await expect(page).toHaveURL(new RegExp(`/projects/${id}$`))
    })

    test('Communication has a "+" that logs a message', async ({ page }) => {
      await registerFreshUser(page)
      const ann = await apiPost(page, '/people', { name: 'Ann' })
      await apiPost(page, '/communication', {
        direction: 'received',
        channel: 'email',
        subject: 'The offer',
        occurredAt: '2026-10-20T09:00:00Z',
        parties: [{ type: 'person', id: ann.id, role: 'from' }],
      })
      await page.goto('/communication')
      const head = page.getByRole('main').locator('header')
      const add = head.getByRole('button', { name: 'Log a message' })
      const box = (await add.boundingBox())!
      expect([box.width, box.height]).toEqual([44, 44])
      expect(box.x + box.width).toBeGreaterThan(width - 24)
      await add.click()
      await expect(page.getByRole('heading', { name: 'Log a message' })).toBeVisible()
    })
  })

test('deleting a project says how many connections go, and how many say why', async ({ page }) => {
  await registerFreshUser(page)
  const acme = await apiPost(page, '/organisations', { name: 'Acme' })
  const project = await apiPost(page, '/projects', { name: 'Job hunt' })
  const relate = (to: { type: string; id: string }, note?: string) =>
    apiPost(page, '/relations', {
      from: { type: 'organisation', id: acme.id },
      to,
      ...(note ? { note } : {}),
    })
  await relate({ type: 'project', id: project.id }, 'They have an opening')
  await page.goto(`/projects/${project.id}`)
  await headMore(page, /^Delete /)
  await expect(page.getByRole('alertdialog')).toContainText(
    'Its 1 connection you added (1 with a reason) goes. Its meetings',
  )
})

test('deleting a meeting says how many connections go, one alone and a series', async ({
  page,
}) => {
  await registerFreshUser(page)
  const project = await apiPost(page, '/projects', { name: 'Job hunt' })
  const meeting = async (title: string, more: object) => {
    const m = await apiPost(page, '/meetings', {
      title,
      startsLocal: '2020-01-06T10:00',
      timeZone: 'Europe/London',
      durationMinutes: 30,
      ...more,
    })
    await apiPost(page, '/relations', {
      from: { type: 'meeting', id: m.meetingId },
      to: { type: 'project', id: project.id },
      note: 'Its kickoff',
    })
    return {
      path: `/meetings/${m.meetingId as string}`,
      at: `at=${encodeURIComponent(m.recurrenceId as string)}`,
    }
  }
  const ask = page.getByRole('alertdialog')
  const one = await meeting('Kickoff', {})
  await page.goto(`${one.path}?${one.at}`)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Delete Kickoff…' }).click()
  await expect(ask).toContainText('Its 1 connection you added (1 with a reason) goes.')

  const series = await meeting('Standup', { rrule: 'FREQ=WEEKLY;UNTIL=20200201T000000Z' })
  await page.goto(`${series.path}?${series.at}`)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Delete the whole series…' }).click()
  await expect(ask).toContainText(
    'Its 1 connection you added (1 with a reason) goes. You can get it back for 30 days.',
  )
})

test('deleting a person names all that goes with them', async ({ page }) => {
  await registerFreshUser(page)
  const acme = await apiPost(page, '/organisations', { name: 'Acme' })
  const person = await apiPost(page, '/people', { name: 'Priya Shah' })
  const at = { type: 'person', id: person.id as string }
  const put = (path: string, data: object) =>
    page.request.put(`/api/v1${path}`, { headers: WEB, data })
  const role = await put(`/people/${at.id}/roles`, {
    roles: [{ organisationId: acme.id, title: 'Partner' }],
  })
  expect(role.ok()).toBe(true)
  await apiPost(page, '/resources', { owner: at, url: 'https://example.com/cv' })
  expect((await put(`/reminders/person/${at.id}`, { onDay: '2099-01-01' })).ok()).toBe(true)
  await apiPost(page, '/meetings', {
    title: 'Kickoff',
    startsLocal: '2020-01-06T10:00',
    timeZone: 'Europe/London',
    durationMinutes: 30,
    attendeeIds: [person.id],
  })
  await page.goto(`/people/${at.id}`)
  await headMore(page, /^Delete Priya Shah/)
  await expect(page.getByRole('alertdialog')).toContainText(
    'Their 1 web link, 1 reminder and 1 job go. In 1 meeting, their name stays on the dates already held and goes from those to come.',
  )
})

test('what was sent and held goes on naming someone deleted, in grey and with no link', async ({
  page,
}) => {
  await registerFreshUser(page)
  const chloe = await apiPost(page, '/people', { name: 'Chloe Byrne' })
  const femi = await apiPost(page, '/people', { name: 'Femi Doyle' })
  const said = await apiPost<{ threadId: string }>(page, '/communication', {
    direction: 'received',
    channel: 'email',
    subject: 'Onsite schedule',
    body: 'See you there.',
    parties: [
      { type: 'person', id: chloe.id, role: 'from' },
      { type: 'person', id: femi.id, role: 'cc' },
    ],
  })
  const met = await apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    title: 'Kickoff',
    startsLocal: '2020-01-06T10:00',
    timeZone: 'Europe/London',
    durationMinutes: 30,
    attendeeIds: [chloe.id, femi.id],
  })
  const book = await apiPost(page, '/reading', { kind: 'book', title: 'The Overstory' })
  const by = await page.request.patch(`/api/v1/reading/${book.id}`, {
    headers: WEB,
    data: { recommendedById: chloe.id },
  })
  expect(by.ok()).toBe(true)

  await page.goto(`/people/${chloe.id}`)
  await headMore(page, /^Delete Chloe Byrne/)
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Their name stays on 1 message. In 1 meeting, their name stays')
  await ask.getByRole('button', { name: /^Delete/ }).click()
  await expect(ask).toHaveCount(0)

  // The list, the thread, its People window, the meeting and the book: never a link to her page.
  const toHer = page.locator(`a[href="/people/${chloe.id}"]`)
  await page.goto('/communication')
  const row = page.getByRole('row', { name: /Onsite schedule/ })
  await expect(row).toContainText('Chloe Byrne')
  await expect(row).toContainText('Deleted')
  await page.goto(`/communication/threads/${said.threadId}`)
  const message = page.getByRole('article', { name: /^Chloe Byrne, / })
  await expect(message).toBeVisible()
  await expect(message.getByRole('link', { name: 'Femi Doyle' })).toBeVisible()
  await expect(toHer).toHaveCount(0)
  await message.getByRole('button', { name: 'Change Cc' }).click()
  const people = page.getByRole('dialog', { name: 'People' })
  await people.getByRole('button', { name: 'Remove Femi Doyle' }).click()
  await people.getByRole('button', { name: 'Set', exact: true }).click()
  await expect(message.getByRole('link', { name: 'Femi Doyle' })).toHaveCount(0)
  await expect(message).toBeVisible()
  // Nobody still here is on it: nobody's turn, until Undo.
  await expect(page.getByRole('main').getByText('Your turn')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(message.getByRole('link', { name: 'Femi Doyle' })).toBeVisible()
  await expect(page.getByRole('main').getByText('Your turn').first()).toBeVisible()

  await page.goto(`/meetings/${met.meetingId}?at=${met.recurrenceId}`)
  await expect(page.getByText('Chloe Byrne')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Femi Doyle' })).toBeVisible()
  await expect(toHer).toHaveCount(0)
  // Its timeline has a line under the month's name, not the name alone.
  await expect(page.getByRole('region', { name: 'Timeline' })).toContainText('Added')

  // Who recommended it, and the change that said so.
  await page.goto(`/reading/${book.id}`)
  await expect(page.getByText('Chloe Byrne')).toHaveCount(2)
  await expect(toHer).toHaveCount(0)
})

test('New reading on a project adds to the project, and keeps a line begun before', async ({
  page,
}) => {
  await registerFreshUser(page)
  const project = await apiPost(page, '/projects', { name: 'Job hunt' })
  await page.goto(`/projects/${project.id}`)
  await (await openCapture(page)).fill('om')
  await page.keyboard.press('Escape')

  await headNew(page).click()
  await page.getByRole('menuitem', { name: /^Reading/ }).click()
  const box = captureBox(page)
  await expect(box).toHaveValue('')
  await box.fill('https://example.com/interviews')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('group', { name: 'Reading' }).getByRole('listitem')).toHaveCount(1)

  await expect(await openCapture(page)).toHaveValue('om')
})

test('a timeline filter with nothing under it says so', async ({ page }) => {
  await registerFreshUser(page)
  const acme = await apiPost(page, '/organisations', { name: 'Acme' })
  await page.goto(`/organisations/${acme.id}`)
  await page.getByRole('tab', { name: 'Meetings' }).click()
  await expect(page.getByRole('tabpanel')).toHaveText('No meetings held yet.')
  await page.getByRole('tab', { name: 'Messages' }).click()
  await expect(page.getByRole('tabpanel')).toHaveText('No messages yet.')
})

test('an empty note says how to make a heading and a check box, until the first letter', async ({
  page,
}) => {
  await registerFreshUser(page)
  const note = await apiPost<{ id: string }>(page, '/notes', { title: 'Plans', body: '' })
  await page.goto(`/notes/${note.id}`)
  const hint = page.getByText('# makes a heading, - [ ] a check box, @ names a person.')
  await expect(hint).toBeVisible()
  await page.locator('[data-markdown-editor] .cm-content').click()
  await page.keyboard.type('a')
  await expect(hint).toHaveCount(0)
})

test('deleting a message of a thread keeps what is on it, until it is the last', async ({
  page,
}) => {
  await registerFreshUser(page)
  const project = await apiPost(page, '/projects', { name: 'Flat' })
  const said = (occurredAt: string, body: string, more: object = {}) =>
    apiPost(page, '/communication', {
      direction: 'received',
      channel: 'message',
      subject: 'Lease',
      body,
      occurredAt,
      parties: [{ type: 'address', address: 'agent@example.com' }],
      ...more,
    })
  const first = await said('2020-01-06T10:00:00Z', 'Here is the lease.')
  const last = await said('2020-01-07T10:00:00Z', 'Any news?', { threadId: first.threadId })
  const at = { type: 'communication', id: first.id as string }
  await apiPost(page, '/relations', { from: at, to: { type: 'project', id: project.id } })
  await apiPost(page, '/resources', { owner: at, url: 'https://example.com/lease' })
  const remind = async () => {
    const reminded = await page.request.put(`/api/v1/reminders/communication/${at.id}`, {
      headers: WEB,
      data: { onDay: '2099-01-01' },
    })
    expect(reminded.ok()).toBe(true)
  }
  await remind()

  // At its first message, which is open then. The page is of the latest, and has the first one's.
  await page.goto(`/communication/threads/${first.threadId}#message-${at.id}`)
  const chip = page.getByRole('main').getByRole('button', { name: /^Reminder on / })
  await chip.click()
  const removed = page.waitForResponse((r) => r.request().method() === 'DELETE')
  await page.getByRole('menuitem', { name: 'Remove reminder' }).click()
  await expect(chip).toHaveCount(0)
  expect((await removed).ok()).toBe(true)
  await remind()
  await page.reload()
  await expect(chip).toBeVisible()
  const ask = page.getByRole('alertdialog')
  const remove = async (id: string) => {
    await page.locator(`#message-${id}`).getByRole('button', { name: /^More/ }).click()
    await page.getByRole('menuitem', { name: 'Delete message…' }).click()
  }
  await remove(at.id)
  // The list comes last: the thread is drawn without the message before its delete is done.
  await page.route('**/communication/threads?*', async (route) => {
    await new Promise((go) => setTimeout(go, 1000))
    await route.continue()
  })
  await expect(ask).toContainText(
    'Delete this message? The rest of the thread stays. You can get it back for 30 days.',
  )
  await ask.getByRole('button', { name: 'Delete message' }).click()
  await expect(page.locator(`#message-${at.id}`)).toHaveCount(0)
  await expect(ask).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/threads/${first.threadId}`))
  await expect(chip).toBeVisible()

  await remove(last.id)
  await expect(ask).toContainText(
    'so the thread goes too. Its 1 web link, 1 reminder and 1 connection you added go.',
  )
})
