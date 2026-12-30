import { expect, type Locator, test, type Page } from '@playwright/test'
import { apiPost, registerFreshUser, WEB } from './helpers'

// On the server pinned at Thursday, October 22, 2026, 00:30 UTC: every day below comes from
// that instant.
test.use({ timezoneId: 'Europe/London' })

const awaitingAside = (page: Page) => page.getByRole('navigation', { name: 'Communication' })

const send = (page: Page, data: object) =>
  apiPost(page, '/communication', { direction: 'sent', channel: 'email', ...data })

test('a sent one waits five days by default, and the follow-up day says how near it is', async ({
  page,
}) => {
  await registerFreshUser(page)
  const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
  await page.goto(`/people/${priya.id as string}`)
  await page.getByRole('heading', { level: 1, name: 'Priya Nair' }).waitFor()
  await page.keyboard.press('n')
  await page.keyboard.press('x')
  const form = page.getByRole('dialog', { name: 'Log a message' })
  await expect(form.getByRole('button', { name: 'Remove Priya Nair' })).toBeVisible()
  await form.getByRole('textbox', { name: 'Subject' }).fill('Onsite dates')
  await form.getByRole('switch', { name: /Waiting for a reply/ }).check()
  // Five days on from Thursday the 22nd.
  await expect(form).toContainText(/Follow up on Tue, Oct 27/)
  await form.getByRole('button', { name: /^Save/ }).click()
  await expect(form).toHaveCount(0)

  await page.goto('/communication')
  const row = page.getByRole('main').locator('[data-thread]').filter({ hasText: 'Onsite dates' })
  await expect(row.first()).toContainText('Priya Nair')
  await expect(row.first()).toContainText('Awaiting reply')
  await expect(awaitingAside(page)).toContainText('Awaiting')
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Awaiting reply/ })
    .click()
  await expect(awaitingAside(page)).toContainText('Follow up Oct 27')
})

