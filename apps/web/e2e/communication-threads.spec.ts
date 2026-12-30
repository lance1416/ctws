import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, WEB } from './helpers'

type Message = { id: string; threadId: string }

const log = (page: Page, data: Record<string, unknown>) =>
  apiPost(page, '/communication', data) as Promise<Message>

async function get<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: WEB })
  expect(res.ok(), `${path}: ${res.status()}`).toBe(true)
  return res.json() as Promise<T>
}

/** What of a message a change of channel can lose. */
async function placesOf(page: Page, id: string) {
  const m = (await (await page.request.get(`/api/v1/communication/${id}`)).json()) as {
    channel: string
    meAs: string | null
    turn: string | null
    followUpOn: string | null
    parties: { id: string; role: string | null }[]
  }
  return {
    channel: m.channel,
    meAs: m.meAs,
    turn: m.turn,
    followUpOn: m.followUpOn,
    places: m.parties.map((p) => `${p.role} ${p.id}`).sort(),
  }
}

/**
 * Lena at Acme and her colleague James, each with an email; Tom, Bcc'd once. "Onsite dates" has
 * seven messages, Cc James and an address; "Portfolio review" is one from Lena; one is from an
 * address no one has.
 */
async function world(page: Page) {
  await registerFreshUser(page)
  const acme = await apiPost(page, '/organisations', { name: 'Acme' })
  const person = (givenName: string, familyName: string, email: string) =>
    apiPost(page, '/people', {
      givenName,
      familyName,
      channels: [{ kind: 'email', value: email }],
    }) as Promise<{ id: string }>
  const lena = await person('Lena', 'Fischer', 'lena@acme.com')
  const james = await person('James', 'Okoro', 'j.okoro@acme.com')
  const tom = await person('Tom', 'Okafor', 'tom@okafor.example')
  const toLena = { type: 'person', id: lena.id, role: 'to' }
  const fromLena = { type: 'person', id: lena.id, role: 'from' }
  const first = await log(page, {
    direction: 'sent',
    channel: 'email',
    subject: 'Onsite dates',
    body: 'When could I come in?',
    occurredAt: '2026-09-30T10:00:00Z',
    parties: [
      toLena,
      { type: 'person', id: james.id, role: 'cc' },
      { type: 'address', address: 'travel@acme.com', role: 'cc' },
      { type: 'person', id: tom.id, role: 'bcc' },
    ],
  })
  const said = [
    ['received', 'Tuesday the 27th works.', '2026-10-01T10:00:00Z'],
    ['sent', 'Thanks. Any prep?', '2026-10-02T10:00:00Z'],
    ['received', 'Bring the portfolio.', '2026-10-03T10:00:00Z'],
    ['received', 'James will send the panel.', '2026-10-04T10:00:00Z'],
    ['sent', 'Great, thank you.', '2026-10-04T12:00:00Z'],
    ['sent', 'Could we move to Wednesday?', '2026-10-04T14:00:00Z'],
  ] as const
  const rest: Message[] = []
  for (const [direction, body, occurredAt] of said)
    rest.push(
      await log(page, {
        direction,
        channel: 'email',
        subject: 'Re: Onsite dates',
        body,
        occurredAt,
        threadId: first.threadId,
        parties: [direction === 'sent' ? toLena : fromLena],
      }),
    )
  const portfolio = await log(page, {
    direction: 'received',
    channel: 'email',
    subject: 'Portfolio review',
    occurredAt: '2026-10-05T10:00:00Z',
    parties: [fromLena],
  })
  await log(page, {
    direction: 'received',
    channel: 'email',
    subject: 'Application received',
    occurredAt: '2026-10-06T10:00:00Z',
    parties: [{ type: 'address', address: 'recruiting@stripe.example', role: 'from' }],
  })
  return { acme, lena, james, tom, onsite: [first, ...rest], portfolio }
}

const main = (page: Page) => page.getByRole('main')
const rows = (page: Page) => main(page).locator('[data-thread]')
const form = (page: Page) => page.getByRole('dialog', { name: 'Log a message' })

test('filters live in the address, and narrow the list to the threads they say', async ({
  page,
}) => {
  const { lena } = await world(page)
  await page.goto('/communication')
  await expect(rows(page).filter({ hasText: 'Application received' })).toContainText(
    'recruiting@stripe.example',
  )
  await main(page).getByRole('button', { name: /^With/ }).click()
  await page.getByRole('combobox', { name: 'Find a person or an organisation' }).fill('len')
  await page.getByRole('option', { name: /Lena Fischer/ }).click()
  await expect(page).toHaveURL(new RegExp(`with=person%3A${lena.id}|with=person:${lena.id}`))
  await expect(rows(page).filter({ hasText: 'Application received' })).toHaveCount(0)
  await expect(rows(page).filter({ hasText: 'Portfolio review' })).toHaveCount(1)

  // A refresh keeps them; one more narrows further.
  await page.reload()
  await expect(rows(page).filter({ hasText: 'Portfolio review' })).toHaveCount(1)
  // The rows there first, so that none is not said of a list still loading.
  await page.goto(`/communication?with=person:${lena.id}&direction=sent`)
  await expect(rows(page).filter({ hasText: 'Onsite dates' })).toHaveCount(1)
  await expect(rows(page).filter({ hasText: 'Portfolio review' })).toHaveCount(0)

  await page.goto(`/communication?with=person:${lena.id}&channel=call`)
  await expect(main(page)).toContainText('No threads with Lena Fischer')
  await main(page).getByRole('button', { name: 'Clear filters' }).click()
  await expect(page).toHaveURL(/\/communication$/)
  await expect(rows(page).filter({ hasText: 'Application received' })).toHaveCount(1)
})

test('a thread opens at its latest, folds the middle, and an old message link lands on it', async ({
  page,
}) => {
  const { onsite } = await world(page)
  await page.goto('/communication')
  await rows(page).filter({ hasText: 'Onsite dates' }).first().getByRole('link').first().click()
  await expect(page).toHaveURL(new RegExp(`/communication/threads/${onsite[0]!.threadId}$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Onsite dates' })).toBeVisible()
  const messages = page.getByRole('list', { name: 'Messages' })
  await expect(messages).toContainText('When could I come in?')
  await expect(messages).toContainText('Could we move to Wednesday?')
  // The ones between are folded until asked for.
  await expect(messages).not.toContainText('Thanks. Any prep?')
  await messages.getByRole('button', { name: /more messages/ }).click()
  await expect(messages).toContainText('Thanks. Any prep?')

  // An old message address goes to its thread, with that message open.
  const old = onsite[2]!
  await page.goto(`/communication/${old.id}`)
  await expect(page).toHaveURL(
    new RegExp(`/communication/threads/${old.threadId}#message-${old.id}$`),
  )
  await expect(messages.getByRole('article').filter({ hasText: 'Thanks. Any prep?' })).toBeVisible()
})

test('R on a thread replies to its latest, and elsewhere still sets a reminder', async ({
  page,
}) => {
  await world(page)
  // From the list, so the app's own keys were listening long before the page's.
  await page.goto('/communication')
  await rows(page).filter({ hasText: 'Onsite dates' }).first().getByRole('link').first().click()
  // The title shows before the messages, and until they come there is nothing to reply to.
  await expect(page.getByRole('list', { name: 'Messages' })).toBeVisible()
  await page.keyboard.press('r')
  await expect(form(page)).toContainText('Reply in Onsite dates')
  await expect(page.getByRole('dialog', { name: /^Remind me/ })).toHaveCount(0)

  const trip = await apiPost(page, '/projects', { name: 'Trip' })
  const task = await apiPost(page, '/tasks', { title: 'Book the train', projectId: trip.id })
  await page.goto(`/tasks/${task.id}`)
  await expect(page.getByText('Book the train').first()).toBeVisible()
  await page.keyboard.press('r')
  await expect(page.getByRole('dialog', { name: /^Remind me/ })).toBeVisible()
})

test('E on a thread edits its latest, and only that message’s menu shows the keys', async ({
  page,
}) => {
  const { onsite } = await world(page)
  await page.goto(`/communication/threads/${onsite[0]!.threadId}`)
  const messages = page.getByRole('list', { name: 'Messages' })
  await expect(messages).toBeVisible()
  // E opens the latest one’s text where it is.
  await page.keyboard.press('e')
  const text = page.getByRole('textbox', { name: 'What was said' })
  await expect(text).toContainText('Could we move to Wednesday?')
  await page.keyboard.press('Escape')
  await expect(text).toHaveCount(0)

  const keys = page.getByRole('menuitem', { name: /^Reply/ }).locator('kbd')
  await messages.getByRole('button', { name: 'More for Re: Onsite dates' }).last().click()
  await expect(keys).toHaveText('R')
  await page.keyboard.press('Escape')
  await messages.getByText('When could I come in?').click()
  await messages.getByRole('button', { name: 'More for Onsite dates' }).click()
  await expect(page.getByRole('menuitem', { name: /^Reply/ })).toBeVisible()
  await expect(keys).toHaveCount(0)
})

test('a follow-up in the sidebar is whole, and the party gives way to it', async ({ page }) => {
  await world(page)
  const address = 'a.very.long.address.that.does.not.fit@recruiting.example'
  await log(page, {
    direction: 'sent',
    channel: 'email',
    subject: 'Long',
    occurredAt: '2026-10-07T10:00:00Z',
    awaitingReply: true,
    followUpOn: '2026-10-21',
    parties: [
      { type: 'address', address, role: 'to' },
      { type: 'address', address: 'travel@acme.com', role: 'cc' },
    ],
  })
  await page.goto('/communication?awaiting=1')
  const row = page
    .getByRole('navigation', { name: 'Communication' })
    .locator('[data-thread-row]')
    .filter({ hasText: 'Long' })
  const cut = (el: Element) => el.scrollWidth > el.clientWidth
  // Late: its day alone, and the whole words to a screen reader.
  const followUp = row.getByText(/^Was due/)
  await expect(followUp).toBeVisible()
  await expect(row.getByText(/^Follow up was/)).toHaveCount(1)
  expect(await followUp.evaluate(cut)).toBe(false)
  expect(await row.getByText(address, { exact: true }).evaluate(cut)).toBe(true)
  const link = (await row.getByRole('link').boundingBox())!
  const box = (await followUp.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(link.x + link.width - 8 + 0.5)
})

test('Reply starts the next message in the thread, to whoever it goes back to', async ({
  page,
}) => {
  const { onsite } = await world(page)
  await page.goto(`/communication/threads/${onsite[0]!.threadId}`)
  await page
    .getByRole('button', { name: /^(Reply|Log a reply)/ })
    .last()
    .click()
  const reply = form(page)
  await expect(reply).toContainText('Reply in Onsite dates')
  await expect(reply.getByRole('textbox', { name: 'Subject' })).toHaveValue('Re: Onsite dates')
  await expect(reply.getByRole('button', { name: 'Remove Lena Fischer' })).toBeVisible()
  await reply.getByRole('textbox', { name: 'What was said' }).fill('Wednesday it is.')
  await reply.getByRole('button', { name: /^Save/ }).click()
  await expect(reply).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'Messages' })).toContainText('Wednesday it is.')
  const thread = await get<{ messages: unknown[] }>(
    page,
    `/communication/threads/${onsite[0]!.threadId}`,
  )
  expect(thread.messages).toHaveLength(8)
})

