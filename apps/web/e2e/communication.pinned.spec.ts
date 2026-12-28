import { expect, test, type Page } from '@playwright/test'
import { apiPost, registerFreshUser } from './helpers'

// On the server pinned at Thursday, October 22, 2026, 00:30 UTC: every day below comes from
// that instant.
test.use({ timezoneId: 'Europe/London' })

const awaitingAside = (page: Page) =>
  page
    .getByRole('navigation', { name: 'Communication' })
    .getByRole('region', { name: 'Awaiting reply' })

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
  await form.getByRole('button', { name: /^Log message/ }).click()
  await expect(form).toHaveCount(0)

  await page.goto('/communication')
  const row = page.getByRole('main').locator('[data-thread]').filter({ hasText: 'Onsite dates' })
  await expect(row.first()).toContainText('Priya Nair')
  await expect(row.first()).toContainText('Awaiting reply')
  await expect(awaitingAside(page)).toContainText('Follow up Oct 27')
})

test('on its day it is on Today; Follow up Mon moves it, and the reply closes it', async ({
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
  await page.goto('/today')
  const block = page.getByRole('region', { name: 'Follow up', exact: true })
  const onsite = block.locator('[data-follow-up]').filter({ hasText: 'Onsite dates' })
  await expect(onsite).toContainText('Sent Oct 16')
  await expect(onsite).toContainText('Due yesterday')
  await expect(
    block.locator('[data-follow-up]').filter({ hasText: 'Referral form' }),
  ).toContainText('Due today')
  await expect(block).not.toContainText('Not yet')

  // Monday the 26th: off Today until then.
  await onsite.getByRole('button', { name: 'Follow up on Onsite dates Monday' }).click()
  await expect(onsite).toHaveCount(0)

  const referral = block.locator('[data-follow-up]').filter({ hasText: 'Referral form' })
  await referral.getByRole('button', { name: 'Reply to Referral form' }).click()
  const reply = page.getByRole('dialog', { name: 'Log a message' })
  await expect(reply.getByRole('textbox', { name: 'Subject' })).toHaveValue('Re: Referral form')
  await reply.getByRole('textbox', { name: 'What was said' }).fill('Sent it over.')
  await reply.getByRole('button', { name: /^Log message/ }).click()
  await expect(reply).toHaveCount(0)
  await expect(block).toContainText('Nothing to chase today')

  await page.goto('/communication')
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
  const block = page.getByRole('region', { name: 'Awaiting reply' })
  await expect(block).toContainText('Onsite dates')
  await expect(block).toContainText('PN')
  await expect(block).toContainText('Yesterday')
  await expect(block).not.toContainText('Elsewhere')
})

test('each organisation in touch is one row, with what is next', async ({ page }) => {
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
  await page.goto('/communication')
  const table = page.getByRole('region', { name: 'Organisations in touch' })
  const row = table.locator('[data-in-touch]').filter({ hasText: 'Morrow Legal' })
  // However many messages, one row; twelve days since the first unanswered one.
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Enquiry 2')
  await expect(row).toContainText('No reply, 12 days')
  await expect(
    table.locator('[data-in-touch]').filter({ hasText: 'Clifford Rowe LLP' }),
  ).toContainText('Nothing')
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

test('on a phone what is next with an organisation starts where its name does', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/organisations', { name: 'Morrow Legal' })
  await send(page, {
    parties: [{ type: 'organisation', id, role: 'to' }],
    subject: 'Fees',
    occurredAt: '2026-10-10T09:00:00.000Z',
    awaitingReply: true,
    followUpOn: '2026-10-15',
  })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/communication')
    const row = page.locator('[data-in-touch]')
    const x = async (words: string) =>
      (await row.getByText(words, { exact: true }).boundingBox())!.x
    expect(await x('Follow up late'), `at ${width}`).toBeCloseTo(await x('Morrow Legal'), 0)
  }
})
