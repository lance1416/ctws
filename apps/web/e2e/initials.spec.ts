import { expect, test } from '@playwright/test'
import {
  apiPost,
  dayInZone,
  accountZone,
  makeProject,
  makeReading,
  registerFreshUser,
  WEB,
} from './helpers'

test('a person has the same initials wherever they are drawn', async ({ page }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Cohort study')
  const { id: person } = await apiPost(page, '/people', {
    givenName: 'Aleksandra Maria',
    familyName: 'Konstantinopoulou de Albuquerque',
    projectIds: [project],
  })
  const { id: message } = await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Second draft',
    occurredAt: '2020-12-11T10:00:00Z',
    projectId: project,
    awaitingReply: true,
    followUpOn: '2020-12-18',
    parties: [{ type: 'person', id: person, role: 'to' }],
  })
  const held = await apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    title: 'Planning',
    startsLocal: `${dayInZone(await accountZone(page))}T10:00`,
    timeZone: await accountZone(page),
    durationMinutes: 30,
    attendeeIds: [person],
  })
  const reading = await makeReading(
    page,
    { kind: 'book', title: 'Thinking in Systems' },
    { recommendedById: person },
  )

  for (const at of [
    '/',
    '/today',
    '/people',
    `/people/${person}`,
    '/communication',
    `/communication/${message}`,
    `/projects/${project}`,
    `/meetings/${held.meetingId}?at=${held.recurrenceId}`,
    `/reading/${reading}`,
    `/people?inspect=person:${person}`,
    `/people?inspect=communication:${message}`,
    `/people?inspect=meeting:${held.meetingId}@${held.recurrenceId}`,
    `/people?inspect=reading:${reading}`,
  ]) {
    await page.goto(at)
    const scope = at.includes('inspect') ? page.getByLabel('Inspector') : page.getByRole('main')
    await expect
      .soft(scope.getByText('AK', { exact: true }).filter({ visible: true }).first(), at)
      .toBeVisible()
    await expect.soft(scope.getByText(/^A[AD]?$/), at).toHaveCount(0)
  }
  // And in the form, as picked and as saved.
  await page.goto(`/reading/${reading}`)
  await page.getByRole('main').getByRole('link', { name: 'Edit', exact: true }).click()
  await expect(page.getByRole('button', { name: /^Recommended by: Aleksandra/ })).toContainText(
    'AK',
  )
  await page.goto('/communication')
  await expect(page.getByRole('main').getByText('AK', { exact: true }).first()).toBeVisible()
  await page.keyboard.press('n')
  await page.keyboard.press('x')
  await page.getByRole('combobox', { name: 'To' }).fill('Aleksandra')
  await page.getByRole('option', { name: /Aleksandra/ }).click()
  await expect(
    page.getByRole('dialog', { name: 'Log a message' }).getByText('AK', { exact: true }),
  ).toBeVisible()
})

test('who recommended something is shown by their photo', async ({ page }) => {
  await registerFreshUser(page)
  const { id: person } = await apiPost(page, '/people', { givenName: 'Aiko' })
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    canvas.getContext('2d')!.fillRect(8, 8, 48, 48)
    return canvas.toDataURL('image/png').split(',')[1]!
  })
  const put = await page.request.put(`/api/v1/people/${person}/avatar?x=0&y=0&size=64`, {
    headers: { ...WEB, 'content-type': 'image/png' },
    data: Buffer.from(png, 'base64'),
  })
  expect(put.ok(), `${put.status()}`).toBe(true)
  const { avatarId } = (await put.json()) as { avatarId: string }
  const reading = await makeReading(page, { kind: 'book', title: 'Emma' })
  const photo = `img[src$="/avatars/${avatarId}"]`

  // Picked in the form, saved, and then read on the page and in the inspector.
  await page.goto(`/reading/${reading}`)
  const main = page.getByRole('main')
  await main.getByRole('link', { name: 'Edit', exact: true }).click()
  await page.getByRole('button', { name: 'Recommended by: Nobody' }).click()
  await page.getByRole('combobox').fill('Aiko')
  await page.getByRole('option', { name: /Aiko/ }).click()
  const picked = page.getByRole('button', { name: 'Recommended by: Aiko' })
  await expect(picked.locator(photo)).toBeVisible()
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect(main.locator(`[data-recommended-by] ${photo}`)).toBeVisible()
  await main.getByRole('link', { name: 'Edit', exact: true }).click()
  await expect(picked.locator(photo)).toBeVisible()
  await page.goto(`/people?inspect=reading:${reading}`)
  await expect(page.getByLabel('Inspector').locator(photo)).toBeVisible()
})