test('on its day it is on Today; Move to Mon moves it, and the reply closes it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
  const who = [{ type: 'person', id: priya.id, role: 'to' }]
  await send(page, {
    parties: who,
    subject: 'Onsite dates',
    occurredAt: '2026-10-16T09:00:00.000Z',
    awaitingReply: true,
    followUpOn: '2026-10-21',
  })
  await send(page, {
    parties: who,
    subject: 'Referral form',
    occurredAt: '2026-10-17T09:00:00.000Z',
    awaitingReply: true,
    followUpOn: '2026-10-22',
  })
  await send(page, {
    parties: who,
    subject: 'Not yet',
    occurredAt: '2026-10-20T09:00:00.000Z',
    awaitingReply: true,
    followUpOn: '2026-10-26',
  })
  // The workbench has every one that waits, those due first, and counts them as Communication does.
  await page.goto('/')
  const waiting = page.getByRole('region', { name: 'Awaiting reply' })
  await expect(waiting.locator('[data-awaiting]')).toHaveText([
    /Onsite dates.*6 days/,
    /Referral form.*5 days/,
    /Not yet.*2 days/,
  ])
  await expect(waiting.locator('[data-count]').first()).toHaveText('3')
  await page.goto('/today')
  const block = page.getByRole('region', { name: 'Follow up', exact: true })
  const onsite = block.locator('[data-follow-up]').filter({ hasText: 'Onsite dates' })
  await expect(onsite).toContainText('Sent Oct 16')
  await expect(onsite).toContainText('Was due yesterday')
  await expect(
    block.locator('[data-follow-up]').filter({ hasText: 'Referral form' }),
  ).toContainText('Due today')
  await expect(block).not.toContainText('Not yet')

  // Monday the 26th: off Today until then.
  await onsite.getByRole('button', { name: 'Move to Monday: Follow up on Onsite dates' }).click()
  await expect(onsite).toHaveCount(0)
  // Where Monday is the day already, it is not offered.
  await page.goto('/communication')
  const threads = page.getByRole('navigation', { name: 'Communication' })
  await threads.getByRole('link', { name: /Onsite dates/ }).click()
  await expect(page.getByRole('button', { name: /later$/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Move to Mon' })).toHaveCount(0)
  await threads.getByRole('link', { name: /Referral form/ }).click()
  await expect(page.getByRole('button', { name: 'Move to Mon' })).toBeVisible()
  await page.goto('/today')

  const referral = block.locator('[data-follow-up]').filter({ hasText: 'Referral form' })
  await referral.getByRole('button', { name: 'Reply to Referral form' }).click()
  const reply = page.getByRole('dialog', { name: 'Log a message' })
  await expect(reply.getByRole('textbox', { name: 'Subject' })).toHaveValue('Re: Referral form')
  await reply.getByRole('textbox', { name: 'What was said' }).fill('Sent it over.')
  await reply.getByRole('button', { name: /^Save/ }).click()
  await expect(reply).toHaveCount(0)
  await expect(page.locator('[data-nothing-today]')).toContainText('Follow up')

  await page.goto('/communication?awaiting=1')
  await expect(awaitingAside(page)).toContainText('Follow up Oct 26')
  await expect(awaitingAside(page)).not.toContainText('Referral form')
})

test('a project lists who is waiting for a reply in it', async ({ page }) => {
  await registerFreshUser(page)
  const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
  const jobs = await apiPost(page, '/projects', { name: 'Job hunt' })
  await send(page, {
    parties: [{ type: 'person', id: priya.id, role: 'to' }],
    subject: 'Onsite dates',
    occurredAt: '2026-10-16T09:00:00.000Z',
    awaitingReply: true,
    followUpOn: '2026-10-21',
    projectId: jobs.id,
  })
  await send(page, {
    parties: [{ type: 'person', id: priya.id, role: 'to' }],
    subject: 'Elsewhere',
    occurredAt: '2026-10-16T09:00:00.000Z',
    awaitingReply: true,
    followUpOn: '2026-10-21',
  })
  await page.goto(`/projects/${jobs.id as string}`)
  // A follow-up day gone by is said as a nudge.
  const messages = page
    .getByRole('region', { name: 'Connections' })
    .getByRole('group', { name: 'Messages' })
  await expect(messages.getByRole('listitem')).toHaveCount(1)
  await expect(messages).toContainText('Onsite dates')
  await expect(messages).toContainText('Follow up was Oct 21')
})

test('an organisation’s row says what is next', async ({ page }) => {
  await registerFreshUser(page)
  const morrow = await apiPost(page, '/organisations', { name: 'Morrow Legal' })
  const clifford = await apiPost(page, '/organisations', { name: 'Clifford Rowe LLP' })
  for (let i = 0; i < 3; i++)
    await send(page, {
      parties: [{ type: 'organisation', id: morrow.id, role: 'to' }],
      subject: `Enquiry ${i}`,
      occurredAt: `2026-10-1${i}T09:00:00.000Z`,
    })
  await apiPost(page, '/communication', {
    direction: 'received',
    channel: 'email',
    parties: [{ type: 'organisation', id: clifford.id, role: 'from' }],
    subject: 'Not taking new clients',
    occurredAt: '2026-10-13T09:00:00.000Z',
  })
  await page.goto('/organisations')
  const rows = page.getByRole('main').locator('[data-organisation]')
  // Twelve days since the first unanswered one; nothing is said of one that answered.
  await expect(rows.filter({ hasText: 'Morrow Legal' })).toContainText('No reply, 12 days')
  await expect(rows.filter({ hasText: 'Clifford Rowe LLP' })).not.toContainText(/No reply|Nothing/)
})

test('a person’s timeline shows its last three months, the rest a press away', async ({ page }) => {
  await registerFreshUser(page)
  const lena = await apiPost(page, '/people', { givenName: 'Lena', familyName: 'Fischer' })
  const parties = [{ type: 'person', id: lena.id as string, role: 'to' }]
  for (const [subject, at] of [
    ['October', '2026-10-05T10:00:00Z'],
    ['September', '2026-09-05T10:00:00Z'],
    ['August', '2026-08-05T10:00:00Z'],
    ['July', '2026-07-05T10:00:00Z'],
    ['June', '2026-06-05T10:00:00Z'],
  ] as const)
    await send(page, { subject, occurredAt: at, parties, awaitingReply: false })
  await page.goto(`/people/${lena.id as string}`)
  const timeline = page.getByRole('region', { name: 'Timeline' })
  await expect(timeline.getByText(/^August 2026$/i)).toBeVisible()
  await expect(timeline.getByText('Jul 5', { exact: true })).toHaveCount(0)
  await timeline.getByRole('button', { name: 'Earlier months (2)' }).click()
  await expect(timeline.getByText('Jun 5', { exact: true })).toBeVisible()
  await expect(timeline.getByRole('button', { name: /Earlier months/ })).toHaveCount(0)
})

for (const width of [1440, 390])
  test(`an answer I owe is on its thread, on Today and off once I reply, ${width} wide`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await registerFreshUser(page)
    const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
    const got = await apiPost(page, '/communication', {
      direction: 'received',
      channel: 'email',
      parties: [{ type: 'person', id: priya.id, role: 'from' }],
      subject: 'Onsite schedule',
      occurredAt: '2026-10-21T09:00:00.000Z',
    })
    await page.goto(`/communication/${got.id as string}`)
    await page.getByRole('button', { name: /^More for / }).click()
    await page.getByRole('menuitem', { name: /^Change what is next/ }).click()
    const form = page.getByRole('dialog', { name: 'What is next' })
    const mine = form.getByRole('switch', { name: 'I must answer' })
    await expect(mine).not.toBeChecked()
    await mine.check()
    // Two days on from Thursday the 22nd.
    await expect(form).toContainText('Answer by Sat, Oct 24')
    const saved = page.waitForResponse((r) => r.request().method() === 'PATCH')
    await form.getByRole('button', { name: 'Set' }).click()
    await saved

    await page.goto('/communication')
    const row = page.getByRole('main').locator('[data-thread]').filter({ hasText: 'Onsite' })
    await expect(row.getByText('Answer by Sat').filter({ visible: true })).toBeVisible()
    if (width === 1440) {
      await expect(awaitingAside(page)).toContainText('Answer by Sat')
      await expect(awaitingAside(page)).not.toContainText('Your turn')
    } else {
      // The day moves from its row under the messages.
      await row.click()
      await page.getByRole('button', { name: /^Answer by: / }).click()
      const days = page.getByRole('dialog', { name: 'Answer by' })
      await days.locator('[data-cell]').filter({ hasText: /^27/ }).click()
      await expect(days).toHaveCount(0)
      await expect(page.getByText('Answer by Tue')).toBeVisible()
    }

    // Its day has come: Today has it, and the reply is mine to send.
    await page.request.patch(`/api/v1/communication/${got.id as string}`, {
      headers: WEB,
      data: { followUpOn: '2026-10-21' },
    })
    if (width === 1440) {
      await page.goto('/communication')
      // Its day alone, so the name has room; whole in the hover and to a screen reader.
      const late = awaitingAside(page).getByTitle('Answer was due Oct 21')
      await expect(late.getByText('Was due Oct 21', { exact: true })).toBeVisible()
      await expect(late).toHaveClass(/text-stop-t/)
      const name = awaitingAside(page).getByText('Priya Nair')
      expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    }
    await page.goto('/today')
    const due = page.locator(`[data-follow-up="${got.id as string}"]`).filter({ visible: true })
    await expect(due).toContainText('Answer was due Oct 21')
    await due.getByRole('button', { name: 'Reply to Onsite schedule' }).click()
    const reply = page.getByRole('dialog', { name: 'Log a message' })
    await reply.getByRole('textbox', { name: 'What was said' }).fill('Friday at 10 is fine.')
    await reply.getByRole('button', { name: /^Save/ }).filter({ visible: true }).click()
    await expect(reply).toHaveCount(0)
    await expect(due).toHaveCount(0)
  })

test('on a phone a follow-up’s name has the row to itself, its day under it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await registerFreshUser(page)
  const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
  const subject = 'Keys and move-in day for the flat in Hackney'
  await send(page, {
    parties: [{ type: 'person', id: priya.id, role: 'to' }],
    subject,
    occurredAt: '2026-10-16T09:00:00.000Z',
    followUpOn: '2026-10-21',
    turn: 'them',
  })
  await page.goto('/today')
  const row = page.locator('[data-follow-up]').filter({ visible: true })
  const name = row.getByText(subject)
  const cut = await name.evaluate((el) => [
    el.scrollWidth - el.clientWidth,
    el.scrollHeight - el.clientHeight,
  ])
  expect(Math.max(...cut)).toBeLessThanOrEqual(1)
  const [n, tag] = [
    (await name.boundingBox())!,
    (await row.getByText('Due yesterday').boundingBox())!,
  ]
  expect(tag.y).toBeGreaterThanOrEqual(n.y + n.height)
  expect(Math.abs(tag.x - n.x)).toBeLessThan(9)
})

