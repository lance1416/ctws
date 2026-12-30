import { expect, test, type Page } from '@playwright/test'
import { apiPost, registerFreshUser, fillStart, WEB, headNew } from './helpers'
import { dayOffset } from './days'

/**
 * The shell draws one page for a project, a person and a meeting alike: the module fills the top,
 * the shell fills the rest from the edge table, and following a link from one lands on another.
 */

async function world(page: Page) {
  await registerFreshUser(page)
  const project = await apiPost(page, '/projects', { name: 'Job hunt' })
  const person = await apiPost(page, '/people', {
    name: 'Ying Chen',
    org: 'Acme recruiting',
    projectIds: [project.id],
  })
  // A task, so the exclusion below is about a group that would otherwise be there.
  await apiPost(page, '/tasks', { projectId: project.id, title: 'Rewrite the CV', parentId: null })
  const book = await apiPost(page, '/reading', {
    kind: 'book',
    title: 'The Design of Everyday Things',
  })
  await apiPost(page, '/relations', {
    from: { type: 'person', id: person.id },
    to: { type: 'reading', id: book.id },
    note: 'recommends',
  })
  const meeting = await apiPost(page, '/meetings', {
    title: 'Second interview',
    startsLocal: `${dayOffset(5)}T21:00`,
    timeZone: 'America/Toronto',
    durationMinutes: 60,
    projectId: project.id,
    attendeeIds: [person.id],
  })
  return { project, person, meeting }
}

test('a person’s page shows the module’s fields and what they are in', async ({ page }) => {
  const { person } = await world(page)
  await page.goto(`/people/${person.id}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Ying Chen' })).toBeVisible()

  // Read from the other end: attendees are stored on the meeting, the recommendation as a link,
  // the project on the person.
  const list = page.getByRole('main').getByRole('region', { name: 'Connections' })
  for (const name of ['Second interview', 'The Design of Everyday Things'])
    await expect(list.getByRole('button', { name, exact: true })).toBeVisible()
  await expect(list.getByRole('link', { name: 'Job hunt', exact: true })).toBeVisible()
})

test('an organisation only typed on a person is on their page, their panel and a phone', async ({
  page,
}) => {
  const { person, project } = await world(page)
  await page.goto(`/people/${person.id}`)
  const main = page.getByRole('main')
  await expect(main.getByRole('button', { name: 'Works at: Acme recruiting' })).toBeVisible()
  await expect(main.getByTitle('Acme recruiting')).toBeVisible()
  await page.goto(`/projects/${project.id}?inspect=person:${person.id}`)
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector.getByTitle('Acme recruiting')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/people/${person.id}`)
  await expect(page.getByRole('main').getByTitle('Acme recruiting')).toBeVisible()

  // With a role, even one that has ended, what was typed says nothing.
  const { id } = await apiPost(page, '/organisations', { name: 'Northwind' })
  const res = await page.request.put(`/api/v1/people/${person.id}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: id, from: '2020-01', to: '2021-01' }] },
  })
  expect(res.ok(), await res.text()).toBe(true)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/people/${person.id}`)
  await expect(main.getByRole('group', { name: 'Worked at' })).toContainText('Northwind')
  await expect(main.getByText('Acme recruiting')).toHaveCount(0)
})

test('a meeting from a person opens beside them, and its full page is the meeting’s', async ({
  page,
}) => {
  const { person, meeting } = await world(page)
  await page.goto(`/people/${person.id}`)
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Second interview', exact: true })
    .click()
  const inspector = page.getByRole('complementary', { name: 'Inspector' })
  await expect(inspector.getByRole('heading', { name: 'Second interview' })).toBeVisible()
  await inspector.getByRole('button', { name: 'Open full page' }).click()

  await expect(page).toHaveURL(new RegExp(`/meetings/${meeting.meetingId}(\\?|$)`))
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(
    'Second interview',
  )
  // The way back: the person is among those attending, a link to their page.
  await expect(
    page.getByRole('complementary', { name: 'Profile' }).getByRole('link', { name: /Ying Chen/ }),
  ).toHaveAttribute('href', `/people/${person.id}`)
})

test('the address of a person who is gone says so instead of showing nothing', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/people/99999999-9999-4999-8999-999999999999')
  await expect(page.getByRole('heading', { name: 'This person was deleted' })).toBeVisible()
  // Nothing held a person, so the way on is People's overview.
  await expect(page.getByText('It was in')).toHaveCount(0)
  await page.getByRole('button', { name: 'Open People' }).click()
  await expect(page).toHaveURL(/\/people$/)
})

test('under a project’s tasks, its resources are beside what is connected; on a phone after it', async ({
  page,
}) => {
  const { project } = await world(page)
  const tree = page.locator('[data-panel="Tasks"]')
  const resources = page.getByRole('region', { name: 'Resources' })
  const connections = page.getByRole('region', { name: 'Connections' })
  const box = (l: typeof tree) => l.evaluate((el) => el.getBoundingClientRect().toJSON())

  for (const width of [2560, 1440, 1100]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`/projects/${project.id}`)
    await expect(connections).toContainText('Ying Chen')
    const [t, r, c] = await Promise.all([tree, resources, connections].map(box))
    expect(t.width, 'the tasks have the page').toBeCloseTo(c.right - r.left, 0)
    expect(r.top).toBeGreaterThanOrEqual(t.bottom)
    expect(Math.abs(r.top - c.top)).toBeLessThan(2)
    expect(c.left).toBeGreaterThan(r.right)
    expect(c.width).toBeGreaterThan(r.width)
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await expect
    .poll(async () => {
      const [t, r, c] = await Promise.all([tree, resources, connections].map(box))
      return c.top >= t.bottom && r.top >= c.bottom
    })
    .toBe(true)
})

test('what is made from a project’s New stays on the page, connected to it', async ({ page }) => {
  const { project } = await world(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`/projects/${project.id}`)
  const connections = page.getByRole('region', { name: 'Connections' })
  const kind = (name: string) => connections.getByRole('group', { name })
  await expect(kind('Meetings')).toContainText('Second interview')
  // Meetings before people.
  const kinds = connections.locator('[data-kind-group]')
  expect(await kinds.evaluateAll((els) => els.map((el) => el.dataset.kindGroup))).toEqual([
    'meeting',
    'person',
  ])

  await headNew(page).click()
  await page.getByRole('menuitem', { name: /^Meeting/ }).click()
  const dialog = page.getByRole('dialog', { name: 'New meeting' })
  await expect(dialog).toContainText('Job hunt')
  await dialog.getByLabel('Title').fill('Onsite')
  await fillStart(dialog, dayOffset(1))
  await dialog.getByLabel('Start time').fill('10:00')
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/projects/${project.id as string}$`))
  await expect(kind('Meetings')).toContainText('Onsite')

  // N P on the page: New person is a page of its own, and the person it makes is the project's.
  await page.keyboard.press('n')
  await page.keyboard.press('p')
  await expect(page).toHaveURL(new RegExp(`/people/new\\?project=${project.id as string}$`))
  await page.getByLabel('Given name', { exact: true }).fill('Priya')
  await page.getByLabel('Family name', { exact: true }).fill('Nair')
  await page.getByRole('button', { name: /^Create person/ }).click()
  // Made from the project, it goes back there.
  await expect(page).toHaveURL(new RegExp(`/projects/${project.id as string}$`))
  await expect(kind('People')).toContainText('Priya Nair')
})