test('a message added to another thread, or moved out, goes back with Undo', async ({ page }) => {
  const { onsite, portfolio } = await world(page)
  const last = onsite.at(-1)!
  const threadOf = async () =>
    (await get<{ threadId: string }>(page, `/communication/${last.id}`)).threadId
  await page.goto(`/communication/threads/${last.threadId}`)
  const open = page.getByRole('list', { name: 'Messages' }).getByRole('article').last()
  await expect(open).toContainText('Could we move to Wednesday?')

  await open.getByRole('button', { name: 'More for Re: Onsite dates' }).click()
  await page.getByRole('menuitem', { name: /Add to another thread/ }).click()
  const picker = page.getByRole('dialog', { name: 'Add to another thread' })
  await picker.getByRole('combobox', { name: 'Find a thread' }).fill('Portfolio')
  await picker.getByRole('option', { name: /Portfolio review/ }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'Added to Portfolio review' }),
  ).toBeVisible()
  await expect.poll(threadOf).toBe(portfolio.threadId)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(threadOf).toBe(last.threadId)

  await page.goto(`/communication/threads/${last.threadId}`)
  await open.getByRole('button', { name: 'More for Re: Onsite dates' }).click()
  await page.getByRole('menuitem', { name: 'Move out of this thread' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'Moved to its own thread' }),
  ).toBeVisible()
  await expect.poll(threadOf).not.toBe(last.threadId)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(threadOf).toBe(last.threadId)
})

test('an email logged with To, Cc, Bcc and an address; the address one has is said', async ({
  page,
}) => {
  const { tom } = await world(page)
  await page.goto('/communication')
  await main(page)
    .getByRole('button', { name: /^Log a message/ })
    .click()
  const f = form(page)
  await f.getByRole('radiogroup', { name: 'Channel' }).getByRole('radio', { name: 'Email' }).click()
  const to = f.getByRole('combobox', { name: 'To' })
  await to.fill('Lena')
  await page.getByRole('option', { name: /Lena Fischer/ }).click()
  // James's own address, typed as an address: the form says whose it is.
  await to.fill('j.okoro@acme.com')
  await page.getByRole('option', { name: /Use as an address/ }).click()
  await expect(f).toContainText('j.okoro@acme.com is James Okoro’s email.')
  await f.getByRole('button', { name: 'Use James Okoro' }).click()
  await expect(f.getByRole('button', { name: 'Remove James Okoro' })).toBeVisible()
  await expect(f).not.toContainText('is James Okoro’s email')

  await f.getByRole('button', { name: 'Cc', exact: true }).click()
  const cc = f.getByRole('combobox', { name: 'Cc' })
  await cc.fill('desk@harbour.example')
  await page.getByRole('option', { name: /Use as an address/ }).click()
  await f.getByRole('button', { name: 'Bcc', exact: true }).click()
  await f.getByRole('combobox', { name: 'Bcc' }).fill('Tom')
  await page.getByRole('option', { name: /Tom Okafor/ }).click()
  await f.getByRole('textbox', { name: 'Subject' }).fill('Panel line-up')
  await f.getByRole('button', { name: /^Save/ }).click()
  await expect(f).toHaveCount(0)

  // Logged from the overview, it opens on its own thread.
  await expect(page.getByRole('heading', { level: 1, name: 'Panel line-up' })).toBeVisible()
  const people = main(page).getByRole('region', { name: 'Details' })
  await expect(people).toContainText('desk@harbour.example')
  await expect(people).toContainText('Tom Okafor')

  // Tom was Bcc'd: his page says so beside the thread.
  await page.goto(`/people/${tom.id}`)
  const block = main(page).getByRole('region', { name: 'Connections' })
  await expect(block.locator('li').filter({ hasText: 'Panel line-up' })).toContainText('Bcc')
  // A Bcc is not being in touch: he never was otherwise.
  await expect(main(page).getByRole('heading', { level: 1, name: 'Tom Okafor' })).toBeVisible()
  await expect(main(page)).not.toContainText('Last in touch')
})

test('a person’s head says when you were last in touch', async ({ page }) => {
  const { lena } = await world(page)
  await page.goto(`/people/${lena.id}`)
  // Her last message, the newest of the seed's: Portfolio review, Oct 5.
  await expect(main(page).getByText(/^Last in touch Oct 5/)).toBeVisible()
})

test('Make a person from an address gives them that address once', async ({ page }) => {
  await world(page)
  await page.goto('/communication')
  await main(page)
    .getByRole('button', { name: /^Log a message/ })
    .click()
  const f = form(page)
  await f.getByRole('radiogroup', { name: 'Channel' }).getByRole('radio', { name: 'Email' }).click()
  await f.getByRole('combobox', { name: 'To' }).fill('nina@harbour.example')
  await page.getByRole('option', { name: /Use as an address/ }).click()
  await f.getByRole('button', { name: /^nina@harbour\.example/ }).click()
  await page.getByRole('menuitem', { name: /Make a person/ }).click()
  const make = page.getByRole('dialog', { name: 'Make a person' })
  await make.getByRole('textbox', { name: 'Name' }).fill('Nina Park')
  await make.getByRole('button', { name: 'Make a person' }).click()
  await expect(make).toHaveCount(0)
  await expect(f.getByRole('button', { name: 'Remove Nina Park' })).toBeVisible()

  const { people } = await get<{ people: { id: string; name: string }[] }>(page, '/people')
  const nina = people.find((p) => p.name === 'Nina Park')!
  const { channels } = await get<{ channels: { kind: string; value: string }[] }>(
    page,
    `/people/${nina.id}`,
  )
  expect(channels.filter((c) => c.value === 'nina@harbour.example')).toHaveLength(1)
})