test('a day typed for when it was said is the latest such day, not one to come', async ({
  page,
}) => {
  await registerFreshUser(page)
  const femi = await apiPost(page, '/people', { givenName: 'Femi', familyName: 'Doyle' })
  await page.goto(`/people/${femi.id as string}`)
  await page.getByRole('heading', { level: 1, name: 'Femi Doyle' }).waitFor()
  await page.keyboard.press('n')
  await page.keyboard.press('x')
  const form = page.getByRole('dialog', { name: 'Log a message' })
  await form.getByRole('textbox', { name: 'Subject' }).fill('Keys')
  const typed = async (day: Locator, said: string, read: string) => {
    await day.fill(said)
    await day.press('Tab')
    await expect(day).toHaveValue(read)
  }
  const day = form.getByLabel('When, day')
  await typed(day, '29 Dec', 'Dec 29, 2025')
  await typed(day, 'fri', 'Oct 16')
  await typed(day, 'last thursday', 'Oct 15')
  await typed(day, '21 Oct', 'Oct 21')
  await form.getByRole('button', { name: /^Save/ }).click()
  await expect(form).toHaveCount(0)

  await page.goto('/communication')
  await page.getByRole('main').locator('[data-thread]').filter({ hasText: 'Keys' }).click()
  await page
    .getByRole('main')
    .getByRole('button', { name: /change the date and time$/ })
    .click()
  const box = page.getByRole('dialog', { name: 'Date and time' })
  await typed(box.getByLabel('When, day'), '23 Oct', 'Oct 23, 2025')
})

