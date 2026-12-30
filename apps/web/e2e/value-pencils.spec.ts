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

    test('the way and the time of a message have a pencil, and the name keeps its room', async ({
      page,
    }) => {
      await registerFreshUser(page)
      const tom = await apiPost(page, '/people', {
        givenName: 'Aleksandra',
        familyName: 'Whitfield',
      })
      const { id } = await apiPost(page, '/communication', {
        direction: 'received',
        channel: 'call',
        occurredAt: '2025-10-07T10:00:00.000Z',
        parties: [{ type: 'person', id: tom.id, role: null }],
      })
      await page.goto(`/communication/${id}`)
      const message = page.getByRole('main').getByRole('article').first()
      const channel = message.getByRole('button', { name: 'Channel: Call, change' })
      const time = message.getByRole('button', { name: /change the date and time$/ })
      await expect(channel.locator('svg')).toHaveCount(2)
      await expect(time.locator('svg')).toHaveCount(1)
      const name = message.getByText('Aleksandra Whitfield', { exact: true }).first()
      expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      expect((await sidewaysScroll(page)).doc).toBeLessThanOrEqual(0)
      if (!isPhone) return
      // Each has 44 px for a finger that are its own, also where the time goes under the channel.
      for (const narrow of [390, 320]) {
        await page.setViewportSize({ width: narrow, height: 844 })
        for (const button of [channel, time])
          await expect
            .poll(() =>
              button.evaluate((el) => {
                const box = el.getBoundingClientRect()
                const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
                return [
                  [0, -21],
                  [0, 21],
                  [-21, 0],
                  [21, 0],
                ].map(([dx, dy]) => el.contains(document.elementFromPoint(x + dx!, y + dy!)))
              }),
            )
            .toEqual([true, true, true, true])
      }
    })

    test('the day to follow up has a pencil beside its thread', async ({ page }) => {
      await registerFreshUser(page)
      const tom = await apiPost(page, '/people', { givenName: 'Tom' })
      const { id } = await apiPost(page, '/communication', {
        direction: 'sent',
        channel: 'email',
        subject: 'Lease',
        awaitingReply: true,
        followUpOn: '2027-01-20',
        parties: [{ type: 'person', id: tom.id, role: 'to' }],
      })
      await page.goto(`/communication/${id}`)
      const day = page.getByRole('main').getByRole('button', { name: /^Follow up: / })
      await expect(day.locator('svg')).toHaveCount(1)
      await day.click()
      await expect(page.locator('[data-day-menu]')).toBeVisible()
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