test('on a phone the filters are one sheet, and the chosen ones follow Filter', async ({
  page,
}) => {
  const { lena } = await world(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/communication?with=person:${lena.id}`)
  const filter = main(page).getByRole('button', { name: /^Filter/ })
  // What is on is a chip of its own, to be taken off there.
  await expect(main(page).getByRole('button', { name: /^Remove the .* filter$/ })).toHaveCount(1)
  await expect(main(page)).toContainText('Lena Fischer')
  await filter.click()
  const sheet = page.getByRole('dialog', { name: 'Filter' })
  await expect(sheet).toContainText('Lena Fischer')
  await sheet.getByRole('button', { name: /^Channel/ }).click()
  await page.getByRole('option', { name: /^Email/ }).click()
  await sheet.getByRole('button', { name: /^Show (\d+ threads?|threads)$/ }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/channel=email/)
  await expect(main(page).getByRole('button', { name: /^Remove the .* filter$/ })).toHaveCount(2)
  await main(page).getByRole('button', { name: 'Remove the with filter' }).click()
  await expect(main(page).getByRole('button', { name: /^Remove the .* filter$/ })).toHaveCount(1)
  await expect(rows(page).filter({ hasText: 'Application received' })).toHaveCount(1)
})

test('on a phone a reply is logged in one card of rows', async ({ page }) => {
  const { onsite } = await world(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/communication/threads/${onsite[0]!.threadId}`)
  await page
    .getByRole('button', { name: /^(Reply|Log a reply)/ })
    .last()
    .click()
  const f = form(page)
  await expect(f.getByRole('textbox', { name: 'Subject' })).toHaveValue('Re: Onsite dates')
  // To and Subject are rows of a card: the name on the left, the field on the same line.
  const to = f.getByRole('combobox', { name: 'To' })
  const toName = f.getByText('To', { exact: true }).first()
  const [a, b] = [await to.boundingBox(), await toName.boundingBox()]
  expect(Math.abs(a!.y + a!.height / 2 - (b!.y + b!.height / 2))).toBeLessThan(12)
  await f.getByRole('textbox', { name: 'What was said' }).fill('Wednesday works.')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(f).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'Messages' })).toContainText('Wednesday works.')
})

test('rows of other filters are not shown while the ones asked for are on their way', async ({
  page,
}) => {
  await world(page)
  await page.goto('/communication')
  const application = rows(page).filter({ hasText: 'Application received' })
  await expect(application).toHaveCount(1)
  let answer!: () => void
  const held = new Promise<void>((done) => (answer = done))
  await page.route(/\/communication\/threads\?.*with=/, async (route) => {
    await held
    await route.continue()
  })
  await main(page).getByRole('button', { name: /^With/ }).click()
  await page.getByRole('combobox', { name: 'Find a person or an organisation' }).fill('len')
  await page.getByRole('option', { name: /Lena Fischer/ }).click()
  await expect(page).toHaveURL(/with=person/)
  await expect(application).toHaveCount(0)
  await expect(rows(page).filter({ hasText: 'Portfolio review' })).toHaveCount(0)
  answer()
  await expect(rows(page).filter({ hasText: 'Portfolio review' })).toHaveCount(1)
})

/** Chooses from a message’s "…". */
async function choose(page: Page, m: Message, item: RegExp) {
  await page.goto(`/communication/threads/${m.threadId}`)
  await page
    .locator(`#message-${m.id}`)
    .getByRole('button', { name: /^More for / })
    .click()
  await page.getByRole('menuitem', { name: item }).click()
}

async function setSubject(page: Page, m: Message, subject: string) {
  await choose(page, m, /^Change the subject/)
  const box = page.getByRole('dialog', { name: 'Subject' })
  await box.getByRole('textbox', { name: 'Subject' }).fill(subject)
  await box.getByRole('button', { name: 'Set' }).click()
}

const patch = async (page: Page, path: string, data: object) => {
  const res = await page.request.patch(`/api/v1${path}`, { headers: WEB, data })
  expect(res.ok(), `${path}: ${res.status()}`).toBe(true)
}

test('a typo corrected in a reply of the same minute leaves the order and the state', async ({
  page,
}) => {
  const { lena } = await world(page)
  const sent = await log(page, {
    direction: 'sent',
    channel: 'email',
    subject: 'Parking',
    occurredAt: '2026-10-07T10:00:10.500Z',
    awaitingReply: true,
    followUpOn: '2026-10-12',
    parties: [{ type: 'person', id: lena.id, role: 'to' }],
  })
  const reply = await log(page, {
    direction: 'received',
    channel: 'email',
    subject: 'Re: Parkng',
    occurredAt: '2026-10-07T10:00:40.250Z',
    threadId: sent.threadId,
    parties: [{ type: 'person', id: lena.id, role: 'from' }],
  })
  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH')
  await setSubject(page, reply, 'Re: Parking')
  await saved
  const { thread, messages } = await get<{
    thread: { awaiting: unknown; yourTurn: boolean }
    messages: { id: string; subject: string; occurredAt: string }[]
  }>(page, `/communication/threads/${sent.threadId}`)
  expect(messages.map((m) => [m.id, m.subject, m.occurredAt])).toEqual([
    [sent.id, 'Parking', '2026-10-07T10:00:10.500Z'],
    [reply.id, 'Re: Parking', '2026-10-07T10:00:40.250Z'],
  ])
  expect(thread.awaiting).toBeNull()
})

test('a text changed in another tab meanwhile is not written over', async ({ page }) => {
  const { portfolio } = await world(page)
  const now = async () => (await get<{ body: string }>(page, `/communication/${portfolio.id}`)).body
  await page.goto(`/communication/${portfolio.id}?edit=1`)
  const text = page.getByRole('textbox', { name: 'What was said' })
  await expect(text).toBeFocused()
  await patch(page, `/communication/${portfolio.id}`, { body: 'From the other tab.' })
  await text.fill('Mine.')
  await page.getByRole('heading', { name: 'Connections' }).click()
  await expect(text).toHaveCount(0)
  await expect(page.getByText(/Mine\./)).toBeVisible()
  await expect(page.getByRole('button', { name: `Save again: What was said` })).toBeVisible()
  expect(await now()).toBe('From the other tab.')
  await page.getByRole('button', { name: `Save again: What was said` }).click()
  await expect.poll(now).toBe('Mine.')
  // Undo gives back what it was written over.
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(now).toBe('From the other tab.')
})

test('a text is saved as it is left, and by the page closing', async ({ page }) => {
  const { portfolio } = await world(page)
  const now = async () => (await get<{ body: string }>(page, `/communication/${portfolio.id}`)).body
  await choose(page, portfolio, /^Change the text/)
  const text = page.getByRole('textbox', { name: 'What was said' })
  await text.fill('Pressed away from.')
  await page.getByRole('heading', { level: 1 }).click()
  await expect(text).toHaveCount(0)
  await expect.poll(now).toBe('Pressed away from.')
  // A press in it opens it again.
  await page.getByText('Pressed away from.').click()
  await text.fill('Sent as the page goes.')
  await page.goto('about:blank')
  await expect.poll(now).toBe('Sent as the page goes.')
})

test('a received email from before roles is corrected without saying who it was from', async ({
  page,
}) => {
  const { portfolio } = await world(page)
  // As one recorded before roles were: with someone, no one in From.
  await page.route(`**/api/v1/communication/threads/${portfolio.threadId}`, async (route) => {
    const res = await route.fetch()
    const thread = (await res.json()) as { messages: { parties: { role: string | null }[] }[] }
    for (const m of thread.messages) for (const p of m.parties) p.role = null
    await route.fulfill({ response: res, json: thread })
  })
  const sent = page.waitForRequest((r) => r.method() === 'PATCH')
  await setSubject(page, portfolio, 'Portfolio reviewed')
  expect((await sent).postDataJSON()).toEqual({ subject: 'Portfolio reviewed' })
})

for (const width of [390, 320])
  test(`who a call or a message is from is whole on a phone ${width} wide`, async ({ page }) => {
    await registerFreshUser(page)
    await page.setViewportSize({ width, height: 800 })
    const from = await apiPost<{ id: string }>(page, '/people', {
      givenName: '小明',
      familyName: '欧阳',
    })
    for (const channel of ['message', 'call', 'email'] as const) {
      const role = channel === 'email' ? { role: 'from' } : {}
      const m = await log(page, {
        direction: 'received',
        channel,
        subject: 'Lease',
        body: 'About the lease.',
        occurredAt: '2025-10-07T10:00:00Z',
        parties: [{ type: 'person', id: from.id, ...role }],
      })
      await page.goto(`/communication/threads/${m.threadId}`)
      const head = page.getByRole('article').locator('header')
      const name = head.getByText('欧阳小明', { exact: true })
      await expect(name).toBeVisible()
      if (channel === 'email') continue
      expect(
        await name.evaluate((el) => [el.scrollWidth - el.clientWidth, el.clientWidth > 40]),
        channel,
      ).toEqual([0, true])
      const menu = head.getByRole('button').last()
      const [a, b] = [(await name.boundingBox())!, (await menu.boundingBox())!]
      expect(Math.abs(a.y + a.height / 2 - b.y - b.height / 2)).toBeLessThan(2)
      expect(b.x + b.width).toBeLessThanOrEqual(width)
      // Its way and its time are whole under it, neither over the other.
      const box = (await head.boundingBox())!
      const way = (await head.getByRole('button', { name: /^Channel: / }).boundingBox())!
      const time = (await head
        .getByRole('button', { name: /change the date and time$/ })
        .boundingBox())!
      expect(time.x + time.width).toBeLessThanOrEqual(box.x + box.width + 1)
      expect(time.x >= way.x + way.width || time.y >= way.y + way.height).toBe(true)
      expect(time.height).toBeLessThan(28)
      if (channel === 'call') await expect(head.getByText('They called')).toBeVisible()
    }
  })

