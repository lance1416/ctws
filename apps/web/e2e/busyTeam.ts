import { WORKSPACE_HEADER } from '@ctws/contracts'
import { expect, type Page } from '@playwright/test'
import { WEB } from './helpers'
import { aTeam } from './teamPage'

// A team at work, for the specs of its hub.

/** What a page of a team asked for that only the private workspace has, or could not read. */
export function asksInVain(page: Page): string[] {
  const asked: string[] = []
  page.on('console', (m) => {
    if (m.text().includes('Not sent:')) asked.push(m.text())
  })
  page.on('response', (r) => {
    if (r.url().includes('/api/v1/') && r.status() >= 400) asked.push(`${r.status()} ${r.url()}`)
  })
  return asked
}

/** One who writes to the team by the API. */
export const writing = (page: Page, team: string) => async (path: string, data: object) => {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { ...WEB, [WORKSPACE_HEADER]: team },
    data,
  })
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true)
  return ((await res.json()) as { id: string }).id
}

/** A team with a project, tasks of three people and of nobody, and two meetings. */
export async function busyTeam(
  page: Page,
  newPage: () => Promise<Page>,
  days: { past: string; today: string; later: string },
  now?: null,
) {
  const people = await aTeam(page, newPage, now)
  const { team } = people
  const post = writing(page, team)
  const members = (await (
    await page.request.get('/api/v1/teams/this/members', {
      headers: { ...WEB, [WORKSPACE_HEADER]: team },
    })
  ).json()) as { id: string; name: string }[]
  const idOf = (name: string) => members.find((m) => m.name.startsWith(name))!.id
  const projectId = await post('/projects', { name: 'The drowned city' })
  const task = (named: string, more: object = {}) =>
    post('/tasks', { projectId, title: named, ...more })
  await task('Loop for the harbour theme', { assigneeId: idOf('Owen'), status: 'in_progress' })
  const drawing = await task('Draw the boss room', {
    assigneeId: idOf('Robin'),
    status: 'in_progress',
    dueAt: `${days.later}T12:00:00Z`,
  })
  await task('Pay for the build server', { assigneeId: idOf('Owen'), scheduledOn: days.today })
  await task('Write the short description', {
    assigneeId: idOf('Robin'),
    dueAt: `${days.past}T12:00:00Z`,
  })
  await task('Choose the font', { assigneeId: idOf('苏晴') })
  await task('Footsteps on wet stone')
  const meeting = (named: string, startsLocal: string, more: object = {}) =>
    post('/meetings', {
      title: named,
      projectId,
      startsLocal,
      durationMinutes: 50,
      timeZone: 'Europe/London',
      ...more,
    })
  await meeting('Weekly sync', `${days.today}T18:00`)
  const meetingId = await meeting('Playtest', `${days.later}T19:00`, {
    members: [idOf('Robin'), idOf('Owen')],
  })
  return { ...people, projectId, drawing, meetingId, idOf }
}
