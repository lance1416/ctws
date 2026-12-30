import { expect, test, type Locator } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, sidewaysScroll, WEB } from './helpers'

/** Every value among `buttons` has its pencil at one right edge, and is as high as a finger. */
async function pencilsLineUp(buttons: Locator, isPhone: boolean) {
  await expect(buttons.first()).toBeVisible()
  const ends = await buttons.evaluateAll((els) =>
    els.map((el) => ({
      name: el.getAttribute('aria-label') ?? el.textContent,
      right: [...el.querySelectorAll('svg')].at(-1)?.getBoundingClientRect().right ?? null,
      height: el.getBoundingClientRect().height,
    })),
  )
  for (const { name, right, height } of ends) {
    expect(right, `${name} has a pencil`).not.toBeNull()
    expect(Math.abs(right! - ends[0]!.right!), `${name} in line`).toBeLessThanOrEqual(1)
    if (isPhone) expect(height, `${name} for a finger`).toBeGreaterThanOrEqual(44)
  }
  return ends.length
}

for (const width of [1440, 1100, 390])
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 844 } })
    const isPhone = width === 390

    test('each value has a pencil: an organisation, a person, a meeting, a book', async ({
      page,
    }) => {
      await registerFreshUser(page)
      const project = await makeProject(page, 'Job hunt')
      const org = await apiPost(page, '/organisations', {
        name: 'Monzo',
        type: 'Company',
        website: 'https://monzo.com',
      })
      const person = await apiPost(page, '/people', { givenName: 'Aisha', familyName: 'Khan' })
      await page.request.put(`/api/v1/people/${person.id}/roles`, {
        headers: WEB,
        data: { roles: [{ organisationId: org.id, title: 'Engineer' }] },
      })
      const { meetingId } = await apiPost<{ meetingId: string }>(page, '/meetings', {
        title: 'Club run',
        startsLocal: '2027-01-05T18:30',
        timeZone: 'UTC',
        durationMinutes: 75,
        location: 'Victoria Park, main gate',
      })
      const book = await apiPost(page, '/reading', {
        kind: 'book',
        title: 'Staff Engineer',
      })
      const filed = await page.request.patch(`/api/v1/reading/${book.id}`, {
        headers: WEB,
        data: { projectId: project },
      })
      expect(filed.ok(), await filed.text()).toBe(true)
      const change = page.getByRole('main').locator('[data-change]')
      for (const [path, least] of [
        [`/organisations/${org.id}`, 2],
        [`/people/${person.id}`, 1],
        [`/meetings/${meetingId}`, 3],
        [`/reading/${book.id}`, 1],
      ] as const) {
        await page.goto(path)
        expect(await pencilsLineUp(change, isPhone), path).toBeGreaterThanOrEqual(least)
        expect((await sidewaysScroll(page)).doc).toBeLessThanOrEqual(0)
      }

      // The pencil and the words are one button: a press on either changes it.
      await page.goto(`/organisations/${org.id}`)
      const type = page.getByRole('button', { name: 'Type: Company' })
      const box = page.getByRole('main').getByRole('combobox', { name: 'Type' })
      for (const x of [20, -14]) {
        const { width: w, height } = (await type.boundingBox())!
        await type.click({ position: { x: x < 0 ? w + x : x, y: height / 2 } })
        await expect(box).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(type).toBeFocused()
      }
    })

    test('each value of a task has a pencil', async ({ page }) => {
      await registerFreshUser(page)
      const project = await makeProject(page, 'Job hunt')
      const task = await makeTask(page, project, 'Prepare the interview', {
        scheduledOn: '2027-01-04',
        dueAt: '2027-01-05T12:00:00.000Z',
      })
      await page.goto(`/projects/${project}?task=${task}`)
      const panel = page
        .getByRole('dialog', { name: 'Task details' })
        .or(page.getByRole('complementary', { name: 'Inspector' }))
      const values = panel.getByRole('button', { name: /^(Status|Planned|Due|Repeat): / })
      await expect(values).toHaveCount(4)
      await pencilsLineUp(values, false)
      const status = panel.getByRole('button', { name: 'Status: To do' })
      const { width: w, height } = (await status.boundingBox())!
      await status.click({ position: { x: w - 10, y: height / 2 } })
      await page.getByRole('menuitem', { name: 'In progress' }).click()
      await expect(panel.getByRole('button', { name: 'Status: In progress' })).toBeVisible()
      expect((await sidewaysScroll(page)).doc).toBeLessThanOrEqual(0)
    })
  })