test('a link with a stray percent sign is shown as it is', async ({ page }) => {
  const { lena } = await world(page)
  const m = await log(page, {
    direction: 'received',
    channel: 'email',
    subject: 'Sale',
    occurredAt: '2026-10-07T10:00:00Z',
    parties: [{ type: 'person', id: lena.id, role: 'from' }],
    attachments: ['https://x.example/100%-off', 'https://x.example/a%20b.pdf'],
  })
  await page.goto(`/communication/threads/${m.threadId}`)
  const links = page.getByRole('list', { name: 'Attached' }).getByRole('link')
  await expect(links).toHaveText(['100%-off', 'a b.pdf'])
})

test('a thread’s only message added elsewhere comes back with its thread’s name', async ({
  page,
}) => {
  const { onsite, portfolio } = await world(page)
  await patch(page, `/communication/threads/${portfolio.threadId}`, { title: 'Design chat' })
  const threadOf = async () =>
    (await get<{ threadId: string }>(page, `/communication/${portfolio.id}`)).threadId
  await page.goto(`/communication/threads/${portfolio.threadId}`)
  await page.getByRole('button', { name: 'More for Portfolio review' }).click()
  await page.getByRole('menuitem', { name: /Add to another thread/ }).click()
  await page.getByRole('combobox', { name: 'Find a thread' }).fill('Onsite')
  await page.getByRole('option', { name: /Onsite dates/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Added to Onsite dates' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/communication/threads/${onsite[0]!.threadId}`))
  expect(await threadOf()).toBe(onsite[0]!.threadId)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(threadOf).not.toBe(onsite[0]!.threadId)
  await expect
    .poll(async () => {
      const at = await threadOf()
      return (
        await get<{ thread: { customTitle: string | null } }>(page, `/communication/threads/${at}`)
      ).thread.customTitle
    })
    .toBe('Design chat')
})

test('a thread that fails to load is not said to be deleted, and its open form stays', async ({
  page,
}) => {
  const { onsite } = await world(page)
  const id = onsite[0]!.threadId
  await page.goto(`/communication/threads/${id}`)
  await page
    .getByRole('button', { name: /^(Reply|Log a reply)/ })
    .last()
    .click()
  const f = form(page)
  await f.getByRole('textbox', { name: 'Subject' }).fill('Half written')
  const down = `**/api/v1/communication/threads/${id}`
  let failed = 0
  await page.route(down, (route) =>
    route.request().method() === 'GET'
      ? (failed++, route.fulfill({ status: 503, body: '' }))
      : route.continue(),
  )
  // By the keyboard: the open form lies over the button.
  await main(page).getByRole('heading', { level: 1 }).getByRole('button').press('Enter')
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Onsite, October')
  await page.getByRole('textbox', { name: 'Name', exact: true }).press('Enter')
  await expect.poll(() => failed).toBeGreaterThan(1)
  await expect(page.locator('[data-deleted-notice]')).toHaveCount(0)
  await expect(f.getByRole('textbox', { name: 'Subject' })).toHaveValue('Half written')

  // Not loaded at all, it says so and can be tried again.
  await f.getByRole('button', { name: 'Close' }).click()
  await page.reload()
  await expect(main(page)).toContainText('Couldn’t load the thread')
  await expect(page.locator('[data-deleted-notice]')).toHaveCount(0)
  await page.unroute(down)
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Onsite, October' })).toBeVisible()

  await page.goto('/communication/threads/0190a000-0000-7000-8000-000000000001')
  await expect(page.locator('[data-deleted-notice]')).toBeVisible()
})

test('left while it was being logged, a message sent again is not logged twice', async ({
  page,
}) => {
  await world(page)
  await page.goto('/communication')
  const start = () =>
    main(page)
      .getByRole('button', { name: /^Log a message/ })
      .click()
  await start()
  const f = form(page)
  await f.getByRole('combobox', { name: 'To' }).fill('Lena')
  await page.getByRole('option', { name: /Lena Fischer/ }).click()
  await f.getByRole('textbox', { name: 'Subject' }).fill('Sent once')
  // The server has it; the page goes before the answer comes.
  let landed!: () => void
  const logged = new Promise<void>((done) => (landed = done))
  await page.route('**/api/v1/communication', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await route.fetch()
    landed()
  })
  await f.getByRole('button', { name: /^Save/ }).click()
  await logged
  await page.reload()
  await expect(rows(page).filter({ hasText: 'Sent once' })).toHaveCount(1)
  await start()
  await expect(f.getByRole('textbox', { name: 'Subject' })).toHaveValue('Sent once')
  await page.unroute('**/api/v1/communication')
  await f.getByRole('button', { name: /^Save/ }).click()
  await expect(f).toHaveCount(0)
  await page.goto('/communication')
  await expect(rows(page).filter({ hasText: 'Sent once' })).toHaveCount(1)
  // The next one starts clean.
  await start()
  await expect(f.getByRole('textbox', { name: 'Subject' })).toHaveValue('')
})

test('the sidebar says "Your turn" in place of the arrow, and only the party gives way', async ({
  page,
}) => {
  const { portfolio, onsite } = await world(page)
  const address = 'a.very.long.address.that.does.not.fit@recruiting.example'
  const long = await log(page, {
    direction: 'received',
    channel: 'email',
    subject: 'Long',
    occurredAt: '2026-10-07T10:00:00Z',
    parties: [{ type: 'address', address, role: 'from' }],
  })
  // The server says whose turn it is; here, which rows it says it of.
  const mine = [portfolio.threadId, long.threadId]
  await page.route(/\/communication\/threads\?/, async (route) => {
    const res = await route.fetch()
    const json = (await res.json()) as {
      threads: { id: string; yourTurn: boolean; otherParty: { more: number; moreCc: number } }[]
    }
    for (const t of json.threads) {
      t.yourTurn = mine.includes(t.id)
      if (t.id === long.threadId) Object.assign(t.otherParty, { more: 0, moreCc: 3 })
    }
    await route.fulfill({ response: res, json })
  })
  await page.goto('/communication')
  const recent = page.getByRole('navigation', { name: 'Communication' })
  const row = (id: string) => recent.locator(`[data-thread-row="${id}"]`)
  const words = (id: string) => row(id).getByText('Your turn', { exact: true })
  const way = (id: string) => row(id).getByTitle(/^(Sent|Received)$/)

  await expect(words(portfolio.threadId)).toBeVisible()
  await expect(way(portfolio.threadId)).toHaveCount(0)
  await expect(way(onsite[0]!.threadId)).toHaveCount(1)
  await expect(words(onsite[0]!.threadId)).toHaveCount(0)

  // At the sidebar's 250: the address is cut, the rest whole, inside the row and in one line.
  const it = row(long.threadId)
  const cut = (text: string) =>
    it.getByText(text, { exact: true }).evaluate((el) => el.scrollWidth > el.clientWidth)
  expect(await cut(address)).toBe(true)
  const edge = (await it.getByRole('link').boundingBox())!
  expect(edge.width).toBeLessThanOrEqual(250)
  let from = 0
  for (const text of ['+3 cc', 'Your turn']) {
    const box = (await it.getByText(text, { exact: true }).boundingBox())!
    expect(box.x, text).toBeGreaterThanOrEqual(from + (from === 0 ? 0 : 7.5))
    from = box.x + box.width
    expect(from, text).toBeLessThanOrEqual(edge.x + edge.width - 8 + 0.5)
  }
  const other = (await row(onsite[0]!.threadId).getByRole('link').boundingBox())!
  expect(edge.height).toBe(other.height)

  // The same ink on the row that is open.
  const ink = () => words(portfolio.threadId).evaluate((el) => getComputedStyle(el).color)
  const before = await ink()
  await row(portfolio.threadId).getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(portfolio.threadId))
  expect(await ink()).toBe(before)
})

test('a long address in the sidebar is cut, and its direction icon stays in the row', async ({
  page,
}) => {
  await world(page)
  const address = 'a.very.long.address.that.does.not.fit@recruiting.example'
  // Sent, and not waited on: a row with its arrow.
  const long = await log(page, {
    direction: 'sent',
    channel: 'email',
    subject: 'Long',
    occurredAt: '2026-10-07T10:00:00Z',
    parties: [{ type: 'address', address, role: 'to' }],
  })
  await page.goto('/communication')
  const row = page
    .getByRole('navigation', { name: 'Communication' })
    .locator(`[data-thread-row="${long.threadId}"]`)
  const name = row.getByText(address, { exact: true })
  await expect(name).toBeVisible()
  expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  const link = (await row.getByRole('link').boundingBox())!
  const icon = (await row.getByTitle('Sent').boundingBox())!
  expect(icon.x + icon.width).toBeLessThanOrEqual(link.x + link.width - 8 + 0.5)
})

