import { expect, test } from '@playwright/test'
import { accountZone, apiPost, makeProject, registerFreshUser, renameThing } from './helpers'

/** A name there must be, emptied on its page: the old one stays, and why is said under it. */
for (const width of [1440, 1100, 390])
  test(`an emptied name is kept and says why, at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await registerFreshUser(page)
    const at = '2026-09-11T10:30'
    const { id: person } = await apiPost(page, '/people', { name: 'Mira Chen' })
    const { id: organisation } = await apiPost(page, '/organisations', { name: 'Monzo' })
    const project = await makeProject(page, 'Job hunt')
    const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
      title: 'Lease review',
      startsLocal: at,
      timeZone: await accountZone(page),
      durationMinutes: 30,
    })
    const link = await apiPost(page, '/reading', { kind: 'link', url: 'https://example.com/a' })
    const writes: string[] = []
    page.on('request', (r) => r.method() === 'PATCH' && writes.push(r.url()))
    for (const [path, name, says] of [
      [`/people/${person}`, 'Mira Chen', 'Give them a name.'],
      [`/organisations/${organisation}`, 'Monzo', 'An organisation needs a name.'],
      [`/projects/${project}`, 'Job hunt', 'Give the project a name.'],
      [`/meetings/${meetingId}?at=${at}`, 'Lease review', 'Title is required'],
      [`/reading/${link.id}`, 'example.com/a', 'Give the link a title.'],
    ] as const) {
      await page.goto(path)
      await renameThing(page, '')
      const button = page.getByRole('main').getByRole('heading', { level: 1 }).getByRole('button')
      await expect(button).toHaveText(name)
      await expect(button).toBeFocused()
      await expect(button).toHaveAccessibleDescription(says)
      await expect(page.getByRole('main').getByRole('alert')).toHaveText(says)
    }
    expect(writes).toEqual([])
  })