test('a call says who calls next, one of the two at a time', async ({ page }) => {
  await registerFreshUser(page)
  const femi = await apiPost(page, '/people', { givenName: 'Femi', familyName: 'Doyle' })
  await page.goto(`/people/${femi.id as string}`)
  await page.getByRole('heading', { level: 1, name: 'Femi Doyle' }).waitFor()
  await page.keyboard.press('n')
  await page.keyboard.press('x')
  const form = page.getByRole('dialog', { name: 'Log a message' })
  await form.getByRole('radio', { name: 'Call', exact: true }).click()
  await form.getByRole('textbox', { name: 'Subject' }).fill('Wise platform team')
  const mine = form.getByRole('switch', { name: 'I must call back' })
  const theirs = form.getByRole('switch', { name: 'Waiting for them to call' })
  await theirs.check()
  await expect(form).toContainText('Follow up on Tue, Oct 27')
  await mine.check()
  await expect(theirs).not.toBeChecked()
  await expect(form).toContainText('Call back on Thu, Oct 29')
  await form.getByRole('button', { name: /^Save/ }).click()
  await expect(form).toHaveCount(0)

  await page.goto('/communication')
  const row = page.getByRole('main').locator('[data-thread]').filter({ hasText: 'Wise' })
  await expect(row).toContainText('Call back Oct 29')
  await row.click()
  await expect(page.getByRole('region', { name: 'Details' })).toContainText('Call backThu, Oct 29')
  await expect(page.getByText(/^Your turn since today/)).toBeVisible()
  // It waits on me, not on them.
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Awaiting reply' })).not.toContainText('Wise')
  // The person's page says it in the same words.
  await page.goto(`/people/${femi.id as string}`)
  const listed = page.getByRole('main').getByRole('listitem').filter({ hasText: 'Wise' }).first()
  await expect(listed).toContainText('Call back Oct 29')
  await expect(listed).not.toContainText('Awaiting reply')
})