test('a follow-up of a year gone by leaves room for who it is with', async ({ page }) => {
  await registerFreshUser(page)
  const cc = (address: string) => ({ type: 'address', address, role: 'cc' })
  const late = await log(page, {
    direction: 'sent',
    channel: 'email',
    subject: 'Offer',
    occurredAt: '2020-09-20T10:00:00Z',
    awaitingReply: true,
    followUpOn: '2020-09-30',
    parties: [
      { type: 'address', address: 'talent@harbour.example', role: 'to' },
      cc('one@harbour.example'),
      cc('two@harbour.example'),
    ],
  })
  await page.goto('/communication?awaiting=1')
  const row = page
    .getByRole('navigation', { name: 'Communication' })
    .locator(`[data-thread-row="${late.threadId}"]`)
  const edge = (await row.getByRole('link').boundingBox())!
  expect(edge.width).toBeLessThanOrEqual(250)
  const box = async (text: string) => (await row.getByText(text, { exact: true }).boundingBox())!
  const [name, more, day] = [
    await box('talent@harbour.example'),
    await box('+2 cc'),
    await box('Follow up was Sep 30, 2020'),
  ]
  expect(name.width).toBeGreaterThanOrEqual(40)
  // None over another, all inside the row.
  const apart = (a: typeof name, b: typeof name) =>
    a.x + a.width <= b.x || a.y + a.height <= b.y || b.y + b.height <= a.y
  expect(apart(name, more) && apart(more, day) && apart(name, day)).toBe(true)
  for (const b of [name, more, day]) {
    expect(b.x + b.width).toBeLessThanOrEqual(edge.x + edge.width - 8 + 0.5)
    expect(b.y + b.height).toBeLessThanOrEqual(edge.y + edge.height)
  }
})

test('a follow-up of a year gone by is whole in every list, and the name keeps its room', async ({
  page,
}) => {
  await registerFreshUser(page)
  const mira = await apiPost(page, '/people', { givenName: 'Mira', familyName: 'Chen' })
  await log(page, {
    direction: 'sent',
    channel: 'email',
    subject: 'Offer',
    occurredAt: '2020-12-20T10:00:00Z',
    awaitingReply: true,
    followUpOn: '2020-12-30',
    parties: [{ type: 'person', id: mira.id, role: 'to' }],
  })
  const said = 'Follow up was Dec 30, 2020'
  /** The box of the State head, or of what is under it. */
  const words = (within: Locator) => within.getByText(said).filter({ visible: true })
  for (const [path, width] of [
    ['/communication?awaiting=1', 1440],
    [`/people/${mira.id as string}`, 1840],
  ] as const) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(path)
    const table = main(page)
      .getByRole('region', { name: /^(Threads|Communication|All|Connections)/ })
      .last()
    const cell = (await words(table).locator('..').boundingBox())!
    const chip = (await words(table).boundingBox())!
    expect(chip.x + chip.width, path).toBeLessThanOrEqual(cell.x + cell.width + 0.5)
    if (width !== 1440) continue
    const waits = page
      .getByRole('navigation', { name: 'Communication' })
      .locator('[data-thread-row]')
    expect((await waits.getByText('Mira Chen').boundingBox())!.width).toBeGreaterThanOrEqual(40)
  }
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/communication')
    const card = main(page).locator('[data-thread]').filter({ hasText: said }).first()
    const box = (await card.boundingBox())!
    const label = (await words(card).boundingBox())!
    expect(label.height, `at ${width}`).toBeLessThan(24)
    expect(label.x + label.width).toBeLessThanOrEqual(box.x + box.width - 12 + 0.5)
    const name = (await card.getByText('Mira Chen').filter({ visible: true }).boundingBox())!
    expect(name.width, `the name at ${width}`).toBeGreaterThanOrEqual(40)
    // On their page, the day does not break.
    await page.goto(`/people/${mira.id as string}`)
    const day = main(page).getByText('Dec 30, 2020').filter({ visible: true }).first()
    expect(
      await day.evaluate((el) => {
        const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        let text = texts.nextNode() as Text
        while (!text.data.includes('Dec 30')) text = texts.nextNode() as Text
        const words = document.createRange()
        words.selectNodeContents(text)
        words.setStart(text, text.data.indexOf('Dec 30'))
        return words.getClientRects().length
      }),
      `the day at ${width}`,
    ).toBe(1)
  }
})

/** The form with an address in To, and its menu's dialog opened. */
async function openAddressDialog(
  page: Page,
  address: string,
  item: 'Make a person' | 'Add to a person',
  by: 'mouse' | 'keys',
) {
  await page.goto('/communication')
  // An empty page offers it twice.
  await main(page)
    .getByRole('button', { name: /^Log a message/ })
    .first()
    .click()
  const f = form(page)
  await f.getByRole('combobox', { name: 'To' }).fill(address)
  await page.getByRole('option', { name: /Use as an address/ }).click()
  const chip = f.locator('button[aria-haspopup="menu"]').filter({ hasText: address })
  const choice = page.getByRole('menuitem', { name: item })
  if (by === 'mouse') {
    await chip.click()
    await choice.click()
  } else {
    await chip.press('Enter')
    await expect(page.getByRole('menuitem').first()).toBeFocused()
    if (item === 'Add to a person') await page.keyboard.press('ArrowDown')
    await expect(choice).toBeFocused()
    await page.keyboard.press('Enter')
  }
  const dialog = page.getByRole('dialog', { name: item })
  await expect(dialog).toBeVisible()
  // Behind the dialog the form is hidden from roles, so it is found by its own box from here.
  const behind = page
    .locator('[role="dialog"]')
    .filter({ has: page.locator('input[aria-label="To"]') })
  return { form: behind, dialog }
}

for (const [size, width] of [
  ['a computer', 1440],
  ['a phone', 390],
] as const)
  for (const by of ['mouse', 'keys'] as const)
    test(`an address’s dialogs are typed in at once, on ${size}, opened by ${by}`, async ({
      page,
    }) => {
      await registerFreshUser(page)
      await page.setViewportSize({ width, height: 844 })
      for (const [item, box] of [
        ['Make a person', 'Name'],
        ['Add to a person', 'Find a person'],
      ] as const) {
        const { form: f, dialog } = await openAddressDialog(page, 'nina@harbour.example', item, by)
        const input = dialog.getByRole('textbox', { name: box })
        await expect(input).toBeFocused()
        await page.keyboard.type('Zoe')
        await expect(input).toHaveValue(/Zoe$/)
        // A press in it stays in it.
        await dialog.getByText('Every message with').click()
        await expect(f.locator('input[aria-label="To"]')).not.toBeFocused()
        await page.reload()
      }
    })

test('a long address stays inside its dialogs and its hint on a phone', async ({ page }) => {
  await registerFreshUser(page)
  const address = 'the.very.long.name.of.a.recruiting.team.inbox@harbour-group.example'
  await apiPost(page, '/people', {
    givenName: 'Nina',
    familyName: 'Park',
    channels: [{ kind: 'email', value: address }],
  })
  await page.setViewportSize({ width: 390, height: 844 })
  for (const item of ['Make a person', 'Add to a person'] as const) {
    const { form: f, dialog } = await openAddressDialog(page, address, item, 'mouse')
    const words = dialog.getByText(address, { exact: true })
    const [inner, outer] = [(await words.boundingBox())!, (await dialog.boundingBox())!]
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width)
    const hint = f.locator('p').filter({ hasText: 'is Nina Park’s email.' })
    const use = (await hint.getByRole('button', { includeHidden: true }).boundingBox())!
    expect(use.x + use.width).toBeLessThanOrEqual(390)
    await page.reload()
  }
})

