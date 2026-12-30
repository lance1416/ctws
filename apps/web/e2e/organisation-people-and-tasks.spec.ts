import { expect, test, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, sidewaysScroll, WEB } from './helpers'

const main = (page: Page) => page.getByRole('main')
const connected = (page: Page, id: string) => main(page).locator(`[data-connection="${id}"]`)

async function works(
  page: Page,
  givenName: string,
  familyName: string,
  role: object,
  more: object = {},
) {
  const { id } = await apiPost(page, '/people', { givenName, familyName, ...more })
  const put = await page.request.put(`/api/v1/people/${id}/roles`, {
    headers: WEB,
    data: { roles: [role] },
  })
  expect(put.ok()).toBe(true)
  return id
}

for (const width of [1440, 1100, 390])
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('what is late under a connected task is on the organisation’s page, and opens', async ({
      page,
    }) => {
      await registerFreshUser(page)
      const org = await apiPost(page, '/organisations', { name: 'Monzo' })
      const project = await makeProject(page, 'Job hunt')
      const job = await makeTask(page, project, 'Backend engineer')
      const under = (title: string, more: Record<string, unknown> = {}) =>
        makeTask(page, project, title, more, job)
      for (const title of ['Read the brief', 'Ask about pay', 'Book a train']) await under(title)
      const late = await under('Send the references', { dueAt: '2026-06-04T12:00:00.000Z' })
      await apiPost(page, '/relations', {
        from: { type: 'task', id: job },
        to: { type: 'organisation', id: org.id },
      })
      await page.goto(`/organisations/${org.id}`)
      const open = main(page).getByRole('list', { name: 'Open in Backend engineer' })
      await expect(open.locator('[data-open-below]')).toHaveCount(3)
      await expect(open.locator('[data-open-below]').first()).toContainText('Send the references')
      await expect(open.locator('[data-open-below]').first()).toContainText('Due')
      await expect(open.getByRole('link', { name: 'All 4 open' })).toHaveAttribute(
        'href',
        new RegExp(job),
      )
      expect((await sidewaysScroll(page)).doc).toBeLessThanOrEqual(0)
      await open.getByRole('link', { name: 'Send the references' }).click()
      await expect(page).toHaveURL(new RegExp(late))
    })

    test('who works there comes first, and who did is under a line of their own', async ({
      page,
    }) => {
      await registerFreshUser(page)
      const org = await apiPost(page, '/organisations', { name: 'Monzo' })
      const at = { organisationId: org.id, title: 'Engineer', from: '2020-01' }
      const ada = await works(page, 'Ada', 'Adams', { ...at, to: '2022-03' })
      const zoe = await works(page, 'Zoe', 'Young', at)
      await page.goto(`/organisations/${org.id}`)
      await expect(connected(page, zoe)).toBeVisible()
      const before = main(page).getByRole('list', { name: 'Worked there before 1' })
      await expect(before.locator('[data-connection]')).toHaveCount(1)
      await expect(before).toContainText('Ada Adams')
      const [now, then] = [
        await connected(page, zoe).boundingBox(),
        await connected(page, ada).boundingBox(),
      ]
      expect(now!.y).toBeLessThan(then!.y)
    })

    test('a call names the organisation it was also with', async ({ page }) => {
      await registerFreshUser(page)
      const org = await apiPost(page, '/organisations', { name: 'Marsh Lane Lettings' })
      const ben = await apiPost(page, '/people', { givenName: 'Ben', familyName: 'Adams' })
      const call = await apiPost(page, '/communication', {
        direction: 'received',
        channel: 'call',
        body: 'The keys.',
        parties: [
          { type: 'person', id: ben.id, role: null },
          { type: 'organisation', id: org.id, role: null },
        ],
      })
      await page.goto(`/communication/${call.id}`)
      await main(page).getByRole('link', { name: 'Marsh Lane Lettings' }).click()
      await expect(page).toHaveURL(new RegExp(org.id))
    })

    test('an email goes to a second line after its @, and nothing in a job is cut', async ({
      page,
    }) => {
      await registerFreshUser(page)
      const org = await apiPost(page, '/organisations', { name: 'Imperial College London' })
      const chloe = await works(
        page,
        'Chloe',
        'Byrne',
        { organisationId: org.id, title: null },
        {
          channels: [{ kind: 'email', value: 'chloe.byrne.at.work@example.com' }],
        },
      )
      await page.goto(`/people/${chloe}`)
      const email = main(page).getByRole('link', { name: 'chloe.byrne.at.work@example.com' })
      const lines = await email.evaluate((el) => {
        const rows = new Map<number, string>()
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        for (let n = walk.nextNode(); n; n = walk.nextNode())
          for (let i = 0; i < n.textContent!.length; i++) {
            const range = document.createRange()
            range.setStart(n, i)
            range.setEnd(n, i + 1)
            const top = Math.round(range.getBoundingClientRect().top)
            rows.set(top, (rows.get(top) ?? '') + n.textContent![i]!)
          }
        return [...rows.values()]
      })
      // Broken after the @ or before a dot of the name, never in a word or the domain.
      expect(lines.join('\n').replace(/@\n|\n(?=\.[^@]*@)/g, '')).not.toContain('\n')

      await page.goto('/people/new')
      await main(page).getByRole('button', { name: 'Add a job' }).click()
      const box = page.getByRole('combobox', { name: 'Organisation of job 1' })
      await box.fill('London Food Bank and Community Kitchen')
      const offer = page.getByRole('option', { name: /as a new organisation$/ })
      await expect(offer).toBeVisible()
      expect(await offer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      await box.fill('Imperial')
      await page.getByRole('option', { name: 'Imperial College London' }).click()
      const chosen = page.getByRole('button', { name: /^Organisation of job 1: Imperial/ })
      const name = chosen.getByText('Imperial College London')
      expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    })
  })

test('a meeting’s timeline says when it was added, under its month', async ({ page }) => {
  await registerFreshUser(page)
  const { meetingId } = await apiPost(page, '/meetings', {
    title: 'Contract review',
    startsLocal: '2026-09-11T10:30',
    timeZone: 'UTC',
    durationMinutes: 30,
  })
  await page.goto(`/meetings/${meetingId}?at=2026-09-11T10:30`)
  const timeline = main(page).getByRole('region', { name: 'Timeline' })
  await expect(timeline.getByRole('listitem')).toHaveCount(1)
  await expect(timeline.getByRole('listitem')).toContainText('Added')
})

test('the day of what is next is not cut by a long name', async ({ page }) => {
  await registerFreshUser(page)
  const org = await apiPost(page, '/organisations', { name: 'Kestrel Labs' })
  const mira = await works(page, 'Mira', 'Chen', { organisationId: org.id, title: 'Founder' })
  await apiPost(page, '/meetings', {
    title: 'Recipe app sync with everybody who works on it',
    startsLocal: '2026-09-11T10:30',
    timeZone: 'UTC',
    durationMinutes: 30,
    rrule: 'FREQ=DAILY',
    attendeeIds: [mira],
  })
  await page.goto('/organisations')
  const next = main(page)
    .locator(`[data-organisation="${org.id}"]`)
    .getByTitle(/^Recipe app sync/)
  const day = next.locator('span').last()
  await expect(day).toHaveText(/^(Today|Tomorrow|[A-Z][a-z]{2} \d+(, \d{4})?)$/)
  expect(await day.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
})