for (const width of [1440, 390])
  test(`at ${width} a call to give back is logged as a call, not a reply`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await registerFreshUser(page)
    const femi = await apiPost(page, '/people', { givenName: 'Femi', familyName: 'Doyle' })
    const got = await send(page, {
      direction: 'received',
      channel: 'call',
      parties: [{ type: 'person', id: femi.id }],
      occurredAt: '2026-10-19T15:00:00.000Z',
      turn: 'me',
      followUpOn: '2026-10-22',
    })
    await page.goto('/today')
    const row = page.locator(`[data-follow-up="${got.id as string}"]`).filter({ visible: true })
    const log = row.getByRole('button', { name: 'Log a call about Call with Femi' })
    await expect(log).toHaveText('Log a call')
    // The two ways on share a line.
    const [a, b] = [
      (await log.boundingBox())!,
      (await row
        .getByRole('button', { name: 'Move to Monday: Call back about Call with Femi' })
        .boundingBox())!,
    ]
    expect(b.y).toBe(a.y)
    await log.click()
    const form = page.getByRole('dialog', { name: 'Log a message' })
    await expect(form.getByRole('radio', { name: 'Call', exact: true })).toBeChecked()
    await expect(form.getByRole('radio', { name: 'I called' })).toBeChecked()
    await expect(form).toContainText('Femi Doyle')
    await form
      .getByRole('button', { name: width === 390 ? 'Cancel' : 'Close' })
      .filter({ visible: true })
      .click()
    await expect(form).toHaveCount(0)

    await page.goto(`/communication/${got.id as string}`)
    const main = page.getByRole('main')
    await expect(main.getByRole('button', { name: /^Log a call/ })).toBeVisible()
    await expect(main.getByRole('button', { name: /^(Reply|Log a reply)/ })).toHaveCount(0)
    // No bar of its own: the app’s bar stays.
    if (width === 390)
      await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
    // The same name in the message’s "…" and in the list of actions.
    await main
      .getByRole('button', { name: /^More for / })
      .last()
      .click()
    const item =
      width === 390
        ? page.getByRole('menuitem', { name: 'Log a call' })
        : page.getByRole('menuitem', { name: /^Log a call/ })
    await expect(item).toBeVisible()
    if (width === 390) await item.click()
    else {
      await page.keyboard.press('Escape')
      await expect(item).toHaveCount(0)
      await page.keyboard.press('Control+k')
      await expect(page.getByRole('combobox')).toBeFocused()
      await page.keyboard.type('>log a call')
      await expect(page.getByRole('option', { name: /^Log a call/ })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('combobox')).toHaveCount(0)
      await page.keyboard.press('r')
    }
    await expect(form.getByRole('radio', { name: 'Call', exact: true })).toBeChecked()
  })

for (const width of [1440, 390])
  test(`at ${width} the form opened from a row of Today lies over the rows after it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await registerFreshUser(page)
    const priya = await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
    for (const n of [1, 2, 3, 4])
      await send(page, {
        direction: 'received',
        parties: [{ type: 'person', id: priya.id, role: 'from' }],
        subject: `Onsite ${n}`,
        occurredAt: `2026-10-1${n}T09:00:00.000Z`,
        turn: 'me',
        followUpOn: '2026-10-22',
      })
    await page.goto('/today')
    const rows = page.locator('[data-follow-up]').filter({ visible: true })
    await expect(rows).toHaveCount(4)
    await rows
      .first()
      .getByRole('button', { name: /^Reply to/ })
      .click()
    const form = page.getByRole('dialog', { name: 'Log a message' })
    await expect(form).toBeVisible()
    const covered = await form.evaluate((el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect()
      const by = new Set<string>()
      for (let x = left + 8; x < right; x += 24)
        for (let y = top + 8; y < bottom; y += 12) {
          const at = document.elementFromPoint(x, y)
          if (at?.closest('main') && !el.contains(at)) by.add(at.textContent ?? '')
        }
      return [...by]
    })
    expect(covered).toEqual([])
  })