test('who it was with lists who has no role on an old email, to be given one or taken off', async ({
  page,
}) => {
  await registerFreshUser(page)
  const person = (givenName: string) =>
    apiPost(page, '/people', { givenName, familyName: 'Hale' }) as Promise<{ id: string }>
  const [ada, ben, cleo] = [await person('Ada'), await person('Ben'), await person('Cleo')]
  const old = await log(page, {
    direction: 'received',
    channel: 'email',
    subject: 'Minutes',
    occurredAt: '2026-10-01T10:00:00Z',
    parties: [
      { type: 'person', id: ada.id, role: 'from' },
      { type: 'person', id: ben.id, role: null },
      { type: 'person', id: cleo.id, role: null },
    ],
  })
  // As one recorded before there were roles: no one has any.
  let bare = true
  await page.route(/\/api\/v1\/communication\//, async (route) => {
    if (!bare || route.request().method() !== 'GET') return route.fallback()
    const res = await route.fetch()
    const text = (await res.text()).replaceAll('"role":"from"', '"role":null')
    await route.fulfill({ response: res, body: text })
  })
  await choose(page, old, /^Change who is on it/)
  const f = page.getByRole('dialog', { name: 'People' })
  const bareRow = f.getByRole('list', { name: 'With' })
  await expect(bareRow.getByRole('listitem')).toHaveCount(3)
  await bareRow.getByRole('button', { name: 'Remove Cleo Hale' }).click()
  await bareRow.getByRole('button', { name: 'From: Ada Hale' }).click()
  // One is From: the next one takes it, and the first is listed again.
  await bareRow.getByRole('button', { name: 'From: Ben Hale' }).click()
  await expect(bareRow.getByRole('listitem')).toHaveCount(1)
  await bareRow.getByRole('button', { name: 'To: Ada Hale' }).click()
  await expect(bareRow).toHaveCount(0)
  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH')
  await f.getByRole('button', { name: 'Set' }).click()
  await saved
  bare = false
  await expect(f).toHaveCount(0)
  const { parties } = await get<{ parties: { name: string; role: string | null }[] }>(
    page,
    `/communication/${old.id}`,
  )
  expect(parties.map((p) => [p.name, p.role]).sort()).toEqual([
    ['Ada Hale', 'to'],
    ['Ben Hale', 'from'],
  ])
})

test('a message that cannot be saved offline says so in the app’s words', async ({
  page,
  context,
}) => {
  await registerFreshUser(page)
  const { form: f, dialog } = await openAddressDialog(
    page,
    'nina@harbour.example',
    'Make a person',
    'mouse',
  )
  const offline = 'Offline. Nothing can be saved until the connection is back.'
  await context.setOffline(true)
  await dialog.getByRole('button', { name: 'Make a person' }).click()
  await expect(dialog.getByRole('alert')).toHaveText(offline)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await f.getByRole('textbox', { name: 'Subject' }).fill('Kept')
  const log = f.getByRole('button', { name: /^Save/ })
  await expect(log).toHaveAttribute('aria-disabled', 'true')
  await expect(log).toHaveAttribute('title', offline)
  await context.setOffline(false)
  // The server is out of reach, though the browser has a connection.
  await page.route('**/api/v1/communication', (route) =>
    route.request().method() === 'POST' ? route.abort() : route.fallback(),
  )
  await f.getByRole('button', { name: /^Save/ }).click()
  await expect(f.getByRole('alert')).toHaveText('Couldn’t log it. What you typed is still here.')
  await page.unrouteAll()
  await f.getByRole('button', { name: /^Save/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Kept' })).toBeVisible()
})

for (const width of [1440, 390])
  test(`at ${width}, the inspector and the thread say who a message is from, to and copied to`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await registerFreshUser(page)
    const person = (givenName: string, familyName: string) =>
      apiPost(page, '/people', { givenName, familyName }) as Promise<{ id: string }>
    const chloe = await person('Chloe', 'Byrne')
    const femi = await person('Femi', 'Doyle')
    const kim = await person('Kim', 'Reed')
    const as = (p: { id: string }, role?: string) => ({ type: 'person', id: p.id, role })
    const email = { channel: 'email', occurredAt: '2026-10-05T10:00:00Z' }
    const got = await log(page, {
      ...email,
      direction: 'received',
      subject: 'Onsite schedule',
      parties: [as(chloe, 'from'), as(femi, 'cc'), as(kim, 'to')],
    })
    const sent = await log(page, {
      ...email,
      direction: 'sent',
      subject: 'A reference',
      parties: [as(femi, 'cc'), as(chloe, 'to'), as(kim, 'bcc')],
    })
    const call = await log(page, {
      direction: 'sent',
      channel: 'call',
      subject: 'Onsite call',
      occurredAt: '2026-10-05T10:00:00Z',
      parties: [as(chloe), as(femi)],
    })
    /** Each word beside a name, with the names it is beside. */
    const said = (within: Locator) =>
      within.locator('dl > div').evaluateAll((rows) =>
        rows.flatMap((row) => {
          const word = row.querySelector('dt')?.textContent ?? ''
          const names = row.querySelector('dd')?.textContent ?? ''
          return ['From', 'To', 'Cc', 'Bcc', 'With'].includes(word)
            ? [
                `${word}: ${['Chloe Byrne', 'Femi Doyle', 'Kim Reed']
                  .filter((name) => names.includes(name))
                  .join(', ')}`,
              ]
            : []
        }),
      )
    const inspector = page.getByRole('complementary', { name: 'Inspector' })
    for (const [m, beside, onThread] of [
      [
        got,
        ['From: Chloe Byrne', 'To: Kim Reed', 'Cc: Femi Doyle'],
        ['To: Kim Reed', 'Cc: Femi Doyle'],
      ],
      [
        sent,
        ['To: Chloe Byrne', 'Cc: Femi Doyle', 'Bcc: Kim Reed'],
        ['To: Chloe Byrne', 'Cc: Femi Doyle', 'Bcc: Kim Reed'],
      ],
      [call, ['With: Chloe Byrne, Femi Doyle'], ['With: Chloe Byrne, Femi Doyle']],
    ] as const) {
      await page.goto(`/people?inspect=communication:${m.id}`)
      await expect.poll(() => said(inspector)).toEqual(beside)
      await page.goto(`/communication/${m.id}`)
      await expect.poll(() => said(page.locator(`#message-${m.id}`))).toEqual(onThread)
    }
  })

test('who to chase or answer is who it was to or from, not who was copied', async ({ page }) => {
  await registerFreshUser(page)
  const femi = await apiPost(page, '/people', { givenName: 'Femi', familyName: 'Doyle' })
  const said = {
    channel: 'email',
    occurredAt: '2026-10-05T10:00:00Z',
    followUpOn: '2026-10-08',
  }
  const copied = { type: 'person', id: femi.id, role: 'cc' }
  await log(page, {
    ...said,
    direction: 'sent',
    subject: 'A reference',
    turn: 'them',
    parties: [copied, { type: 'address', address: 'hr@monzo.example', role: 'to' }],
  })
  await log(page, {
    ...said,
    direction: 'received',
    subject: 'Onsite schedule',
    turn: 'me',
    parties: [copied, { type: 'address', address: 'recruiting@monzo.example', role: 'from' }],
  })
  await page.goto('/')
  const waits = page.locator('[data-awaiting]').filter({ hasText: 'A reference' })
  await expect(waits).toContainText('hr@monzo.example')
  await page.goto('/today')
  const due = page.locator('[data-follow-up]')
  await expect(due.filter({ hasText: 'A reference' })).toContainText('hr@monzo.example')
  await expect(due.filter({ hasText: 'Onsite schedule' })).toContainText('recruiting@monzo.example')
  await expect(due.filter({ hasText: 'Femi' })).toHaveCount(0)
})

test('on a phone, a message come to by its own address leaves the way back in sight', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page)
  const lena = await apiPost(page, '/people', { givenName: 'Lena', familyName: 'Fischer' })
  const call = (body: string, more: Record<string, unknown> = {}) =>
    log(page, {
      direction: 'sent',
      channel: 'call',
      subject: 'Call with Lena',
      body,
      parties: [{ type: 'person', id: lena.id }],
      ...more,
    })
  const back = page.getByRole('main').getByRole('link', { name: 'Communication' })
  const short = await call('They confirmed Friday.')
  const long = await call('A long talk.\n\n'.repeat(60))
  for (const m of [short, long]) {
    await page.goto(`/communication/${m.id}`)
    await expect(page.locator(`#message-${m.id}`)).toBeInViewport()
    await expect(back).toBeInViewport({ ratio: 1 })
  }

  // One further down than the screen is still gone to.
  const later = await call('And one more thing.', { threadId: long.threadId })
  await page.goto(`/communication/${later.id}`)
  await expect(page.getByText('And one more thing.')).toBeInViewport()
})

test('what is connected to one message of a thread is on its page, with why', async ({ page }) => {
  const { onsite } = await world(page)
  const project = await makeProject(page, 'Job search')
  const task = await makeTask(page, project, 'Bring the portfolio')
  await apiPost(page, '/relations', {
    from: { type: 'task', id: task },
    to: { type: 'communication', id: onsite[0]!.id },
  })
  await page.goto(`/communication/threads/${onsite[0]!.threadId}`)
  await expect(main(page).getByRole('region', { name: 'Connections' })).toContainText(
    'Bring the portfolio',
  )
})

test('on a phone, Reply is in the thread’s head and the app’s bar stays', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { onsite } = await world(page)
  await page.goto(`/communication/threads/${onsite[0]!.threadId}`)
  // Named for what it does, with the word it shows.
  const reply = main(page).getByRole('button', { name: 'Log a reply' })
  await expect(reply).toHaveText('Reply')
  expect((await reply.boundingBox())!.y).toBeLessThan(150)
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
  await reply.click()
  await expect(form(page)).toContainText('Reply in Onsite dates')
})

test('Undo of a thread’s first name gives it back the one it had by itself', async ({ page }) => {
  const { onsite } = await world(page)
  const { threadId } = onsite[0]!
  const custom = async () =>
    (
      await get<{ thread: { customTitle: string | null } }>(
        page,
        `/communication/threads/${threadId}`,
      )
    ).thread.customTitle
  expect(await custom()).toBeNull()
  await page.goto(`/communication/threads/${threadId}`)
  const head = main(page).getByRole('heading', { level: 1 })
  await head.getByRole('button').click()
  await head.getByRole('textbox', { name: 'Name' }).fill('Visit')
  await page.keyboard.press('Enter')
  await expect.poll(custom).toBe('Visit')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(custom).toBeNull()
  await expect(head).toHaveText('Onsite dates')
})

test('a thread’s name being written as the page goes is saved', async ({ page }) => {
  const { onsite } = await world(page)
  const { threadId } = onsite[0]!
  await page.goto(`/communication/threads/${threadId}`)
  const head = main(page).getByRole('heading', { level: 1 })
  await head.getByRole('button').click()
  await head.getByRole('textbox', { name: 'Name' }).fill('Visit')
  await page.goto('about:blank')
  await expect
    .poll(async () => {
      const read = await get<{ thread: { title: string } }>(
        page,
        `/communication/threads/${threadId}`,
      )
      return read.thread.title
    })
    .toBe('Visit')
})

test('who a message was with is changed at its To and Cc, and which way it went', async ({
  page,
}) => {
  const { onsite, james } = await world(page)
  const last = onsite.at(-1)!
  await page.goto(`/communication/threads/${last.threadId}`)
  await expect(main(page).getByRole('button', { name: /^Log a reply/ })).toBeVisible()
  const message = page.locator(`#message-${last.id}`)
  await message.getByRole('button', { name: 'Add Cc' }).click()
  const box = page.getByRole('dialog', { name: 'People' })
  await box.getByRole('combobox', { name: 'Cc' }).fill('James')
  await page.getByRole('option', { name: /James Okoro/ }).click()
  await box.getByRole('button', { name: 'Set' }).click()
  await expect(message.getByRole('link', { name: 'James Okoro' })).toBeVisible()
  const read = () =>
    get<{ direction: string; parties: { id?: string; role: string }[] }>(
      page,
      `/communication/${last.id}`,
    )
  expect((await read()).parties).toContainEqual(
    expect.objectContaining({ id: james.id, role: 'cc' }),
  )

  await message.getByRole('button', { name: 'Change To' }).click()
  await box.getByRole('radio', { name: 'Received' }).click()
  await box.getByRole('button', { name: 'Set' }).click()
  await expect.poll(async () => (await read()).direction).toBe('received')
})

test('each value of a message is changed from its menu, one at a time', async ({ page }) => {
  await registerFreshUser(page)
  const { james } = await world(page)
  const lease = await apiPost<Message>(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Lease',
    body: 'Here it is.',
    occurredAt: '2026-10-05T09:00:00.000Z',
    parties: [{ type: 'person', id: james.id, role: 'to' }],
  })
  const house = await apiPost<{ id: string }>(page, '/projects', { name: 'House' })
  type Read = {
    subject: string | null
    projectId: string | null
    attachments: string[]
    turn: string | null
    occurredAt: string
    channel: string
  }
  const read = async () =>
    (await page.request.get(`/api/v1/communication/${lease.id}`)).json() as Promise<Read>
  await page.goto(`/communication/threads/${lease.threadId}`)
  const choose = async (item: RegExp) => {
    await main(page)
      .getByRole('button', { name: /^More for / })
      .click()
    await page.getByRole('menuitem', { name: item }).click()
  }
  const box = (name: string) => page.getByRole('dialog', { name })
  const set = (name: string) => box(name).getByRole('button', { name: 'Set' }).click()

  await choose(/^Change the subject/)
  await box('Subject').getByRole('textbox', { name: 'Subject' }).fill('Lease for Mare Street')
  await set('Subject')
  await expect(page.getByRole('heading', { name: 'Lease for Mare Street' })).toBeVisible()
  await expect.poll(async () => (await read()).subject).toBe('Lease for Mare Street')

  await choose(/^Add to a project/)
  await box('Project')
    .getByRole('button', { name: /^Projects: / })
    .click()
  await page.getByRole('menuitemradio', { name: 'House' }).click()
  await set('Project')
  await expect.poll(async () => (await read()).projectId).toBe(house.id)

  await choose(/^Add a web link/)
  await box('Add a web link').getByRole('textbox', { name: 'Web link' }).fill('example.com/draft')
  await set('Add a web link')
  await expect.poll(async () => (await read()).attachments).toEqual(['https://example.com/draft'])
  // One there already is said, and the window stays.
  await choose(/^Add a web link/)
  const again = box('Add a web link')
  await again.getByRole('textbox', { name: 'Web link' }).fill('example.com/draft')
  await expect(again.getByRole('alert')).toHaveText('Already in Web links.')
  await again.getByRole('textbox', { name: 'Web link' }).press('Enter')
  await expect(again).toBeVisible()
  await again.getByRole('button', { name: 'Cancel' }).click()
  await main(page)
    .getByRole('button', { name: /^Remove / })
    .click()
  await expect.poll(async () => (await read()).attachments).toEqual([])

  await choose(/^Change what is next/)
  await box('What is next').getByRole('switch', { name: 'Waiting for a reply' }).check()
  await set('What is next')
  await expect.poll(async () => (await read()).turn).toBe('them')
  await choose(/^Change what is next/)
  await box('What is next').getByRole('switch', { name: 'Waiting for a reply' }).uncheck()
  await set('What is next')
  await expect.poll(async () => (await read()).turn).toBeNull()

  await main(page)
    .getByRole('button', { name: /change the date and time$/ })
    .click()
  await box('Date and time').getByRole('textbox', { name: 'When, time' }).fill('07:45')
  await box('Date and time').getByRole('textbox', { name: 'When, time' }).press('Tab')
  await set('Date and time')
  await expect.poll(async () => (await read()).occurredAt).toContain(':45:00')

  await choose(/^Change the channel/)
  await box('Channel').getByRole('radio', { name: 'Call' }).click()
  await set('Channel')
  await expect.poll(async () => (await read()).channel).toBe('call')
})

test('Undo of a change of channel brings back the places, the turn and the day', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { james } = await world(page)
  const on = [{ type: 'person', id: james.id }]
  const other = await apiPost<{ id: string }>(page, '/people', { givenName: 'Cora' })
  const received = await apiPost<Message>(page, '/communication', {
    direction: 'received',
    channel: 'email',
    subject: 'Keys',
    occurredAt: '2026-10-05T09:00:00.000Z',
    meAs: 'cc',
    turn: 'me',
    followUpOn: '2027-03-01',
    parties: [
      { type: 'person', id: james.id, role: 'from' },
      { type: 'person', id: other.id, role: 'cc' },
    ],
  })
  const sent = await apiPost<Message>(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Lease',
    occurredAt: '2026-10-05T09:00:00.000Z',
    parties: [
      { ...on[0], role: 'to' },
      { type: 'person', id: other.id, role: 'bcc' },
    ],
  })
  for (const message of [received, sent]) {
    const before = await placesOf(page, message.id)
    await page.goto(`/communication/threads/${message.threadId}`)
    await main(page)
      .getByRole('button', { name: /^More for / })
      .click()
    await page.getByRole('menuitem', { name: /^Change the channel/ }).click()
    const box = page.getByRole('dialog', { name: 'Channel' })
    await box.getByRole('radio', { name: 'Call' }).click()
    await box.getByRole('button', { name: 'Set' }).click()
    await expect.poll(async () => (await placesOf(page, message.id)).channel).toBe('call')
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => placesOf(page, message.id)).toEqual(before)
  }
})

test('Undo of who was on it, and of a web link, leaves what was added since', async ({ page }) => {
  await registerFreshUser(page)
  const { james } = await world(page)
  const person = async (givenName: string) =>
    (await apiPost<{ id: string }>(page, '/people', { givenName })).id
  const [cora, dan] = [await person('Cora'), await person('Dan')]
  const m = await apiPost<Message>(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Lease',
    occurredAt: '2026-10-05T09:00:00.000Z',
    parties: [{ type: 'person', id: james.id, role: 'to' }],
  })
  const change = (data: object) =>
    page.request.patch(`/api/v1/communication/${m.id}`, { headers: WEB, data })
  const ids = async () =>
    (
      (await (await page.request.get(`/api/v1/communication/${m.id}`)).json()) as {
        parties: { id: string }[]
      }
    ).parties
      .map((p) => p.id)
      .sort()
  await page.goto(`/communication/threads/${m.threadId}`)

  await main(page).getByRole('button', { name: 'Add Cc' }).click()
  const box = page.getByRole('dialog', { name: 'People' })
  await box.getByRole('combobox', { name: 'Cc' }).fill('Cora')
  await page.getByRole('option', { name: /Cora/ }).first().click()
  await box.getByRole('button', { name: 'Set' }).click()
  await expect.poll(ids).toEqual([james.id, cora].sort())
  await change({
    parties: [
      { type: 'person', id: james.id, role: 'to' },
      { type: 'person', id: cora, role: 'cc' },
      { type: 'person', id: dan, role: 'cc' },
    ],
  })
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(ids).toEqual([james.id, dan].sort())

  const links = async () =>
    (
      (await (await page.request.get(`/api/v1/communication/${m.id}`)).json()) as {
        attachments: string[]
      }
    ).attachments
  await main(page)
    .getByRole('button', { name: /^More for / })
    .click()
  await page.getByRole('menuitem', { name: /^Add a web link/ }).click()
  const add = page.getByRole('dialog', { name: 'Add a web link' })
  await add.getByRole('textbox', { name: 'Web link' }).fill('example.com/one')
  await add.getByRole('button', { name: 'Set' }).click()
  await expect.poll(links).toEqual(['https://example.com/one'])
  await change({ attachments: ['https://example.com/one', 'https://example.com/two'] })
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(links).toEqual(['https://example.com/two'])

  // One put back stands where it stood.
  const three = ['one', 'two', 'three'].map((name) => `https://example.com/${name}`)
  await patch(page, `/communication/${m.id}`, { attachments: three })
  await page.reload()
  await main(page)
    .getByRole('button', { name: /^Remove .*one/ })
    .click()
  await expect.poll(links).toEqual(three.slice(1))
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(links).toEqual(three)
})

test('an email made a call and an email again by the window keeps who stood where', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { james, onsite } = await world(page)
  const email = onsite[0]!
  const places = () => placesOf(page, email.id)
  const before = await places()
  const to = async (channel: string) => {
    await choose(page, email, /^Change the channel/)
    const box = page.getByRole('dialog', { name: 'Channel' })
    await box.getByRole('radio', { name: channel, exact: true }).click()
    await box.getByRole('button', { name: 'Set' }).click()
  }
  await to('Call')
  await expect.poll(async () => (await places()).channel).toBe('call')
  await to('Email')
  await expect.poll(places).toEqual(before)

  // A call that never was an email has nobody in From: nobody is named as its sender.
  const call = await apiPost<Message>(page, '/communication', {
    direction: 'received',
    channel: 'call',
    parties: [{ type: 'person', id: james.id }],
  })
  await choose(page, call, /^Change the channel/)
  const box = page.getByRole('dialog', { name: 'Channel' })
  await box.getByRole('radio', { name: 'Email', exact: true }).click()
  await box.getByRole('button', { name: 'Set' }).click()
  await expect(page.locator(`#message-${call.id}`)).toContainText('No one')
})

test('a new date that ends the wait says so, and Undo brings back both', async ({ page }) => {
  await registerFreshUser(page)
  const { james } = await world(page)
  const to = [{ type: 'person', id: james.id, role: 'to' }]
  const first = await apiPost<Message>(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Keys',
    occurredAt: '2026-10-05T09:00:00.000Z',
    parties: to,
  })
  const reply = await apiPost<Message>(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Re: Keys',
    threadId: first.threadId,
    occurredAt: '2026-10-06T09:00:00.000Z',
    awaitingReply: true,
    followUpOn: '2027-03-01',
    parties: to,
  })
  const read = async () => {
    const m = (await (await page.request.get(`/api/v1/communication/${reply.id}`)).json()) as {
      occurredAt: string
      turn: string | null
    }
    return [m.occurredAt.slice(0, 10), m.turn]
  }
  await page.goto(`/communication/threads/${first.threadId}`)
  const said = page.getByText('Date changed. The wait has ended')
  const undone = async () => {
    await expect(said).toBeVisible()
    // The earliest is the answer now, and the thread is named as it was.
    await expect(page.getByRole('heading', { level: 1, name: 'Keys', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(read).toEqual(['2026-10-06', 'them'])
    await expect(said).toBeHidden()
  }
  const day = async (name: string) => {
    await page.getByRole('dialog', { name }).getByLabel('When, day').fill('2026-10-01')
    await page.getByRole('dialog', { name }).getByLabel('When, day').press('Tab')
  }

  await main(page)
    .getByRole('button', { name: /change the date and time$/ })
    .last()
    .click()
  await day('Date and time')
  await page
    .getByRole('dialog', { name: 'Date and time' })
    .getByRole('button', { name: 'Set' })
    .click()
  await undone()
})

test('a new date does not say the wait ended where an earlier message waits again', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { james } = await world(page)
  const waiting = {
    direction: 'sent',
    channel: 'email',
    awaitingReply: true,
    parties: [{ type: 'person', id: james.id, role: 'to' }],
  }
  const first = await apiPost<Message>(page, '/communication', {
    ...waiting,
    subject: 'Keys',
    occurredAt: '2026-10-05T09:00:00.000Z',
    followUpOn: '2027-02-01',
  })
  await apiPost<Message>(page, '/communication', {
    ...waiting,
    subject: 'Re: Keys',
    threadId: first.threadId,
    occurredAt: '2026-10-06T09:00:00.000Z',
    followUpOn: '2027-03-01',
  })
  await page.goto(`/communication/threads/${first.threadId}`)
  await main(page)
    .getByRole('button', { name: /change the date and time$/ })
    .last()
    .click()
  const box = page.getByRole('dialog', { name: 'Date and time' })
  await box.getByLabel('When, day').fill('2026-10-01')
  await box.getByLabel('When, day').press('Tab')
  await box.getByRole('button', { name: 'Set' }).click()
  await expect(page.getByText('Date changed', { exact: true })).toBeVisible()
  await expect(page.getByText(/wait has ended/)).toHaveCount(0)
})

test('a text left by going Back does not write over one changed meanwhile', async ({ page }) => {
  const { portfolio } = await world(page)
  await page.goto('/communication')
  await page
    .getByRole('navigation', { name: 'Communication' })
    .getByRole('link', { name: /Portfolio review/ })
    .click()
  await page.getByRole('button', { name: /^More for / }).click()
  await page.getByRole('menuitem', { name: /^Change the text/ }).click()
  const text = page.getByRole('textbox', { name: 'What was said' })
  await expect(text).toBeFocused()
  await patch(page, `/communication/${portfolio.id}`, { body: 'From the other tab.' })
  await text.fill('Mine.')
  await page.goBack()
  await expect(page).toHaveURL(/\/communication$/)
  await page.goForward()
  await expect(page.getByText(/Not saved: Mine\./)).toBeVisible()
  const now = await get<{ body: string }>(page, `/communication/${portfolio.id}`)
  expect(now.body).toBe('From the other tab.')
})

test('on a phone, "Edit" leaves the text ready for typing: by the menu and a long press', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { portfolio, onsite } = await world(page)
  await page.goto(`/communication/${portfolio.id}`)
  const text = page.getByRole('textbox', { name: 'What was said' })
  await page.getByRole('button', { name: /^More for / }).click()
  await page.getByRole('menuitem', { name: /^Change the text/ }).click()
  await expect(text).toBeFocused()

  await page.goto(`/communication/${onsite.at(-1)!.id}`)
  await page
    .getByText('Could we move to Wednesday?')
    .dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true })
  await page.getByRole('dialog').getByRole('button', { name: 'Change the text…' }).click()
  await expect(text).toBeFocused()
})

test('turning a message there and back makes nobody its sender', async ({ page }) => {
  await registerFreshUser(page)
  const { james } = await world(page)
  const made = await apiPost<Message>(page, '/communication', {
    direction: 'received',
    channel: 'call',
    parties: [{ type: 'person', id: james.id }],
  })
  await patch(page, `/communication/${made.id}`, { channel: 'email' })
  await choose(page, made, /^Change who is on it/)
  const box = page.getByRole('dialog', { name: 'People' })
  await box.getByRole('radio', { name: 'Sent', exact: true }).click()
  await box.getByRole('radio', { name: 'Received', exact: true }).click()
  await box.getByRole('button', { name: 'Set' }).click()
  await expect(box.getByRole('alert')).toBeVisible()
  await expect(box).toBeVisible()
  const kept = await get<{ parties: { role: string | null }[] }>(page, `/communication/${made.id}`)
  expect(kept.parties.map((p) => p.role)).not.toContain('from')
})
